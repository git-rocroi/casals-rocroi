import { subvencioEconomy, DIES_PCT_DEFAULT } from './subsidy-rules.js';
const cents = (n) => Math.round(Number(n) * 100);
export const round2 = (n) => Math.round(n * 100) / 100;
const eur = (c) => c / 100;

export const acceptedQuote = (rec) => rec.contract?.quotes?.find((q) => q.status === 'acceptat') ?? null;

/**
 * Preu (en cèntims) de n setmanes a partir d'una llista de preus totals per a 1..m setmanes (arr[0] = 1 setmana).
 * Per a n > m, l'increment de la darrera setmana de la taula (preu(m) - preu(m-1)) es manté per a cada setmana
 * següent, sense tornar-lo a reduir (p. ex. amb m=5: cada setmana a partir de la 6a costa preu(5) - preu(4)).
 * Retorna null si falta algun preu (tarifa no configurada).
 */
/** Llindar de setmanes (matí + tarda, diferents) a partir del qual es prepara una segona samarreta. */
/** Extres de servei de dinar: només existeixen amb dinar (per setmana o per dia). */
export const isDinarUnit = (u) => u === 'dinar_setmana' || u === 'dinar_dia';

export function segonaSamarretaMin(catalog) {
  return Number(catalog?.segona_samarreta_min_setmanes) > 0 ? Number(catalog.segona_samarreta_min_setmanes) : 4;
}

/** Cert si la inscripció té prou setmanes per a la segona samarreta (sense cost). */
export function segonaSamarreta(cal, min = 4) {
  const n = new Set([...(cal?.setmanes_mati ?? []), ...(cal?.setmanes_tarda ?? [])]).size;
  return n >= min;
}

export function bundlePrice(arr, n) {
  if (n <= 0) return 0;
  if (!Array.isArray(arr) || !arr.length) return null;
  const m = arr.length;
  const pm = arr[Math.min(n, m) - 1];
  if (pm === null || pm === undefined || pm === '') return null;
  if (n <= m) return cents(pm);
  const prev = m >= 2 ? arr[m - 2] : 0;
  if (m >= 2 && (prev === null || prev === undefined || prev === '')) return null;
  const inc = cents(pm) - cents(prev);
  return cents(pm) + (n - m) * inc;
}

/** Tarifa vigent en una data: la primera la data límit (inclosa) de la qual no s'ha superat; l'última no en té. */
export function pickTier(tiers, dateISO) {
  for (const t of tiers) if (t.until && dateISO <= t.until) return t;
  return tiers[tiers.length - 1];
}

/**
 * Part "bruta" del preu, que depèn només de les tarifes, del calendari i de la tarifa aplicada
 * (és el que es congela quan la família accepta el pressupost).
 */
