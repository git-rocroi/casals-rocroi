import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { HttpError, notFound, sniffFile } from './http.js';
import { SUBVENCIO, DIES_SETMANA } from './subsidy-rules.js';

const TARDA = 'Tarda';
import {
  DOCS, CONSENT_KEYS, SENSITIVE_PARTICIPANT, emptyForm, sanitizeForm, sanitizeAdmin, sanitizePayments, validateSubmit, isoDate, ageOn, EXPIRY_MIN, EXPIRY_MAX,
} from './schema.js';
import { computeEconomy, acceptedQuote, round2, segonaSamarreta, segonaSamarretaMin } from './pricing.js';
import { contractStatus, newContract } from './contracts.js';
import { buildZip } from './zip.js';
import { ACOLLIDA_DIES } from './schema.js';
import { buildXlsx } from './xlsx.js';
import { sheetsToPdf } from './pdf.js';
import { proposeGroups, avisosAmics } from './grouping.js';
import { todayISO, closedWeeksChanged } from './calendar.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/**
 * Percentatge retornat d'un dia.
 * Dies ja fets: 0%. Baixa mèdica amb certificat (dies pendents): 100%.
 * Altres: 100% amb 7 dies o més d'antelació; 50% amb 6 dies o menys.
 */
export function refundPct(date, tipus, now) {
  if (date < now) return 0;
  if (tipus === 'medica') return 100;
  return (Date.parse(date) - Date.parse(now)) / 86400000 >= 7 ? 100 : 50;
}

export const isUuid = (s) => typeof s === 'string' && UUID.test(s);
const SEP = '__';
export const POLICY_VERSION = '2026-1';

