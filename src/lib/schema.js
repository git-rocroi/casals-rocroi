import { DIES_SETMANA } from './subsidy-rules.js';
/**
 * Esquema de l'inscripció: definició de camps, sanejament (whitelist + coerció de tipus)
 * i validació d'enviament. Cap valor arriba al disc sense passar per aquí.
 */

export const DOCS = {
  fitxa_salut: { base: 'fitxa_salut', label: 'Fitxa de salut (en cas de malaltia)' },
  identitat_infant: { base: 'dni_infant', label: "Document d'identitat de l'infant (DNI/NIE/Passaport/Llibre de família)", required: true, expires: true },
  cat_salut: { base: 'cat_salut', label: "Carnet de CatSalut de l'infant", required: true, expires: true },
  autoritzacio: { base: 'autoritzacio', label: "Fitxa d'autorització cumplimentada i signada", required: true },
  monoparental: { base: 'monoparental', label: 'Document acreditatiu família monoparental (descompte de família)', expires: true },
  justificants_pagament: { base: 'justificant_pagament', label: 'Justificants de pagament', multiple: true },
};

export const EXPIRY_MIN = '1950-01-01';
export const EXPIRY_MAX = '2100-12-31';

export const CONSENT_KEYS = ['accepta_privacitat', 'accepta_salut', 'accepta_newsletter'];
export const SENSITIVE_PARTICIPANT = [
  'dni_nie',
  'tutor_nif', // NIF del tutor per a la factura: es desa xifrat amb la resta de dades sensibles
  'num_cat_salut',
  'te_malaltia',
  'malaltia_detall',
  'cartilla_vacunacio_dia',
  'sap_nedar',
  'apte_esport',
];

// ---------- coercions ----------
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v).slice(0, max) : '');
const bool = (v) => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : null);
export const isoDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
  const d = new Date(v + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? '' : v;
};

const TUTOR_SPEC = [
  ['tutor_nom', 's', 100],
  ['tutor_cognoms', 's', 150],
  ['telefon_1', 's', 30],
  ['telefon_2', 's', 30],
  ['email', 's', 200],
  ['adreca_carrer', 's', 200],
  ['adreca_linia_2', 's', 200],
  ['adreca_ciutat', 's', 100],
  ['adreca_codi_postal', 's', 10],
  ['adreca_provincia', 's', 60],
  ['com_ens_has_conegut', 's', 200],
];
export const SEXES = ['nen', 'nena', 'altre'];
const participantSpec = (catalog) => [
  ['infant_nom', 's', 100],
  ['infant_cognoms', 's', 150],
  ['data_naixement', 'd'],
  ['sexe', 'enum', SEXES],
  ['talla_samarreta', 'enum', catalog.shirt_sizes],
  ['dni_nie', 's', 20],
  ['tutor_nif', 's', 20],
  ['num_cat_salut', 's', 30],
  ['escola_i_curs', 's', 150],
  ['te_malaltia', 'b'],
  ['malaltia_detall', 's', 2000],
  ['cartilla_vacunacio_dia', 'b'],
  ['sap_nedar', 'b'],
  ['apte_esport', 'b'],
  ['ve_amb_grup', 'b'],
  ['nom_grup', 's', 150],
  ['vens_amb_amics', 'b'],
];
/** Dies de la setmana amb servei d'acollida (8h a 9h, gratuït). */
export const ACOLLIDA_DIES = ['DLL', 'DM', 'DX', 'DJ', 'DV'];
const LOGISTICS_SPEC = [
  ['servei_acollida', 'b'],
  ['pot_marxar_sol', 'b'],
];

function applySection(spec, input, base) {
  const out = { ...base };
  if (!input || typeof input !== 'object') return out;
  for (const [k, t, x] of spec) {
    if (!(k in input)) continue;
    const v = input[k];
    if (t === 's') out[k] = str(v, x);
    else if (t === 'b') out[k] = bool(v);
    else if (t === 'd') out[k] = isoDate(v);
    else if (t === 'enum') out[k] = x.includes(v) ? v : '';
  }
  return out;
}