export function computeGross(cal, T, tierId, weeks = []) {
  const wlabel = (id) => weeks.find((w) => w.id === id)?.label ?? id;
  const list = (ids) => ids.map(wlabel).join('; ');
  let pendents = false;
  const lines = [];
  const price = (arr, n) => {
    const p = bundlePrice(arr, n);
    if (p === null) {
      pendents = true;
      return 0;
    }
    return p;
  };

  // matí, agrupat per grup de tarifa (diversos tipus de casal comparteixen preu)
  const typeOf = (w) => cal.tipus_per_setmana?.[w] || cal.tipus_casal || '';
  const byGroup = {};
  for (const w of cal.setmanes_mati ?? []) {
    const type = typeOf(w);
    if (!type) continue; // formulari incomplet: encara no s'ha triat el tipus
    const g = Object.hasOwn(T.type_group, type) ? T.type_group[type] : null;
    if (!g) {
      pendents = true; // tipus de casal sense tarifa (p. ex. SUMMER CAMP)
      continue;
    }
    (byGroup[g] ??= []).push(w);
  }
  // dies d'assistència per setmana de matí: el preu de cada setmana és el percentatge dels dies que hi va
  const nDies = (w) => cal.dies_setmana?.[w]?.length ?? 5;
  const factorDies = (w) => (T.dies_pct?.[nDies(w)] ?? DIES_PCT_DEFAULT[nDies(w)] ?? 100) / 100;
  let mati = 0;
  for (const [g, ws] of Object.entries(byGroup)) {
    // cada setmana (per posició dins del grup) té el seu preu: la diferència entre el paquet de k i de k-1 setmanes
    let amount = 0;
    ws.forEach((w, i) => {
      const pk = bundlePrice(T.prices.mati[g]?.[tierId], i + 1);
      const pPrev = bundlePrice(T.prices.mati[g]?.[tierId], i);
      if (pk === null || pPrev === null) { pendents = true; return; }
      amount += (pk - pPrev) * factorDies(w);
    });
    amount = Math.round(amount);
    mati += amount;
    const types = [...new Set(ws.map(typeOf))];
    const parcials = ws.some((w) => nDies(w) < 5);
    lines.push({ key: 'mati', concept: `Matí — ${types.join(' / ')} (${ws.length} setm.)${parcials ? ' · dies parcials' : ''}`, detail: list(ws), amount: eur(amount) });
  }

  const tardaWeeks = cal.setmanes_tarda ?? [];
  const tarda = price(T.prices.tarda[tierId], tardaWeeks.length);
  if (tardaWeeks.length) lines.push({ key: 'tarda', concept: `Tardes 14h a 17h (${tardaWeeks.length} setm.)`, detail: list(tardaWeeks), amount: eur(tarda) });

  let dinars = 0;
  const lunchWeeks = cal.requereix_dinar === true ? cal.dinar_setmanes_completes ?? [] : [];
  const lunchDays = cal.requereix_dinar === true ? cal.dinar_dies_concrets ?? [] : [];
  if (lunchWeeks.length) {
    const a = lunchWeeks.length * cents(T.lunch.per_week);
    dinars += a;
    lines.push({ key: 'dinar_setmanes', concept: `Servei de dinar — setmanes completes (${lunchWeeks.length} x ${T.lunch.per_week} EUR)`, detail: list(lunchWeeks), amount: eur(a) });
  }
  if (lunchDays.length) {
    const a = lunchDays.length * cents(T.lunch.per_day);
    dinars += a;
    lines.push({ key: 'dinar_dies', concept: `Servei de dinar — dies solts (${lunchDays.length} x ${T.lunch.per_day} EUR)`, detail: lunchDays.map((d) => d.split('-').reverse().join('/')).join(', '), amount: eur(a) });
  }

  // extres del catàleg (samarreta, material, menús…): preu fix per inscripció o per setmana de casal
  let extres = 0;
  const distinctWeeks = new Set([...(cal.setmanes_mati ?? []), ...(cal.setmanes_tarda ?? [])]).size;
  for (const x of T.extras ?? []) {
    if (!x.active || !(cal.extras ?? []).includes(x.id)) continue;
    // extres de dinar (p. ex. menú halal): només amb servei de dinar, per setmana de dinar
    if (isDinarUnit(x.unit) && cal.requereix_dinar !== true) continue;
    // dies de dinar: 5 per cada setmana completa de dinar + els dies solts
    const qty = x.unit === 'setmana' ? distinctWeeks : x.unit === 'dinar_setmana' ? lunchWeeks.length : x.unit === 'dinar_dia' ? lunchWeeks.length * 5 + lunchDays.length : 1;
    if (!qty) continue;
    const a = qty * cents(x.price);
    extres += a;
    const per = x.unit === 'setmana' ? ` (${qty} setm. x ${x.price} EUR)` : x.unit === 'dinar_setmana' ? ` (${qty} setm. de dinar x ${x.price} EUR)` : x.unit === 'dinar_dia' ? ` (${qty} dies de dinar x ${x.price} EUR)` : '';
    lines.push({ key: 'extra', concept: x.label + per, detail: '', amount: eur(a) });
  }

  // descompte "casal tot el dia + dinar": setmanes amb matí + tarda + dinar de setmana completa
  let combo = 0;
  if (lunchWeeks.length) {
    const tardaSet = new Set(tardaWeeks);
    const lunchSet = new Set(lunchWeeks);
    for (const [g, ws] of Object.entries(byGroup)) {
      // només les setmanes completes (5 dies) poden tenir el descompte de tot el dia
      const full = ws.filter((w) => tardaSet.has(w) && lunchSet.has(w) && nDies(w) === 5);
      const k = full.length;
      if (!k) continue;
      const allDay = bundlePrice(T.prices.tot_dia[g]?.[tierId], k);
      const m = bundlePrice(T.prices.mati[g]?.[tierId], k);
      const t = bundlePrice(T.prices.tarda[tierId], k);
      if (allDay === null || m === null || t === null) {
        pendents = true;
        continue;
      }
      combo += Math.max(0, m + t + k * cents(T.lunch.per_week) - allDay);
    }
    if (combo) lines.push({ key: 'combo', concept: 'Descompte casal tot el dia + dinar', detail: '', amount: -eur(combo) });
  }

  return {
    suma_matins: eur(mati),
    suma_tardes: eur(tarda),
    suma_dinars: eur(dinars),
    suma_extres: eur(extres),
    descompte_tot_dia: eur(combo),
    tarifes_pendents: pendents,
    lines,
  };
}

