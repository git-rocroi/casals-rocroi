import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeEconomy, bundlePrice, pickTier } from '../src/lib/pricing.js';
import { mergeTariffs, shiftYears, createTariffs } from '../src/lib/tariffs.js';
import { createStore } from '../src/lib/store.js';
import { loadConfig } from '../src/config.js';

const DEF = JSON.parse(await fs.readFile(new URL('../config/tariffs.default.json', import.meta.url), 'utf8'));
const XLS = JSON.parse(await fs.readFile(new URL('./fixtures/tarifes_2026_xlsx.json', import.meta.url), 'utf8'));
const weeks = Array.from({ length: 11 }, (_, i) => ({ id: `w${String(i + 1).padStart(2, '0')}`, label: `setmana ${i + 1}` }));
const catalog = { tariffs: DEF, weeks };
const W = (n) => weeks.slice(0, n).map((w) => w.id);
const TYPE = { esportiu_estiu: 'MATÍ C.ESPORTIU', kids_junior: 'MATÍ C.KIDS', vela_surf: 'MATÍ C.VELA' };
const rec = (cal, extra = {}) => ({ admin: { tier_override: '' }, es_familia_monoparental: false, docs: {}, contract: { quotes: [] }, calendar: { tipus_per_setmana: {}, ...cal }, ...extra });
const withTier = (r, tier) => ({ ...r, admin: { ...r.admin, tier_override: tier } });

test('el motor reprodueix EXACTAMENT les taules de l\'Excel 2026 (matí, tarda, casal+menjador i tot el dia)', () => {
  let checked = 0;
  for (const g of Object.keys(TYPE)) {
    for (const tier of ['pre_ss', 'promo', 'pvp']) {
      for (let n = 1; n <= 5; n++) {
        const ws = W(n);
        const m = computeEconomy(withTier(rec({ tipus_casal: TYPE[g], setmanes_mati: ws }), tier), catalog, '2026-01-01');
        assert.equal(m.valor_total, XLS.mati[g][tier][n - 1], `matí ${g} ${tier} ${n}`);
        const md = computeEconomy(withTier(rec({ tipus_casal: TYPE[g], setmanes_mati: ws, requereix_dinar: true, dinar_setmanes_completes: ws }), tier), catalog, '2026-01-01');
        assert.equal(md.valor_total, XLS.mati_dinar[g][tier][n - 1], `casal+menjador ${g} ${tier} ${n}`);
        const td = computeEconomy(withTier(rec({ tipus_casal: TYPE[g], setmanes_mati: ws, setmanes_tarda: ws, requereix_dinar: true, dinar_setmanes_completes: ws }), tier), catalog, '2026-01-01');
        assert.equal(td.valor_total, XLS.tot_dia[g][tier][n - 1], `tot el dia ${g} ${tier} ${n}`);
        assert.ok(td.descompte_tot_dia > 0);
        checked += 3;
      }
    }
  }
  for (const tier of ['pre_ss', 'promo', 'pvp'])
    for (let n = 1; n <= 5; n++) {
      const t = computeEconomy(withTier(rec({ setmanes_tarda: W(n) }), tier), catalog, '2026-01-01');
      assert.equal(t.valor_total, XLS.tarda[tier][n - 1], `tarda ${tier} ${n}`);
      checked++;
    }
  assert.equal(checked, 3 * 3 * 5 * 3 + 15);
});

