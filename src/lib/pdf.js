import zlib from 'node:zlib';

/**
 * Escriptor de PDF mínim, sense dependències: A4, Helvetica / Helvetica-Bold (WinAnsi), text, rectangles i línies.
 * Coordenades en punts, origen a dalt a l'esquerra (y creix cap avall).
 */
export const PAGE = { w: 595.28, h: 841.89 };

const WIN = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 };
function encode(s) {
  const out = [];
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    let b = WIN[ch] ?? (cp < 256 ? cp : 0x3f);
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c);
    out.push(b);
  }
  return Buffer.from(out);
}

// Amplades Helvetica (1/1000 em). Exactes per a dígits i puntuació dels imports; aproximades per a la resta (només s'usen per fer salts de línia).
export function textWidth(s, size, bold = false) {
  let w = 0;
  for (const ch of String(s)) {
    if (/\d/.test(ch) || ch === '€') w += 556;
    else if (' .,:;/|!\'’'.includes(ch)) w += 278;
    else if ('-()'.includes(ch)) w += 333;
    else if ('ilj'.includes(ch)) w += 222;
    else if ('tfrI'.includes(ch)) w += 300;
    else if ('mwMW'.includes(ch)) w += bold ? 850 : 780;
    else if (/[A-Z]/.test(ch)) w += bold ? 720 : 670;
    else w += bold ? 570 : 520;
  }
  return (w * size) / 1000;
}

export function wrap(text, maxWidth, size, bold = false) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let cur = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const test = cur ? `${cur} ${word}` : word;
      if (cur && textWidth(test, size, bold) > maxWidth) {
        lines.push(cur);
        cur = word;
      } else cur = test;
    }
    lines.push(cur);
  }
  return lines;
}

