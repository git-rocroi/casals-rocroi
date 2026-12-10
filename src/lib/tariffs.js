import { DIES_PCT_DEFAULT } from './subsidy-rules.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './http.js';
import { isoDate } from './schema.js';

const MAX_PRICE = 100000;
const round2 = (n) => Math.round(n * 100) / 100;

/** Mou les dates de les tarifes d'un any a un altre (p. ex. "2026-04-01" -> "2027-04-01"). */
export function shiftYears(t, toYear) {
  const out = structuredClone(t);
  const diff = toYear - Number(t.year);
  out.tiers = out.tiers.map((x) => ({ ...x, until: x.until ? String(Number(x.until.slice(0, 4)) + diff) + x.until.slice(4) : null }));
  out.year = toYear;
  return out;
}

/**
 * Valida un cos de modificació i el fusiona sobre les tarifes actuals. Només es poden canviar:
 * dates de les tarifes, preus (mateixa forma que els actuals), preus del dinar i % de monoparental i de germans.
 * La resta (grups, assignació tipus->grup) no es toca des de l'API.
 */
/** Tipus de casal: base (catalog.json) + afegits per l'admin; els inactius no es mostren a les famílies. */
export function applyTypes(catalog, t) {
  catalog.casal_types_base ??= catalog.casal_types ?? [];
  const all = [...new Set([...catalog.casal_types_base, ...(t.types_added ?? [])])];
  const inactive = new Set(t.types_inactive ?? []);
  catalog.casal_types_all = all;
  catalog.casal_types = all.filter((x) => !inactive.has(x));
  catalog.casal_types_inactive = [...inactive];
}

export function mergeTariffs(cur, input, { casalTypes = Object.keys(cur.type_group ?? {}) } = {}) {
  const errors = [];
  cur = structuredClone(cur);
  cur.extras ??= [];
  const next = structuredClone(cur);
  const p = input && typeof input === 'object' ? input : {};
  const num = (v, label, { nullable = false, max = MAX_PRICE } = {}) => {
    if (nullable && (v === null || v === '' || v === undefined)) return null;
    const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
    if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < 0 || n > max) {
      errors.push(`${label}: valor no vàlid`);
      return undefined;
    }
    return round2(n);
  };

  if (p.lunch && typeof p.lunch === 'object') {
    for (const [k, label] of [['per_week', 'Dinar per setmana'], ['per_day', 'Dinar per dia']]) {
      if (k in p.lunch) {
        const v = num(p.lunch[k], label);
        if (v !== undefined) next.lunch[k] = v;
      }
    }
  }
  next.dies_pct = { ...DIES_PCT_DEFAULT, ...(next.dies_pct ?? {}) };
  if (p.dies_pct && typeof p.dies_pct === 'object') {
    for (const k of ['1', '2', '3', '4', '5']) {
      if (!(k in p.dies_pct)) continue;
      const v = num(p.dies_pct[k], `Percentatge per ${k} dia${k === '1' ? '' : 's'} (%)`, { max: 100 });
      if (v !== undefined) next.dies_pct[k] = v;
    }
  }
  next.discounts = { monoparental_percent: 10, germans_percent: 10, ...(next.discounts ?? {}) };
  if (p.discounts && typeof p.discounts === 'object') {
    for (const [k, label] of [['monoparental_percent', 'Descompte monoparental (%)'], ['germans_percent', 'Descompte germans (%)']]) {
      if (!(k in p.discounts)) continue;
      const v = num(p.discounts[k], label, { max: 100 });
      if (v !== undefined) next.discounts[k] = v;
    }
  }
  if (Array.isArray(p.tiers)) {
    for (const t of next.tiers.slice(0, -1)) {
      const inc = p.tiers.find((x) => x?.id === t.id);
      if (!inc) continue;
      const d = isoDate(inc.until);
      if (!d) errors.push(`Data de la tarifa ${t.label}: data no vàlida`);
      else t.until = d;
    }
    const dated = next.tiers.slice(0, -1);
    for (let i = 1; i < dated.length; i++)
      if (dated[i].until <= dated[i - 1].until) errors.push(`Les dates de les tarifes han d'anar en ordre (${dated[i - 1].label} < ${dated[i].label})`);
  }

  // etiquetes dels grups i grups nous (cal indicar-ne els preus després; mentrestant queden "pendents")
  if (p.groups && typeof p.groups === 'object') {
    for (const [g, v] of Object.entries(p.groups)) {
      if (!next.groups[g] || typeof v?.label !== 'string') continue;
      const label = v.label.trim().slice(0, 100);
      if (!label) errors.push(`Grup ${g}: l'etiqueta no pot ser buida`);
      else next.groups[g].label = label;
    }
  }
  if (Array.isArray(p.new_groups)) {
    const len = Object.values(next.prices.mati)[0]?.[next.tiers[0].id]?.length ?? 5;
    for (const ng of p.new_groups.slice(0, 10)) {
      const id = String(ng?.id ?? '').trim();
      const label = String(ng?.label ?? '').trim().slice(0, 100);
      if (!/^[a-z][a-z0-9_]{1,30}$/.test(id) || !label) { errors.push('Grup nou: cal un identificador (minúscules, xifres i _) i un nom'); continue; }
      if (next.groups[id]) { errors.push(`El grup ${id} ja existeix`); continue; }
      next.groups[id] = { label };
      const blank = () => Object.fromEntries(next.tiers.map((t) => [t.id, Array(len).fill(null)]));
      next.prices.mati[id] = blank();
      next.prices.tot_dia[id] = blank();
    }
  }
  // assignació tipus de casal -> grup de preus (null = sense tarifa)
  if (p.type_group && typeof p.type_group === 'object') {
    for (const [type, g] of Object.entries(p.type_group)) {
      if (!casalTypes.includes(type)) continue;
      if (g === null || g === '') next.type_group[type] = null;
      else if (next.groups[g]) next.type_group[type] = g;
      else errors.push(`Tipus ${type}: grup de preus desconegut`);
    }
  }
  // tipus de casal: afegir-ne de nous i activar/desactivar (mai s'esborren: el històric hi fa referència)
  const allTypes = new Set(casalTypes);
  if (Array.isArray(p.types_added)) {
    const added = [...(next.types_added ?? [])];
    for (const raw of p.types_added.slice(0, 20)) {
      const name = String(raw ?? '').trim().toUpperCase().slice(0, 40);
      if (!name) continue;
      if (name.length < 2) { errors.push(`Tipus «${name}»: massa curt`); continue; }
      if (allTypes.has(name)) continue;
      allTypes.add(name);
      added.push(name);
      next.type_group[name] = null;
    }
    next.types_added = added;
  }
  if (Array.isArray(p.types_inactive)) {
    next.types_inactive = [...new Set(p.types_inactive.map(String))].filter((x) => allTypes.has(x));
  }
  // nombre de setmanes de les taules de preus (afegir columnes = packs / temporada completa)
  if (p.max_weeks !== undefined) {
    const n = Number(p.max_weeks);
    if (!Number.isInteger(n) || n < 1 || n > 12) errors.push('El nombre de setmanes dels preus ha de ser entre 1 i 12');
    else {
      const resize = (node) => {
        if (Array.isArray(node)) return Array.from({ length: n }, (_, i) => node[i] ?? null);
        return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, resize(v)]));
      };
      next.prices = resize(next.prices);
      cur.prices = resize(cur.prices);
    }
  }
  // catàleg d'extres (samarreta, material, menús…): es substitueix sencer
  if (Array.isArray(p.extras)) {
    const out = [];
    const seen = new Set();
    for (const x of p.extras.slice(0, 30)) {
      const label = String(x?.label ?? '').trim().slice(0, 100);
      if (!label) { errors.push('Extra: cal un nom'); continue; }
      const price = num(x.price, `Extra «${label}»: preu`);
      if (price === undefined) continue;
      let id = String(x.id ?? '').trim();
      if (!/^[a-z0-9_]{2,40}$/.test(id)) id = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'extra';
      let uid = id;
      for (let i = 2; seen.has(uid); i++) uid = `${id}_${i}`;
      seen.add(uid);
      out.push({ id: uid, label, price, unit: x.unit === 'setmana' ? 'setmana' : x.unit === 'dinar_setmana' || x.unit === 'dinar_dia' ? x.unit : 'inscripcio', active: x.active !== false });
    }
    next.extras = out;
  }

  const walk = (curNode, incNode, label) => {
    if (Array.isArray(curNode)) {
      if (incNode === undefined) return curNode;
      if (!Array.isArray(incNode) || incNode.length !== curNode.length) {
        errors.push(`${label}: cal ${curNode.length} preus`);
        return curNode;
      }
      return incNode.map((v, i) => {
        const r = num(v, `${label} (${i + 1} setm.)`, { nullable: true });
        return r === undefined ? curNode[i] : r;
      });
    }
    const out = {};
    for (const k of Object.keys(curNode)) out[k] = walk(curNode[k], incNode?.[k], `${label} ${k}`.trim());
    return out;
  };
  if (p.prices) next.prices = walk(next.prices, p.prices, 'Preus');
  return { next, errors };
}

