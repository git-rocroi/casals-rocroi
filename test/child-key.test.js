import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childKeyOf } from '../src/lib/inscriptions.js';

test('coincidència del mateix infant: accents, majúscules, espais, ordre dels cognoms', () => {
  const a = childKeyOf({ infant_nom: 'Núria', infant_cognoms: 'Puig Roca', data_naixement: '2016-05-10' });
  assert.equal(childKeyOf({ infant_nom: 'nuria', infant_cognoms: '  roca   PUIG ', data_naixement: '2016-05-10' }), a);
  assert.equal(childKeyOf({ infant_nom: 'Núria', infant_cognoms: 'Puig-Roca', data_naixement: '2016-05-10' }), a);
  assert.equal(childKeyOf({ infant_nom: "Jordi", infant_cognoms: "D'Alba", data_naixement: '2016-05-10' }), childKeyOf({ infant_nom: 'jordi', infant_cognoms: 'dalba', data_naixement: '2016-05-10' }));
  // una data diferent és un altre infant
  assert.notEqual(childKeyOf({ infant_nom: 'Núria', infant_cognoms: 'Puig Roca', data_naixement: '2016-05-11' }), a);
  // un nom diferent també
  assert.notEqual(childKeyOf({ infant_nom: 'Nuri', infant_cognoms: 'Puig Roca', data_naixement: '2016-05-10' }), a);
});
