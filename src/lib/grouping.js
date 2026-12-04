// Agrupació dels infants per setmana i torn (matí / tarda).
// Regles: cada grup té com a màxim 6 infants si són de 4 a 6 anys (els més petits necessiten més atenció) i 10 per a la resta. Són de la mateixa edat exacta. Excepció: un amic d'un any més gran es posa al grup del gran.
// Els amics indicats pels tutors s'intenten posar al mateix grup. Qui no es pot agrupar genera un avís.
// Funcions pures: no toquen disc ni dades; reben i retornen objectes simples.

export const MAX_GRUP_PETIT = 6;
export const MAX_GRUP_GRAN = 10;
/** Màxim d'infants per grup segons l'edat: 6 per a 4-6 anys, 10 per a la resta. */
export const maxPerEdat = (edat) => (edat >= 4 && edat <= 6 ? MAX_GRUP_PETIT : MAX_GRUP_GRAN);
const TORNS = ['mati', 'tarda'];
const LLETRA_TORN = { mati: 'M', tarda: 'T' };
const TORN_TXT = { mati: 'matí', tarda: 'tarda' };

/** Normalitza un nom per comparar-lo (sense accents, minúscules, espais simples). */
export function normNom(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Codi de grup generat: torn + edat + lletra (per exemple M09A, T09B). */
export function codiGrup(torn, edat, index) {
  return `${LLETRA_TORN[torn]}${String(edat).padStart(2, '0')}${String.fromCharCode(65 + index)}`;
}

/**
 * Proposta de grups.
 * items: [{ id, nom, edat, mati, tarda, amics: [str] }]
 * Retorna { codes: Map(id -> { mati?, tarda? }), groups: [{ code, torn, edat, ids }], avisos: Map(id -> [text]) }
 */
export function proposeGroups(items, { maxFor = maxPerEdat } = {}) {
  const codes = new Map();
  const groups = [];
  const porId = new Map(items.map((it) => [it.id, it]));

  for (const torn of TORNS) {
    const byAge = new Map();
    for (const it of items) {
      if (!it[torn] || it.edat === null || it.edat === undefined) continue;
      if (!byAge.has(it.edat)) byAge.set(it.edat, []);
      byAge.get(it.edat).push(it);
    }
    for (const edat of [...byAge.keys()].sort((a, b) => a - b)) {
      const list = byAge.get(edat).sort((a, b) => normNom(a.nom).localeCompare(normNom(b.nom), 'ca'));
      const n = Math.ceil(list.length / maxFor(edat));
      let at = 0;
      for (let c = 0; c < n; c++) {
        const size = Math.floor(list.length / n) + (c < list.length % n ? 1 : 0);
        const ids = list.slice(at, at + size).map((it) => it.id);
        at += size;
        const code = codiGrup(torn, edat, c);
        groups.push({ code, torn, edat, ids });
        for (const id of ids) codes.set(id, { ...(codes.get(id) ?? {}), [torn]: code });
      }
    }
  }

  // Amics: si estan al mateix torn i edat però en grups diferents, intentem ajuntar-los.
  const grupDe = (id, torn) => groups.find((g) => g.torn === torn && g.ids.includes(id));
  const moure = (id, torn, cap) => {
    const origen = grupDe(id, torn);
    if (!origen || origen === cap) return;
    origen.ids = origen.ids.filter((x) => x !== id);
    cap.ids.push(id);
    codes.set(id, { ...(codes.get(id) ?? {}), [torn]: cap.code });
  };
  for (const it of items) {
    for (const amic of it.amics ?? []) {
      for (const o of items.filter((x) => x.id !== it.id && normNom(x.nom) === normNom(amic))) {
        if (Math.abs(o.edat - it.edat) > 1) continue; // més d'un any de diferència: no s'ajunten, es marca com a avís
        for (const torn of TORNS) {
          if (!it[torn] || !o[torn]) continue;
          const gA = grupDe(it.id, torn);
          const gB = grupDe(o.id, torn);
          if (!gA || !gB || gA === gB) continue;
          if (it.edat === o.edat) {
            if (gB.ids.length < maxFor(gB.edat)) moure(it.id, torn, gB);
            else if (gA.ids.length < maxFor(gA.edat)) moure(o.id, torn, gA);
          } else {
            // un any de diferència: el petit s'uneix al grup del gran
            const [petit, gran] = it.edat < o.edat ? [it, o] : [o, it];
            const gGran = grupDe(gran.id, torn);
            if (gGran && gGran.ids.length < maxFor(gGran.edat)) moure(petit.id, torn, gGran);
          }
        }
      }
    }
  }

  return { codes, groups: groups.filter((g) => g.ids.length), avisos: avisosAmics(items, (it, torn) => codes.get(it.id)?.[torn] ?? '') };
}

/**
 * Avisos per amics no agrupats: edat diferent, torn diferent o grup ple.
 * codeOf(item, torn) retorna el codi de grup assignat (buit si no n'hi ha).
 * Retorna Map(id -> [text]). Un amic no inscrit aquesta setmana no genera avís.
 */
export function avisosAmics(items, codeOf) {
  const avisos = new Map();
  const warn = (id, text) => {
    if (!avisos.has(id)) avisos.set(id, []);
    if (!avisos.get(id).includes(text)) avisos.get(id).push(text);
  };
  for (const it of items) {
    for (const amic of it.amics ?? []) {
      for (const o of items.filter((x) => x.id !== it.id && normNom(x.nom) === normNom(amic))) {
        if (Math.abs(o.edat - it.edat) > 1) {
          warn(it.id, `${amic} té ${o.edat} anys: no pot anar al mateix grup`);
          continue;
        }
        const torns = TORNS.filter((t) => it[t] && o[t]);
        if (!torns.length) {
          warn(it.id, `${amic} no fa el mateix torn aquesta setmana`);
          continue;
        }
        for (const torn of torns) {
          const a = codeOf(it, torn);
          const b = codeOf(o, torn);
          if (a && b && a !== b) warn(it.id, `No és al mateix grup que ${amic} (${TORN_TXT[torn]}: ${b})`);
        }
      }
    }
  }
  return avisos;
}