test('la tarifa depèn de la data: Pre SS fins l\'1 d\'abril, PROMO fins al 12 de juny, després PVP', () => {
  const t = DEF.tiers;
  assert.equal(pickTier(t, '2026-01-15').id, 'pre_ss');
  assert.equal(pickTier(t, '2026-04-01').id, 'pre_ss');
  assert.equal(pickTier(t, '2026-04-02').id, 'promo');
  assert.equal(pickTier(t, '2026-06-12').id, 'promo');
  assert.equal(pickTier(t, '2026-06-13').id, 'pvp');
  const r = rec({ tipus_casal: 'MATÍ C.VELA', setmanes_mati: W(1) });
  assert.equal(computeEconomy(r, catalog, '2026-03-01').valor_total, 157);
  assert.equal(computeEconomy(r, catalog, '2026-05-01').valor_total, 175);
  assert.equal(computeEconomy(r, catalog, '2026-07-01').valor_total, 194);
  // l'override de l'admin guanya a la data
  assert.equal(computeEconomy(withTier(r, 'pre_ss'), catalog, '2026-07-01').valor_total, 157);
  assert.equal(computeEconomy(withTier(r, 'pre_ss'), catalog, '2026-07-01').tarifa_manual, true);
});

test('més de 5 setmanes: cada setmana extra costa l\'increment de la 5a (40-34=6) sense tornar-lo a reduir; tipus sense tarifa marca pendents', () => {
  assert.equal(bundlePrice([10, 19, 27, 34, 40], 5), 4000);
  assert.equal(bundlePrice([10, 19, 27, 34, 40], 6), 4000 + 600);
  assert.equal(bundlePrice([10, 19, 27, 34, 40], 7), 4000 + 2 * 600);
  assert.equal(bundlePrice([10, 19, 27, 34, 40], 10), 4000 + 5 * 600);
  assert.equal(bundlePrice([10, null, 27], 2), null);
  const six = computeEconomy(withTier(rec({ tipus_casal: 'MATÍ C.ESPORTIU', setmanes_mati: W(6) }), 'pvp'), catalog, '2026-07-01');
  const pv = XLS.mati.esportiu_estiu.pvp;
  assert.equal(six.valor_total, pv[4] + (pv[4] - pv[3]));
  const sc = computeEconomy(rec({ tipus_casal: 'SUMMER CAMP', setmanes_mati: W(2) }), catalog, '2026-07-01');
  assert.equal(sc.tarifes_pendents, true);
  assert.equal(sc.valor_total, 0);
  const noType = computeEconomy(rec({ setmanes_mati: W(2) }), catalog, '2026-07-01');
  assert.equal(noType.tarifes_pendents, false); // formulari incomplet, no és un error de tarifes
});

test('mix de grups i descompte "tot el dia" només a les setmanes que ho combinen tot', () => {
  const r = withTier(rec({
    tipus_casal: 'MATÍ C.KIDS', tipus_per_setmana: { w01: 'MATÍ C.VELA' }, setmanes_mati: ['w01', 'w02', 'w03'],
    setmanes_tarda: ['w01', 'w02'], requereix_dinar: true, dinar_setmanes_completes: ['w01', 'w03'], dinar_dies_concrets: ['2026-07-07'],
  }), 'pvp');
  const e = computeEconomy(r, catalog, '2026-07-01');
  const P = DEF.prices;
  const mati = P.mati.vela_surf.pvp[0] + P.mati.kids_junior.pvp[1];
  assert.equal(e.suma_matins, mati);
  assert.equal(e.suma_tardes, P.tarda.pvp[1]);
  assert.equal(e.suma_dinars, 2 * 48 + 11);
  // només w01 té matí + tarda + dinar de setmana completa (grup vela_surf)
  const disc = P.mati.vela_surf.pvp[0] + P.tarda.pvp[0] + 48 - P.tot_dia.vela_surf.pvp[0];
  assert.equal(e.descompte_tot_dia, disc);
  assert.equal(e.valor_total, e.suma_matins + e.suma_tardes + e.suma_dinars - disc);
});

