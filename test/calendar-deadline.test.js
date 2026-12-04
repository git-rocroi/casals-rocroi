import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWeeks, closedWeeksChanged, weekIsClosed } from '../src/lib/calendar.js';

const weeks = buildWeeks(2026);
const w1 = weeks[0]; // 22 al 26 de juny 2026 (dilluns)
const sel = (over = {}) => ({ setmanes_mati: [], setmanes_tarda: [], dinar_setmanes_completes: [], dinar_dies_concrets: [], tipus_per_setmana: {}, ...over });

test('tancament: dijous anterior a les 00:00 (w1 de 2026 tanca el 18 de juny)', () => {
  assert.equal(w1.tanca, '2026-06-18');
  assert.equal(weekIsClosed(w1, '2026-06-17'), false); // dimecres: encara obert
  assert.equal(weekIsClosed(w1, '2026-06-18'), true);  // dijous 00:00: tancat
});

test('canvis a setmanes obertes no són bloquejats; a setmanes tancades sí (afegir, treure, tipus i dinar)', () => {
  const now = '2026-06-10';
  assert.deepEqual(closedWeeksChanged(sel(), sel({ setmanes_mati: [w1.id] }), weeks, now), []);
  const now2 = '2026-06-19';
  assert.deepEqual(closedWeeksChanged(sel(), sel({ setmanes_mati: [w1.id] }), weeks, now2).map((w) => w.id), [w1.id]);
  assert.deepEqual(closedWeeksChanged(sel({ setmanes_tarda: [w1.id] }), sel(), weeks, now2).map((w) => w.id), [w1.id]);
  assert.deepEqual(closedWeeksChanged(sel({ tipus_per_setmana: { [w1.id]: 'a' } }), sel({ tipus_per_setmana: { [w1.id]: 'b' } }), weeks, now2).map((w) => w.id), [w1.id]);
  // dia solt de dinar dins la setmana tancada
  assert.deepEqual(closedWeeksChanged(sel(), sel({ dinar_dies_concrets: [w1.start] }), weeks, now2).map((w) => w.id), [w1.id]);
});

test('una setmana sense cap canvi no es considera tancada encara que estigui tancada', () => {
  const same = sel({ setmanes_mati: [w1.id] });
  assert.deepEqual(closedWeeksChanged(same, sel({ setmanes_mati: [w1.id] }), weeks, '2026-12-05'), []);
});

test('el catàleg marca les setmanes tancades amb el camp tanca (ISO)', () => {
  for (const w of weeks) assert.match(w.tanca, /^\d{4}-\d{2}-\d{2}$/);
});