const normDoc = (v) => str(v, 20).toUpperCase().replace(/[\s-]/g, '');

export function validDniNie(raw) {
  const v = normDoc(raw);
  const L = 'TRWAGMYFPDXBNJZSQVHLCKE';
  let m = /^(\d{8})([A-Z])$/.exec(v);
  if (m) return L[Number(m[1]) % 23] === m[2];
  m = /^([XYZ])(\d{7})([A-Z])$/.exec(v);
  if (m) return L[Number(String('XYZ'.indexOf(m[1])) + m[2]) % 23] === m[3];
  return false;
}

export function ageOn(birthISO, refISO) {
  if (!birthISO) return null;
  const b = new Date(birthISO + 'T00:00:00Z');
  const r = new Date(refISO + 'T00:00:00Z');
  let age = r.getUTCFullYear() - b.getUTCFullYear();
  const md = (r.getUTCMonth() - b.getUTCMonth()) * 100 + (r.getUTCDate() - b.getUTCDate());
  if (md < 0) age--;
  return age;
}

export function weekOfDate(iso, catalog) {
  const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
  if (dow < 1 || dow > 5) return null;
  return catalog.weeks.find((w) => iso >= w.start && iso <= w.end) ?? null;
}

function sanitizeAdults(v) {
  if (!Array.isArray(v)) return [];
  const rows = [];
  for (const a of v.slice(0, 3)) {
    if (!a || typeof a !== 'object') continue;
    const row = { nom_complet: str(a.nom_complet, 150), dni: normDoc(a.dni), relacio: str(a.relacio, 60) };
    if (!row.nom_complet && !row.dni && !row.relacio) continue;
    rows.push(row);
  }
  return rows.map((r, i) => ({ ordre: i + 1, ...r }));
}

/** Llista d'amics que vénen al casal (sense límit fix; cada fila és un nom i cognoms). */
export function sanitizeAmics(v) {
  if (!Array.isArray(v)) return [];
  const rows = [];
  for (const a of v.slice(0, 30)) {
    if (!a || typeof a !== 'object') continue;
    const row = { nom: str(a.nom, 150), cognoms: str(a.cognoms, 150) };
    if (row.nom || row.cognoms) rows.push(row);
  }
  return rows;
}

function sanitizeCalendar(input, base, catalog) {
  const out = {
    tipus_casal: '',
    tipus_per_setmana: {},
    setmanes_mati: [],
    setmanes_tarda: [],
    requereix_dinar: null,
    dinar_setmanes_completes: [],
    dinar_dies_concrets: [],
    dies_setmana: {},
    extras: [],
    ...base,
  };
  const ids = catalog.weeks.map((w) => w.id);
  const weekList = (v) => ids.filter((id) => Array.isArray(v) && v.includes(id));
  if (input && typeof input === 'object') {
    if ('tipus_casal' in input) out.tipus_casal = (catalog.casal_types_all ?? catalog.casal_types).includes(input.tipus_casal) ? input.tipus_casal : '';
    if ('tipus_per_setmana' in input) {
      const o = {};
      const src = input.tipus_per_setmana && typeof input.tipus_per_setmana === 'object' ? input.tipus_per_setmana : {};
      for (const id of ids) if ((catalog.casal_types_all ?? catalog.casal_types).includes(src[id])) o[id] = src[id];
      out.tipus_per_setmana = o;
    }
    if ('setmanes_mati' in input) out.setmanes_mati = weekList(input.setmanes_mati);
    if ('setmanes_tarda' in input) out.setmanes_tarda = weekList(input.setmanes_tarda);
    if ('requereix_dinar' in input) out.requereix_dinar = bool(input.requereix_dinar);
    if ('dinar_setmanes_completes' in input) out.dinar_setmanes_completes = weekList(input.dinar_setmanes_completes);
    if ('extras' in input) {
      const valid = new Set((catalog.tariffs?.extras ?? []).filter((x) => x.active).map((x) => x.id));
      out.extras = [...new Set((Array.isArray(input.extras) ? input.extras : []).filter((x) => typeof x === 'string' && valid.has(x)))];
    }
    if ('dies_setmana' in input) {
      // només es guarda si no és la setmana completa (5 dies); [] és un error que es mostra en validar
      const src = input.dies_setmana && typeof input.dies_setmana === 'object' ? input.dies_setmana : {};
      const o = {};
      for (const id of ids) {
        if (!Array.isArray(src[id])) continue;
        const days = DIES_SETMANA.filter((d) => src[id].includes(d));
        if (days.length !== 5) o[id] = days;
      }
      out.dies_setmana = o;
    }
    if ('dinar_dies_concrets' in input) {
      const days = Array.isArray(input.dinar_dies_concrets) ? input.dinar_dies_concrets : [];
      out.dinar_dies_concrets = [...new Set(days.map(isoDate).filter(Boolean))];
    }
  }
  // normalització sempre aplicada
  if (out.requereix_dinar !== true) {
    out.dinar_setmanes_completes = [];
    out.dinar_dies_concrets = [];
    // les extres de dinar (menú halal…) només existeixen amb servei de dinar
    const dinarExtras = new Set((catalog.tariffs?.extras ?? []).filter((x) => x.unit === 'dinar_setmana' || x.unit === 'dinar_dia').map((x) => x.id));
    out.extras = out.extras.filter((id) => !dinarExtras.has(id));
  }
  const full = new Set(out.dinar_setmanes_completes);
  out.dinar_dies_concrets = out.dinar_dies_concrets
    .filter((d) => {
      const w = weekOfDate(d, catalog);
      return w && !full.has(w.id);
    })
    .sort();
  const mati = new Set(out.setmanes_mati);
  out.tipus_per_setmana = Object.fromEntries(Object.entries(out.tipus_per_setmana).filter(([w]) => mati.has(w)));
  out.dies_setmana = Object.fromEntries(Object.entries(out.dies_setmana).filter(([w]) => mati.has(w)));
  return out;
}