test('descompte monoparental sobre el total brut; un pressupost acceptat congela la part bruta', () => {
  const base = rec({ tipus_casal: 'MATÍ C.VELA', setmanes_mati: W(2), requereix_dinar: true, dinar_setmanes_completes: W(2) });
  const mono = { ...base, es_familia_monoparental: true, docs: { monoparental: { status: 'validat' } } };
  const e0 = computeEconomy(withTier(base, 'pvp'), catalog, '2026-07-01');
  const e1 = computeEconomy(withTier(mono, 'pvp'), catalog, '2026-07-01');
  assert.equal(e1.dte_percentatge, 10);
  // el descompte només és sobre el casal (sense dinars): 10% de (preu casal - combinació tot el dia)
  assert.ok(Math.abs(e1.descompte - (e1.preu_casal - e1.descompte_tot_dia) * 0.1) < 0.011);
  assert.equal(e1.valor_total, Math.round((e1.total_brut - e1.descompte) * 100) / 100);
  assert.ok(e1.valor_total > e0.valor_total * 0.9, 'els dinars no tenen descompte');
  // congelació: es canvien les tarifes però el pressupost acceptat manté els imports
  const accepted = { ...base, contract: { locked_tier: 'promo', quotes: [{ status: 'acceptat', gross: computeEconomy(withTier(base, 'promo'), catalog, '2026-05-01') }] } };
  const dearer = structuredClone(DEF);
  dearer.prices.mati.vela_surf.promo = dearer.prices.mati.vela_surf.promo.map((x) => x + 50);
  const c2 = { tariffs: dearer, weeks };
  const frozen = computeEconomy(accepted, c2, '2026-12-01');
  assert.equal(frozen.suma_matins, XLS.mati.vela_surf.promo[1]);
  assert.equal(frozen.congelat, true);
  assert.equal(frozen.tarifa, 'promo');
  // sense acceptar, en canvi, sí que es recalcula
  assert.notEqual(computeEconomy(withTier(base, 'promo'), c2, '2026-12-01').suma_matins, XLS.mati.vela_surf.promo[1]);
});

test('germans al campus: a partir del segon 10%; monoparental + germans 20%; només sobre el casal', () => {
  const base = rec({ tipus_casal: 'MATÍ C.VELA', setmanes_mati: W(2), requereix_dinar: true, dinar_setmanes_completes: W(2) });
  const p = withTier(base, 'pvp');
  const primer = computeEconomy(p, catalog, '2026-07-01', 0);
  assert.equal(primer.dte_percentatge, 0);
  const segon = computeEconomy(p, catalog, '2026-07-01', 1);
  assert.equal(segon.dte_percentatge, 10);
  assert.equal(segon.dte_origen, 'germans');
  assert.ok(Math.abs(segon.descompte - (segon.preu_casal - segon.descompte_tot_dia) * 0.1) < 0.011);
  const mono = { ...p, es_familia_monoparental: true, docs: { monoparental: { status: 'validat' } } };
  const ambdos = computeEconomy(mono, catalog, '2026-07-01', 1);
  assert.equal(ambdos.dte_percentatge, 20);
  assert.equal(ambdos.dte_origen, 'monoparental+germans');
  const soloMono = computeEconomy(mono, catalog, '2026-07-01', 0);
  assert.equal(soloMono.dte_percentatge, 10);
  assert.equal(soloMono.dte_origen, 'monoparental');
});

test('descomptes de família editables des de l\'admin: germans i monoparental; valors fora de rang no es desen', () => {
  const { next, errors } = mergeTariffs(DEF, { discounts: { germans_percent: 15, monoparental_percent: 12 } });
  assert.equal(errors.length, 0);
  assert.equal(next.discounts.germans_percent, 15);
  assert.equal(next.discounts.monoparental_percent, 12);
  assert.ok(mergeTariffs(DEF, { discounts: { germans_percent: 120 } }).errors.length);
  // valors antics sense la clau: es completen amb el 10% per defecte
  const old = structuredClone(DEF);
  delete old.discounts.germans_percent;
  assert.equal(mergeTariffs(old, {}).next.discounts.germans_percent, 10);
  // el percentatge nou s'aplica al segon germà, només sobre el casal
  const cat15 = { tariffs: next, weeks };
  const base = rec({ tipus_casal: 'MATÍ C.VELA', setmanes_mati: W(2), requereix_dinar: true, dinar_setmanes_completes: W(2) });
  const segon = computeEconomy(withTier(base, 'pvp'), cat15, '2026-07-01', 1);
  assert.equal(segon.dte_percentatge, 15);
  assert.ok(Math.abs(segon.descompte - (segon.preu_casal - segon.descompte_tot_dia) * 0.15) < 0.011);
});

