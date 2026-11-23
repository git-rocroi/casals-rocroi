import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWeeks, pickSeasonYear, todayISO } from '../src/lib/calendar.js';

test('2026 reprodueix exactament les 11 setmanes de l\'especificació original', () => {
  const w = buildWeeks(2026);
  assert.deepEqual(w.map((x) => x.label), [
    '22 al 26 de juny', '29 de juny al 3 de juliol', '6 al 10 de juliol', '13 al 17 de juliol', '20 al 24 de juliol',
    '27 al 31 de juliol', '3 al 7 d\'agost', '10 al 14 d\'agost', '17 al 21 d\'agost', '24 al 28 d\'agost',
    '31 d\'agost al 4 de setembre',
  ]);
  assert.deepEqual(w.map((x) => x.id), Array.from({ length: 11 }, (_, i) => `w${String(i + 1).padStart(2, '0')}`));
  assert.equal(w[0].start, '2026-06-22');
  assert.equal(w[10].end, '2026-09-04');
});

test('altres anys: sempre dilluns-divendres consecutius i cobrint de la setmana del 22 de juny a la de l\'1 de setembre', () => {
  for (let y = 2024; y <= 2040; y++) {
    const w = buildWeeks(y);
    assert.ok(w.length >= 10 && w.length <= 12, `${y}: ${w.length} setmanes`);
    for (const [i, x] of w.entries()) {
      assert.equal(new Date(x.start + 'T00:00:00Z').getUTCDay(), 1, `${y} ${x.id} no comença en dilluns`);
      assert.equal(new Date(x.end + 'T00:00:00Z').getUTCDay(), 5, `${y} ${x.id} no acaba en divendres`);
      if (i) assert.equal((new Date(x.start) - new Date(w[i - 1].start)) / 86400000, 7);
    }
    // la primera setmana conté (o és la següent laboral a) el 22 de juny; l'última, l'1 de setembre
    assert.ok(w[0].end >= `${y}-06-22` && w[0].start <= `${y}-06-24`, `${y} inici ${w[0].start}`);
    assert.ok(w.at(-1).end >= `${y}-09-01` && w.at(-1).start <= `${y}-09-03`, `${y} final ${w.at(-1).end}`);
  }
  // casos concrets
  assert.equal(buildWeeks(2027)[0].start, '2027-06-21'); // 22/06/2027 és dimarts
  assert.equal(buildWeeks(2027).at(-1).end, '2027-09-03');
  assert.equal(buildWeeks(2025)[0].start, '2025-06-23'); // 22/06/2025 és diumenge -> dilluns següent
  assert.equal(buildWeeks(2025).at(-1).start, '2025-09-01'); // 1/09/2025 és dilluns
  assert.equal(buildWeeks(2027)[0].label, '21 al 25 de juny');
});

test('l\'any de temporada és l\'en curs fins que acaba i després el següent', () => {
  assert.equal(pickSeasonYear('2026-01-10'), 2026);
  assert.equal(pickSeasonYear('2026-07-10'), 2026);
  assert.equal(pickSeasonYear('2026-09-04'), 2026);
  assert.equal(pickSeasonYear('2026-09-05'), 2027);
  assert.equal(pickSeasonYear('2026-11-23'), 2027);
});

test('todayISO retorna AAAA-MM-DD', () => {
  assert.match(todayISO('Europe/Madrid'), /^\d{4}-\d{2}-\d{2}$/);
});
