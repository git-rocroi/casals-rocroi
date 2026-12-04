import { buildJustificant } from './justificant.js';
import crypto from 'node:crypto';
import path from 'node:path';
import { HttpError, notFound } from './http.js';
import { computeEconomy, acceptedQuote, round2 } from './pricing.js';
import { validateCalendar } from './schema.js';
import { renderQuote, renderInvoice, fmtEur } from './documents.js';

const MAX_QUOTES = 30;
const FISCAL_NAMES = { legal_name: 'raó social', nif: 'NIF', address: 'adreça' };
const DOC_NAMES = { identitat_infant: "document d'identitat", cat_salut: 'CatSalut', autoritzacio: "fitxa d'autorització", monoparental: 'document monoparental', fitxa_salut: 'fitxa de salut' };

export const newContract = () => ({ quotes: [], locked_tier: null, alta: { confirmed: false }, receipt: null });

export function contractStatus(rec, eco) {
  const c = rec.contract;
  if (c?.receipt) return 'rebut_emes';
  if (acceptedQuote(rec)) return eco.valor_total > 0 && eco.pendent_de_pagament <= 0 ? 'pagat' : 'pendent_pagament';
  if (c?.quotes?.some((q) => q.status === 'emes')) return 'pressupost_emes';
  return 'sense_pressupost';
}

/**
 * Pressupost -> compra -> pagament -> alta -> factura (internament, camp "receipt").
 *  emes        : generat per la família (preu orientatiu amb la tarifa vigent)
 *  acceptat    : "compra": la tarifa i la part bruta del preu queden FIXADES; les setmanes es bloquegen
 *  (pagaments) : els registra l'admin quan arriben (transferència/Bizum; la passarel·la de targeta s'hi pot connectar després)
 *  alta + factura: l'admin confirma l'alta (pagat del tot + documents obligatoris validats + dades fiscals de l'organització) i s'emet la factura numerada F-{any}-NNNN
 */
