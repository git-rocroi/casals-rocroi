import path from 'node:path';
import { HttpError } from './http.js';

export const DEFAULT_ORG = {
  name: 'RocRoi Vilanova',
  legal_name: '',
  nif: '',
  address: '',
  city: '',
  phone: '',
  email: '',
  iban: '',
  bizum: '',
  payment_instructions:
    "Fes una transferència a l'IBAN indicat (o un Bizum) i escriu el número de pressupost al concepte. Quan l'organització rebi i verifiqui el pagament, confirmarà l'alta i emetrà la factura.",
  payment_platform_label: '',
  payment_platform_url: '', // p. ex. enllaç de la passarel·la de targeta (https)
  email_confirmacio:
    "Hola {tutor},\n\nHem rebut la inscripció de {infant} als Casals d'estiu RocRoi (Vilanova) per a les setmanes: {setmanes}.\n\nSi en el termini d'una setmana no reps cap més informació, vol dir que la inscripció és correcta.\n\nNo hi haurà reunió prèvia a l'inici del casal. Tota la informació és a la web. Si vols més informació, escriu a {contacte}.\n\nGràcies!\nRocRoi Vilanova",
  email_recordatori:
    "Hola {tutor},\n\nDaquí a 15 dies comencen els casals de {infant} (setmanes: {setmanes}; primer dia: {inici}).\n\nRecorda què han de portar els infants:\n{portar}\n\nSi tens dubtes, escriu a {contacte}.\n\nFins aviat!\nRocRoi Vilanova",
  llista_portar: '',
  // traduccions dels textos de correu (buit = s'envia el català)
  email_confirmacio_es: '', email_recordatori_es: '', llista_portar_es: '',
  email_confirmacio_fr: '', email_recordatori_fr: '', llista_portar_fr: '',
  email_confirmacio_en: '', email_recordatori_en: '', llista_portar_en: '',
  tax_note: '',
  footer: '',
  vat_percent: 0, // 0 = operació exempta d'IVA; >0 = els preus inclouen aquest % d'IVA i es desglossa a la factura
  factura_text: "Si necessites factura (p. ex. per a la declaració de la renda o per a l'empresa), marca la casella i indica les dades de facturació.",
  grups_monitors: '', // un per línia: CODI=Nom del monitor (p. ex. K02=LUCAS), per als fulls del llibre setmanal
};
const MAX = { factura_text: 500, grups_monitors: 1500, ...Object.fromEntries(['es', 'fr', 'en'].flatMap((l) => [[`email_confirmacio_${l}`, 2000], [`email_recordatori_${l}`, 2000], [`llista_portar_${l}`, 1500]])), payment_instructions: 1000, tax_note: 500, footer: 500, email_confirmacio: 2000, email_recordatori: 2000, llista_portar: 1500, payment_platform_label: 60, payment_platform_url: 300 };

const AAD = 'settings:smtp';
const DEFAULT_SMTP = { host: '', port: 587, secure: false, starttls: true, user: '', pass_enc: '', from: '', reject_unauthorized: true };
const validMMDD = (v) => {
  const m = /^(\d{2})-(\d{2})$/.exec(String(v));
  if (!m) return false;
  const d = new Date(Date.UTC(2024, Number(m[1]) - 1, Number(m[2])));
  return d.getUTCMonth() === Number(m[1]) - 1 && d.getUTCDate() === Number(m[2]);
};

/**
 * Configuració editable des de l'admin (storage/data/settings.json):
 *  - org:    dades de l'organització (PDF i instruccions de pagament)
 *  - smtp:   servidor de correu (la contrasenya es desa xifrada; si no hi ha host aquí, es fa servir el .env)
 *  - season: ancoratges de la temporada (primera i última setmana)
 */