test('baixes per dies: el cost del dia surt del preu; la penalització es deu; sense baixes no canvia res', () => {
  const base = rec({ tipus_casal: 'MATÍ C.VELA', setmanes_mati: W(2), requereix_dinar: true, dinar_setmanes_completes: W(2) });
  const p = withTier(base, 'pvp');
  const e0 = computeEconomy(p, catalog, '2026-07-01');
  assert.equal(e0.baixes.dies, 0);
  const b = [{ date: '2026-07-06', casal: 10, dinar: 2, pct: 50, refund: 6, penalty: 6 }];
  const e1 = computeEconomy({ ...p, baixes: b }, catalog, '2026-07-01');
  assert.equal(e1.baixes.dies, 1);
  assert.equal(e1.baixes.penalitzacio, 6);
  assert.equal(e1.baixes.retornable_previst, 6);
  assert.ok(Math.abs(e1.preu_casal - (e0.preu_casal - 10)) < 0.011, 'el casal del dia cancel·lat surt del preu');
  assert.ok(Math.abs(e1.suma_dinars - (e0.suma_dinars - 2)) < 0.011, 'el dinar del dia també');
});

test('baixes: regla del 100% (7 dies o més), 50% (6 dies o menys), 0% (dies ja fets) i mèdica 100%', async () => {
  const { refundPct } = await import('../src/lib/inscriptions.js');
  assert.equal(refundPct('2026-07-10', 'antelacio', '2026-07-03'), 100);
  assert.equal(refundPct('2026-07-09', 'antelacio', '2026-07-03'), 50);
  assert.equal(refundPct('2026-07-01', 'antelacio', '2026-07-03'), 0);
  assert.equal(refundPct('2026-07-04', 'medica', '2026-07-03'), 100);
  assert.equal(refundPct('2026-07-01', 'medica', '2026-07-03'), 0);
});

