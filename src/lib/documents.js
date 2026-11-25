import { createPdf, PAGE, wrap, textWidth } from './pdf.js';

const M = 50; // marge
const RIGHT = PAGE.w - M;
const GREY = [100, 110, 120];
const BRAND = [0, 0, 0];
const RED = [243, 0, 0];
const YELLOW = [252, 223, 0];

export function fmtEur(n) {
  const v = Number(n) || 0;
  const [i, d] = Math.abs(v).toFixed(2).split('.');
  return `${v < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d} €`;
}
const fmtDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const fullName = (...p) => p.filter(Boolean).join(' ');

function layout(kind, number, meta, org, { title }) {
  const pdf = createPdf({ title: `${kind} ${number}`, author: org.legal_name || org.name });
  pdf.addPage();
  let y = 0;
  const ensure = (h) => {
    if (y + h > PAGE.h - 70) {
      pdf.addPage();
      y = 60;
    }
  };

  // capçalera
  pdf.rect(0, 0, PAGE.w / 2, 8, { fill: RED });
  pdf.rect(PAGE.w / 2, 0, PAGE.w / 2, 8, { fill: YELLOW });
  pdf.text(M, 52, org.name || 'Casals', { size: 17, bold: true, color: BRAND });
  let oy = 67;
  for (const l of [org.legal_name, org.nif ? `NIF: ${org.nif}` : '', fullName(org.address, org.city && `· ${org.city}`), [org.phone, org.email].filter(Boolean).join(' · ')].filter(Boolean)) {
    pdf.text(M, oy, l, { size: 8.5, color: GREY });
    oy += 11;
  }
  pdf.text(RIGHT, 52, title, { size: 22, bold: true, align: 'right' });
  pdf.text(RIGHT, 70, `Nº ${number}`, { size: 11, bold: true, align: 'right' });
  let my = 84;
  for (const m of meta) {
    pdf.text(RIGHT, my, m, { size: 9, color: GREY, align: 'right' });
    my += 11;
  }
  y = Math.max(oy, my) + 14;

  const api = {
    pdf,
    get y() {
      return y;
    },
    set y(v) {
      y = v;
    },
    ensure,
    section(label, lines) {
      ensure(30 + lines.length * 12);
      pdf.text(M, y, label.toUpperCase(), { size: 8, bold: true, color: BRAND });
      y += 4;
      pdf.line(M, y, RIGHT, y, { color: BRAND, width: 0.8 });
      y += 13;
      for (const l of lines.filter(Boolean)) {
        pdf.text(M, y, l, { size: 9.5 });
        y += 12.5;
      }
      y += 6;
    },
    tableHeader(cols) {
      ensure(30);
      pdf.rect(M, y - 11, RIGHT - M, 18, { fill: [242, 242, 238] });
      for (const c of cols) pdf.text(c.x, y + 1, c.label, { size: 8.5, bold: true, align: c.align });
      y += 20;
    },
    footer(text) {
      pdf.forEachPage((n, total) => {
        pdf.line(M, PAGE.h - 52, RIGHT, PAGE.h - 52);
        const fl = wrap(text, RIGHT - M, 7.5).slice(0, 3);
        fl.forEach((l, i) => pdf.text(M, PAGE.h - 41 + i * 9, l, { size: 7.5, color: GREY }));
        pdf.text(RIGHT, PAGE.h - 24, `Pàgina ${n} de ${total}`, { size: 7.5, color: GREY, align: 'right' });
      });
    },
  };
  return api;
}

function linesTable(doc, lines, eco) {
  const { pdf } = doc;
  doc.tableHeader([{ x: M + 6, label: 'Concepte' }, { x: RIGHT - 6, label: 'Import', align: 'right' }]);
  const row = (concept, detail, amount, { bold = false } = {}) => {
    const cl = wrap(concept, 380, 9.5, true);
    const dl = detail ? wrap(detail, 400, 8.5) : [];
    doc.ensure(cl.length * 12 + dl.length * 10.5 + 10);
    cl.forEach((l, i) => pdf.text(M + 6, doc.y + i * 12, l, { size: 9.5, bold: true }));
    pdf.text(RIGHT - 6, doc.y, fmtEur(amount), { size: 9.5, bold, align: 'right', color: amount < 0 ? [26, 128, 70] : [30, 30, 30] });
    let yy = doc.y + cl.length * 12;
    dl.forEach((l, i) => pdf.text(M + 6, yy + i * 10.5, l, { size: 8.5, color: GREY }));
    yy += dl.length * 10.5 + 4;
    pdf.line(M, yy, RIGHT, yy);
    doc.y = yy + 12;
  };
  for (const l of lines) row(l.concept, l.detail, l.amount);
  if (eco.descompte > 0) row(`Descompte ${eco.dte_percentatge}%${eco.dte_origen === 'monoparental' ? ' (família monoparental)' : ''}`, '', -eco.descompte);
  doc.ensure(40);
  pdf.rect(M + 250, doc.y - 4, RIGHT - M - 250, 26, { fill: BRAND });
  pdf.text(M + 262, doc.y + 13, 'TOTAL', { size: 11, bold: true, color: YELLOW });
  pdf.text(RIGHT - 8, doc.y + 13, fmtEur(eco.valor_total), { size: 12, bold: true, color: [255, 255, 255], align: 'right' });
  doc.y += 40;
}