export function emptyForm() {
  return {
    tutor: Object.fromEntries(TUTOR_SPEC.map(([k]) => [k, ''])),
    participant: {
      infant_nom: '', infant_cognoms: '', data_naixement: '', sexe: '', talla_samarreta: '', dni_nie: '', tutor_nif: '', num_cat_salut: '',
      escola_i_curs: '', te_malaltia: null, malaltia_detall: '', cartilla_vacunacio_dia: null, sap_nedar: null,
      apte_esport: null, ve_amb_grup: null, nom_grup: '', vens_amb_amics: null, amics: [],
    },
    logistics: { servei_acollida: false, acollida_dies: [], pot_marxar_sol: null, adults_autoritzats: [] },
    calendar: sanitizeCalendar({}, {}, { weeks: [], casal_types: [] }),
    es_familia_monoparental: null,
    factura_solicitada: false,
  };
}

/** Aplica un cos parcial (PATCH) sobre el formulari actual i retorna el nou formulari sanejat. */
export function sanitizeForm(body, cur, catalog, { isAdmin, userEmail }) {
  const b = body && typeof body === 'object' ? body : {};
  const next = {
    tutor: applySection(TUTOR_SPEC, b.tutor, cur.tutor),
    participant: applySection(participantSpec(catalog), b.participant, cur.participant),
    logistics: applySection(LOGISTICS_SPEC, b.logistics, cur.logistics),
    calendar: sanitizeCalendar(b.calendar, cur.calendar, catalog),
    es_familia_monoparental: 'es_familia_monoparental' in b ? bool(b.es_familia_monoparental) : cur.es_familia_monoparental,
    factura_solicitada: 'factura_solicitada' in b ? bool(b.factura_solicitada) : cur.factura_solicitada === true,
  };
  next.logistics.adults_autoritzats =
    b.logistics && 'adults_autoritzats' in b.logistics ? sanitizeAdults(b.logistics.adults_autoritzats) : cur.logistics.adults_autoritzats ?? [];
  // dies d'acollida: un subconjunt de DLL..DV. Les inscripcions antigues amb "acollida Sí" tenen tots els dies.
  const diesCur = Array.isArray(cur.logistics?.acollida_dies) ? cur.logistics.acollida_dies : cur.logistics?.servei_acollida === true ? ACOLLIDA_DIES : [];
  const diesB = b.logistics && Array.isArray(b.logistics.acollida_dies) ? b.logistics.acollida_dies : null;
  next.logistics.acollida_dies = ACOLLIDA_DIES.filter((d) => (diesB ?? diesCur).includes(d));
  next.logistics.servei_acollida = next.logistics.acollida_dies.length > 0;
  if (!isAdmin) next.tutor.email = userEmail; // l'email està vinculat al compte
  if (next.participant.te_malaltia === false) next.participant.malaltia_detall = '';
  if (next.participant.ve_amb_grup === false) next.participant.nom_grup = '';
  next.participant.amics =
    next.participant.vens_amb_amics === true
      ? b.participant && 'amics' in b.participant ? sanitizeAmics(b.participant.amics) : cur.participant.amics ?? []
      : [];
  return next;
}