test('editor de tarifes: validació, fusió i inicialització de temporades noves', async () => {
  // validació
  assert.ok(mergeTariffs(DEF, { prices: { tarda: { pvp: [1, 2, 3] } } }).errors.length, 'mida incorrecta');
  assert.ok(mergeTariffs(DEF, { lunch: { per_week: -1 } }).errors.length);
  assert.ok(mergeTariffs(DEF, { lunch: { per_day: 'abc' } }).errors.length);
  assert.ok(mergeTariffs(DEF, { tiers: [{ id: 'pre_ss', until: '2026-07-01' }, { id: 'promo', until: '2026-06-01' }] }).errors.length, 'ordre de dates');
  assert.ok(mergeTariffs(DEF, { tiers: [{ id: 'pre_ss', until: '01/04/2026' }] }).errors.length);
  assert.ok(mergeTariffs(DEF, { discounts: { monoparental_percent: 120 } }).errors.length);
  // fusió correcta, amb coma decimal, i camps desconeguts ignorats
  const ok = mergeTariffs(DEF, { lunch: { per_week: '50,5' }, groups: { hack: 1 }, prices: { tarda: { pvp: [1, 2, 3, 4, ''] } } });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.next.lunch.per_week, 50.5);
  assert.deepEqual(ok.next.prices.tarda.pvp, [1, 2, 3, 4, null]);
  assert.equal(ok.next.groups.hack, undefined);
  assert.equal(DEF.lunch.per_week, 48, 'no muta l\'original');

  // temporada nova: surt de les tarifes de l'any anterior amb les dates mogudes
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tar-'));
  try {
    const store = await createStore(tmp);
    const config = loadConfig({ STORAGE_DIR: tmp });
    const cat26 = { year: 2026 };
    const t26 = createTariffs({ store, catalog: cat26, config });
    await t26.load();
    assert.equal(cat26.tariffs.tiers[0].until, '2026-04-01');
    assert.match(cat26.tariffs._meta.seeded_from, /defecte/);
    await t26.update({ lunch: { per_week: 55 } }, 'admin-1');
    const cat27 = { year: 2027 };
    const t27 = createTariffs({ store, catalog: cat27, config });
    await t27.load();
    assert.equal(cat27.tariffs.year, 2027);
    assert.equal(cat27.tariffs.tiers[0].until, '2027-04-01');
    assert.equal(cat27.tariffs.tiers[1].until, '2027-06-12');
    assert.equal(cat27.tariffs.lunch.per_week, 55, 'hereta els preus editats de l\'any anterior');
    assert.match(cat27.tariffs._meta.seeded_from, /2026/);
    assert.equal(shiftYears(DEF, 2030).tiers[1].until, '2030-06-12');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('dies d\'assistència: cada dia que no hi va resta el 20 % del preu de la setmana; 5 dies és setmana completa; el % és editable', () => {
  const ws = W(2);
  const cal = (dies) => ({ tipus_casal: TYPE.esportiu_estiu, setmanes_mati: ws, dies_setmana: dies });
  const mati = (c, cat = catalog) => computeEconomy(withTier(rec(c), 'pvp'), cat, '2026-01-01').suma_matins;
  const close = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ~ ${b}`);
  // preu de cada setmana per separat (posició 1 i 2 del grup)
  const p1 = mati({ tipus_casal: TYPE.esportiu_estiu, setmanes_mati: [ws[0]] });
  const p2 = mati(cal({})) - p1;
  // 2 setmanes: la 1a amb 1 dia (20 %), la 2a completa
  close(mati(cal({ [ws[0]]: ['DLL'] })), p1 * 0.2 + p2);
  // la 1a amb 2 dies (40 %) i la 2a amb 3 dies (60 %)
  close(mati(cal({ [ws[0]]: ['DLL', 'DM'], [ws[1]]: ['DLL', 'DM', 'DX'] })), p1 * 0.4 + p2 * 0.6);
  // 4 dies = 80 %; 5 dies = setmana completa
  close(mati(cal({ [ws[0]]: ['DLL', 'DM', 'DX', 'DJ'] })), p1 * 0.8 + p2);
  // el percentatge es pot canviar des de l'admin
  const T2 = { ...DEF, dies_pct: { ...DEF.dies_pct, 1: 30 } };
  close(mati(cal({ [ws[0]]: ['DLL'] }), { tariffs: T2, weeks }), p1 * 0.3 + p2);
});

test('dies d\'assistència: el descompte de tot el dia només compta les setmanes completes', () => {
  const ws = W(2);
  const base = { tipus_casal: TYPE.esportiu_estiu, setmanes_mati: ws, setmanes_tarda: ws, requereix_dinar: true, dinar_setmanes_completes: ws };
  const complet = computeEconomy(withTier(rec(base), 'pvp'), catalog, '2026-01-01');
  const parcial = computeEconomy(withTier(rec({ ...base, dies_setmana: { [ws[0]]: ['DLL'] } }), 'pvp'), catalog, '2026-01-01');
  assert.ok(complet.descompte_tot_dia > 0);
  // amb la 1a setmana parcial, només la 2a (completa) pot tenir el descompte
  assert.ok(parcial.descompte_tot_dia > 0 && parcial.descompte_tot_dia < complet.descompte_tot_dia, `${parcial.descompte_tot_dia} < ${complet.descompte_tot_dia}`);
});

test('tarifes: els percentatges per dies es fusionen i es validen (0-100)', () => {
  const { next } = mergeTariffs(DEF, { dies_pct: { 1: 45, 3: 85 } });
  assert.equal(next.dies_pct['1'], 45);
  assert.equal(next.dies_pct['3'], 85);
  assert.equal(next.dies_pct['2'], 40);
  const bad = mergeTariffs(DEF, { dies_pct: { 2: 150 } });
  assert.ok(bad.errors.length > 0);
});

test('extres de dinar (menú halal): només amb servei de dinar i per setmana de dinar', () => {
  const ws = W(3);
  const T = { ...DEF, extras: [{ id: 'halal', label: 'Menú halal', price: 8, unit: 'dinar_setmana', active: true }] };
  const cat = { tariffs: T, weeks };
  const base = { tipus_casal: TYPE.esportiu_estiu, setmanes_mati: ws, requereix_dinar: true, dinar_setmanes_completes: [ws[0], ws[1]] };
  const sense = computeEconomy(withTier(rec({ ...base, extras: [] }), 'pvp'), cat, '2026-01-01');
  const amb = computeEconomy(withTier(rec({ ...base, extras: ['halal'] }), 'pvp'), cat, '2026-01-01');
  assert.equal(amb.valor_total - sense.valor_total, 16);
  assert.ok(amb.lines.some((l) => l.key === 'extra' && /Menú halal/.test(l.concept)));
  // sense servei de dinar l'extra no es cobra
  const noDinar = computeEconomy(withTier(rec({ ...base, requereix_dinar: false, dinar_setmanes_completes: [], extras: ['halal'] }), 'pvp'), cat, '2026-01-01');
  assert.equal(noDinar.lines.filter((l) => l.key === 'extra').length, 0);
});

test('segona samarreta: a partir de 4 setmanes diferents (matí + tarda, sense repetir)', async () => {
  const { segonaSamarreta, segonaSamarretaMin } = await import('../src/lib/pricing.js');
  const ws = W(5).map((x) => x);
  assert.equal(segonaSamarreta({ setmanes_mati: ws.slice(0, 3), setmanes_tarda: [] }, 4), false);
  assert.equal(segonaSamarreta({ setmanes_mati: ws.slice(0, 2), setmanes_tarda: ws.slice(1, 4) }, 4), true);
  assert.equal(segonaSamarreta({ setmanes_mati: ws.slice(0, 3), setmanes_tarda: ws.slice(0, 3) }, 4), false);
  assert.equal(segonaSamarretaMin({}), 4);
  assert.equal(segonaSamarretaMin({ segona_samarreta_min_setmanes: 3 }), 3);
});

test('extres de dinar per dia: 5 dies per setmana completa de dinar més els dies solts', () => {
  const ws = W(3);
  const T = { ...DEF, extras: [{ id: 'halal_dia', label: 'Menú halal', price: 8, unit: 'dinar_dia', active: true }] };
  const cat = { tariffs: T, weeks };
  const base = { tipus_casal: TYPE.esportiu_estiu, setmanes_mati: ws, requereix_dinar: true, dinar_setmanes_completes: [ws[0]], dinar_dies_concrets: [] };
  const sense = computeEconomy(withTier(rec({ ...base, extras: [] }), 'pvp'), cat, '2026-01-01');
  const amb = computeEconomy(withTier(rec({ ...base, extras: ['halal_dia'], dinar_dies_concrets: ['2026-07-07', '2026-07-08'] }), 'pvp'), cat, '2026-01-01');
  const sense2 = computeEconomy(withTier(rec({ ...base, dinar_dies_concrets: ['2026-07-07', '2026-07-08'], extras: [] }), 'pvp'), cat, '2026-01-01');
  // 1 setmana completa (5 dies) + 2 dies solts = 7 dies x 8 €
  assert.equal(amb.valor_total - sense2.valor_total, 56);
  assert.ok(sense.valor_total >= 0);
});
