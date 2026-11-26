import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, fmtDay, reminderDue, fill } from '../src/lib/notify.js';

test('recordatori 15 dies abans del primer dia de casal', () => {
  assert.equal(addDays('2027-06-22', -15), '2027-06-07');
  assert.equal(reminderDue('2027-06-22', '2027-06-06'), false);
  assert.equal(reminderDue('2027-06-22', '2027-06-07'), true);
  assert.equal(reminderDue('2027-06-22', '2027-06-21'), true);
  assert.equal(reminderDue('2027-06-22', '2027-06-22'), false, 'no després del primer dia');
  assert.equal(reminderDue(null, '2027-06-10'), false);
});

test('plantilles: variables i format de data', () => {
  assert.equal(fmtDay('2027-06-22'), '22/06/2027');
  assert.equal(fill('Hola {tutor}, {infant} · {inici} · {desconeguda}.', { tutor: 'Anna', infant: 'Pau', inici: '22/06/2027' }), 'Hola Anna, Pau · 22/06/2027 · .');
});
