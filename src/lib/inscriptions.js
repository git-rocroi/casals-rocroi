import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { HttpError, notFound, sniffFile } from './http.js';
import {
  DOCS, CONSENT_KEYS, SENSITIVE_PARTICIPANT, emptyForm, sanitizeForm, sanitizeAdmin, sanitizePayments, validateSubmit, isoDate, ageOn, EXPIRY_MIN, EXPIRY_MAX,
} from './schema.js';
import { computeEconomy, acceptedQuote, round2 } from './pricing.js';
import { contractStatus, newContract } from './contracts.js';
import { buildZip } from './zip.js';
import { todayISO } from './calendar.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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

export function createInscriptionService({ store, cry, catalog, config, settings, today = () => todayISO(config.timezone) }) {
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
      const fresh = new Map();
      for (const f of await listFiles()) {
        const r = await loadFile(f);
        if (r) fresh.set(r.rec.id, { file: f, summary: summary(r.rec, r.dec) });
      }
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
      setEntry(f, rec, dec);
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
    const e = computeEconomy(rec, catalog, today());
    const pagat = round2(dec.pagaments.reduce((s, p) => s + (p.import || 0), 0));
    return { ...e, imports_pagats: pagat, pendent_de_pagament: round2(e.valor_total - pagat) };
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
      tarifes_pendents: eco.tarifes_pendents,
      contract_status: contractStatus(rec, eco),
      num_pressupost: acceptedQuote(rec)?.number ?? rec.contract?.quotes?.filter((q) => q.status === 'emes').at(-1)?.number ?? '',
      num_rebut: rec.contract?.receipt?.number ?? '',
      pagament_estat: eco.valor_total > 0 && eco.pendent_de_pagament <= 0 ? 'pagat' : 'pendent',
      doc_status: st,
      docs_completa: docsComplete(rec, st),
      docs_caducats: Object.entries(st).filter(([, v]) => v === 'caducat').map(([k]) => k),
      samarreta_entregada: !!rec.admin.control_samarretes_entregades,
      created_at: rec.created_at,
      updated_at: rec.updated_at,
      submitted_at: rec.submitted_at,
    };
  }

  // ---------- operacions ----------
  async function create(user) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const form = emptyForm();
    // prefill: dades del tutor de l'última inscripció del mateix compte (germans)
    const prev = (await Promise.all((await listFiles(user.id)).map((f) => store.readJSON(f, null))))
      .filter(Boolean)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    form.tutor = { ...form.tutor, ...(prev?.tutor ?? {}) };
    form.tutor.email = user.email;
    if (!form.tutor.tutor_nom && user.name) form.tutor.tutor_nom = user.name;

    const rec = {
      id, user_id: user.id, status: 'draft', created_at: now, updated_at: now, submitted_at: null, season_year: catalog.year,
      tutor: form.tutor, consents: {}, participant: {}, logistics: {}, calendar: form.calendar,
      es_familia_monoparental: null, docs: {}, contract: newContract(),
      admin: { control_samarretes_entregades: false, talla_verificada: '', notes: '', dte_override: null, tier_override: '' },
    };
    const dec = emptyDec();
    applyForm(rec, dec, form);
    rec.tutor = form.tutor;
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
      dropEntry(rec.id);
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
    const rows = [...index.values()].map((e) => e.summary);
    const q = String(filters.q ?? '').trim().toLowerCase();
    const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const nq = norm(q);
    return rows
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
  const childKey = (p) => [p?.infant_nom, p?.infant_cognoms, p?.data_naixement].map((x) => String(x ?? '').trim().toLowerCase()).join('|');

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
    return mutate(id, actor, async (rec) => {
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
    return mutate(id, actor, async (rec) => {
      const meta = findMeta(rec, key, fileId);
      if (!meta) throw notFound();
      await fs.rm(path.join(uploadsDir(rec), meta.stored), { force: true });
      if (DOCS[key].multiple) rec.docs[key] = rec.docs[key].filter((m) => m.id !== fileId);
      else delete rec.docs[key];
      return { ok: true };
    });
  }

  async function validateDoc(id, key, fileId, status, actor) {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', 'Només l\'administració pot validar documents');
    if (!['validat', 'pujat'].includes(status)) throw new HttpError(400, 'bad_status', 'Estat no vàlid');
    return mutate(id, actor, async (rec) => {
      const meta = findMeta(rec, key, fileId);
      if (!meta) throw notFound();
      if (status === 'validat' && isExpired(meta))
        throw new HttpError(409, 'expired', 'No es pot validar un document caducat. Cal que la família en pugi un de vigent.');
      meta.status = status;
      meta.validated_by = status === 'validat' ? actor.id : undefined;
      meta.validated_at = status === 'validat' ? new Date().toISOString() : undefined;
      return { ok: true, status };
    });
  }

  async function setExpiry(id, key, fileId, date, actor) {
    if (!DOCS[key]?.expires) throw notFound();
    const d = isoDate(date);
    if (!d || d < EXPIRY_MIN || d > EXPIRY_MAX) throw new HttpError(400, 'bad_expiry', 'Data de caducitat no vàlida');
    return mutate(id, actor, async (rec) => {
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

  // ---------- CSV (compatible amb Excel espanyol: ; + coma decimal + BOM UTF-8) ----------
  const yn = (v) => (v === true ? 'Sí' : v === false ? 'No' : '');
  const weekLabel = (id) => catalog.weeks.find((w) => w.id === id)?.label ?? id;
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
  function buildCsv(items) {
    const cols = [
      ['id', ({ rec }) => rec.id],
      ['estat', ({ rec }) => rec.status],
      ['any_casal', ({ rec }) => rec.season_year],
      ['data_inscripcio', ({ rec }) => rec.created_at],
      ['tutor_nom', ({ rec }) => rec.tutor.tutor_nom],
      ['tutor_cognoms', ({ rec }) => rec.tutor.tutor_cognoms],
      ['telefon_1', ({ rec }) => rec.tutor.telefon_1],
      ['telefon_2', ({ rec }) => rec.tutor.telefon_2],
      ['email', ({ rec }) => rec.tutor.email],
      ['adreca', ({ rec }) => [rec.tutor.adreca_carrer, rec.tutor.adreca_linia_2].filter(Boolean).join(', ')],
      ['codi_postal', ({ rec }) => rec.tutor.adreca_codi_postal],
      ['ciutat', ({ rec }) => rec.tutor.adreca_ciutat],
      ['provincia', ({ rec }) => rec.tutor.adreca_provincia],
      ['com_ens_has_conegut', ({ rec }) => rec.tutor.com_ens_has_conegut],
      ['accepta_newsletter', ({ rec }) => yn(rec.consents.accepta_newsletter?.value)],
      ['infant_nom', ({ rec }) => rec.participant.infant_nom],
      ['infant_cognoms', ({ rec }) => rec.participant.infant_cognoms],
      ['data_naixement', ({ rec }) => rec.participant.data_naixement],
      ['edat', ({ s }) => s.edat],
      ['sexe', ({ rec }) => rec.participant.sexe],
      ['temporada', ({ rec }) => rec.season_year],
      ['dni_nie', ({ dec }) => dec.psens.dni_nie],
      ['num_cat_salut', ({ dec }) => dec.psens.num_cat_salut],
      ['escola_i_curs', ({ rec }) => rec.participant.escola_i_curs],
      ['talla_samarreta', ({ rec }) => rec.participant.talla_samarreta],
      ['talla_verificada', ({ rec }) => rec.admin.talla_verificada],
      ['samarreta_entregada', ({ rec }) => yn(!!rec.admin.control_samarretes_entregades)],
      ['te_malaltia', ({ dec }) => yn(dec.psens.te_malaltia)],
      ['sap_nedar', ({ dec }) => yn(dec.psens.sap_nedar)],
      ['apte_esport', ({ dec }) => yn(dec.psens.apte_esport)],
      ['ve_amb_grup', ({ rec }) => yn(rec.participant.ve_amb_grup)],
      ['nom_grup', ({ rec }) => rec.participant.nom_grup],
      ['servei_acollida', ({ rec }) => yn(rec.logistics.servei_acollida)],
      ['pot_marxar_sol', ({ rec }) => yn(rec.logistics.pot_marxar_sol)],
      ['tipus_casal', ({ s }) => s.tipus.join(' | ')],
      ['setmanes_mati', ({ rec }) => rec.calendar.setmanes_mati.map(weekLabel).join(' | ')],
      ['setmanes_tarda', ({ rec }) => rec.calendar.setmanes_tarda.map(weekLabel).join(' | ')],
      ['dinar_setmanes', ({ rec }) => rec.calendar.dinar_setmanes_completes.map(weekLabel).join(' | ')],
      ['dinar_dies_solts', ({ rec }) => rec.calendar.dinar_dies_concrets.join(' | ')],
      ['familia_monoparental', ({ rec }) => yn(rec.es_familia_monoparental)],
      ['suma_matins', ({ eco }) => eco.suma_matins],
      ['suma_tardes', ({ eco }) => eco.suma_tardes],
      ['preu_casal', ({ eco }) => eco.preu_casal],
      ['suma_dinars', ({ eco }) => eco.suma_dinars],
      ['descompte_tot_dia', ({ eco }) => eco.descompte_tot_dia],
      ['tarifa', ({ eco }) => eco.tarifa_label],
      ['dte_percentatge', ({ eco }) => eco.dte_percentatge],
      ['valor_total', ({ eco }) => eco.valor_total],
      ['total_pagat', ({ eco }) => eco.imports_pagats],
      ['pendent_de_pagament', ({ eco }) => eco.pendent_de_pagament],
      ['docs_completa', ({ s }) => yn(s.docs_completa)],
      ['estat_contractacio', ({ s }) => s.contract_status],
      ['num_pressupost', ({ s }) => s.num_pressupost],
      ['num_factura', ({ s }) => s.num_rebut],
      ['caducitat_identitat', ({ rec }) => rec.docs.identitat_infant?.expires_at],
      ['caducitat_cat_salut', ({ rec }) => rec.docs.cat_salut?.expires_at],
      ['docs_caducats', ({ s }) => s.docs_caducats.join(' | ')],
    ];
    for (let i = 1; i <= catalog.max_payments; i++) {
      const get = (field) => ({ dec }) => dec.pagaments.find((p) => p.numero_pagament === i)?.[field];
      cols.push([`pagament_${i}_import`, (x) => { const v = get('import')(x); return v === undefined ? '' : v; }]);
      cols.push([`pagament_${i}_data`, get('data_pagament')]);
      cols.push([`pagament_${i}_metode`, get('metode_pagament')]);
    }
    const lines = [cols.map(([h]) => h).join(';')];
    for (const it of items) {
      const ctx = { ...it, eco: economy(it.rec, it.dec) };
      lines.push(cols.map(([, fn]) => csvCell(fn(ctx))).join(';'));
    }
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  async function csvExport(filters) {
    const wanted = new Set((await listAll(filters)).map((r) => r.id));
    const items = [];
    for (const f of await listFiles()) {
      const r = await loadFile(f);
      if (r && wanted.has(r.rec.id)) items.push({ ...r, s: summary(r.rec, r.dec) });
    }
    items.sort((a, b) => (a.rec.participant.infant_cognoms + a.rec.participant.infant_nom).localeCompare(b.rec.participant.infant_cognoms + b.rec.participant.infant_nom, 'ca'));
    return buildCsv(items);
  }

  return {
    internals: { mutate, get, economy, docState, requiredDocs, docsComplete, toForm },
    create, get, patch, submit, removeInscription, listForUser, listAll, seasons, toApi,
    warmIndex: ensureIndex, invalidateIndex,
    uploadDoc, readDoc, deleteDoc, validateDoc, setExpiry, markNotified, setLang, previousDocs, importPreviousDocs,
    zipForInscription, exportUserData, deleteUserData, csvExport,
  };
}