function parties(doc, rec) {
  const t = rec.tutor ?? {};
  const p = rec.participant ?? {};
  doc.section('Client (pare / mare / tutor legal)', [
    fullName(t.tutor_nom, t.tutor_cognoms),
    fullName(t.adreca_carrer, t.adreca_linia_2 && `, ${t.adreca_linia_2}`),
    fullName(t.adreca_codi_postal, t.adreca_ciutat, t.adreca_provincia && `(${t.adreca_provincia})`),
    [t.telefon_1, t.email].filter(Boolean).join(' · '),
  ]);
  doc.section('Participant', [fullName(p.infant_nom, p.infant_cognoms)]);
}

const footerText = (org) => [org.tax_note, org.footer].filter(Boolean).join(' ');

/** Pressupost a partir de la instantània desada (no canvia encara que després es canviïn les tarifes). */
export function renderQuote({ quote, rec, org }) {
  const e = quote.economy;
  const meta = [`Data: ${fmtDate(quote.created_at)}`];
  meta.push(quote.status === 'acceptat' ? `Acceptat el ${fmtDate(quote.accepted_at)}` : quote.valid_until ? `Tarifa ${quote.tier.label} vàlida fins al ${fmtDate(quote.valid_until)}` : `Tarifa ${quote.tier.label}`);
  const doc = layout('Pressupost', quote.number, meta, org, { title: 'PRESSUPOST' });
  parties(doc, rec);
  linesTable(doc, e.lines, e);
  const { pdf } = doc;
  const notes = [
    `Tarifa aplicada: ${quote.tier.label}.` + (quote.status === 'acceptat' ? ' El preu queda fixat en haver estat acceptat el pressupost.' : quote.valid_until ? ` Si s'accepta després del ${fmtDate(quote.valid_until)}, s'aplicarà la tarifa vigent en aquell moment.` : ''),
    'Aquest document és un pressupost i no una factura. La factura s\'emetrà un cop completat el pagament i confirmada l\'alta de la inscripció.',
  ];
  doc.section('Condicions', notes.flatMap((n) => wrap(n, RIGHT - M, 9.5)));
  const pay = [];
  if (org.iban) pay.push(`IBAN: ${org.iban}`);
  if (org.bizum) pay.push(`Bizum: ${org.bizum}`);
  pay.push(`Concepte: ${quote.number} ${fullName(rec.participant?.infant_nom, rec.participant?.infant_cognoms)}`.trim());
  pay.push(...wrap(org.payment_instructions || '', RIGHT - M, 9.5));
  doc.section('Com pagar', pay);
  doc.footer(footerText(org));
  return pdf.build();
}