export function sanitizeAdmin(input, base, catalog) {
  const out = { ...base };
  if (!input || typeof input !== 'object') return out;
  if ('control_samarretes_entregades' in input) out.control_samarretes_entregades = bool(input.control_samarretes_entregades) === true;
  if ('talla_verificada' in input) out.talla_verificada = str(input.talla_verificada, 10);
  if ('grups' in input && input.grups && typeof input.grups === 'object') {
    // grup de matí i de tarda per setmana (codis lliures, p. ex. K02 o T01); només setmanes existents
    const grups = { ...(base.grups ?? {}) };
    for (const w of catalog?.weeks ?? []) {
      if (!(w.id in input.grups)) continue;
      const v = input.grups[w.id] ?? {};
      const mati = str(v.mati, 20), tarda = str(v.tarda, 20);
      if (mati || tarda) grups[w.id] = { mati, tarda }; else delete grups[w.id];
    }
    out.grups = grups;
  }
  if ('notes' in input) out.notes = str(input.notes, 4000);
  if ('tier_override' in input) out.tier_override = catalog?.tariffs?.tiers?.some((t) => t.id === input.tier_override) ? input.tier_override : '';
  if ('dte_override' in input) {
    const v = input.dte_override;
    if (v === null || v === '') out.dte_override = null;
    else {
      const n = Number(v);
      out.dte_override = Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : base.dte_override ?? null;
    }
  }
  return out;
}

export function sanitizePayments(input, catalog) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const p of input) {
    if (!p || typeof p !== 'object') continue;
    const n = Number(p.numero_pagament);
    const amount = Number(p.import);
    if (!Number.isInteger(n) || n < 1 || n > catalog.max_payments || seen.has(n)) continue;
    if (!Number.isFinite(amount) || amount < 0 || amount > 100000) continue;
    seen.add(n);
    out.push({
      numero_pagament: n,
      import: Math.round(amount * 100) / 100,
      data_pagament: isoDate(p.data_pagament),
      metode_pagament: catalog.payment_methods.includes(p.metode_pagament) ? p.metode_pagament : '',
      observacions: str(p.observacions, 500),
    });
  }
  return out.sort((a, b) => a.numero_pagament - b.numero_pagament);
}