export function createContracts({ store, catalog, insc, settings, today }) {
  const { mutate, get, docState, requiredDocs, docsComplete, economy } = insc.internals;
  const countersFile = path.join(store.dirs.data, 'counters.json');

  const nextNumber = (prefix, kind) =>
    store.update(countersFile, {}, (db) => {
      const k = `${kind}_${catalog.year}`;
      db[k] = (db[k] ?? 0) + 1;
      return `${prefix}-${catalog.year}-${String(db[k]).padStart(4, '0')}`;
    });

  const ensure = (rec) => (rec.contract ??= newContract());
  const noQuote = (rec, c) => ({ ...rec, contract: { ...c, quotes: [], locked_tier: null } }); // preu "nou", sense congelació
  const admin = (actor) => {
    if (actor.role !== 'admin') throw new HttpError(403, 'forbidden', "Només l'administració pot fer aquesta acció");
  };

  function readiness(rec, dec) {
    const reasons = [];
    if (rec.status !== 'submitted') reasons.push('Cal enviar primer les dades de la inscripció.');
    if (!docsComplete(rec, docState(rec))) reasons.push('Cal pujar tots els documents obligatoris i que estiguin vigents (sense caducar).');
    return { ok: !reasons.length, reasons };
  }

  const snapshotGross = (eco) => ({
    suma_matins: eco.suma_matins, suma_tardes: eco.suma_tardes, suma_dinars: eco.suma_dinars, suma_extres: eco.suma_extres,
    descompte_tot_dia: eco.descompte_tot_dia, tarifes_pendents: false, lines: eco.lines,
  });

  function fresh(rec, c) {
    const eco = computeEconomy(noQuote(rec, c), catalog, today(), insc.rankOf(rec.id));
    if (eco.tarifes_pendents) throw new HttpError(409, 'tarifes_pendents', "Hi ha setmanes o casals sense tarifa configurada. Contacta amb l'organització.");
    if (eco.total_brut <= 0) throw new HttpError(422, 'invalid', 'El pressupost no té cap import', { errors: { 'calendar.setmanes_mati': 'Selecciona setmanes de casal' } });
    return eco;
  }

  async function generateQuote(id, actor) {
    return mutate(id, actor, async (rec, dec) => {
      const c = ensure(rec);
      const r = readiness(rec, dec);
      if (!r.ok) throw new HttpError(409, 'not_ready', r.reasons.join(' '));
      if (acceptedQuote(rec)) throw new HttpError(409, 'already_accepted', 'Ja hi ha un pressupost acceptat.');
      const errors = validateCalendar(rec.calendar);
      if (Object.keys(errors).length) throw new HttpError(422, 'invalid', 'Revisa la selecció de setmanes', { errors });
      if (c.quotes.length >= MAX_QUOTES) throw new HttpError(409, 'too_many', 'Massa pressupostos generats. Contacta amb l\'organització.');
      const eco = fresh(rec, c);
      for (const q of c.quotes) if (q.status === 'emes') q.status = 'substituit';
      const q = {
        id: crypto.randomUUID(), number: await nextNumber('P', 'quote'), created_at: new Date().toISOString(), created_by: actor.id,
        status: 'emes', tier: { id: eco.tarifa, label: eco.tarifa_label, until: eco.tarifa_until }, valid_until: eco.tarifa_until,
        calendar: structuredClone(rec.calendar), gross: snapshotGross(eco), economy: eco,
      };
      c.quotes.push(q);
      return q.id;
    });
  }

  async function acceptQuote(id, qid, seenTotalBrut, actor, ip) {
    return mutate(id, actor, async (rec) => {
      const c = ensure(rec);
      const q = c.quotes.find((x) => x.id === qid);
      if (!q) throw notFound();
      if (acceptedQuote(rec)) throw new HttpError(409, 'already_accepted', 'Ja hi ha un pressupost acceptat.');
      if (q.status !== 'emes') throw new HttpError(409, 'not_open', 'Aquest pressupost ja no es pot acceptar. Genera\'n un de nou.');
      if (JSON.stringify(q.calendar) !== JSON.stringify(rec.calendar))
        throw new HttpError(409, 'stale', 'Has canviat les setmanes després de generar el pressupost. Genera\'n un de nou.');
      const eco = fresh(rec, c);
      if (seenTotalBrut !== undefined && seenTotalBrut !== null && round2(Number(seenTotalBrut)) !== eco.total_brut)
        throw new HttpError(409, 'price_changed', `El preu ha canviat per un canvi de tarifa (ara ${fmtEur(eco.total_brut)}). Genera un pressupost nou per revisar-lo.`, { total_brut: eco.total_brut, tarifa: eco.tarifa_label });
      for (const o of c.quotes) if (o.status === 'emes' && o.id !== q.id) o.status = 'substituit';
      Object.assign(q, {
        status: 'acceptat', accepted_at: new Date().toISOString(), accepted_ip: ip, accepted_by: actor.id,
        tier: { id: eco.tarifa, label: eco.tarifa_label, until: eco.tarifa_until }, valid_until: eco.tarifa_until, gross: snapshotGross(eco), economy: eco,
      });
      c.locked_tier = eco.tarifa;
      return q.id;
    });
  }

  async function cancelQuote(id, reason, actor) {
    admin(actor);
    return mutate(id, actor, async (rec) => {
      const c = ensure(rec);
      if (c.receipt) throw new HttpError(409, 'has_receipt', "Ja s'ha emès la factura: no es pot anul·lar el pressupost.");
      let n = 0;
      for (const q of c.quotes)
        if (q.status === 'emes' || q.status === 'acceptat') {
          Object.assign(q, { status: 'anullat', cancelled_at: new Date().toISOString(), cancelled_by: actor.id, cancel_reason: String(reason ?? '').slice(0, 300) });
          n++;
        }
      if (!n) throw new HttpError(409, 'no_quote', 'No hi ha cap pressupost obert per anul·lar.');
      c.locked_tier = null;
      c.alta = { confirmed: false };
      return { cancelled: n };
    });
  }

  async function confirmAlta(id, actor) {
    admin(actor);
    return mutate(id, actor, async (rec, dec) => {
      const c = ensure(rec);
      const acc = acceptedQuote(rec);
      if (!acc) throw new HttpError(409, 'no_quote', "La família encara no ha acceptat cap pressupost.");
      if (c.receipt) throw new HttpError(409, 'has_receipt', "Ja s'ha emès la factura d'aquesta inscripció.");
      const eco = economy(rec, dec);
      const reasons = [];
      const nofiscal = settings.missingInvoice();
      if (nofiscal.length) reasons.push(`falten dades fiscals de l'organització (${nofiscal.map((k) => FISCAL_NAMES[k]).join(', ')}) a Tarifes i configuració`);
      if (eco.valor_total <= 0 || eco.pendent_de_pagament > 0) reasons.push(`falta cobrar ${fmtEur(Math.max(0, eco.pendent_de_pagament))}`);
      const st = docState(rec);
      const bad = requiredDocs(rec).filter((k) => st[k] !== 'validat');
      if (bad.length) reasons.push(`documents pendents de validar: ${bad.map((k) => DOC_NAMES[k] ?? k).join(', ')}`);
      if (reasons.length) throw new HttpError(409, 'not_ready_alta', `No es pot confirmar l'alta: ${reasons.join('; ')}.`, { reasons });
      const receipt = { number: await nextNumber('F', 'receipt'), issued_at: new Date().toISOString(), issued_by: actor.id, quote_number: acc.number, total: eco.valor_total, issuer: structuredClone(settings.current().org) };
      c.receipt = receipt;
      c.alta = { confirmed: true, at: receipt.issued_at, by: actor.id };
      return receipt;
    });
  }

  async function quotePdf(id, qid, actor) {
    const { rec } = await get(id, actor);
    const quote = rec.contract?.quotes?.find((q) => q.id === qid);
    if (!quote) throw notFound();
    return { buf: renderQuote({ quote, rec, org: settings.current().org }), filename: `pressupost-${quote.number}.pdf`, quote, rec };
  }

  async function receiptPdf(id, actor) {
    const { rec, dec } = await get(id, actor);
    const receipt = rec.contract?.receipt;
    const quote = acceptedQuote(rec);
    if (!receipt || !quote) throw notFound();
    return { buf: renderInvoice({ receipt, quote, rec, client_nif: dec.psens?.tutor_nif ?? '', payments: dec.pagaments, org: receipt.issuer ?? settings.current().org }), filename: `factura-${receipt.number}.pdf`, receipt, rec };
  }

  /** Justificant de subvenció (.docx): només amb subvenció assignada i pressupost acceptat. */
  async function justificantDocx(id, actor) {
    const { rec, dec } = await get(id, actor);
    const quote = acceptedQuote(rec);
    if (!rec.subvencio?.pct || !quote) throw new HttpError(409, 'no_subsidy', "Cal una subvenció assignada i un pressupost acceptat per generar el justificant");
    const cal = quote.calendar ?? {};
    const weeks = new Set([...(cal.setmanes_mati ?? []), ...(cal.setmanes_tarda ?? [])]).size;
    const buf = buildJustificant({ rec: { ...rec, calendar: cal }, dec, eco: quote.economy, weeks });
    return { buf, filename: `justificant-subvencio-${rec.id.slice(0, 8)}.docx`, rec };
  }

  return { generateQuote, acceptQuote, cancelQuote, confirmAlta, quotePdf, receiptPdf, justificantDocx, readiness };
}