const cleanName = (n) =>
  String(n ?? 'document')
    .replace(/[\u0000-\u001f\u007f"\\/:*?<>|]/g, '_')
    .slice(0, 120) || 'document';
const slug = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'x';

/**
 * Clau per trobar el mateix infant en inscripcions anteriors: ignora accents, majúscules, signes de puntuació
 * i l'ordre dels noms i cognoms (p. ex. «Núria Puig Roca» = «nuria roca puig»), i compara la data de naixement.
 */
export function childKeyOf(p) {
  const tokens = [p?.infant_nom, p?.infant_cognoms]
    .map((x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’`]/g, '').toLowerCase())
    .join(' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .sort();
  return [tokens.join(' '), String(p?.data_naixement ?? '').trim()].join('|');
}

export function createInscriptionService({ store, cry, catalog, config, settings, today = () => todayISO(config.timezone), closingDate = () => today(), seasonCat = { forYear: () => catalog } }) {
  const dir = store.dirs.inscriptions;
  const isExpired = (m) => !!(m?.expires_at && m.expires_at < today());

  // ---------- localització de fitxers ----------
  async function findFile(id) {
    if (!isUuid(id)) return null;
    const names = await fs.readdir(dir);
    const n = names.find((x) => x.endsWith(`${SEP}${id}.json`));
    return n ? path.join(dir, n) : null;
  }
  async function listFiles(userId) {
    const names = await fs.readdir(dir);
    return names.filter((n) => n.endsWith('.json') && (!userId || n.startsWith(userId + SEP))).map((n) => path.join(dir, n));
  }
  const uploadsDir = (rec) => path.join(store.dirs.uploads, rec.user_id, rec.id);

  // ---------- xifratge de la part sensible ----------
  const emptyDec = () => ({ psens: {}, adults: [], pagaments: [] });
  const decryptRec = (rec) => (rec.enc ? cry.decryptJSON(rec.enc, rec.id) : emptyDec());
  const encryptRec = (rec, dec) => {
    rec.enc = cry.encryptJSON(dec, rec.id);
  };

  // ---------- índex en memòria (resums per filtrar sense desencriptar a cada consulta) ----------
  // Es desencripta tot el directori només en construir l'índex: en arrencar, en canviar de dia
  // (caducitats) i després de canviar tarifes o configuració. Cada escriptura actualitza només la seva entrada.
  const index = new Map(); // id -> { file, summary }
  const builds = new Set(); // conjunts d'ids tocats mentre hi ha una construcció en curs
  let indexReady = null; // Promise de la construcció vigent, o null si cal reconstruir
  let indexDay = null;
  let indexGen = 0;
  const touch = (id) => { for (const s of builds) s.add(id); };

  // ---------- germans al campus: posició dels germans que compleixen condicions ----------
  // Compten els infants de la mateixa família que facin matí+dinar o matí+tarda en alguna setmana
  // i que el tutor hagi confirmat que són germans (es_germa). El primer no té descompte; el segon i següents sí.
  let ranks = new Map(); // id -> posició (0, 1, ...); absent = no aplica
  const germansElegible = (rec) => {
    const c = rec.calendar ?? {};
    return (c.setmanes_mati ?? []).some((w) => (c.setmanes_tarda ?? []).includes(w) || (c.dinar_setmanes_completes ?? []).includes(w));
  };
  function calcRanks(recs) {
    const groups = new Map();
    for (const rec of recs) {
      if (!germansElegible(rec)) continue;
      const k = `${rec.user_id}|${rec.season_year}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(rec);
    }
    const m = new Map();
    for (const list of groups.values()) {
      list.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      // el primer infant eleg ible de la família és l'ancoratge; després només compten els marcats com a germans
      const members = list.filter((rec, i) => i === 0 || rec.es_germa === true);
      members.forEach((rec, i) => m.set(rec.id, i));
    }
    return m;
  }
  const rankOf = (id) => ranks.get(id) ?? -1;
  const setEntry = (file, rec, dec) => {
    if (!indexReady) return;
    index.set(rec.id, { file, summary: summary(rec, dec) });
    touch(rec.id);
  };
  const dropEntry = (id) => {
    index.delete(id);
    touch(id);
  };
  async function buildIndex() {
    const gen = indexGen;
    const touched = new Set();
    builds.add(touched);
    try {
      const loaded = [];
      for (const f of await listFiles()) {
        const r = await loadFile(f);
        if (r) loaded.push({ file: f, ...r });
      }
      ranks = calcRanks(loaded.map((x) => x.rec)); // abans de resumir: el descompte depèn dels germans
      const fresh = new Map();
      for (const x of loaded) fresh.set(x.rec.id, { file: x.file, summary: summary(x.rec, x.dec) });
      if (gen !== indexGen) return; // invalidat mentre es construïa: la pròxima consulta torna a construir
      // les entrades modificades mentre es construïa són més recents que la lectura: es respecten
      for (const [id, e] of fresh) if (!touched.has(id)) index.set(id, e);
      for (const id of [...index.keys()]) if (!touched.has(id) && !fresh.has(id)) index.delete(id);
    } finally {
      builds.delete(touched);
    }
  }
  function ensureIndex() {
    const day = today();
    if (!indexReady || indexDay !== day) {
      indexDay = day;
      indexReady = buildIndex();
      indexReady.catch(() => { indexReady = null; });
    }
    return indexReady;
  }
  /** Cal cridar-ho després de canviar tarifes o configuració (els imports depenen d'això). */
  function invalidateIndex() {
    indexGen++;
    indexReady = null;
  }

  function assertAccess(rec, actor) {
    if (actor.role === 'admin' || rec.user_id === actor.id) return;
    throw notFound(); // no revelem que existeix
  }

  async function loadFile(f) {
    const rec = await store.readJSON(f, null);
    return rec ? { rec, dec: decryptRec(rec) } : null;
  }
  async function get(id, actor) {
    const f = await findFile(id);
    const r = f && (await loadFile(f));
    if (!r) throw notFound();
    assertAccess(r.rec, actor);
    return r;
  }
  async function mutate(id, actor, fn) {
    const f = await findFile(id);
    if (!f) throw notFound();
    return store.withLock(f, async () => {
      const rec = await store.readJSON(f, null);
      if (!rec) throw notFound();
      assertAccess(rec, actor);
      const dec = decryptRec(rec);
      const out = await fn(rec, dec);
      encryptRec(rec, dec);
      rec.updated_at = new Date().toISOString();
      await store.writeJSON(f, rec);
      const relevant = germansElegible(rec) || ranks.has(rec.id);
      setEntry(f, rec, dec);
      if (relevant) { invalidateIndex(); await ensureIndex(); }
      return out;
    });
  }

  // ---------- conversions ----------
  const toForm = (rec, dec) => ({
    tutor: rec.tutor,
    participant: { ...rec.participant, ...dec.psens },
    logistics: { ...rec.logistics, adults_autoritzats: dec.adults },
    calendar: rec.calendar,
    es_familia_monoparental: rec.es_familia_monoparental,
    factura_solicitada: rec.factura_solicitada === true,
  });
  const consentValues = (rec) => Object.fromEntries(CONSENT_KEYS.map((k) => [k, rec.consents?.[k]?.value ?? null]));

  function applyForm(rec, dec, form) {
    rec.tutor = form.tutor;
    rec.participant = {};
    dec.psens = {};
    for (const [k, v] of Object.entries(form.participant)) (SENSITIVE_PARTICIPANT.includes(k) ? dec.psens : rec.participant)[k] = v;
    const { adults_autoritzats, ...lg } = form.logistics;
    rec.logistics = lg;
    dec.adults = adults_autoritzats;
    rec.calendar = form.calendar;
    rec.es_familia_monoparental = form.es_familia_monoparental;
    rec.factura_solicitada = form.factura_solicitada === true;
  }

  function docState(rec) {
    const out = {};
    for (const [k, d] of Object.entries(DOCS)) {
      if (d.multiple) {
        const arr = rec.docs?.[k] ?? [];
        out[k] = arr.length ? (arr.every((x) => x.status === 'validat') ? 'validat' : 'pujat') : 'pendent';
      } else {
        const m = rec.docs?.[k];
        out[k] = !m ? 'pendent' : isExpired(m) ? 'caducat' : m.status;
      }
    }
    return out;
  }
  function requiredDocs(rec) {
    const req = Object.entries(DOCS).filter(([, d]) => d.required).map(([k]) => k);
    if (rec.es_familia_monoparental === true) req.push('monoparental');
    return req;
  }
  const docsComplete = (rec, st) => requiredDocs(rec).every((k) => st[k] !== 'pendent' && st[k] !== 'caducat');
  const publicDocs = (rec) => {
    const strip = ({ stored, n, ...m }) => ({ ...m, expired: isExpired(m) });
    const out = {};
    for (const [k, d] of Object.entries(DOCS)) {
      if (d.multiple) out[k] = (rec.docs?.[k] ?? []).map(strip);
      else out[k] = rec.docs?.[k] ? strip(rec.docs[k]) : null;
    }
    return out;
  };

  function economy(rec, dec) {
    // cada inscripció es calcula amb el calendari i les tarifes de la seva temporada (fixos un cop acabada)
    const e = computeEconomy(rec, seasonCat.forYear(rec.season_year ?? catalog.year), today(), rankOf(rec.id));
    const pagat = round2(dec.pagaments.reduce((s, p) => s + (p.import || 0), 0));
    // el que la família ha de pagar = serveis que queden + penalitzacions de les baixes
    const due = round2((e.familia_paga ?? e.valor_total) + (e.baixes?.penalitzacio ?? 0));
    return { ...e, imports_pagats: pagat, pendent_de_pagament: round2(due - pagat), retornable: round2(Math.max(0, pagat - due)) };
  }

  function contractView(rec, eco, st) {
    const c = rec.contract ?? newContract();
    const acc = acceptedQuote(rec);
    const requirements = { info_enviada: rec.status === 'submitted', docs_completa: docsComplete(rec, st) };
    const org = settings?.current().org ?? {};
    const pubQuote = (q) => ({
      id: q.id, number: q.number, created_at: q.created_at, status: q.status, tier: q.tier, valid_until: q.valid_until,
      accepted_at: q.accepted_at ?? null, calendar: q.calendar, economy: q.economy, cancel_reason: q.cancel_reason,
    });
    return {
      status: contractStatus(rec, eco),
      unlocked: requirements.info_enviada && requirements.docs_completa,
      requirements,
      quotes: c.quotes.map(pubQuote),
      accepted_quote_id: acc?.id ?? null,
      alta: c.alta ?? { confirmed: false },
      receipt: c.receipt ?? null,
      payment: acc
        ? { iban: org.iban ?? '', bizum: org.bizum ?? '', instructions: org.payment_instructions ?? '',
            platform: org.payment_platform_url ? { label: org.payment_platform_label || 'Paga en línia', url: org.payment_platform_url } : null,
            concept: `${acc.number} ${rec.participant.infant_nom ?? ''} ${rec.participant.infant_cognoms ?? ''}`.trim() }
        : null,
    };
  }

  function toApi(rec, dec, actor) {
    const isAdmin = actor.role === 'admin';
    const st = docState(rec);
    const eco = economy(rec, dec);
    return {
      id: rec.id,
      user_id: rec.user_id,
      status: rec.status,
      data_inscripcio: rec.created_at,
      season_year: rec.season_year ?? catalog.year,
      created_at: rec.created_at,
      updated_at: rec.updated_at,
      submitted_at: rec.submitted_at,
      ...toForm(rec, dec),
      baixes: rec.baixes ?? [],
      codi: rec.codi ?? null,
      subvencio: rec.subvencio ?? null,
      consents: rec.consents,
      docs: publicDocs(rec),
      doc_status: st,
      required_docs: requiredDocs(rec),
      docs_completa: docsComplete(rec, st),
      docs_caducats: Object.entries(st).filter(([, v]) => v === 'caducat').map(([k]) => k),
      economy: eco,
      contract: contractView(rec, eco, st),
      pagaments: dec.pagaments,
      admin: isAdmin
        ? rec.admin
        : { control_samarretes_entregades: rec.admin.control_samarretes_entregades, talla_verificada: rec.admin.talla_verificada },
    };
  }

  // edat de referència: inici de la primera setmana escollida (igual que en validar); si no n'hi ha, el primer dia de la temporada
  function refDate(rec) {
    const c = rec.calendar;
    const chosen = new Set([...c.setmanes_mati, ...c.setmanes_tarda, ...c.dinar_setmanes_completes]);
    return catalog.weeks.filter((w) => chosen.has(w.id)).map((w) => w.start).sort()[0] ?? catalog.weeks[0]?.start ?? today();
  }

  function summary(rec, dec) {
    const st = docState(rec);
    const eco = economy(rec, dec);
    const c = rec.calendar;
    const weeks = [...new Set([...c.setmanes_mati, ...c.setmanes_tarda, ...c.dinar_setmanes_completes])];
    const types = [...new Set(c.setmanes_mati.map((w) => c.tipus_per_setmana[w] || c.tipus_casal).filter(Boolean))];
    return {
      id: rec.id,
      user_id: rec.user_id,
      status: rec.status,
      buckets: bucketsOf(c),
      infant_nom: rec.participant.infant_nom,
      infant_cognoms: rec.participant.infant_cognoms,
      sexe: rec.participant.sexe ?? '',
      temporada: rec.season_year,
      notified: rec.notifications ?? {},
      lang: rec.lang ?? 'ca',
      edat: ageOn(rec.participant.data_naixement, refDate(rec)),
      dni_nie: dec.psens.dni_nie ?? '',
      tutor_nom: rec.tutor.tutor_nom,
      tutor_cognoms: rec.tutor.tutor_cognoms,
      email: rec.tutor.email,
      telefon_1: rec.tutor.telefon_1,
      setmanes: weeks,
      setmanes_mati: c.setmanes_mati,
      setmanes_tarda: c.setmanes_tarda,
      tipus: types,
      valor_total: eco.valor_total,
      imports_pagats: eco.imports_pagats,
      pendent_de_pagament: eco.pendent_de_pagament,
      retornable: eco.retornable ?? 0,
      dies_baixa: eco.baixes?.dies ?? 0,
      tarifes_pendents: eco.tarifes_pendents,
      contract_status: contractStatus(rec, eco),
      num_pressupost: acceptedQuote(rec)?.number ?? rec.contract?.quotes?.filter((q) => q.status === 'emes').at(-1)?.number ?? '',
      num_rebut: rec.contract?.receipt?.number ?? '',
      pagament_estat: eco.valor_total > 0 && eco.pendent_de_pagament <= 0 ? 'pagat' : 'pendent',
      doc_status: st,
      docs_completa: docsComplete(rec, st),
      docs_caducats: Object.entries(st).filter(([, v]) => v === 'caducat').map(([k]) => k),
      samarreta_entregada: !!rec.admin.control_samarretes_entregades,
      segona_samarreta: segonaSamarreta(c, segonaSamarretaMin(catalog)),
      factura_solicitada: rec.factura_solicitada === true,
      created_at: rec.created_at,
      updated_at: rec.updated_at,
      submitted_at: rec.submitted_at,
      grup_o_amics: rec.participant.ve_amb_grup === true || rec.participant.vens_amb_amics === true,
      amics: (rec.participant.amics ?? []).length,
      amics_noms: rec.participant.vens_amb_amics === true ? amicsNoms(rec) : [],
      grups: rec.admin?.grups ?? {},
    };
  }

  // ---------- operacions ----------
  async function create(user, body = {}) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const form = emptyForm();
    const bool = (v) => (typeof v === 'boolean' ? v : null);
    // prefill: dades del tutor de l'última inscripció del mateix compte (germans)
    const previs = (await Promise.all((await listFiles(user.id)).map((f) => store.readJSON(f, null))))
      .filter(Boolean)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const prev = previs[0];
    // família monoparental: només es pregunta la primera vegada; després es reutilitza la resposta
    form.es_familia_monoparental = bool(body?.es_familia_monoparental)
      ?? previs.find((r) => typeof r.es_familia_monoparental === 'boolean')?.es_familia_monoparental ?? null;
    form.tutor = { ...form.tutor, ...(prev?.tutor ?? {}) };
    form.tutor.email = user.email;
    if (!form.tutor.tutor_nom && user.name) form.tutor.tutor_nom = user.name;

    const rec = {
      id, user_id: user.id, status: 'draft', created_at: now, updated_at: now, submitted_at: null, season_year: catalog.year,
      tutor: form.tutor, consents: {}, participant: {}, logistics: {}, calendar: form.calendar,
      es_familia_monoparental: null, es_germa: bool(body?.es_germa), docs: {}, contract: newContract(),
      admin: { control_samarretes_entregades: false, talla_verificada: '', notes: '', dte_override: null, tier_override: '' },
    };
    const dec = emptyDec();
    applyForm(rec, dec, form);
    rec.tutor = form.tutor;
    if (rec.es_familia_monoparental === true) {
      const font = previs.find((o) => o.docs?.monoparental);
      if (font) await mirrorMono(font, rec).catch(() => {});
    }
    encryptRec(rec, dec);
    const file = path.join(dir, `${user.id}${SEP}${id}.json`);
    await store.writeJSON(file, rec);
    setEntry(file, rec, dec);
    return { rec, dec };
  }

  async function patch(id, body, actor, ip) {
    const isAdmin = actor.role === 'admin';
    if (!isAdmin && (body?.admin !== undefined || body?.pagaments !== undefined))
      throw new HttpError(403, 'forbidden', 'Aquests camps només els pot editar l\'administració');
    return mutate(id, actor, async (rec, dec) => {
      const owner = isAdmin ? { email: rec.tutor.email } : { email: actor.email };
      const before = toForm(rec, dec);
      const next = sanitizeForm(body, before, catalog, { isAdmin, userEmail: owner.email });
      const changed = [];
      for (const sec of Object.keys(next)) if (JSON.stringify(next[sec]) !== JSON.stringify(before[sec])) changed.push(sec);
      if (!isAdmin && changed.includes('calendar')) {
        const tancades = closedWeeksChanged(before.calendar, next.calendar, catalog.weeks, closingDate());
        if (tancades.length) {
          throw new HttpError(409, 'closed', `Les inscripcions per a ${tancades.map((w) => w.label).join(', ')} ja estan tancades (es tanquen el dijous anterior a les 00:00). Contacta amb l'organització.`);
        }
        // setmana+tipus nous: no es poden afegir si ja no hi ha places per a aquell tipus
        const abans = new Set(bucketsOf(before.calendar));
        const noves = bucketsOf(next.calendar).filter((k) => !abans.has(k));
        if (noves.length) {
          const cap = await placesConfig();
          const occ = await occupancy();
          const plenes = noves.filter((k) => cap[k] !== undefined && (occ[k] ?? 0) >= cap[k]);
          if (plenes.length) {
            const labels = plenes.map((k) => {
              const [wid, t] = k.split('|');
              return `${catalog.weeks.find((x) => x.id === wid)?.label ?? wid} (${t || 'sense tipus'})`;
            });
            throw new HttpError(409, 'plena', `Places esgotades per a ${labels.join(', ')}. Contacta amb l'organització.`);
          }
        }
      }

      // consentiments: només els pot donar/retirar el tutor; es registra timestamp + IP
      if (!isAdmin && body?.consents && typeof body.consents === 'object') {
        for (const k of CONSENT_KEYS) {
          if (!(k in body.consents)) continue;
          const v = body.consents[k] === true ? true : body.consents[k] === false ? false : null;
          if ((rec.consents[k]?.value ?? null) !== v) {
            rec.consents[k] = { value: v, ts: new Date().toISOString(), ip, policy_version: POLICY_VERSION };
            changed.push(`consents.${k}`);
          }
        }
      }
      if (isAdmin && body.admin !== undefined) {
        const adm = sanitizeAdmin(body.admin, rec.admin, catalog);
        if (JSON.stringify(adm) !== JSON.stringify(rec.admin)) changed.push('admin');
        rec.admin = adm;
      }
      if (isAdmin && body.pagaments !== undefined) {
        dec.pagaments = sanitizePayments(body.pagaments, catalog);
        changed.push('pagaments');
      }
      if (!isAdmin && rec.status === 'submitted') {
        const errors = validateSubmit(next, catalog, consentValues(rec));
        if (Object.keys(errors).length) throw new HttpError(422, 'invalid', 'Una inscripció enviada ha de continuar sent vàlida', { errors });
      }
      if (acceptedQuote(rec) && JSON.stringify(next.calendar) !== JSON.stringify(rec.calendar))
        throw new HttpError(409, 'locked', "Les setmanes ja estan contractades (pressupost acceptat). Cal anul·lar el pressupost per poder modificar-les.");
      applyForm(rec, dec, next);
      return { changed, api: null, rec, dec };
    }).then(({ changed, rec, dec }) => ({ changed, inscription: toApi(rec, dec, actor) }));
  }

  /** Idioma de la família (per als correus i l'avís de l'inscripció). */
  async function setLang(id, actor, lang) {
    return mutate(id, actor, async (rec) => { rec.lang = lang; });
  }

  async function submit(id, actor) {
    return mutate(id, actor, async (rec, dec) => {
      const errors = validateSubmit(toForm(rec, dec), catalog, consentValues(rec));
      if (Object.keys(errors).length) throw new HttpError(422, 'invalid', 'Falten dades o n\'hi ha de no vàlides', { errors });
      if (rec.status !== 'submitted') {
        rec.status = 'submitted';
        rec.submitted_at = new Date().toISOString();
      }
      return { rec, dec };
    }).then(({ rec, dec }) => toApi(rec, dec, actor));
  }

  async function removeInscription(id, actor) {
    const f = await findFile(id);
    if (!f) throw notFound();
    return store.withLock(f, async () => {
      const rec = await store.readJSON(f, null);
      if (!rec) throw notFound();
      assertAccess(rec, actor);
      const dec = decryptRec(rec);
      if (actor.role !== 'admin' && rec.status === 'submitted' && dec.pagaments.length)
        throw new HttpError(409, 'has_payments', 'Aquesta inscripció té pagaments registrats. Contacta amb l\'organització per eliminar-la.');
      await fs.rm(uploadsDir(rec), { recursive: true, force: true });
      await fs.rm(f, { force: true });
      const relevant = ranks.has(rec.id) || germansElegible(rec);
      dropEntry(rec.id);
      if (relevant) { invalidateIndex(); await ensureIndex(); }
      return { user_id: rec.user_id };
    });
  }

  async function listForUser(userId, actor) {
    const out = [];
    for (const f of await listFiles(userId)) {
      const r = await loadFile(f);
      if (r) out.push(toApi(r.rec, r.dec, actor));
    }
    return out.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async function listAll(filters = {}) {
    await ensureIndex();
    // una setmana («w01»…) es repeteix a cada temporada: si no s'indica l'any, es filtra per la temporada actual
    if (filters.week && !filters.temporada) filters = { ...filters, temporada: String(catalog.year) };
    const rows = [...index.values()].map((e) => e.summary);
    const q = String(filters.q ?? '').trim().toLowerCase();
    const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const nq = norm(q);
    const out = rows
      .filter((r) => {
        if (filters.week && !r.setmanes.includes(filters.week)) return false;
        if (filters.tipus && !r.tipus.includes(filters.tipus)) return false;
        if (filters.pagament && r.pagament_estat !== filters.pagament) return false;
        if (filters.docs === 'completa' && !r.docs_completa) return false;
        if (filters.docs === 'incompleta' && r.docs_completa) return false;
        if (filters.docs === 'caducats' && !r.docs_caducats.length) return false;
        if (filters.contracte && r.contract_status !== filters.contracte) return false;
        if (filters.estat && r.status !== filters.estat) return false;
        if (filters.temporada && String(r.temporada) !== String(filters.temporada)) return false;
        if (filters.sexe === 'sense' ? r.sexe : filters.sexe && r.sexe !== filters.sexe) return false;
        const lo = filters.edat_min === undefined || filters.edat_min === '' ? null : Number(filters.edat_min);
        const hi = filters.edat_max === undefined || filters.edat_max === '' ? null : Number(filters.edat_max);
        if (lo !== null && Number.isFinite(lo) && (r.edat === null || r.edat < lo)) return false;
        if (hi !== null && Number.isFinite(hi) && (r.edat === null || r.edat > hi)) return false;
        if (nq) {
          const hay = norm(`${r.infant_nom} ${r.infant_cognoms} ${r.dni_nie} ${r.tutor_nom} ${r.tutor_cognoms} ${r.email}`);
          if (!hay.includes(nq)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.infant_cognoms + a.infant_nom).localeCompare(b.infant_cognoms + b.infant_nom, 'ca'));
    if (filters.week) {
      // avisos d'amics amb els codis de grup guardats (sense desencriptar res)
      const week = filters.week;
      const byId = new Map(out.map((r) => [r.id, r]));
      const av = avisosAmics(out.map((r) => groupItem(r, week)), (it, torn) => (byId.get(it.id)?.grups?.[week]?.[torn] ?? '').trim());
      for (const r of out) r.avis_grup = (av.get(r.id) ?? []).join(' · ');
    }
    return out;
  }

  /** Dades d'un infant per a l'agrupació d'una setmana (a partir del resum). */
  function groupItem(s, week) {
    return {
      id: s.id,
      nom: `${s.infant_nom} ${s.infant_cognoms}`,
      edat: s.edat,
      mati: (s.setmanes_mati ?? []).includes(week),
      tarda: (s.setmanes_tarda ?? []).includes(week),
      amics: s.amics_noms ?? [],
    };
  }

  /** Proposta de grups d'una setmana (només lectura). */
  async function proposeGroupsFor(filters) {
    if (!filters.week) throw new HttpError(400, 'week_required', 'Cal seleccionar una setmana');
    const rows = await listAll(filters);
    const items = rows.map((r) => groupItem(r, filters.week));
    const nomOf = new Map(items.map((it) => [it.id, it.nom]));
    const p = proposeGroups(items);
    return {
      week: filters.week,
      total: items.length,
      grups: p.groups.map((g) => ({ code: g.code, torn: g.torn, edat: g.edat, membres: g.ids.map((id) => nomOf.get(id)) })),
      avisos: [...p.avisos.entries()].map(([id, textos]) => ({ id, nom: nomOf.get(id), textos })),
      codes: Object.fromEntries([...p.codes.entries()].map(([id, c]) => [id, c])),
    };
  }

  /** Aplica la proposta: escriu els codis de grup de la setmana a cada inscripció. */
  async function applyGroups(filters, actor) {
    const prop = await proposeGroupsFor(filters);
    const week = filters.week;
    let updated = 0;
    const rows = await listAll(filters);
    for (const r of rows) {
      const c = prop.codes[r.id] ?? {};
      await mutate(r.id, actor, (rec) => {
        rec.admin = rec.admin ?? {};
        rec.admin.grups = { ...(rec.admin.grups ?? {}), [week]: { mati: c.mati ?? '', tarda: c.tarda ?? '' } };
      });
      updated++;
    }
    return { updated, grups: prop.grups.length, avisos: prop.avisos.length };
  }

  /** Temporades existents (ordenades) més l'actual, per al desplegable del filtre. */
  async function seasons(current) {
    await ensureIndex();
    const years = [...index.values()].map((e) => e.summary.temporada).filter(Boolean);
    return [...new Set([...years, current])].sort();
  }

  // ---------- notificacions (correu) ----------
  /** Marca un correu automàtic com a enviat (sense tocar la resta de la inscripció). */
  async function markNotified(id, key, day) {
    return mutate(id, { id: 'system', role: 'admin' }, async (rec) => {
      rec.notifications = { ...(rec.notifications ?? {}), [key]: day };
    });
  }

  // ---------- documents de l'any anterior (mateix infant) ----------
  const CARRY_DOCS = ['identitat_infant', 'cat_salut']; // els que no caduquen cada any
  const childKey = (p) => childKeyOf(p);

  /** Documents vigents i validats d'altres inscripcions del mateix compte i infant, que aquesta encara no té. */
  async function findPreviousDocs(rec) {
    if (!rec.participant?.infant_nom) return [];
    const key = childKey(rec.participant);
    const others = [];
    for (const f of await listFiles(rec.user_id)) {
      const o = await store.readJSON(f, null);
      if (o && o.id !== rec.id && childKey(o.participant) === key) others.push(o);
    }
    others.sort((a, b) => b.created_at.localeCompare(a.created_at));
    const found = {};
    for (const o of others)
      for (const k of CARRY_DOCS) {
        const m = o.docs?.[k];
        if (!m || found[k] || rec.docs?.[k] || m.status !== 'validat' || isExpired(m)) continue;
        found[k] = { source: o, meta: m };
      }
    return Object.entries(found);
  }

  async function previousDocs(id, actor) {
    const { rec } = await get(id, actor);
    return (await findPreviousDocs(rec)).map(([k]) => k);
  }

  /**
   * Família monoparental: el document és un únic estat de la família. Deixa el document monoparental de `target`
   * igual que el de `src` (fitxer, estat, validació i caducitat). Si `src` no en té, l'esborra també de `target`.
   */
  async function mirrorMono(src, target) {
    const meta = src.docs?.monoparental;
    const tdir = uploadsDir(target);
    target.docs = target.docs ?? {};
    const previ = target.docs.monoparental;
    if (meta) {
      const blob = await fs.readFile(path.join(uploadsDir(src), meta.stored));
      const data = cry.decryptFile(blob, `${src.id}:${meta.stored}`);
      await fs.mkdir(tdir, { recursive: true, mode: 0o700 });
      await store.writeFileAtomic(path.join(tdir, meta.stored), cry.encryptFile(data, `${target.id}:${meta.stored}`));
      if (previ?.stored && previ.stored !== meta.stored) await fs.rm(path.join(tdir, previ.stored), { force: true });
      target.docs.monoparental = { ...meta, copied_from: src.id, copied_at: new Date().toISOString() };
    } else if (previ) {
      await fs.rm(path.join(tdir, previ.stored), { force: true });
      delete target.docs.monoparental;
    }
  }

  /** Qualsevol canvi del document monoparental d'un participant es replica a tots els de la família. */
  async function syncFamilyMono(sourceId, actor) {
    const sf = await findFile(sourceId);
    const src = sf && (await store.readJSON(sf, null));
    if (!src || src.es_familia_monoparental !== true) return;
    for (const f of await listFiles(src.user_id)) {
      const o = await store.readJSON(f, null);
      if (!o || o.id === src.id || o.es_familia_monoparental !== true) continue;
      await mutate(o.id, actor, async (r) => { await mirrorMono(src, r); });
    }
  }

  async function importPreviousDocs(id, actor) {
    return mutate(id, actor, async (rec) => {
      const found = await findPreviousDocs(rec);
      const copied = [];
      for (const [k, { source, meta }] of found) {
        const blob = await fs.readFile(path.join(uploadsDir(source), meta.stored));
        const data = cry.decryptFile(blob, `${source.id}:${meta.stored}`);
        const dirp = uploadsDir(rec);
        await fs.mkdir(dirp, { recursive: true, mode: 0o700 });
        await store.writeFileAtomic(path.join(dirp, meta.stored), cry.encryptFile(data, `${rec.id}:${meta.stored}`));
        rec.docs[k] = { ...meta, copied_from: source.id, copied_at: new Date().toISOString() };
        copied.push(k);
      }
      if (!copied.length) throw new HttpError(409, 'nothing_to_import', 'No hi ha documents vigents de l\'any anterior per a aquest infant.');
      return copied;
    });
  }

  // ---------- documents ----------
  async function uploadDoc(id, key, buf, originalName, actor, expiresAt) {
    const spec = DOCS[key];
    if (!spec) throw notFound();
    if (!buf.length) throw new HttpError(400, 'empty', 'El fitxer és buit');
    const kind = sniffFile(buf);
    if (!kind) throw new HttpError(415, 'bad_type', 'Només s\'accepten fitxers PDF, JPG o PNG');
    const res = await mutate(id, actor, async (rec) => {
      let expires_at;
      if (spec.expires) {
        expires_at = isoDate(expiresAt);
        if (!expires_at || expires_at < EXPIRY_MIN || expires_at > EXPIRY_MAX)
          throw new HttpError(400, 'bad_expiry', 'Cal indicar la data de caducitat del document');
      }
      const dirp = uploadsDir(rec);
      await fs.mkdir(dirp, { recursive: true, mode: 0o700 });
      let base = spec.base;
      let n;
      if (spec.multiple) {
        const arr = rec.docs[key] ?? [];
        if (arr.length >= 20) throw new HttpError(409, 'too_many', 'Massa justificants pujats');
        n = Math.max(0, ...arr.map((m) => m.n ?? 0)) + 1;
        base = `${spec.base}_${n}`;
      }
      const stored = `${base}.${kind.ext}`;
      await store.writeFileAtomic(path.join(dirp, stored), cry.encryptFile(buf, `${rec.id}:${stored}`));
      const meta = {
        id: crypto.randomUUID(), stored, original_name: cleanName(originalName), mime: kind.mime, size: buf.length,
        uploaded_at: new Date().toISOString(), uploaded_by: actor.id, status: 'pujat', ...(expires_at ? { expires_at } : {}),
      };
      let old = null;
      if (spec.multiple) (rec.docs[key] ??= []).push({ ...meta, n });
      else {
        old = rec.docs[key];
        rec.docs[key] = meta;
      }
      if (old && old.stored !== stored) await fs.rm(path.join(dirp, old.stored), { force: true });
      const { stored: _s, n: _n, ...pub } = { ...meta, n };
      return { ...pub, expired: isExpired(pub) };
    });
    if (key === 'monoparental') await syncFamilyMono(id, actor);
    return res;
  }

  function findMeta(rec, key, fileId) {
    const spec = DOCS[key];
    if (!spec) return null;
    if (spec.multiple) return (rec.docs[key] ?? []).find((m) => m.id === fileId) ?? null;
    return rec.docs[key]?.id === fileId ? rec.docs[key] : null;
  }

  async function readDoc(id, key, fileId, actor) {
    const { rec } = await get(id, actor);
    const meta = findMeta(rec, key, fileId);
    if (!meta) throw notFound();
    const blob = await fs.readFile(path.join(uploadsDir(rec), meta.stored));
    const data = cry.decryptFile(blob, `${rec.id}:${meta.stored}`);
    return { rec, meta, data };
  }

  async function deleteDoc(id, key, fileId, actor) {
    const res = await mutate(id, actor, async (rec) => {
      const meta = findMeta(rec, key, fileId);
      if (!meta) throw notFound();
      await fs.rm(path.join(uploadsDir(rec), meta.stored), { force: true });
      if (DOCS[key].multiple) rec.docs[key] = rec.docs[key].filter((m) => m.id !== fileId);
      else delete rec.docs[key];
      return { ok: true };
    });
    if (key === 'monoparental') await syncFamilyMono(id, actor);
    return res;
  }

  async function validateDoc(id, key, fileId, status, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot validar documents');
    if (!['validat', 'pujat'].includes(status)) throw new HttpError(400, 'bad_status', 'Estat no vàlid');
    const res = await mutate(id, actor, async (rec) => {
      const meta = findMeta(rec, key, fileId);
      if (!meta) throw notFound();
      if (status === 'validat' && isExpired(meta))
        throw new HttpError(409, 'expired', 'No es pot validar un document caducat. Cal que la família en pugi un de vigent.');
      meta.status = status;
      meta.validated_by = status === 'validat' ? actor.id : undefined;
      meta.validated_at = status === 'validat' ? new Date().toISOString() : undefined;
      return { ok: true, status };
    });
    if (key === 'monoparental') await syncFamilyMono(id, actor);
    return res;
  }

  async function setExpiry(id, key, fileId, date, actor) {
    if (!DOCS[key]?.expires) throw notFound();
    const d = isoDate(date);
    if (!d || d < EXPIRY_MIN || d > EXPIRY_MAX) throw new HttpError(400, 'bad_expiry', 'Data de caducitat no vàlida');
    const res = await mutate(id, actor, async (rec) => {
      const meta = findMeta(rec, key, fileId);
      if (!meta) throw notFound();
      meta.expires_at = d;
      // si la família canvia la data d'un document ja validat, l'admin l'ha de tornar a validar
      if (actor.role !== 'admin' && meta.status === 'validat') {
        meta.status = 'pujat';
        delete meta.validated_by;
        delete meta.validated_at;
      }
      return { expires_at: d, expired: isExpired(meta), status: meta.status };
    });
    if (key === 'monoparental') await syncFamilyMono(id, actor);
    return res;
  }

  // ---------- codis de descompte i subvencions ----------
  const hasAccepted = (rec) => (rec.contract?.quotes ?? []).some((q) => q.status === 'acceptat');
  const lockedCheck = (rec) => {
    if (hasAccepted(rec)) throw new HttpError(409, 'locked_quote', "Hi ha un pressupost acceptat. Cal anul·lar-lo abans de canviar el preu.");
  };
  /** Qualsevol canvi de preu deixa els pressupostos oberts sense validesa: se'n genera un de nou. */
  const closeOpenQuotes = (rec) => {
    for (const q of rec.contract?.quotes ?? []) if (q.status === 'emes') q.status = 'substituit';
  };

  const CODE_PCTS = [10, 15, 20, 25, 50];
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const randomCode = () => {
    const bytes = crypto.randomBytes(8);
    const s = [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  };

  async function listCodes() {
    const { codis } = await store.readJSON(store.files.codes, { codis: [] });
    return { codis: [...codis].sort((a, b) => b.created_at.localeCompare(a.created_at)) };
  }

  async function createCode(pct, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot generar codis');
    const p = Number(pct);
    if (!CODE_PCTS.includes(p)) throw new HttpError(400, 'bad_pct', 'Percentatge no vàlid');
    return store.update(store.files.codes, { codis: [] }, (cur) => {
      let codi;
      do { codi = randomCode(); } while (cur.codis.some((x) => x.codi === codi));
      const nou = { codi, pct: p, actiu: true, created_at: new Date().toISOString(), created_by: actor.id };
      cur.codis.push(nou);
      return nou;
    });
  }

  async function setCodeActive(codi, actiu, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot modificar codis');
    return store.update(store.files.codes, { codis: [] }, (cur) => {
      const c = cur.codis.find((x) => x.codi === String(codi).toUpperCase());
      if (!c) throw notFound();
      c.actiu = !!actiu;
      return c;
    });
  }

  /** La família aplica un codi a la inscripció. El codi es pot usar tantes vegades com calgui. */
  async function applyCode(id, codi, actor) {
    const cod = String(codi ?? '').trim().toUpperCase();
    const { codis } = await store.readJSON(store.files.codes, { codis: [] });
    const c = codis.find((x) => x.codi === cod);
    if (!c || !c.actiu) throw new HttpError(400, 'bad_code', 'El codi no és vàlid o ja no està actiu');
    return mutate(id, actor, async (rec, dec) => {
      lockedCheck(rec);
      rec.codi = { codi: c.codi, pct: c.pct, aplicat_at: new Date().toISOString(), aplicat_per: actor.id };
      closeOpenQuotes(rec);
      return { rec, dec };
    }).then(({ rec, dec }) => ({ inscription: toApi(rec, dec, actor) }));
  }

  /** L'administració treu el codi d'una inscripció (per mal ús o error). */
  async function removeCode(id, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot treure codis');
    return mutate(id, actor, async (rec, dec) => {
      lockedCheck(rec);
      delete rec.codi;
      closeOpenQuotes(rec);
      return { rec, dec };
    }).then(({ rec, dec }) => ({ inscription: toApi(rec, dec, actor) }));
  }

  /** Subvenció: 0 la treu; 75 o 100 (percentatges de subsidy-rules). Només l'admin, abans d'acceptar pressupost. */
  async function setSubvencio(id, pct, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot assignar subvencions');
    const p = Number(pct ?? 0);
    if (p !== 0 && !SUBVENCIO.percentatges.includes(p)) throw new HttpError(400, 'bad_pct', 'Percentatge de subvenció no vàlid');
    return mutate(id, actor, async (rec, dec) => {
      lockedCheck(rec);
      if (p === 0) delete rec.subvencio;
      else rec.subvencio = { pct: p, aplicat_at: new Date().toISOString(), aplicat_per: actor.id };
      closeOpenQuotes(rec);
      return { rec, dec };
    }).then(({ rec, dec }) => ({ inscription: toApi(rec, dec, actor) }));
  }

  // ---------- places per setmana i tipus de casal ----------
  const weeksOfCal = (cal) => new Set([...(cal?.setmanes_mati ?? []), ...(cal?.setmanes_tarda ?? [])]);
  const bucketsOf = (cal) => {
    const out = new Set();
    for (const w of cal?.setmanes_mati ?? []) out.add(`${w}|${cal.tipus_per_setmana?.[w] || cal.tipus_casal || ''}`);
    for (const w of cal?.setmanes_tarda ?? []) out.add(`${w}|${TARDA}`);
    return [...out];
  };

  async function placesConfig() {
    const { places } = await store.readJSON(store.files.places, { places: {} });
    return places ?? {};
  }

  /** Places ocupades per clau (setmana|tipus): infants amb inscripció enviada de la temporada. */
  async function occupancy() {
    await ensureIndex();
    const occ = {};
    for (const e of index.values()) {
      const s = e.summary;
      if (s.status !== 'submitted' || s.temporada !== catalog.year) continue;
      for (const k of s.buckets ?? []) occ[k] = (occ[k] ?? 0) + 1;
    }
    return occ;
  }

  /** Tipus disponibles: els casals actius més la tarda (que no té tipus). */
  const tipusPlaces = () => [...catalog.casal_types, TARDA];

  async function placesInfo() {
    const [cap, occ] = await Promise.all([placesConfig(), occupancy()]);
    const tipus = tipusPlaces();
    return {
      tipus,
      weeks: catalog.weeks.map((w) => ({
        id: w.id,
        label: w.label,
        buckets: tipus.map((t) => {
          const key = `${w.id}|${t}`;
          return { key, tipus: t, max: cap[key] ?? null, ocupades: occ[key] ?? 0 };
        }),
      })),
    };
  }

  async function setPlaces(map, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot canviar les places');
    const clean = {};
    for (const w of catalog.weeks) {
      for (const t of tipusPlaces()) {
        const key = `${w.id}|${t}`;
        const v = map?.[key];
        if (v === null || v === undefined || v === '') continue;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 9999) throw new HttpError(400, 'bad_places', `Places no vàlides per a ${w.label} (${t})`);
        clean[key] = n;
      }
    }
    await store.update(store.files.places, { places: {} }, (cur) => { cur.places = clean; });
    return placesInfo();
  }

  // ---------- baixes per dies ----------
  const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
  const weekOf = (date) => catalog.weeks.find((w) => w.start <= date && date <= w.end);
  const isWeekday = (date) => { const d = new Date(date + 'T12:00:00Z').getUTCDay(); return d >= 1 && d <= 5; };
  /** Setmanes en què l'infant fa casal (matí o tarda). */
  const casalWeeks = (rec) => new Set([...(rec.calendar?.setmanes_mati ?? []), ...(rec.calendar?.setmanes_tarda ?? [])]);

  /** Cost d'un dia: part proporcional del casal (preu total entre setmanes x 5) i el dinar d'aquell dia. */
  function dayCost(rec, date, week) {
    const full = computeEconomy({ ...rec, baixes: [] }, catalog, today(), rankOf(rec.id)).preu_casal;
    const c = rec.calendar ?? {};
    // dies de casal efectius: cada setmana té els seus dies d'assistència (5 per defecte)
    const diesCasal = [...casalWeeks(rec)].reduce((s, w) => s + (c.dies_setmana?.[w]?.length ?? 5), 0);
    const casal = diesCasal ? round2(full / diesCasal) : 0;
    const T = catalog.tariffs;
    let dinar = 0;
    if ((c.dinar_dies_concrets ?? []).includes(date)) dinar = T.lunch.per_day;
    else if ((c.dinar_setmanes_completes ?? []).includes(week.id)) dinar = round2(T.lunch.per_week / 5);
    return { casal, dinar: round2(dinar) };
  }

  function buildBaixes(rec, dates, tipus, motiu, actor) {
    const now = today();
    const out = [];
    const existents = new Set((rec.baixes ?? []).map((b) => b.date));
    for (const date of dates) {
      if (existents.has(date)) throw new HttpError(409, 'duplicate', `El dia ${date} ja està donat de baixa`);
      const week = weekOf(date);
      if (!week || !isWeekday(date) || !casalWeeks(rec).has(week.id))
        throw new HttpError(400, 'not_attended', `El dia ${date} no és un dia de casal d'aquest infant`);
      const diesSetmana = rec.calendar?.dies_setmana?.[week.id];
      const dia = DIES_SETMANA[(new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7];
      if (Array.isArray(diesSetmana) && !diesSetmana.includes(dia))
        throw new HttpError(400, 'not_attended', `El dia ${date} no hi assisteix segons la inscripció`);
      const { casal, dinar } = dayCost(rec, date, week);
      const pct = refundPct(date, tipus, now);
      const total = round2(casal + dinar);
      const refund = round2((total * pct) / 100);
      out.push({ date, week_id: week.id, tipus, pct, casal, dinar, refund, penalty: round2(total - refund), motiu, by: actor.id, created_at: new Date().toISOString() });
    }
    return out;
  }

  async function cancelDays(id, body, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot registrar baixes');
    const tipus = body?.tipus === 'medica' ? 'medica' : 'antelacio';
    const motiu = String(body?.motiu ?? '').trim().slice(0, 300);
    const dates = [...new Set((Array.isArray(body?.dates) ? body.dates : []).map((d) => isoDate(d)).filter(Boolean))];
    if (!dates.length) throw new HttpError(400, 'no_dates', 'Cal triar almenys un dia');
    if (body?.dry === true) {
      const { rec } = await get(id, actor);
      return { preview: buildBaixes(rec, dates, tipus, motiu, actor) };
    }
    return mutate(id, actor, async (rec, dec) => {
      const nous = buildBaixes(rec, dates, tipus, motiu, actor);
      rec.baixes = [...(rec.baixes ?? []), ...nous];
      return { added: nous, rec, dec };
    }).then(({ added, rec, dec }) => ({
      added,
      inscription: toApi(rec, dec, actor),
      mail: {
        to: rec.tutor.email, lang: rec.lang ?? 'ca', name: rec.tutor.tutor_nom,
        child: [rec.participant.infant_nom, rec.participant.infant_cognoms].filter(Boolean).join(' '),
      },
    }));
  }

  async function removeBaixa(id, date, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot modificar baixes');
    return mutate(id, actor, async (rec, dec) => {
      if (!(rec.baixes ?? []).some((b) => b.date === date)) throw notFound();
      rec.baixes = rec.baixes.filter((b) => b.date !== date);
      return { rec, dec };
    }).then(({ rec, dec }) => ({ inscription: toApi(rec, dec, actor) }));
  }

  // ---------- exportacions ----------
  async function collectFiles(rec, prefix) {
    const entries = [];
    for (const [key, spec] of Object.entries(DOCS)) {
      const metas = spec.multiple ? rec.docs[key] ?? [] : rec.docs[key] ? [rec.docs[key]] : [];
      for (const m of metas) {
        try {
          const blob = await fs.readFile(path.join(uploadsDir(rec), m.stored));
          entries.push({ name: `${prefix}documents/${m.stored}`, data: cry.decryptFile(blob, `${rec.id}:${m.stored}`) });
        } catch (e) {
          console.error(`[zip] no s'ha pogut llegir ${m.stored}:`, e.message);
        }
      }
    }
    return entries;
  }

  async function zipForInscription(id, actor) {
    const { rec, dec } = await get(id, actor);
    const folder = `${slug(rec.participant.infant_cognoms)}_${slug(rec.participant.infant_nom)}_${rec.id.slice(0, 8)}/`;
    const entries = [{ name: `${folder}dades.json`, data: Buffer.from(JSON.stringify(toApi(rec, dec, actor), null, 2)) }];
    entries.push(...(await collectFiles(rec, folder)));
    return { zip: buildZip(entries), filename: `${folder.slice(0, -1)}.zip`, rec };
  }

  async function exportUserData(user) {
    const entries = [];
    const { password_hash, ...account } = user;
    entries.push({ name: 'compte.json', data: Buffer.from(JSON.stringify({ ...account, te_contrasenya: !!password_hash }, null, 2)) });
    for (const f of await listFiles(user.id)) {
      const r = await loadFile(f);
      if (!r) continue;
      const prefix = `inscripcions/${slug(r.rec.participant.infant_nom)}_${r.rec.id.slice(0, 8)}/`;
      entries.push({ name: `${prefix}dades.json`, data: Buffer.from(JSON.stringify(toApi(r.rec, r.dec, user), null, 2)) });
      entries.push(...(await collectFiles(r.rec, prefix)));
    }
    return buildZip(entries);
  }

  /** Dret de supressió: elimina inscripcions i fitxers físics d'un usuari. */
  async function deleteUserData(userId) {
    let n = 0;
    for (const f of await listFiles(userId)) {
      await store.withLock(f, async () => {
        await fs.rm(f, { force: true });
      });
      dropEntry(path.basename(f, '.json').split(SEP).pop());
      n++;
    }
    await fs.rm(path.join(store.dirs.uploads, userId), { recursive: true, force: true });
    return n;
  }

  // ---------- exportacions (Excel) ----------
  // Ordre de les columnes: primer les dades de la inscripció tal com les demana l'organització;
  // al final, les dades internes d'administració.
  const yn = (v) => (v === true ? 'Sí' : v === false ? 'No' : '');
  const weekLabel = (id) => catalog.weeks.find((w) => w.id === id)?.label ?? id;
  const SEXE_TXT = { nen: 'Nen', nena: 'Nena', altre: 'Altre' };
  const AGE_BANDS = [['3 a 5 anys', 3, 5], ['6 a 9 anys', 6, 9], ['10 a 12 anys', 10, 12], ['13 a 15 anys', 13, 15], ['16 a 17 anys', 16, 17]];
  const bandOf = (edat) => {
    const b = AGE_BANDS.find(([, lo, hi]) => edat !== null && edat !== undefined && edat >= lo && edat <= hi);
    return b ? b[0] : 'Fora de franja';
  };
  const fullName = (rec) => [rec.participant.infant_nom, rec.participant.infant_cognoms].filter(Boolean).join(' ');
  /** Dies d'acollida d'una inscripció (les antigues amb "acollida Sí" tenen tots els dies). */
  const acollidaDies = (rec) => (Array.isArray(rec.logistics?.acollida_dies) ? rec.logistics.acollida_dies : rec.logistics?.servei_acollida === true ? ACOLLIDA_DIES : []);
  const diesTxt = (dies) => (!dies.length ? 'No' : dies.length === ACOLLIDA_DIES.length ? 'Tots els dies' : dies.join(', '));
  const amicsNoms = (rec) => (rec.participant.amics ?? []).map((a) => [a.nom, a.cognoms].filter(Boolean).join(' ')).filter(Boolean);
  const grupOAmics = (rec) => {
    const parts = [];
    if (rec.participant.ve_amb_grup === true) parts.push(`Grup: ${rec.participant.nom_grup || 'sí'}`);
    if (rec.participant.vens_amb_amics === true && amicsNoms(rec).length) parts.push(`Amics: ${amicsNoms(rec).join('; ')}`);
    return parts.join(' · ');
  };
  const adultsText = (rec) => (rec.logistics.adults_autoritzats ?? []).map((a) => [a.nom_complet, a.dni, a.relacio].filter(Boolean).join(', ')).join(' | ');

  function csvCell(v) {
    if (v === null || v === undefined) return '';
    let s;
    if (typeof v === 'number') s = String(v).replace('.', ',');
    else {
      s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita injecció de fórmules a Excel
    }
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function buildTable(items) {
    const types = catalog.casal_types_all ?? catalog.casal_types;
    const cols = [];
    const add = (header, fn) => cols.push([header, fn]);
    const pay = (n) => ({ dec }) => dec.pagaments.find((p) => p.numero_pagament === n);
    const docOk = (k) => ({ s }) => (s.doc_status[k] && s.doc_status[k] !== 'pendent' ? 'Sí' : 'No');

    // 1. dades de l'infant
    add('Nom', ({ rec }) => rec.participant.infant_nom);
    add('Cognoms', ({ rec }) => rec.participant.infant_cognoms);
    add('Data de naixement', ({ rec }) => rec.participant.data_naixement);
    add('Talla de samarreta del casal', ({ rec }) => rec.participant.talla_samarreta);
    add('DNI/NIE', ({ dec }) => dec.psens.dni_nie);
    add('Nº Cat Salut', ({ dec }) => dec.psens.num_cat_salut);
    add('Alguna malaltia a informar als monitors del casal', ({ dec }) => (dec.psens.te_malaltia === true ? dec.psens.malaltia_detall || 'Sí' : yn(dec.psens.te_malaltia)));
    add('Escola i curs', ({ rec }) => rec.participant.escola_i_curs);
    add('Vens amb amics? Quins?', ({ rec }) => (rec.participant.vens_amb_amics === true ? `Sí: ${amicsNoms(rec).join('; ')}` : yn(rec.participant.vens_amb_amics)));
    add('Vens amb un grup organitzat? Quin?', ({ rec }) => (rec.participant.ve_amb_grup === true ? `Sí: ${rec.participant.nom_grup}` : yn(rec.participant.ve_amb_grup)));
    add("L'infant té la cartilla de vacunació al dia?", ({ dec }) => yn(dec.psens.cartilla_vacunacio_dia));
    add("L'infant sap nedar?", ({ dec }) => yn(dec.psens.sap_nedar));
    add("L'infant és apte per a practicar esport?", ({ dec }) => yn(dec.psens.apte_esport));
    add("Dies d'acollida (de 8h a 9h, gratuït)", ({ rec }) => diesTxt(acollidaDies(rec)));
    add("L'infant pot marxar a casa sense cap adult responsable?", ({ rec }) => yn(rec.logistics.pot_marxar_sol));
    add('Adults que el recolliran (nom, DNI i relació, per ordre)', ({ rec }) => adultsText(rec));

    // 2. tipus de casal i setmanes
    for (const tp of types) add(tp, ({ s }) => (s.tipus.includes(tp) ? 'Sí' : ''));
    // les etiquetes de setmana són les de la temporada de cada inscripció; si hi ha més d'una temporada, el títol porta l'any
    const yearsIn = [...new Set(items.map((it) => it.rec.season_year ?? catalog.year))].sort();
    const multi = yearsIn.length > 1;
    const weekCols = (kind, pick) => yearsIn.forEach((y) => seasonCat.forYear(y).weeks.forEach((w) => add(`${kind}: ${multi ? `${y} · ` : ''}${w.label}`, ({ rec }) => ((rec.season_year ?? catalog.year) === y && pick(rec).includes(w.id) ? 'Sí' : ''))));
    weekCols('MATÍ', (r) => r.calendar.setmanes_mati);
    weekCols('TARDA', (r) => r.calendar.setmanes_tarda);
    weekCols('DINAR', (r) => r.calendar.dinar_setmanes_completes);
    add('Dinar: dies concrets', ({ rec }) => rec.calendar.dinar_dies_concrets.join(' | '));

    // 3. econòmiques i pagaments 1-3
    add('Suma Dinars', ({ eco }) => eco.suma_dinars);
    add('Suma Matins', ({ eco }) => eco.suma_matins);
    add('Suma Tardes', ({ eco }) => eco.suma_tardes);
    add('Preu Casal', ({ eco }) => eco.preu_casal);
    add('DTE %', ({ eco }) => eco.dte_percentatge);
    add('Valor Total', ({ eco }) => eco.valor_total);
    add('Dies de baixa', ({ eco }) => eco.baixes?.dies ?? 0);
    add('Penalització baixes', ({ eco }) => eco.baixes?.penalitzacio ?? 0);
    add('Retornable', ({ eco }) => eco.retornable ?? 0);
    const pagament = (n) => {
      add(`${n}º Pagament`, ({ dec }) => pay(n)({ dec })?.import ?? '');
      add('Data Pagament', ({ dec }) => pay(n)({ dec })?.data_pagament ?? '');
      add('Métode Pagament', ({ dec }) => pay(n)({ dec })?.metode_pagament ?? '');
      add('Pendent de Pagament', ({ dec, eco }) => {
        if (!pay(n)({ dec })) return '';
        const cobrat = dec.pagaments.filter((p) => p.numero_pagament <= n).reduce((s, p) => s + (p.import || 0), 0);
        return round2(eco.valor_total + (eco.baixes?.penalitzacio ?? 0) - cobrat);
      });
      add('OBSERVACIONS', ({ dec }) => pay(n)({ dec })?.observacions ?? '');
    };
    for (let n = 1; n <= Math.min(3, catalog.max_payments); n++) pagament(n);

    // 4. documentació i consentiments
    add('Adjunta la fitxa de salut en cas de malaltia', docOk('fitxa_salut'));
    add("Adjunto document d'identitat de l'infant (DNI/NIE/Passaport/Llibre de família)", docOk('identitat_infant'));
    add('Adjunto document del carnet de Cat Salut', docOk('cat_salut'));
    add("Adjunta la fitxa d'autorització cumplimentada i firmada", docOk('autoritzacio'));
    add('Ets família monoparental?', ({ rec }) => yn(rec.es_familia_monoparental));
    add('Adjunta el document acreditatiu de família monoparental', docOk('monoparental'));
    add('Accepta la Política de Privacitat', ({ rec }) => yn(rec.consents.accepta_privacitat?.value));
    add('Adjunta el justificant de pagament', docOk('justificants_pagament'));

    // 5. famílies
    add('Data inscripció', ({ rec }) => rec.created_at);
    add('Nom (tutor/a)', ({ rec }) => rec.tutor.tutor_nom);
    add('Cognoms (tutor/a)', ({ rec }) => rec.tutor.tutor_cognoms);
    add('Telèfon de contacte 1', ({ rec }) => rec.tutor.telefon_1);
    add('Telèfon de contacte 2', ({ rec }) => rec.tutor.telefon_2);
    add('Correu electrònic', ({ rec }) => rec.tutor.email);
    add("Accepto subscriure'm a notícies dels Casals i ofertes de RocRoi", ({ rec }) => yn(rec.consents.accepta_newsletter?.value));
    add('Província', ({ rec }) => rec.tutor.adreca_provincia);
    add('Codi Postal', ({ rec }) => rec.tutor.adreca_codi_postal);
    add('Carrer', ({ rec }) => rec.tutor.adreca_carrer);
    add('Ciutat', ({ rec }) => rec.tutor.adreca_ciutat);
    add('Línia 2', ({ rec }) => rec.tutor.adreca_linia_2);
    add('Com ens has conegut?', ({ rec }) => rec.tutor.com_ens_has_conegut);
    add('Control samarretes entregades', ({ rec }) => yn(!!rec.admin.control_samarretes_entregades));
    add('Segona samarreta (4 o més setmanes)', ({ s }) => yn(!!s.segona_samarreta));
    add('Factura sol·licitada', ({ s }) => yn(!!s.factura_solicitada));

    // 6. pagaments 4 en endavant
    for (let n = 4; n <= catalog.max_payments; n++) pagament(n);

    // 7. dades internes d'administració
    add('ID inscripció', ({ rec }) => rec.id);
    add('Estat', ({ rec }) => rec.status);
    add('Any casal', ({ rec }) => rec.season_year);
    add('Tarifa', ({ eco }) => eco.tarifa_label);
    add('Estat pagament', ({ s }) => s.pagament_estat);
    add('Estat contractació', ({ s }) => s.contract_status);
    add('Número pressupost', ({ s }) => s.num_pressupost);
    add('Número factura', ({ s }) => s.num_rebut);
    add('Documents caducats', ({ s }) => s.docs_caducats.join(' | '));
    add('Caducitat document identitat', ({ rec }) => rec.docs.identitat_infant?.expires_at);
    add('Caducitat carnet Cat Salut', ({ rec }) => rec.docs.cat_salut?.expires_at);

    const header = cols.map(([h]) => h);
    const rows = items.map((it) => {
      const ctx = { ...it, eco: economy(it.rec, it.dec) };
      return cols.map(([, fn]) => fn(ctx));
    });
    return { header, rows };
  }

  function buildCsv(items) {
    const { header, rows } = buildTable(items);
    const lines = [header.join(';'), ...rows.map((r) => r.map((v) => csvCell(v)).join(';'))];
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  /** Inscripcions que compleixen els filtres, amb les dades completes (una lectura per a tots els exports). */
  async function exportItems(filters) {
    const wanted = new Set((await listAll(filters)).map((r) => r.id));
    const items = [];
    for (const f of await listFiles()) {
      const r = await loadFile(f);
      if (r && wanted.has(r.rec.id)) items.push({ ...r, s: summary(r.rec, r.dec) });
    }
    items.sort((a, b) => (a.rec.participant.infant_cognoms + a.rec.participant.infant_nom).localeCompare(b.rec.participant.infant_cognoms + b.rec.participant.infant_nom, 'ca'));
    return items;
  }

  async function csvExport(filters) {
    return buildCsv(await exportItems(filters));
  }

  /** Excel de les inscripcions seleccionades (mateixes columnes que el CSV). */
  async function selectionXlsx(ids) {
    const wanted = new Set(ids);
    const items = [];
    for (const f of await listFiles()) {
      const r = await loadFile(f);
      if (r && wanted.has(r.rec.id)) items.push({ ...r, s: summary(r.rec, r.dec) });
    }
    const { header, rows } = buildTable(items);
    return buildXlsx([{
      name: 'Seleccio',
      rows: [[`Inscripcions seleccionades (${items.length})`], header, ...rows],
      titleRows: [0],
      headerRow: 1,
    }]);
  }

  /**
   * Llibre setmanal (Excel): General, Acollida, un full per grup (matí i tarda) amb el nom del monitor,
   * Per edats, Menjador i Recompte. Els grups es trien per setmana a la llista; els monitors, a la configuració.
   */
  async function weeklyExport(filters, monitors = {}, format = 'xlsx') {
    const week = filters.week;
    if (!week) throw new HttpError(400, 'week_required', 'Cal seleccionar una setmana per exportar-la');
    if (!filters.temporada) filters = { ...filters, temporada: String(catalog.year) };
    const items = await exportItems(filters);
    const wl = seasonCat.forYear(filters.temporada).weeks.find((w) => w.id === week)?.label ?? week;
    const DAYS = ['DLL', 'DM', 'DX', 'DJ', 'DV'];
    const wkInfo = catalog.weeks.find((w) => w.id === week);
    // dia de baixa: la columna del dia mostra BAIXA en lloc de Sí
    const baixa = (it, i) => !!wkInfo && (it.rec.baixes ?? []).some((b) => b.date === addDays(wkInfo.start, i));
    const diaTxt = (it, i, on) => (baixa(it, i) ? 'BAIXA' : on ? 'Sí' : '');
    const mati = (it) => it.rec.calendar.setmanes_mati.includes(week);
    const tarda = (it) => it.rec.calendar.setmanes_tarda.includes(week);
    const dinar = (it) => it.rec.calendar.dinar_setmanes_completes.includes(week);
    const acollida = (it) => mati(it) && acollidaDies(it.rec).length > 0;
    const acollidaTxt = (it) => (acollida(it) ? diesTxt(acollidaDies(it.rec)) : 'No');
    const gMati = (it) => (it.rec.admin?.grups?.[week]?.mati ?? '').trim();
    const gTarda = (it) => (it.rec.admin?.grups?.[week]?.tarda ?? '').trim();
    const casal = (it) => it.rec.calendar.tipus_per_setmana?.[week] || it.rec.calendar.tipus_casal || it.s.tipus.join(' | ');
    const hl = (it) => it.rec.participant.ve_amb_grup === true || it.rec.participant.vens_amb_amics === true;
    const obs = (it) => (it.dec.psens.te_malaltia === true ? it.dec.psens.malaltia_detall || 'Malaltia (veure fitxa)' : '');
    const byName = (a, b) => (a.rec.participant.infant_cognoms + a.rec.participant.infant_nom).localeCompare(b.rec.participant.infant_cognoms + b.rec.participant.infant_nom, 'ca');
    const sex = (it) => SEXE_TXT[it.rec.participant.sexe] ?? '';
    const tutorCols = (it) => [it.rec.tutor.tutor_nom, it.rec.tutor.tutor_cognoms, it.rec.tutor.telefon_1, it.rec.tutor.telefon_2, it.rec.tutor.email];
    const sheetOf = (name, title, header, rows, hlRows, widths) => ({
      name,
      rows: [[title], ...(header ? [header] : []), ...rows].map((r) => r),
      titleRows: [0],
      headerRow: header ? 1 : null,
      hlRows: new Set([...hlRows].map((i) => i + (header ? 2 : 1))),
      widths,
    });
    const sheets = [];

    // GENERAL
    const gen = [...items].sort((a, b) => (gMati(a) || '~').localeCompare(gMati(b) || '~', 'ca') || byName(a, b));
    const genRows = gen.map((it) => [
      it.rec.participant.infant_nom, it.rec.participant.infant_cognoms, it.rec.participant.data_naixement, it.s.edat, casal(it),
      gMati(it), gTarda(it), bandOf(it.s.edat), sex(it), acollidaTxt(it), ...DAYS.map((_, i) => diaTxt(it, i, mati(it) || tarda(it))), yn(dinar(it)), yn(tarda(it)),
      yn(it.dec.psens.sap_nedar), yn(it.rec.logistics.pot_marxar_sol), adultsText(it.rec), grupOAmics(it.rec), obs(it), ...tutorCols(it),
    ]);
    sheets.push(sheetOf('GENERAL', `Setmana: ${wl} · Tots els participants (${items.length})`,
      ['Nom', 'Cognoms', 'Data naixement', 'Edat', 'Casal origen', 'Grup matí', 'Grup tarda', "Franja d'edat", 'Sexe', 'Acollida', ...DAYS,
        'Menjador', 'Tarda', 'Sap nedar?', 'Pot sortir sol?', 'Responsable / recollida', 'Vens amb grup o amics', 'Observacions',
        'Nom tutor', 'Cognoms tutor', 'Telèfon 1', 'Telèfon 2', 'Correu electrònic'],
      genRows, gen.map((it, i) => (hl(it) ? i : -1)).filter((i) => i >= 0), [14, 20, 13, 7, 14, 11, 11, 13, 9, 10, 6, 6, 6, 6, 6, 10, 9, 10, 11, 40, 40, 30, 16, 18, 16, 16, 28]));

    // ACOLLIDA
    const acol = items.filter(acollida).sort(byName);
    sheets.push(sheetOf('ACOLLIDA', `Acollida · ${wl}`,
      ['Nom', 'Cognoms', 'Data naixement', 'Grup matí', ...DAYS, 'Responsable / recollida', 'Observacions', 'Nom tutor', 'Telèfon 1', 'Telèfon 2'],
      acol.map((it) => [it.rec.participant.infant_nom, it.rec.participant.infant_cognoms, it.rec.participant.data_naixement, gMati(it),
        ...DAYS.map((d) => (acollidaDies(it.rec).includes(d) ? 'Sí' : '')), adultsText(it.rec), obs(it), it.rec.tutor.tutor_nom, it.rec.tutor.telefon_1, it.rec.tutor.telefon_2]),
      acol.map((it, i) => (hl(it) ? i : -1)).filter((i) => i >= 0), [14, 20, 13, 11, 6, 6, 6, 6, 6, 40, 30, 16, 16, 16]));

    // Un full per grup (matí o tarda)
    const codes = [...new Set([...items.map(gMati), ...items.map(gTarda)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ca', { numeric: true }));
    for (const code of codes) {
      const members = items.filter((it) => (gMati(it) === code && mati(it)) || (gTarda(it) === code && tarda(it))).sort(byName);
      const monitor = monitors[code] ?? '';
      sheets.push(sheetOf(code, `Grup ${code} · Monitor: ${monitor || '(sense assignar)'} · ${wl}`,
        ['Nom', 'Cognoms', 'Data naixement', 'Edat', 'Casal origen', 'Acollida', ...DAYS, 'Menjador', 'Tarda', 'Sap nedar?', 'Pot sortir sol?',
          'Responsable / recollida', 'Vens amb grup o amics', 'Observacions', 'Telèfon 1', 'Telèfon 2'],
        members.map((it) => [it.rec.participant.infant_nom, it.rec.participant.infant_cognoms, it.rec.participant.data_naixement, it.s.edat,
          casal(it), acollidaTxt(it), ...DAYS.map((_, i) => diaTxt(it, i, (gMati(it) === code && mati(it)) || (gTarda(it) === code && tarda(it)))),
          yn(dinar(it)), yn(tarda(it)), yn(it.dec.psens.sap_nedar), yn(it.rec.logistics.pot_marxar_sol), adultsText(it.rec), grupOAmics(it.rec),
          obs(it), it.rec.tutor.telefon_1, it.rec.tutor.telefon_2]),
        members.map((it, i) => (hl(it) ? i : -1)).filter((i) => i >= 0), [14, 20, 13, 7, 14, 10, 6, 6, 6, 6, 6, 10, 9, 40, 40, 30, 16, 16]));
    }
    const sinGrup = items.filter((it) => mati(it) && !gMati(it)).sort(byName);
    if (sinGrup.length) {
      sheets.push(sheetOf('SENSE GRUP', `Sense grup de matí assignat · ${wl}`,
        ['Nom', 'Cognoms', 'Data naixement', 'Edat', 'Casal origen', 'Vens amb grup o amics', 'Telèfon 1'],
        sinGrup.map((it) => [it.rec.participant.infant_nom, it.rec.participant.infant_cognoms, it.rec.participant.data_naixement, it.s.edat, casal(it), grupOAmics(it.rec), it.rec.tutor.telefon_1]),
        [], [14, 20, 13, 7, 14, 40, 16]));
    }

    // PER EDATS
    const perEdats = items.slice().sort((a, b) => {
      const ia = AGE_BANDS.findIndex(([l]) => l === bandOf(a.s.edat));
      const ib = AGE_BANDS.findIndex(([l]) => l === bandOf(b.s.edat));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (a.s.edat ?? 99) - (b.s.edat ?? 99) || byName(a, b);
    });
    sheets.push(sheetOf('PER EDATS', `Participants per franja d'edat · ${wl}`,
      ["Franja d'edat", 'Nom', 'Cognoms', 'Edat', 'Sexe', 'Casal origen', 'Grup matí'],
      perEdats.map((it) => [bandOf(it.s.edat), it.rec.participant.infant_nom, it.rec.participant.infant_cognoms, it.s.edat, sex(it), casal(it), gMati(it)]),
      [], [18, 14, 20, 7, 9, 16, 12]));

    // MENJADOR
    const men = items.filter(dinar).sort((a, b) => (gMati(a) || '~').localeCompare(gMati(b) || '~', 'ca') || byName(a, b));
    sheets.push(sheetOf('MENJADOR', `Menjador · ${wl} (${men.length} ${men.length === 1 ? 'infant' : 'infants'} amb dinar de setmana completa)`,
      ['Nom', 'Cognoms', 'Grup matí', ...DAYS, 'Tarda', 'Responsable / recollida', 'Observacions (malalties i al·lèrgies)', 'Nom tutor', 'Telèfon 1'],
      men.map((it) => [it.rec.participant.infant_nom, it.rec.participant.infant_cognoms, gMati(it), ...DAYS.map((_, i) => (baixa(it, i) ? 'BAIXA' : 'Sí')), yn(tarda(it)),
        adultsText(it.rec), obs(it), it.rec.tutor.tutor_nom, it.rec.tutor.telefon_1]),
      men.map((it, i) => (obs(it) ? i : -1)).filter((i) => i >= 0), [14, 20, 11, 6, 6, 6, 6, 6, 9, 40, 40, 16, 16]));

    // RECOMPTE
    const count = (fn) => items.filter(fn).length;
    const rec = [['Setmana', wl], ['Participants', items.length], ['Nens', count((it) => it.rec.participant.sexe === 'nen')],
      ['Nenes', count((it) => it.rec.participant.sexe === 'nena')], ['Altre / sense indicar', count((it) => !['nen', 'nena'].includes(it.rec.participant.sexe))]];
    rec.push(['—', '—']);
    for (const [label] of AGE_BANDS) rec.push([`Franja ${label}`, count((it) => bandOf(it.s.edat) === label)]);
    rec.push(['Fora de franja', count((it) => bandOf(it.s.edat) === 'Fora de franja')]);
    rec.push(['—', '—']);
    rec.push(['Matí (participants)', count(mati)], ['Tarda (participants)', count(tarda)], ['Menjador (dinar setmana completa)', count(dinar)],
      ['Acollida de 8h a 9h', count(acollida)], ['Vens amb grup o amics', count(hl)]);
    rec.push(['—', '—']);
    for (const tp of catalog.casal_types_all ?? catalog.casal_types) rec.push([`Casal: ${tp}`, count((it) => it.s.tipus.includes(tp))]);
    rec.push(['—', '—']);
    for (const code of codes) {
      rec.push([`Grup matí ${code}${monitors[code] ? ` (${monitors[code]})` : ''}`, count((it) => gMati(it) === code && mati(it))]);
      rec.push([`Grup tarda ${code}${monitors[code] ? ` (${monitors[code]})` : ''}`, count((it) => gTarda(it) === code && tarda(it))]);
    }
    rec.push(['Sense grup de matí', count((it) => mati(it) && !gMati(it))]);
    sheets.push(sheetOf('RECOMPTE', `Recompte setmanal · ${wl}`, ['Concepte', 'Valor'], rec, [], [44, 14]));

    // Avisos d'amics que no han pogut anar al mateix grup (amb els codis assignats)
    const itemById = new Map(items.map((it) => [it.s.id, it]));
    const avisos = avisosAmics(items.map((it) => groupItem(it.s, week)), (it, torn) => (itemById.get(it.id)?.rec.admin?.grups?.[week]?.[torn] ?? '').trim());
    const avisosRows = items.filter((it) => avisos.has(it.s.id)).map((it) => [
      it.rec.participant.infant_nom, it.rec.participant.infant_cognoms, gMati(it) || '—', gTarda(it) || '—', (avisos.get(it.s.id) ?? []).join(' · '),
    ]);
    sheets.push(sheetOf('AVISOS', `Avisos de grup (amics que no són al mateix grup) · ${wl}`,
      ['Nom', 'Cognoms', 'Grup matí', 'Grup tarda', 'Avís'], avisosRows, [], [14, 20, 12, 12, 70]));
    return format === 'pdf' ? sheetsToPdf(sheets, { title: `Setmana ${wl} · Casal d'estiu RocRoi` }) : buildXlsx(sheets);
  }

  return {
    internals: { mutate, get, economy, docState, requiredDocs, docsComplete, toForm },
    create, get, patch, submit, removeInscription, listForUser, listAll, seasons, toApi, cancelDays, removeBaixa,
    selectionXlsx, listCodes, createCode, setCodeActive, applyCode, removeCode, setSubvencio, placesInfo, setPlaces, TARDA, proposeGroupsFor, applyGroups,
    warmIndex: ensureIndex, invalidateIndex, rankOf,
    uploadDoc, readDoc, deleteDoc, validateDoc, setExpiry, markNotified, setLang, previousDocs, importPreviousDocs,
    zipForInscription, exportUserData, deleteUserData, csvExport, weeklyExport,
  };
}
