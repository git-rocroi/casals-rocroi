import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeGroups, avisosAmics, codiGrup, normNom } from '../src/lib/grouping.js';

const nens = (n, edat, prefix = 'Nen', mati = true, tarda = false) =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i + 1).padStart(2, '0')}`, nom: `${prefix}${String(i + 1).padStart(2, '0')} Cognom`, edat, mati, tarda, amics: [] }));

test('12 infants de 9 anys fan dos grups de 6', () => {
  const items = nens(12, 9);
  const p = proposeGroups(items);
  assert.equal(p.groups.length, 2);
  assert.deepEqual(p.groups.map((g) => g.ids.length), [6, 6]);
  assert.deepEqual(p.groups.map((g) => g.code), ['M09A', 'M09B']);
});

test('7 infants de 9 anys caben en un sol grup (màxim 10 per a les edats que no són de 4 a 6 anys)', () => {
  const p = proposeGroups(nens(7, 9));
  assert.deepEqual(p.groups.map((g) => g.ids.length), [7]);
});

test('de 4 a 6 anys el màxim és 6: 7 infants de 5 anys fan dos grups (4 i 3)', () => {
  const p = proposeGroups(nens(7, 5));
  assert.deepEqual(p.groups.map((g) => g.ids.length).sort(), [3, 4]);
});

test('a partir de 7 anys el màxim és 10: 11 infants de 8 anys fan dos grups (6 i 5)', () => {
  const p = proposeGroups(nens(11, 8));
  assert.deepEqual(p.groups.map((g) => g.ids.length).sort((a, b) => b - a), [6, 5]);
});

test('edats diferents van a grups diferents, mai barrejades', () => {
  const items = [...nens(2, 9, 'A'), ...nens(2, 10, 'B')];
  const p = proposeGroups(items);
  const edatDeCodi = new Map(p.groups.map((g) => [g.code, g.edat]));
  for (const g of p.groups) for (const id of g.ids) assert.equal(items.find((i) => i.id === id).edat, g.edat);
  assert.equal(edatDeCodi.size, 2);
});

test('un amic de la mateixa edat s\'ajunta al mateix grup si hi ha lloc', () => {
  const items = nens(7, 9); // grups 4 i 3
  items[0].amics = ['Nen07 Cognom']; // el 7è és al grup petit
  const p = proposeGroups(items);
  assert.equal(p.codes.get(items[0].id).mati, p.codes.get(items[6].id).mati, 'mateix grup');
  assert.equal(p.avisos.get(items[0].id), undefined, 'sense avisos');
});

test('amic de diferent edat genera avís', () => {
  const items = [
    { id: 'x', nom: 'Pau Garcia', edat: 9, mati: true, tarda: false, amics: ['Lluc Ruiz'] },
    { id: 'y', nom: 'Lluc Ruiz', edat: 11, mati: true, tarda: false, amics: [] },
  ];
  const p = proposeGroups(items);
  assert.match(p.avisos.get('x').join(' '), /Lluc Ruiz té 11 anys/);
});

test('amic en un grup ple que no es pot moure genera avís de no ser al mateix grup', () => {
  // 20 de 9 anys: dos grups de 10 plens. Els amics estan separats i cap grup té lloc.
  const items = nens(20, 9, 'A');
  items[0].amics = ['A12 Cognom'];
  const p = proposeGroups(items);
  assert.notEqual(p.codes.get(items[0].id).mati, p.codes.get(items[11].id).mati);
  assert.match(p.avisos.get(items[0].id).join(' '), /No és al mateix grup que A12 Cognom/);
});

test('amic que no fa el mateix torn genera avís', () => {
  const items = [
    { id: 'x', nom: 'Pau Garcia', edat: 9, mati: true, tarda: false, amics: ['Lluc Ruiz'] },
    { id: 'y', nom: 'Lluc Ruiz', edat: 9, mati: false, tarda: true, amics: [] },
  ];
  const p = proposeGroups(items);
  assert.match(p.avisos.get('x').join(' '), /no fa el mateix torn/);
});

test('infant sense edat no es pot agrupar i no trenca la proposta', () => {
  const items = [...nens(2, 9), { id: 'sense', nom: 'Sense Edat', edat: null, mati: true, tarda: false, amics: [] }];
  const p = proposeGroups(items);
  assert.equal(p.codes.get('sense'), undefined);
  assert.equal(p.groups.reduce((a, g) => a + g.ids.length, 0), 2);
});

test('codis i normalització', () => {
  assert.equal(codiGrup('mati', 9, 0), 'M09A');
  assert.equal(codiGrup('tarda', 12, 2), 'T12C');
  assert.equal(normNom('  Lluís   Ruíz '), 'lluis ruiz');
});

test('avisosAmics amb codis assignats', () => {
  const items = [
    { id: 'x', nom: 'Pau', edat: 9, mati: true, tarda: false, amics: ['Lluc'] },
    { id: 'y', nom: 'Lluc', edat: 9, mati: true, tarda: false, amics: [] },
  ];
  const av = avisosAmics(items, (it) => (it.id === 'x' ? 'M09A' : 'M09B'));
  assert.match(av.get('x')[0], /No és al mateix grup que Lluc/);
  assert.equal(avisosAmics(items, () => 'M09A').get('x'), undefined);
});

test('amics d\'un any de diferència: el petit s\'uneix al grup del gran', () => {
  const items = [
    { id: 'petit', nom: 'Pau', edat: 8, mati: true, tarda: false, amics: ['Marc'] },
    { id: 'gran', nom: 'Marc', edat: 9, mati: true, tarda: false, amics: [] },
    ...nens(3, 9, 'G'),
  ];
  const p = proposeGroups(items);
  const codi = p.codes.get('petit').mati;
  assert.equal(codi, p.codes.get('gran').mati);
  assert.equal(p.groups.find((g) => g.code === codi).edat, 9);
  assert.equal(p.avisos.get('petit'), undefined);
});

test('amics de més d\'un any de diferència: no s\'ajunten i es marca avís', () => {
  const items = [
    { id: 'petit', nom: 'Pau', edat: 7, mati: true, tarda: false, amics: ['Marc'] },
    { id: 'gran', nom: 'Marc', edat: 9, mati: true, tarda: false, amics: [] },
  ];
  const p = proposeGroups(items);
  assert.notEqual(p.codes.get('petit').mati, p.codes.get('gran').mati);
  assert.ok(p.avisos.get('petit')?.some((t) => t.includes('9 anys')));
});
