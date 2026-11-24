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

export function createPdf({ title = '', author = '' } = {}) {
  const pages = [];
  let cur = null;
  const num = (n) => (Math.round(n * 100) / 100).toString();
  const rgb = ([r, g, b]) => `${num(r / 255)} ${num(g / 255)} ${num(b / 255)}`;

  const api = {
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
      cur.push(Buffer.from(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${num(px)} ${num(PAGE.h - y)} Td (`, 'latin1'), encode(str), Buffer.from(') Tj ET\n', 'latin1'));
    },
    rect(x, y, w, h, { fill = null, stroke = null, lineWidth = 0.6 } = {}) {
      let op = `${num(x)} ${num(PAGE.h - y - h)} ${num(w)} ${num(h)} re `;
      if (fill) op = `${rgb(fill)} rg ` + op + (stroke ? `${rgb(stroke)} RG ${lineWidth} w B\n` : 'f\n');
      else op = `${rgb(stroke ?? [0, 0, 0])} RG ${lineWidth} w ` + op + 'S\n';
      cur.push(Buffer.from(op, 'latin1'));
    },
    line(x1, y1, x2, y2, { color = [190, 190, 190], width = 0.5 } = {}) {
      cur.push(Buffer.from(`${rgb(color)} RG ${width} w ${num(x1)} ${num(PAGE.h - y1)} m ${num(x2)} ${num(PAGE.h - y2)} l S\n`, 'latin1'));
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
        add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`);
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
