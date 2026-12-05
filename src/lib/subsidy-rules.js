/**
 * Regles de subvenció (sense dependències, per poder-les importar des de pricing.js).
 *
 * Canviar aquí si l'organització decideix una altra cosa:
 *  - percentatges: els que l'admin pot assignar a una inscripció (0 = sense subvenció).
 *  - total_pagat: què mostra el camp "Total pagat" del justificant:
 *      'part_familia' -> només el que paga la família (0 € amb el 100 %, el 25 % del preu amb el 75 %)
 *      'preu_total'   -> el preu total del casal (la subvenció no es veu al document)
 */
export const SUBVENCIO = {
  percentatges: [75, 100],
  total_pagat: 'part_familia',
};

const cents = (n) => Math.round(n * 100) / 100;

/** Dies de la setmana de casal (matí). Per defecte, els 5 dies. */
export const DIES_SETMANA = ['DLL', 'DM', 'DX', 'DJ', 'DV'];
/** Percentatge del preu setmanal segons els dies d'assistència (editable des de l'admin). */
// cada dia que no hi va resta el 20 % del preu de la setmana
export const DIES_PCT_DEFAULT = { 1: 20, 2: 40, 3: 60, 4: 80, 5: 100 };

/** Afegeix a l'economia la part subvencionada i la que paga la família, sobre el valor total (ja amb descomptes i baixes). */
export function subvencioEconomy(rec, valorTotal) {
  const pct = SUBVENCIO.percentatges.includes(rec?.subvencio?.pct) ? rec.subvencio.pct : 0;
  const importSubvencio = cents((valorTotal * pct) / 100);
  return {
    subvencio_pct: pct,
    import_subvencio: importSubvencio,
    familia_paga: cents(valorTotal - importSubvencio),
  };
}

/** Import que es mostra com a "Total pagat" del justificant de subvenció. */
export function justificantTotalPagat(eco) {
  return SUBVENCIO.total_pagat === 'preu_total' ? eco.valor_total : eco.familia_paga;
}
