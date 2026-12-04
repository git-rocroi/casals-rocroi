/**
 * Justificant d'inscripció per a subvenció: omple la plantilla .docx de l'organització
 * amb les dades de la inscripció. Només llibreria estàndard (zlib) per llegir el .docx.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buildZip } from './zip.js';
import { fmtEur } from './documents.js';
import { justificantTotalPagat } from './subsidy-rules.js';

export const TEMPLATE_PATH = new URL('../../config/templates/justificant-subvencio-2027.docx', import.meta.url);

/** Llegeix les entrades d'un ZIP (mètodes stored i deflate). */
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP no vàlid');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP no vàlid');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    entries.push({ name, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (p) => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('');
const yn = (v) => (v === true ? 'Sí' : 'No');
const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? iso.split('-').reverse().join('/') : '');

/** Regles en ordre: cada paràgraf de la plantilla que coincideix amb `match` s'omple amb `text()`. */
function rules({ rec, dec, eco, weeks, totalPagat }) {
  const t = rec.tutor ?? {};
  const p = rec.participant ?? {};
  const s = dec.psens ?? {};
  const cal = rec.calendar ?? {};
  const linia = (...parts) => parts.filter((x) => x !== undefined && x !== null && x !== '').join(' ');
  return [
    { match: /^Nom i cognoms$/, text: () => `Nom i cognoms: ${linia(t.tutor_nom, t.tutor_cognoms)}` },
    { match: /^Adreça$/, text: () => `Adreça: ${linia(t.adreca_carrer, t.adreca_linia_2)}` },
    { match: /^Població/, text: () => `Població: ${t.adreca_ciutat ?? ''}     C. Postal: ${t.adreca_codi_postal ?? ''}` },
    { match: /^DNI\/N\.I\.E/, text: () => `DNI/N.I.E: ${s.tutor_nif ?? ''}` },
    { match: /^Tel/, text: () => `Telèfon: ${linia(t.telefon_1, t.telefon_2 ? '/ ' + t.telefon_2 : '')}` },
    { match: /^Email/, text: () => `Email: ${t.email ?? ''}` },
    { match: /^Nom i cognoms$/, text: () => `Nom i cognoms: ${linia(p.infant_nom, p.infant_cognoms)}` },
    { match: /^DNI\/N\.I\.E.*Data Naixement/, text: () => `DNI/N.I.E: ${s.dni_nie ?? ''}     Data naixement: ${dmy(p.data_naixement)}` },
    { match: /^Apte per a practicar esport/, text: () => `Apte per a practicar esport? ${yn(s.apte_esport)}     Sap nedar? ${yn(s.sap_nedar)}` },
    { match: /^CatSalut/, text: () => `CatSalut Nº: ${s.num_cat_salut ?? ''}` },
    { match: /^Malalties/, text: () => `Malalties? ${yn(s.te_malaltia)}${s.malaltia_detall ? ' · ' + s.malaltia_detall : ''}` },
    { match: /^Està al corrent de les vacunes/, text: () => `Està al corrent de les vacunes? ${yn(p.cartilla_vacunacio_dia)}` },
    { match: /^Escola i curs/, text: () => `Escola i curs: ${p.escola_i_curs ?? ''}` },
    { match: /^Nº de Setmanes/, text: () => `Nº de setmanes contractades: ${weeks}     Amb dinar: ${yn(cal.requereix_dinar)}` },
    { match: /^Preu total/, text: () => `Preu total del Casal: ${fmtEur(eco.valor_total)}` },
    { match: /^Total pagat/, text: () => `Total pagat: ${fmtEur(totalPagat)}` },
  ];
}

/** Substitueix el text d'un paràgraf conservant-ne el format (el primer w:t porta el text, la resta queden buides). */
function setParagraphText(xmlP, text) {
  let first = true;
  return xmlP.replace(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g, () => {
    const out = first ? `<w:t xml:space="preserve">${xmlEsc(text)}</w:t>` : '<w:t xml:space="preserve"></w:t>';
    first = false;
    return out;
  });
}

export function fillDocumentXml(xml, ruleList) {
  let i = 0;
  let filled = 0;
  const out = xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (para) => {
    if (i >= ruleList.length) return para;
    const text = plain(para);
    if (!ruleList[i].match.test(text)) return para;
    const r = ruleList[i++];
    filled++;
    return setParagraphText(para, r.text());
  });
  if (filled !== ruleList.length) throw new Error(`Plantilla de justificant no coincideix (${filled}/${ruleList.length} camps)`);
  return out;
}

/** Genera el .docx del justificant. `weeks` és el nombre de setmanes del pressupost acceptat. */
export function buildJustificant({ rec, dec, eco, weeks, subvencio }) {
  const totalPagat = justificantTotalPagat(eco);
  const entries = readZip(fs.readFileSync(TEMPLATE_PATH));
  const doc = entries.find((e) => e.name === 'word/document.xml');
  if (!doc) throw new Error('Plantilla sense document.xml');
  const xml = fillDocumentXml(doc.data.toString('utf8'), rules({ rec, dec, eco, weeks, totalPagat }));
  doc.data = Buffer.from(xml, 'utf8');
  return buildZip(entries);
}