/** Factura (s'emet en confirmar l'alta). Les dades de l'emissor es congelen en el moment d'emetre-la. */
export function renderInvoice({ receipt, quote, rec, client_nif = '', payments, org }) {
  const e = quote.economy;
  const total = receipt.total;
  const vat = Number(org.vat_percent) || 0;
  const pagat = payments.reduce((s, p) => s + (p.import || 0), 0);
  const doc = layout('Factura', receipt.number, [`Data: ${fmtDate(receipt.issued_at)}`, `Pressupost ${quote.number}`], org, { title: 'FACTURA' });
  const t = rec.tutor ?? {};
  doc.section('Client', [
    fullName(t.tutor_nom, t.tutor_cognoms),
    client_nif ? `NIF: ${String(client_nif).toUpperCase().replace(/[\s-]/g, '')}` : '',
    fullName(t.adreca_carrer, t.adreca_linia_2 && `, ${t.adreca_linia_2}`),
    fullName(t.adreca_codi_postal, t.adreca_ciutat, t.adreca_provincia && `(${t.adreca_provincia})`),
    [t.telefon_1, t.email].filter(Boolean).join(' · '),
  ]);
  doc.section('Concepte', wrap(`Inscripció als casals d'estiu ${rec.season_year ?? ''} de ${fullName(rec.participant?.infant_nom, rec.participant?.infant_cognoms)}.`, RIGHT - M, 9.5));
  const { pdf } = doc;
  doc.tableHeader([{ x: M + 6, label: 'Concepte' }, { x: RIGHT - 6, label: 'Import', align: 'right' }]);
  const row = (concept, detail, amount) => {
    const cl = wrap(concept, 380, 9.5, true);
    const dl = detail ? wrap(detail, 400, 8.5) : [];
    doc.ensure(cl.length * 12 + dl.length * 10.5 + 10);
    cl.forEach((l, i) => pdf.text(M + 6, doc.y + i * 12, l, { size: 9.5, bold: true }));
    pdf.text(RIGHT - 6, doc.y, fmtEur(amount), { size: 9.5, align: 'right', color: amount < 0 ? [26, 128, 70] : [30, 30, 30] });
    let yy = doc.y + cl.length * 12;
    dl.forEach((l, i) => pdf.text(M + 6, yy + i * 10.5, l, { size: 8.5, color: GREY }));
    yy += dl.length * 10.5 + 4;
    pdf.line(M, yy, RIGHT, yy);
    doc.y = yy + 12;
  };
  for (const l of e.lines) row(l.concept, l.detail, l.amount);
  if (e.descompte > 0) row(`Descompte ${e.dte_percentatge}%${e.dte_origen === 'monoparental' ? ' (família monoparental)' : ''}`, '', -e.descompte);
  // desglossament fiscal
  const kv = (label, val, bold = false) => {
    doc.ensure(18);
    pdf.text(RIGHT - 140, doc.y, label, { size: 9.5, bold, align: 'right' });
    pdf.text(RIGHT - 6, doc.y, val, { size: 9.5, bold, align: 'right' });
    doc.y += 14;
  };
  if (vat > 0) {
    const base = Math.round((total / (1 + vat / 100)) * 100) / 100;
    kv('Base imposable', fmtEur(base));
    kv(`IVA ${vat}%`, fmtEur(Math.round((total - base) * 100) / 100));
  } else kv('IVA', 'Exempt');
  doc.ensure(40);
  pdf.rect(M + 250, doc.y - 4, RIGHT - M - 250, 26, { fill: BRAND });
  pdf.text(M + 262, doc.y + 13, 'TOTAL', { size: 11, bold: true, color: YELLOW });
  pdf.text(RIGHT - 8, doc.y + 13, fmtEur(total), { size: 12, bold: true, color: [255, 255, 255], align: 'right' });
  doc.y += 42;
  doc.ensure(40 + payments.length * 14);
  pdf.text(M, doc.y, 'PAGAMENTS REBUTS', { size: 8, bold: true, color: BRAND });
  doc.y += 4;
  pdf.line(M, doc.y, RIGHT, doc.y, { color: BRAND, width: 0.8 });
  doc.y += 13;
  for (const p of payments) {
    doc.ensure(16);
    pdf.text(M, doc.y, `${p.numero_pagament}º pagament`, { size: 9.5 });
    pdf.text(M + 110, doc.y, fmtDate(p.data_pagament), { size: 9.5 });
    pdf.text(M + 190, doc.y, p.metode_pagament || '', { size: 9.5 });
    pdf.text(RIGHT - 6, doc.y, fmtEur(p.import), { size: 9.5, align: 'right' });
    doc.y += 14;
  }
  doc.y += 4;
  doc.ensure(40);
  pdf.text(RIGHT - 6, doc.y, `Total pagat: ${fmtEur(pagat)}`, { size: 11, bold: true, align: 'right' });
  doc.y += 18;
  const notes = ['Factura pagada. Queda confirmada l\'alta de la inscripció.'];
  if (vat === 0 && org.tax_note) notes.push(org.tax_note);
  notes.forEach((n) => wrap(n, RIGHT - M, 9.5).forEach((l) => {
    doc.ensure(14);
    pdf.text(M, doc.y, l, { size: 9.5 });
    doc.y += 12.5;
  }));
  doc.footer([vat > 0 ? org.tax_note : '', org.footer].filter(Boolean).join(' '));
  return pdf.build();
}

export { textWidth };
