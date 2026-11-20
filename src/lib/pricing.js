const cents = (n) => Math.round(Number(n) * 100);
export const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Càlcul econòmic (Bloc F). Treballa en cèntims enters per evitar errors de coma flotant.
 *  suma_dinars = setmanes*48 + dies*11
 *  preu_casal  = suma_matins + suma_tardes
 *  descompte   = dte% sobre (preu_casal [+ dinars], segons catalog.discounts.applies_to)
 *  valor_total = preu_casal + suma_dinars - descompte
 * El dte% és: l'override de l'admin si n'hi ha; si no, 10% si és família monoparental
 * i l'admin ha validat el document acreditatiu; si no, 0.
 */
export function computeEconomy(rec, catalog) {
  const t = catalog.tariffs;
  const cal = rec.calendar ?? {};
  let pendents = false;

  const priceMati = (week) => {
    const type = cal.tipus_per_setmana?.[week] || cal.tipus_casal;
    const tar = t.mati?.[type];
    return tar?.overrides?.[week] ?? tar?.per_week;
  };
  let mati = 0;
  for (const w of cal.setmanes_mati ?? []) {
    const p = priceMati(w);
    if (p == null) pendents = true;
    else mati += cents(p);
  }
  let tarda = 0;
  for (const w of cal.setmanes_tarda ?? []) {
    const p = t.tarda?.overrides?.[w] ?? t.tarda?.per_week;
    if (p == null) pendents = true;
    else tarda += cents(p);
  }
  let dinars = 0;
  if (cal.requereix_dinar === true) {
    dinars =
      (cal.dinar_setmanes_completes?.length ?? 0) * cents(t.lunch.per_week) +
      (cal.dinar_dies_concrets?.length ?? 0) * cents(t.lunch.per_day);
  }

  const preuCasal = mati + tarda;
  const override = rec.admin?.dte_override;
  let pct = 0;
  let dteOrigen = 'cap';
  if (override !== null && override !== undefined) {
    pct = override;
    dteOrigen = 'admin';
  } else if (rec.es_familia_monoparental === true && rec.docs?.monoparental?.status === 'validat') {
    pct = catalog.discounts.monoparental_percent;
    dteOrigen = 'monoparental';
  }
  const base = catalog.discounts.applies_to === 'casal' ? preuCasal : preuCasal + dinars;
  const descompte = Math.round((base * pct) / 100);
  const total = preuCasal + dinars - descompte;

  return {
    suma_matins: mati / 100,
    suma_tardes: tarda / 100,
    preu_casal: preuCasal / 100,
    suma_dinars: dinars / 100,
    dte_percentatge: pct,
    dte_origen: dteOrigen,
    descompte: descompte / 100,
    valor_total: total / 100,
    tarifes_pendents: pendents,
  };
}