/** Validació completa per a l'enviament. Retorna { 'seccio.camp': 'missatge' }. */
export function validateSubmit(form, catalog, consents, today = new Date().toISOString().slice(0, 10)) {
  const e = {};
  const need = (path, ok, msg = 'Camp obligatori') => {
    if (!ok) e[path] = msg;
  };
  const t = form.tutor;
  const p = form.participant;
  const l = form.logistics;
  const c = form.calendar;

  need('consents.accepta_privacitat', consents.accepta_privacitat === true, 'Cal acceptar la Política de Privacitat');
  need('consents.accepta_salut', consents.accepta_salut === true, 'Cal el consentiment per al tractament de dades de salut del menor');

  for (const k of ['tutor_nom', 'tutor_cognoms', 'telefon_1', 'adreca_carrer', 'adreca_ciutat', 'adreca_provincia']) need(`tutor.${k}`, !!t[k]);
  need('tutor.email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.email), 'Correu electrònic no vàlid');
  need('tutor.adreca_codi_postal', /^\d{5}$/.test(t.adreca_codi_postal), 'Codi postal de 5 xifres');

  for (const k of ['infant_nom', 'infant_cognoms', 'num_cat_salut', 'escola_i_curs']) need(`participant.${k}`, !!p[k]);
  need('participant.talla_samarreta', !!p.talla_samarreta);
  need('participant.sexe', !!p.sexe);
  for (const k of ['te_malaltia', 'cartilla_vacunacio_dia', 'sap_nedar', 'apte_esport'])
    need(`participant.${k}`, p[k] !== null, 'Cal respondre Sí o No');
  if (p.te_malaltia === true) need('participant.malaltia_detall', !!p.malaltia_detall, 'Indica la malaltia a informar als monitors');
  if (p.ve_amb_grup === true) need('participant.nom_grup', !!p.nom_grup, "Indica el nom del grup");
  if (p.vens_amb_amics === true) need('participant.amics', (p.amics ?? []).some((a) => a.nom), 'Afegeix almenys un amic (nom i cognoms)');

  // referència per calcular l'edat: inici de la primera setmana escollida (o avui)
  const chosen = [...c.setmanes_mati, ...c.setmanes_tarda, ...c.dinar_setmanes_completes];
  const firstStart = catalog.weeks.filter((w) => chosen.includes(w.id)).map((w) => w.start).sort()[0] ?? today;
  const age = ageOn(p.data_naixement, firstStart);
  if (!p.data_naixement) e['participant.data_naixement'] = 'Camp obligatori';
  else if (age === null || age < 2 || age > 25) e['participant.data_naixement'] = 'Data de naixement no vàlida';
  if (p.tutor_nif) need('participant.tutor_nif', /^[A-Za-z0-9][A-Za-z0-9 -]{4,18}[A-Za-z0-9]$/.test(p.tutor_nif), 'NIF/CIF no vàlid');
  if (p.dni_nie) need('participant.dni_nie', validDniNie(p.dni_nie), 'DNI/NIE no vàlid (revisa la lletra)');
  else if (age !== null && age >= catalog.min_age_dni_required) e['participant.dni_nie'] = `Obligatori a partir de ${catalog.min_age_dni_required} anys`;

  need('logistics.pot_marxar_sol', l.pot_marxar_sol !== null, 'Cal respondre Sí o No');
  if (l.pot_marxar_sol === false) {
    if (!l.adults_autoritzats.length) e['logistics.adults_autoritzats'] = 'Indica com a mínim un adult autoritzat';
    else if (l.adults_autoritzats.some((a) => !a.nom_complet || !a.dni || !a.relacio))
      e['logistics.adults_autoritzats'] = 'Cada adult necessita nom complet, DNI i relació';
  }

  need('es_familia_monoparental', form.es_familia_monoparental !== null, 'Cal respondre Sí o No');
  return e;
}

/** Validació de la selecció de setmanes/dinar (es fa en generar el pressupost, no en enviar les dades). */
export function validateCalendar(c) {
  const e = {};
  if (!c.setmanes_mati.length && !c.setmanes_tarda.length) e['calendar.setmanes_mati'] = 'Cal escollir almenys una setmana de matí o de tarda';
  if (c.setmanes_mati.length && c.setmanes_mati.some((w) => !(c.tipus_per_setmana[w] || c.tipus_casal))) e['calendar.tipus_casal'] = 'Cal escollir el tipus de casal';
  if (c.requereix_dinar === null) e['calendar.requereix_dinar'] = 'Cal respondre Sí o No';
  if (c.setmanes_mati.some((w) => Array.isArray(c.dies_setmana?.[w]) && c.dies_setmana[w].length === 0))
    e['calendar.dies_setmana'] = 'Cal escollir almenys un dia a cada setmana de matí (o treu la setmana)';
  if (c.requereix_dinar === true && !c.dinar_setmanes_completes.length && !c.dinar_dies_concrets.length)
    e['calendar.dinar_setmanes_completes'] = 'Escull setmanes o dies de dinar';
  return e;
}
