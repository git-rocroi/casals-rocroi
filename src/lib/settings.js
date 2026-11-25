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
  tax_note: '',
  footer: '',
  vat_percent: 0, // 0 = operació exempta d'IVA; >0 = els preus inclouen aquest % d'IVA i es desglossa a la factura
};
const MAX = { payment_instructions: 1000, tax_note: 500, footer: 500 };

/** Dades de l'organització (apareixen als PDF i a les instruccions de pagament). Fitxer: storage/data/settings.json */
export function createSettings({ store }) {
  const file = path.join(store.dirs.data, 'settings.json');
  let cur = { org: { ...DEFAULT_ORG }, _meta: {} };

  async function load() {
    const saved = await store.readJSON(file, null);
    if (saved) cur = { org: { ...DEFAULT_ORG, ...saved.org }, _meta: saved._meta ?? {} };
    return cur;
  }

  async function update(input, actorId) {
    const src = input?.org && typeof input.org === 'object' ? input.org : {};
    const org = { ...cur.org };
    const errors = [];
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
      org[k] = v;
    }
    if (errors.length) throw new HttpError(422, 'invalid', errors[0], { errors });
    const next = { org, _meta: { updated_at: new Date().toISOString(), updated_by: actorId } };
    await store.withLock(file, () => store.writeJSON(file, next));
    cur = next;
    return cur;
  }

  /** Camps imprescindibles per emetre documents amb validesa: si en falten, l'admin ho veu a la pantalla de configuració. */
  const missingFiscal = () => ['legal_name', 'nif', 'address', 'iban'].filter((k) => !cur.org[k]);
  /** Mínim legal per emetre una factura. */
  const missingInvoice = () => ['legal_name', 'nif', 'address'].filter((k) => !cur.org[k]);

  return { load, update, current: () => cur, missingFiscal, missingInvoice };
}