export function createPdf({ title = '', author = '', landscape = false } = {}) {
  const dim = landscape ? { w: PAGE.h, h: PAGE.w } : PAGE;
  const pages = [];
  let cur = null;
  const num = (n) => (Math.round(n * 100) / 100).toString();
  const rgb = ([r, g, b]) => `${num(r / 255)} ${num(g / 255)} ${num(b / 255)}`;

  const api = {
    width: dim.w,
    height: dim.h,
    addPage() {
      cur = [];
      pages.push(cur);
      return pages.length;
    },
    get pageCount() {
      return pages.length;
    },
    text(x, y, str, { size = 10, bold = false, color = [30, 30, 30], align = 'left' } = {}) {
      const w = align === 'left' ? 0 : textWidth(str, size, bold);
      const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
      cur.push(Buffer.from(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${num(px)} ${num(dim.h - y)} Td (`, 'latin1'), encode(str), Buffer.from(') Tj ET\n', 'latin1'));
    },
    rect(x, y, w, h, { fill = null, stroke = null, lineWidth = 0.6 } = {}) {
      let op = `${num(x)} ${num(dim.h - y - h)} ${num(w)} ${num(h)} re `;
      if (fill) op = `${rgb(fill)} rg ` + op + (stroke ? `${rgb(stroke)} RG ${lineWidth} w B\n` : 'f\n');
      else op = `${rgb(stroke ?? [0, 0, 0])} RG ${lineWidth} w ` + op + 'S\n';
      cur.push(Buffer.from(op, 'latin1'));
    },
    line(x1, y1, x2, y2, { color = [190, 190, 190], width = 0.5 } = {}) {
      cur.push(Buffer.from(`${rgb(color)} RG ${width} w ${num(x1)} ${num(dim.h - y1)} m ${num(x2)} ${num(dim.h - y2)} l S\n`, 'latin1'));
    },
    /** Posa una funció a cada pàgina un cop coneguts el nombre total (peus de pàgina). */
    forEachPage(fn) {
      const saved = cur;
      pages.forEach((p, i) => {
        cur = p;
        fn(i + 1, pages.length);
      });
      cur = saved;
    },
    build() {
      const objs = []; // cada element: Buffer del cos de l'objecte (sense "n 0 obj")
      const add = (body) => objs.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'));
      add('<< /Type /Catalog /Pages 2 0 R >>'); // 1
      add(''); // 2 (Pages, es completa després)
      add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); // 3
      add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'); // 4
      const kids = [];
      for (const p of pages) {
        const content = zlib.deflateSync(Buffer.concat(p));
        const contentId = objs.length + 2;
        kids.push(`${objs.length + 1} 0 R`);
        add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${dim.w} ${dim.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`);
        add(Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')]));
      }
      objs[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`, 'latin1');
      const info = Buffer.concat([Buffer.from('<< /Title (', 'latin1'), encode(title), Buffer.from(') /Author (', 'latin1'), encode(author), Buffer.from(') /Producer (Casals RocRoi) >>', 'latin1')]);
      add(info);
      const infoId = objs.length;

      const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
      const offsets = [];
      let pos = parts[0].length;
      objs.forEach((body, i) => {
        const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
        const tail = Buffer.from('\nendobj\n', 'latin1');
        offsets.push(pos);
        parts.push(head, body, tail);
        pos += head.length + body.length + tail.length;
      });
      const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`];
      for (const o of offsets) xref.push(`${String(o).padStart(10, '0')} 00000 n \n`);
      xref.push(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${pos}\n%%EOF\n`);
      parts.push(Buffer.from(xref.join(''), 'latin1'));
      return Buffer.concat(parts);
    },
  };
  return api;
}

/** Salts de línia; les paraules més llargues que l'amplada es parteixen per caràcters. */
function wrapFit(text, width, size, bold = false) {
  const out = [];
  for (const ln of wrap(text, width, size, bold)) {
    if (textWidth(ln, size, bold) <= width) { out.push(ln); continue; }
    let cur = '';
    for (const ch of ln) {
      if (cur && textWidth(cur + ch, size, bold) > width) { out.push(cur); cur = ch; } else cur += ch;
    }
    if (cur) out.push(cur);
  }
  return out.length ? out : [''];
}

/**
 * Full de càlcul (sheets d'exportació) en PDF horitzontal: un bloc per full, capçalera repetida a cada pàgina
 * i files ressaltades en groc. Accepta els mateixos sheets que buildXlsx: { name, rows, headerRow, hlRows, widths }.
 */
export function sheetsToPdf(sheets, { title = '' } = {}) {
  const doc = createPdf({ title, landscape: true });
  const M = 26, W = doc.width, H = doc.height, SIZE = 7, LH = 8.4, PADX = 2.5, PADY = 2.2, FOOT = 18;
  const avail = W - 2 * M;
  const footerTitle = title;
  for (const sh of sheets) {
    const rows = sh.rows ?? [];
    const ncols = Math.max(1, ...rows.map((r) => r.length));
    const raw = Array.from({ length: ncols }, (_, i) => sh.widths?.[i] ?? 12);
    const total = raw.reduce((a, b) => a + b, 0);
    let colW = raw.map((w) => (w / total) * avail);
    // amplada mínima: la paraula més llarga de cada columna (així les dates i els noms no es desborden)
    const longest = (text, bold) => Math.max(0, ...String(text ?? '').split(/\s+/).map((w) => textWidth(w, SIZE, bold)));
    const need = Array.from({ length: ncols }, (_, i) => Math.min(120, Math.max(
      longest(rows[sh.headerRow ?? -1]?.[i], true), ...rows.map((r) => longest(r?.[i], false)))) + 2 * PADX);
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const extra = sum(colW.map((w, i) => Math.max(w, need[i]))) - avail;
    colW = colW.map((w, i) => Math.max(w, need[i]));
    if (extra > 0) {
      // repartim la falta entre les columnes amb marge (per sobre de la seva paraula més llarga)
      const slack = colW.map((w, i) => Math.max(0, w - need[i]));
      const ts = sum(slack);
      colW = ts > 0 ? colW.map((w, i) => w - (extra * slack[i]) / ts) : colW.map((w) => (w * avail) / sum(colW));
    }
    const hasHeader = sh.headerRow !== null && sh.headerRow !== undefined;
    const titleText = String(rows[0]?.[0] ?? sh.name);
    let y = 0;
    const startPage = () => {
      doc.addPage();
      y = M;
      doc.text(M, y + 9, titleText, { size: 10, bold: true, color: [20, 20, 20] });
      y += 18;
      if (hasHeader) y = drawRow(rows[sh.headerRow], true, false) ;
    };
    const drawRow = (cells, isHeader, hl) => {
      const wrapped = colW.map((cw, i) => wrapFit(String(cells?.[i] ?? ''), cw - 2 * PADX, SIZE, isHeader));
      const lines = Math.max(1, ...wrapped.map((l) => l.length));
      const rowH = lines * LH + 2 * PADY;
      if (isHeader) doc.rect(M, y, avail, rowH, { fill: [226, 226, 226] });
      else if (hl) doc.rect(M, y, avail, rowH, { fill: [255, 246, 204] });
      let x = M;
      wrapped.forEach((ls, i) => {
        ls.forEach((ln, k) => doc.text(x + PADX, y + PADY + (k + 1) * LH - 2, ln, { size: SIZE, bold: isHeader }));
        x += colW[i];
      });
      y += rowH;
      doc.line(M, y, M + avail, y, { color: [200, 200, 200], width: 0.4 });
      return y;
    };
    startPage();
    const body = rows.slice(hasHeader ? sh.headerRow + 1 : 1);
    const hl = sh.hlRows ?? new Set();
    const offset = hasHeader ? sh.headerRow + 1 : 1;
    if (!body.length) doc.text(M, y + 12, 'Sense dades per mostrar.', { size: 9 });
    body.forEach((cells, idx) => {
      const need = (() => {
        const ls = colW.map((cw, i) => wrapFit(String(cells?.[i] ?? ''), cw - 2 * PADX, SIZE).length);
        return Math.max(1, ...ls) * LH + 2 * PADY;
      })();
      if (y + need > H - M - FOOT) { startPage(); }
      drawRow(cells, false, hl.has(idx + offset));
    });
  }
  doc.forEachPage((n, total) => {
    doc.text(W - M, H - 10, `${footerTitle ? footerTitle + ' · ' : ''}pàgina ${n} de ${total}`, { size: 7, color: [120, 120, 120], align: 'right' });
  });
  return doc.build();
}