/**
 * Càlcul econòmic complet (Bloc F). Treballa en cèntims.
 *  preu_casal  = suma_matins + suma_tardes
 *  total_brut  = preu_casal + suma_dinars - descompte_tot_dia
 *  descompte   = dte% (override admin; si no, monoparental validat) sobre el total brut (o sobre el casal, segons discounts.applies_to)
 *  valor_total = total_brut - descompte
 * La tarifa és: l'override de l'admin; si no, la fixada en acceptar el pressupost; si no, la vigent a `refDate`.
 * Un pressupost acceptat congela la part bruta (si es canvien les tarifes després, no varia).
 */
/** Text que s'imprimeix a la factura/pressupost segons l'origen del descompte. */
export const origenTxt = (o) => ({
  monoparental: ' (família monoparental)',
  germans: ' (germans al campus)',
  'monoparental+germans': ' (família monoparental i germans)',
  codi: ' (codi de descompte)',
}[o] ?? '');

/**
 * rank: posició del infant entre els germans que compleixen condicions (0 = primer, sense descompte;
 * 1 o més = a partir del segon, amb descompte de germans). -1 si no aplica.
 */
export function computeEconomy(rec, catalog, refDate, rank = -1) {
  const T = catalog.tariffs;
  const override = T.tiers.find((t) => t.id === rec.admin?.tier_override);
  const accepted = acceptedQuote(rec);
  const locked = T.tiers.find((t) => t.id === rec.contract?.locked_tier);
  const tier = override ?? locked ?? pickTier(T.tiers, refDate);
  const frozen = accepted?.gross && !override;
  const g = frozen ? accepted.gross : computeGross(rec.calendar ?? {}, T, tier.id, catalog.weeks);

  // baixes per dies: el cost dels dies cancel·lats surt del preu; la part no retornada (penalització) es deu
  const bx = rec.baixes ?? [];
  const bCasal = bx.reduce((s, b) => s + cents(b.casal), 0);
  const bDinar = bx.reduce((s, b) => s + cents(b.dinar), 0);
  const bPen = bx.reduce((s, b) => s + cents(b.penalty), 0);
  const bRet = bx.reduce((s, b) => s + cents(b.refund), 0);
  const preuCasal = cents(g.suma_matins) + cents(g.suma_tardes) - bCasal;
  const dinars = cents(g.suma_dinars) - bDinar;
  const extres = cents(g.suma_extres ?? 0);
  const combo = cents(g.descompte_tot_dia);
  const totalBrut = preuCasal + dinars + extres - combo;

  const dteOverride = rec.admin?.dte_override;
  const mono = rec.es_familia_monoparental === true && rec.docs?.monoparental?.status === 'validat';
  const germans = rank >= 1;
  let pct = 0;
  let dteOrigen = 'cap';
  if (dteOverride !== null && dteOverride !== undefined) {
    pct = dteOverride;
    dteOrigen = 'admin';
  } else {
    // descomptes familiars (germans, monoparental) i codi: s'aplica només el més alt
    const familiar = (mono ? T.discounts.monoparental_percent : 0) + (germans ? (T.discounts.germans_percent ?? 10) : 0);
    const codi = rec.codi?.pct ?? 0;
    if (codi > familiar) {
      pct = codi;
      dteOrigen = 'codi';
    } else {
      pct = familiar;
      dteOrigen = mono && germans ? 'monoparental+germans' : mono ? 'monoparental' : germans ? 'germans' : 'cap';
    }
  }
  // els descomptes només s'apliquen al preu del casal (sense dinars, extres ni la combinació tot el dia)
  const base = preuCasal - combo;
  const descompte = Math.round((base * pct) / 100);

  return {
    suma_matins: g.suma_matins,
    suma_tardes: g.suma_tardes,
    preu_casal: eur(preuCasal),
    suma_dinars: eur(dinars),
    suma_extres: g.suma_extres ?? 0,
    descompte_tot_dia: g.descompte_tot_dia,
    total_brut: eur(totalBrut),
    dte_percentatge: pct,
    dte_origen: dteOrigen,
    descompte: eur(descompte),
    valor_total: eur(totalBrut - descompte),
    ...subvencioEconomy(rec, eur(totalBrut - descompte)),
    tarifa: tier.id,
    tarifa_label: tier.label,
    tarifa_until: tier.until,
    tarifa_manual: !!override,
    congelat: !!frozen,
    tarifes_pendents: !!g.tarifes_pendents,
    lines: g.lines ?? [],
    baixes: {
      dies: bx.length, casal: eur(bCasal), dinar: eur(bDinar), penalitzacio: eur(bPen), retornable_previst: eur(bRet),
      detall: bx.map((b) => ({ date: b.date, tipus: b.tipus, pct: b.pct, refund: b.refund, penalty: b.penalty })),
    },
  };
}