export function createSettings({ store, cry, catalog, buildWeeks }) {
  const file = path.join(store.dirs.data, 'settings.json');
  let cur = { org: { ...DEFAULT_ORG }, smtp: { ...DEFAULT_SMTP }, season: null, _meta: {} };

  function applySeason() {
    if (!cur.season || !catalog || !buildWeeks) return;
    catalog.season = { ...catalog.season, ...cur.season };
    catalog.weeks = buildWeeks(catalog.year, catalog.season);
  }

  async function load() {
    const saved = await store.readJSON(file, null);
    if (saved) cur = { org: { ...DEFAULT_ORG, ...saved.org }, smtp: { ...DEFAULT_SMTP, ...saved.smtp }, season: saved.season ?? null, _meta: saved._meta ?? {} };
    applySeason();
    return cur;
  }

  /** Vista segura per a l'API: mai inclou la contrasenya. */
  const view = () => ({
    org: cur.org,
    smtp: { ...cur.smtp, pass_enc: undefined, pass_set: !!cur.smtp.pass_enc },
    season: { ...(catalog?.season ?? {}) , default_from_env: !cur.season },
  });

  /** Credencials SMTP en clar per al mailer (o null si no hi ha host configurat aquí). */
  function smtpEffective() {
    const s = cur.smtp;
    if (!s.host) return null;
    let pass = '';
    if (s.pass_enc) {
      try { pass = cry.decryptJSON(s.pass_enc, AAD); } catch { pass = ''; }
    }
    return { host: s.host, port: s.port, secure: s.secure, starttls: s.starttls, user: s.user, pass, from: s.from, rejectUnauthorized: s.reject_unauthorized };
  }

  async function update(input, actorId) {
    const errors = [];
    const org = { ...cur.org };
    const src = input?.org && typeof input.org === 'object' ? input.org : {};
    for (const k of Object.keys(DEFAULT_ORG)) {
      if (!(k in src)) continue;
      if (k === 'vat_percent') {
        const n = Number(String(src[k]).replace(',', '.'));
        if (!Number.isFinite(n) || n < 0 || n > 30) errors.push("L'IVA ha de ser un percentatge entre 0 i 30");
        else org[k] = Math.round(n * 100) / 100;
        continue;
      }
      let v = typeof src[k] === 'string' ? src[k].trim() : '';
      v = v.slice(0, MAX[k] ?? 200);
      if (k === 'iban') {
        v = v.replace(/\s+/g, '').toUpperCase();
        if (v && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v)) errors.push("L'IBAN no té un format vàlid");
      }
      if (k === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors.push('El correu no és vàlid');
      if (k === 'payment_platform_url' && v && !/^https:\/\/\S+$/.test(v)) errors.push("L'enllaç de la plataforma de pagament ha de començar per https://");
      org[k] = v;
    }

    const smtp = { ...cur.smtp };
    if (input?.smtp && typeof input.smtp === 'object') {
      const q = input.smtp;
      if ('host' in q) smtp.host = String(q.host ?? '').trim().slice(0, 200);
      if (smtp.host && !/^[A-Za-z0-9.-]+$/.test(smtp.host)) errors.push('El servidor SMTP no és vàlid');
      if ('port' in q) {
        const n = Number(q.port);
        if (!Number.isInteger(n) || n < 1 || n > 65535) errors.push('El port SMTP no és vàlid');
        else smtp.port = n;
      }
      if ('secure' in q) smtp.secure = q.secure === true || q.secure === 'true';
      if ('starttls' in q) smtp.starttls = q.starttls !== false && q.starttls !== 'false';
      if ('reject_unauthorized' in q) smtp.reject_unauthorized = q.reject_unauthorized !== false && q.reject_unauthorized !== 'false';
      if ('user' in q) smtp.user = String(q.user ?? '').trim().slice(0, 200);
      if ('from' in q) {
        smtp.from = String(q.from ?? '').trim().slice(0, 200);
        if (/[\r\n]/.test(smtp.from)) errors.push('El remitent no és vàlid');
      }
      // contrasenya: buida = no canviar; q.clear_pass = esborrar-la
      if (typeof q.pass === 'string' && q.pass) smtp.pass_enc = cry.encryptJSON(q.pass.slice(0, 300), AAD);
      if (q.clear_pass === true) smtp.pass_enc = '';
    }

    let season = cur.season;
    if (input?.season && typeof input.season === 'object') {
      const a = String(input.season.start_anchor ?? '');
      const b = String(input.season.end_anchor ?? '');
      if (!validMMDD(a) || !validMMDD(b)) errors.push('Les dates de la temporada han de tenir el format MM-DD (p. ex. 06-22)');
      else if (a >= b) errors.push("La data d'inici ha de ser anterior a la de final");
      else season = { start_anchor: a, end_anchor: b };
    }

    if (errors.length) throw new HttpError(422, 'invalid', errors[0], { errors });
    const next = { org, smtp, season, _meta: { updated_at: new Date().toISOString(), updated_by: actorId } };
    await store.withLock(file, () => store.writeJSON(file, next));
    cur = next;
    applySeason();
    return cur;
  }

  /** Camps imprescindibles per emetre documents amb validesa: si en falten, l'admin ho veu a la pantalla de configuració. */
  const missingFiscal = () => ['legal_name', 'nif', 'address', 'iban'].filter((k) => !cur.org[k]);
  /** Mínim legal per emetre una factura. */
  const missingInvoice = () => ['legal_name', 'nif', 'address'].filter((k) => !cur.org[k]);

  const validSeason = (s) => validMMDD(s?.start_anchor) && validMMDD(s?.end_anchor) && String(s.start_anchor) < String(s.end_anchor);

  return { load, update, validSeason, current: () => cur, view, smtpEffective, missingFiscal, missingInvoice };
}

/** Converteix "K02=LUCAS" (una per línia; també "K02: LUCAS") en { K02: 'LUCAS' }. */
export function parseMonitors(text) {
  const out = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*([^=:]+?)\s*[=:]\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
