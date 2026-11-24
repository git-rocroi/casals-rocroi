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
 * dates de les tarifes, preus (mateixa forma que els actuals), preus del dinar i % de monoparental.
 * La resta (grups, assignació tipus->grup) no es toca des de l'API.
 */
export function mergeTariffs(cur, input) {
  const errors = [];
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
  if (p.discounts && 'monoparental_percent' in p.discounts) {
    const v = num(p.discounts.monoparental_percent, 'Descompte monoparental (%)', { max: 100 });
    if (v !== undefined) next.discounts.monoparental_percent = v;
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
  if (p.prices) next.prices = walk(cur.prices, p.prices, 'Preus');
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
    catalog.tariffs = t;
    return t;
  }

  async function update(input, actorId) {
    const { next, errors } = mergeTariffs(catalog.tariffs, input);
    if (errors.length) throw new HttpError(422, 'invalid', errors[0], { errors });
    next._meta = { ...catalog.tariffs._meta, updated_at: new Date().toISOString(), updated_by: actorId };
    await store.withLock(fileFor(catalog.year), () => store.writeJSON(fileFor(catalog.year), next));
    catalog.tariffs = next;
    return next;
  }

  return { load, update, get: () => catalog.tariffs };
}