/**
 * Tarifes per any, editables des de l'admin: storage/data/tariffs_{any}.json.
 * Si l'any no existeix es crea a partir de l'any anterior (dates mogudes a l'any nou) o, si no n'hi ha, de config/tariffs.default.json.
 */
export function createTariffs({ store, catalog, config }) {
  const dir = store.dirs.data;
  const fileFor = (y) => path.join(dir, `tariffs_${y}.json`);

  async function load() {
    const file = fileFor(catalog.year);
    let t = await store.readJSON(file, null);
    if (!t) {
      const years = (await fs.readdir(dir))
        .map((n) => /^tariffs_(\d{4})\.json$/.exec(n))
        .filter(Boolean)
        .map((m) => Number(m[1]))
        .filter((y) => y < catalog.year)
        .sort((a, b) => b - a);
      let base;
      let seededFrom;
      if (years.length) {
        base = await store.readJSON(fileFor(years[0]));
        seededFrom = `preus de ${years[0]}`;
      } else {
        base = JSON.parse(await fs.readFile(config.tariffsDefaultFile, 'utf8'));
        seededFrom = 'tarifes per defecte (Excel 2026)';
      }
      t = shiftYears(base, catalog.year);
      delete t._nota;
      t._meta = { seeded_from: seededFrom, created_at: new Date().toISOString(), updated_at: null, updated_by: null };
      await store.writeJSON(file, t);
    }
    t.extras ??= [];
    applyTypes(catalog, t);
    catalog.tariffs = t;
    return t;
  }

  async function update(input, actorId) {
    const { next, errors } = mergeTariffs(catalog.tariffs, input, { casalTypes: catalog.casal_types_all ?? catalog.casal_types });
    if (errors.length) throw new HttpError(422, 'invalid', errors[0], { errors });
    next._meta = { ...catalog.tariffs._meta, updated_at: new Date().toISOString(), updated_by: actorId };
    await store.withLock(fileFor(catalog.year), () => store.writeJSON(fileFor(catalog.year), next));
    applyTypes(catalog, next);
    catalog.tariffs = next;
    return next;
  }

  return { load, update, get: () => catalog.tariffs };
}
