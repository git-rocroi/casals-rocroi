import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baixaMail } from '../src/lib/i18n-mail.js';

const dades = { name: 'Anna', child: 'Pau Serra', dies: [{ date: '2026-07-06', pct: 50, refund: 6 }], refund: 6, penalty: 6, motiu: 'Viatge', contacte: 'casal@exemple.cat' };

test('l\'avís de baixa surt en els quatre idiomes amb dies i imports', () => {
  for (const lang of ['ca', 'es', 'fr', 'en']) {
    const m = baixaMail(lang, dades);
    assert.ok(m.subject.length > 0, lang);
    assert.match(m.text, /06\/07\/2026/, lang);
    assert.match(m.text, /6,00 €/, lang);
    assert.match(m.text, /Pau Serra/, lang);
    assert.match(m.text, /casal@exemple\.cat/, lang);
  }
});

test('sense import a retornar no es parla de devolució en curs', () => {
  const m = baixaMail('ca', { ...dades, refund: 0, penalty: 6 });
  assert.doesNotMatch(m.text, /procés de gestió/);
});

test('idioma desconegut: català', () => {
  assert.equal(baixaMail('de', dades).subject, baixaMail('ca', dades).subject);
});
