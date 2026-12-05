import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadConfig, ROOT } from '../src/config.js';
import { createApp } from '../src/server.js';
import { loadCatalog } from '../src/lib/calendar.js';
import { readZip } from '../src/lib/justificant.js';

let app, base, tmp, adminJar;
const KEY = crypto.randomBytes(32).toString('base64');

const EXP = { 'X-Expires': '2099-12-31' };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\nSECRET-CONTENT-12345\n'), crypto.randomBytes(200)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(100)]);

// client HTTP amb "cookie jar" simple
function client() {
  const jar = {};
  const call = async (method, url, body, { headers = {}, raw = false } = {}) => {
    const h = { 'X-Requested-With': 'fetch', ...headers };
    if (Object.keys(jar).length) h.Cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    let payload = body;
    if (body && !raw && !(body instanceof Buffer)) {
      payload = JSON.stringify(body);
      h['Content-Type'] = 'application/json';
    }
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i);
      const v = pair.slice(i + 1);
      if (/Max-Age=0/i.test(c)) delete jar[k];
      else jar[k] = v;
    }
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  };
  return { call, jar };
}

const validForm = (email) => ({
  tutor: {
    tutor_nom: 'Anna', tutor_cognoms: 'Puig Roca', telefon_1: '600111222', adreca_carrer: 'Carrer Major 1',
    adreca_ciutat: 'Vilanova i la Geltrú', adreca_codi_postal: '08800', adreca_provincia: 'Barcelona',
  },
  participant: {
    infant_nom: 'Pau', infant_cognoms: 'Serra Puig', data_naixement: '2016-05-10', talla_samarreta: '10', sexe: 'nena',
    dni_nie: '', num_cat_salut: 'SEPA1234567890', escola_i_curs: 'Escola Mar, 4t', te_malaltia: true,
    malaltia_detall: 'Al·lèrgia a les nous', cartilla_vacunacio_dia: true, sap_nedar: true, apte_esport: true, ve_amb_grup: false,
  },
  logistics: { servei_acollida: true, pot_marxar_sol: false, adults_autoritzats: [{ nom_complet: 'Joan Puig', dni: '12345678Z', relacio: 'Avi' }] },
  calendar: {
    tipus_casal: 'MATÍ C.VELA', setmanes_mati: ['w01', 'w02'], setmanes_tarda: ['w01'], requereix_dinar: true,
    dinar_setmanes_completes: ['w01', 'w02'], dinar_dies_concrets: ['2026-07-07', '2026-07-08', '2026-07-09', '2026-06-23'],
  },
  es_familia_monoparental: false,
  consents: { accepta_privacitat: true, accepta_salut: true, accepta_newsletter: false },
});

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'casals-'));
  const config = loadConfig({
    STORAGE_DIR: tmp, ENCRYPTION_KEY: KEY, PORT: '0', ADMIN_EMAIL: 'admin@rocroi.test', ADMIN_PASSWORD: 'admin-password-123', COOKIE_SECURE: 'false', REGISTER_LIMIT_PER_HOUR: '1000',
  });
  const catalog = await loadCatalog(config.catalogFile, { year: 2026 });
  const tar = JSON.parse(await fs.readFile(config.tariffsDefaultFile, 'utf8'));
  const lin = (per) => [1, 2, 3, 4, 5].map((n) => per * n);
  for (const tier of ['pre_ss', 'promo', 'pvp']) {
    for (const g of Object.keys(tar.prices.mati)) {
      tar.prices.mati[g][tier] = lin(100);
      tar.prices.tot_dia[g][tier] = lin(188); // = matí + tarda + dinar: sense descompte "tot el dia"
    }
    tar.prices.tarda[tier] = lin(40);
  }
  await fs.mkdir(path.join(tmp, 'data'), { recursive: true });
  await fs.writeFile(path.join(tmp, 'data', 'tariffs_2026.json'), JSON.stringify(tar));
  // el tancament de setmanes es calcula a una data dins la temporada de test (2026)
  app = await createApp(config, { catalog, closingDate: () => '2026-06-01' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  adminJar = client();
  const r = await adminJar.call('POST', '/api/auth/login', { email: 'admin@rocroi.test', password: 'admin-password-123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'admin');
});

after(async () => {
  await new Promise((r) => app.server.close(r));
  await fs.rm(tmp, { recursive: true, force: true });
});

async function newTutor(email) {
  const c = client();
  const r = await c.call('POST', '/api/auth/register', { email, password: 'una-contrasenya-llarga', name: 'Anna' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return c;
}

test('sense sessió: 401; sense capçalera CSRF: 403; catàleg públic', async () => {
  const c = client();
  assert.equal((await c.call('GET', '/api/inscriptions')).status, 401);
  assert.equal((await c.call('POST', '/api/auth/login', { email: 'a@b.cat', password: 'x' }, { headers: { 'X-Requested-With': '' } })).status, 403);
  const cat = await c.call('GET', '/api/catalog');
  assert.equal(cat.status, 200);
  assert.equal(cat.data.weeks.length, 11);
  assert.equal(cat.data.docs.length, 6);
});

test('cap fitxer de /storage és accessible per URL pública (ni per path traversal)', async () => {
  const c = client();
  for (const p of ['/storage/data/users.json', '/data/users.json', '/../storage/data/users.json', '/%2e%2e/storage/data/users.json', '/..%2fstorage%2fdata%2fusers.json']) {
    const r = await c.call('GET', p);
    assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
  }
  const root = await c.call('GET', '/');
  assert.ok(['200', '404'].includes(String(root.status)));
});

test('registre, sessió, logout i login incorrecte', async () => {
  const c = await newTutor('login@test.cat');
  assert.equal((await c.call('GET', '/api/auth/me')).data.user.email, 'login@test.cat');
  await c.call('POST', '/api/auth/logout', {});
  assert.equal((await c.call('GET', '/api/auth/me')).data.user, null);
  assert.equal((await c.call('POST', '/api/auth/login', { email: 'login@test.cat', password: 'mala-contrasenya-1' })).status, 401);
  assert.equal((await c.call('POST', '/api/auth/login', { email: 'login@test.cat', password: 'una-contrasenya-llarga' })).status, 200);
  assert.equal((await c.call('POST', '/api/auth/register', { email: 'login@test.cat', password: 'una-contrasenya-llarga' })).status, 409);
  assert.equal((await client().call('POST', '/api/auth/register', { email: 'x@y.cat', password: 'curta' })).status, 400);
});

test('flux complet: esborrany, preus, dinars, enviament i xifratge en repòs', async () => {
  const c = await newTutor('flux@test.cat');
  const created = await c.call('POST', '/api/inscriptions', {});
  assert.equal(created.status, 201);
  const id = created.data.inscription.id;
  assert.equal(created.data.inscription.tutor.email, 'flux@test.cat');

  // enviar un esborrany buit -> 422 amb errors per camp
  const bad = await c.call('POST', `/api/inscriptions/${id}/submit`, {});
  assert.equal(bad.status, 422);
  assert.ok(bad.data.error.details.errors['tutor.telefon_1']);
  assert.ok(bad.data.error.details.errors['participant.infant_nom']);
  assert.ok(bad.data.error.details.errors['consents.accepta_salut']);

  const patched = await c.call('PATCH', `/api/inscriptions/${id}`, validForm());
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  const eco = patched.data.inscription.economy;
  // matí: 2*100, tarda: 1*40, dinars: 2 setmanes*48 + 3 dies*11 (el 23/06 és dins la setmana completa w01 i s'ignora)
  assert.equal(eco.suma_matins, 200);
  assert.equal(eco.suma_tardes, 40);
  assert.equal(eco.preu_casal, 240);
  assert.equal(eco.suma_dinars, 2 * 48 + 3 * 11);
  assert.equal(eco.valor_total, 240 + 96 + 33);
  assert.equal(eco.pendent_de_pagament, eco.valor_total);
  assert.deepEqual(patched.data.inscription.calendar.dinar_dies_concrets, ['2026-07-07', '2026-07-08', '2026-07-09']);
  // l'email no es pot canviar (vinculat al compte)
  const em = await c.call('PATCH', `/api/inscriptions/${id}`, { tutor: { email: 'altre@test.cat' } });
  assert.equal(em.data.inscription.tutor.email, 'flux@test.cat');

  const sub = await c.call('POST', `/api/inscriptions/${id}/submit`, {});
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.equal(sub.data.inscription.status, 'submitted');
  assert.ok(sub.data.inscription.consents.accepta_salut.ts);
  assert.ok(sub.data.inscription.consents.accepta_salut.ip);

  // xifratge en repòs: cap dada sensible en clar dins el JSON
  const dir = path.join(tmp, 'data', 'inscriptions');
  const [file] = (await fs.readdir(dir)).filter((n) => n.endsWith(`${id}.json`));
  const raw = await fs.readFile(path.join(dir, file), 'utf8');
  for (const secret of ['SEPA1234567890', 'nous', '12345678Z', 'Al·lèrgia']) assert.ok(!raw.includes(secret), `"${secret}" no hauria de ser en clar`);
  assert.ok(raw.includes('"enc": "v1.'));
  assert.ok(raw.includes('Serra Puig')); // les dades no sensibles queden en clar (filtrables)

  // un blob copiat a una altra inscripció no es pot desxifrar (AAD = id)
  const rec = JSON.parse(raw);
  const { createCrypto, parseKey } = await import('../src/lib/crypto.js');
  const cry = createCrypto(parseKey(KEY));
  assert.equal(cry.decryptJSON(rec.enc, id).psens.num_cat_salut, 'SEPA1234567890');
  assert.throws(() => cry.decryptJSON(rec.enc, crypto.randomUUID()));

  // després d'enviar, una edició que invalida la inscripció és rebutjada
  const inv = await c.call('PATCH', `/api/inscriptions/${id}`, { tutor: { tutor_nom: '' } });
  assert.equal(inv.status, 422);
});

test('DNI: validació de lletra i obligatorietat a partir de 14 anys', async () => {
  const c = await newTutor('dni@test.cat');
  const { inscription } = (await c.call('POST', '/api/inscriptions', {})).data;
  const f = validForm();
  f.participant.dni_nie = '12345678A';
  await c.call('PATCH', `/api/inscriptions/${inscription.id}`, f);
  let r = await c.call('POST', `/api/inscriptions/${inscription.id}/submit`, {});
  assert.ok(r.data.error.details.errors['participant.dni_nie']);
  await c.call('PATCH', `/api/inscriptions/${inscription.id}`, { participant: { dni_nie: '12345678Z' } });
  r = await c.call('POST', `/api/inscriptions/${inscription.id}/submit`, {});
  assert.equal(r.status, 200);
  // major de 14 sense DNI
  const g = validForm();
  g.participant.data_naixement = '2010-01-01';
  g.participant.dni_nie = '';
  const ins2 = (await c.call('POST', '/api/inscriptions', {})).data.inscription;
  await c.call('PATCH', `/api/inscriptions/${ins2.id}`, g);
  r = await c.call('POST', `/api/inscriptions/${ins2.id}/submit`, {});
  assert.ok(r.data.error.details.errors['participant.dni_nie']);
  // prefill de germans: el segon formulari hereta les dades del tutor
  assert.equal(ins2.tutor.tutor_nom, 'Anna');
});

test('documents: pujada, xifratge en disc, descàrrega, aïllament entre usuaris, tipus i mida', async () => {
  const a = await newTutor('docs-a@test.cat');
  const b = await newTutor('docs-b@test.cat');
  const id = (await a.call('POST', '/api/inscriptions', {})).data.inscription.id;

  const up = await a.call('PUT', `/api/inscriptions/${id}/docs/identitat_infant`, PDF, { headers: { 'X-Filename': encodeURIComponent('DNI Pau.pdf'), 'Content-Type': 'application/pdf', ...EXP } });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  const fid = up.data.file.id;
  assert.equal(up.data.file.mime, 'application/pdf');

  // al disc: nom segons l'especificació, contingut xifrat
  const userId = (await a.call('GET', '/api/auth/me')).data.user.id;
  const onDisk = await fs.readFile(path.join(tmp, 'uploads', userId, id, 'dni_infant.pdf'));
  assert.ok(!onDisk.includes('SECRET-CONTENT-12345'));
  assert.ok(!onDisk.subarray(0, 5).equals(Buffer.from('%PDF-')));

  const dl = await a.call('GET', `/api/inscriptions/${id}/docs/identitat_infant/${fid}?download=1`);
  assert.equal(dl.status, 200);
  assert.ok(Buffer.compare(dl.data, PDF) === 0);
  assert.match(dl.headers.get('content-disposition'), /attachment/);
  assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');

  // un altre tutor no hi accedeix (404, no 403: no revela l'existència) i l'anònim tampoc
  assert.equal((await b.call('GET', `/api/inscriptions/${id}/docs/identitat_infant/${fid}`)).status, 404);
  assert.equal((await b.call('GET', `/api/inscriptions/${id}`)).status, 404);
  assert.equal((await b.call('PUT', `/api/inscriptions/${id}/docs/cat_salut`, PDF)).status, 404);
  assert.equal((await client().call('GET', `/api/inscriptions/${id}/docs/identitat_infant/${fid}`)).status, 401);

  // tipus fals (text amb extensió pdf) i massa gran
  const fake = await a.call('PUT', `/api/inscriptions/${id}/docs/cat_salut`, Buffer.from('això no és un pdf'), { headers: { 'X-Filename': 'x.pdf' } });
  assert.equal(fake.status, 415);
  const big = await a.call('PUT', `/api/inscriptions/${id}/docs/cat_salut`, Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(11 * 1024 * 1024)]));
  assert.equal(big.status, 413);
  assert.equal((await a.call('PUT', `/api/inscriptions/${id}/docs/inexistent`, PDF)).status, 404);

  // substituir (PNG) elimina el fitxer anterior; justificants múltiples
  const rep = await a.call('PUT', `/api/inscriptions/${id}/docs/identitat_infant`, PNG, { headers: EXP });
  assert.equal(rep.status, 201);
  const files = await fs.readdir(path.join(tmp, 'uploads', userId, id));
  assert.deepEqual(files.sort(), ['dni_infant.png']);
  await a.call('PUT', `/api/inscriptions/${id}/docs/justificants_pagament`, PDF);
  await a.call('PUT', `/api/inscriptions/${id}/docs/justificants_pagament`, PDF);
  const names = (await fs.readdir(path.join(tmp, 'uploads', userId, id))).sort();
  assert.deepEqual(names, ['dni_infant.png', 'justificant_pagament_1.pdf', 'justificant_pagament_2.pdf']);

  // el tutor no pot validar; l'admin sí
  const cur = (await a.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  const newFid = cur.docs.identitat_infant.id;
  assert.equal((await a.call('POST', `/api/inscriptions/${id}/docs/identitat_infant/${newFid}/validate`, { status: 'validat' })).status, 403);
  assert.equal((await adminJar.call('POST', `/api/inscriptions/${id}/docs/identitat_infant/${newFid}/validate`, { status: 'validat' })).status, 200);
  assert.equal((await a.call('GET', `/api/inscriptions/${id}`)).data.inscription.doc_status.identitat_infant, 'validat');

  // eliminar
  assert.equal((await a.call('DELETE', `/api/inscriptions/${id}/docs/identitat_infant/${newFid}`)).status, 200);
  assert.equal((await a.call('GET', `/api/inscriptions/${id}`)).data.inscription.doc_status.identitat_infant, 'pendent');
});

test('rols: el tutor no pot tocar camps interns; l\'admin sí (pagaments, dte, samarretes)', async () => {
  const t = await newTutor('rols@test.cat');
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${id}`, validForm());

  assert.equal((await t.call('PATCH', `/api/inscriptions/${id}`, { pagaments: [{ numero_pagament: 1, import: 10 }] })).status, 403);
  assert.equal((await t.call('PATCH', `/api/inscriptions/${id}`, { admin: { dte_override: 100 } })).status, 403);
  assert.equal((await t.call('GET', '/api/admin/inscriptions')).status, 403);
  assert.equal((await t.call('GET', '/api/admin/export.csv')).status, 403);
  assert.equal((await t.call('GET', '/api/admin/audit')).status, 403);
  assert.equal((await t.call('GET', `/api/admin/inscriptions/${id}/zip`)).status, 403);

  const total = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription.economy.valor_total;
  const r = await adminJar.call('PATCH', `/api/inscriptions/${id}`, {
    pagaments: [
      { numero_pagament: 2, import: 50.5, data_pagament: '2026-05-02', metode_pagament: 'Bizum', observacions: 'ok' },
      { numero_pagament: 1, import: 100, data_pagament: '2026-04-01', metode_pagament: 'Transferència' },
      { numero_pagament: 1, import: 999 }, // duplicat: s'ignora
      { numero_pagament: 12, import: 5 }, // fora de rang
    ],
    admin: { control_samarretes_entregades: true, talla_verificada: 'M', notes: 'nota interna' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.inscription.pagaments.length, 2);
  assert.equal(r.data.inscription.economy.imports_pagats, 150.5);
  assert.equal(r.data.inscription.economy.pendent_de_pagament, Math.round((total - 150.5) * 100) / 100);

  // el tutor veu els pagaments i l'estat de la samarreta, però no les notes internes
  const mine = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  assert.equal(mine.pagaments.length, 2);
  assert.equal(mine.admin.control_samarretes_entregades, true);
  assert.equal(mine.admin.notes, undefined);
  assert.equal(mine.economy.pendent_de_pagament, r.data.inscription.economy.pendent_de_pagament);

  // pagaments xifrats al disc
  const dir = path.join(tmp, 'data', 'inscriptions');
  const [file] = (await fs.readdir(dir)).filter((n) => n.endsWith(`${id}.json`));
  assert.ok(!(await fs.readFile(path.join(dir, file), 'utf8')).includes('Transferència'));

  // no es pot esborrar una inscripció enviada amb pagaments
  await t.call('POST', `/api/inscriptions/${id}/submit`, {});
  assert.equal((await t.call('DELETE', `/api/inscriptions/${id}`)).status, 409);
});

test('descompte monoparental: només amb el document validat per l\'admin; override manual', async () => {
  const t = await newTutor('mono@test.cat');
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  const f = validForm();
  f.es_familia_monoparental = true;
  const base = (await t.call('PATCH', `/api/inscriptions/${id}`, f)).data.inscription.economy;
  assert.equal(base.dte_percentatge, 0);
  const up = await t.call('PUT', `/api/inscriptions/${id}/docs/monoparental`, PDF, { headers: EXP });
  assert.equal((await t.call('GET', `/api/inscriptions/${id}`)).data.inscription.economy.dte_percentatge, 0);
  await adminJar.call('POST', `/api/inscriptions/${id}/docs/monoparental/${up.data.file.id}/validate`, { status: 'validat' });
  const after = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription.economy;
  assert.equal(after.dte_percentatge, 10);
  assert.equal(after.dte_origen, 'monoparental');
  assert.ok(Math.abs(after.descompte - (after.preu_casal - after.descompte_tot_dia) * 0.1) < 0.011, 'descompte només sobre el casal');
  assert.equal(after.valor_total, Math.round((after.total_brut - after.descompte) * 100) / 100);
  const ov = (await adminJar.call('PATCH', `/api/inscriptions/${id}`, { admin: { dte_override: 25 } })).data.inscription.economy;
  assert.equal(ov.dte_percentatge, 25);
  assert.equal(ov.dte_origen, 'admin');
});

test('germans al campus: només els confirmats com a germans; cosins no tenen descompte; la monoparental s\'hereta', async () => {
  const t = await newTutor('germans@test.cat');
  const a = (await t.call('POST', '/api/inscriptions', { es_familia_monoparental: false })).data.inscription.id;
  const b = (await t.call('POST', '/api/inscriptions', { es_germa: true })).data.inscription.id;
  const c = (await t.call('POST', '/api/inscriptions', { es_germa: false })).data.inscription.id;
  // la resposta de monoparental s'hereta de la inscripció anterior
  assert.equal((await t.call('GET', `/api/inscriptions/${b}`)).data.inscription.es_familia_monoparental, false);
  for (const [id, nom] of [[a, 'Pau'], [b, 'Marta'], [c, 'Lluc']])
    await t.call('PATCH', `/api/inscriptions/${id}`, { ...validForm(), participant: { ...validForm().participant, infant_nom: nom } });
  const eco = async (id) => (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription.economy;
  assert.equal((await eco(a)).dte_percentatge, 0);
  assert.equal((await eco(b)).dte_percentatge, 10);
  assert.equal((await eco(b)).dte_origen, 'germans');
  assert.equal((await eco(c)).dte_percentatge, 0, 'un cosin o grup d\'amics no té descompte');
  // si el germà es dona de baixa, ja no hi ha descompte per als altres
  await t.call('DELETE', `/api/inscriptions/${b}`);
  assert.equal((await eco(a)).dte_percentatge, 0);
  assert.equal((await eco(c)).dte_percentatge, 0);
});

test('família monoparental: el document es puja i es valida una sola vegada per a tots els germans', async () => {
  const t = await newTutor('monofam@test.cat');
  const a = (await t.call('POST', '/api/inscriptions', { es_familia_monoparental: true })).data.inscription.id;
  const b = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id; // hereta la resposta de monoparental
  assert.equal((await t.call('GET', `/api/inscriptions/${b}`)).data.inscription.es_familia_monoparental, true);
  const up = await t.call('PUT', `/api/inscriptions/${a}/docs/monoparental`, PDF, { headers: EXP });
  await adminJar.call('POST', `/api/inscriptions/${a}/docs/monoparental/${up.data.file.id}/validate`, { status: 'validat' });
  assert.equal((await t.call('GET', `/api/inscriptions/${b}`)).data.inscription.docs.monoparental?.status, 'validat', 'el germà validat rep el document');
  // un germà creat més tard també el rep en el moment de crear-lo
  const c = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  assert.equal((await t.call('GET', `/api/inscriptions/${c}`)).data.inscription.docs.monoparental?.status, 'validat');
  // pujat des d'un altre germà: apareix a tots; esborrat des d'un: desapareix de tots
  const up2 = await t.call('PUT', `/api/inscriptions/${b}/docs/monoparental`, PDF, { headers: EXP });
  assert.equal((await t.call('GET', `/api/inscriptions/${a}`)).data.inscription.docs.monoparental?.status, 'pujat');
  await t.call('DELETE', `/api/inscriptions/${b}/docs/monoparental/${up2.data.file.id}`);
  assert.equal((await t.call('GET', `/api/inscriptions/${a}`)).data.inscription.docs.monoparental ?? null, null);
  assert.equal((await t.call('GET', `/api/inscriptions/${c}`)).data.inscription.docs.monoparental ?? null, null);
});

test('baixes per dies: vista prèvia, dia no assistit, confirmació i desfer', async () => {
  const t = await newTutor('baixes@test.cat');
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${id}`, validForm());
  const dia = '2026-06-22'; // dilluns de la primera setmana, dia de casal
  const prev = await adminJar.call('POST', `/api/inscriptions/${id}/baixes`, { dates: [dia], tipus: 'antelacio', dry: true });
  assert.equal(prev.status, 200, JSON.stringify(prev.data));
  assert.equal(prev.data.preview.length, 1);
  assert.equal(prev.data.preview[0].pct, 0, 'dia ja passat: no es retorna');
  assert.equal((await adminJar.call('GET', `/api/inscriptions/${id}`)).data.inscription.economy.baixes.dies, 0, 'la vista prèvia no escriu');
  const bad = await adminJar.call('POST', `/api/inscriptions/${id}/baixes`, { dates: ['2026-06-27'], tipus: 'antelacio' });
  assert.equal(bad.status, 400, 'dissabte: no és dia de casal');
  assert.equal((await t.call('POST', `/api/inscriptions/${id}/baixes`, { dates: [dia] })).status, 403, 'només l\'administració');
  const ok = await adminJar.call('POST', `/api/inscriptions/${id}/baixes`, { dates: [dia], tipus: 'antelacio', motiu: 'Viatge' });
  assert.equal(ok.status, 200);
  const eco = ok.data.inscription.economy;
  assert.equal(eco.baixes.dies, 1);
  assert.ok(eco.baixes.penalitzacio > 0);
  const dup = await adminJar.call('POST', `/api/inscriptions/${id}/baixes`, { dates: [dia] });
  assert.equal(dup.status, 409);
  const del = await adminJar.call('DELETE', `/api/inscriptions/${id}/baixes/${dia}`);
  assert.equal(del.status, 200);
  assert.equal(del.data.inscription.economy.baixes.dies, 0);
});

test('admin: llista amb filtres, cerca per DNI, CSV (BOM, ; i antiinjecció) i ZIP vàlid', async () => {
  const t = await newTutor('llista@test.cat');
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  const f = validForm();
  f.participant.infant_nom = '=HYPERLINK("http://mal.cat")';
  f.participant.dni_nie = '12345678Z';
  await t.call('PATCH', `/api/inscriptions/${id}`, f);
  await t.call('PUT', `/api/inscriptions/${id}/docs/autoritzacio`, PDF);

  const all = (await adminJar.call('GET', '/api/admin/inscriptions')).data.inscriptions;
  assert.ok(all.length >= 5);
  const byDni = (await adminJar.call('GET', '/api/admin/inscriptions?q=12345678z')).data.inscriptions;
  assert.ok(byDni.some((r) => r.id === id));
  assert.ok((await adminJar.call('GET', '/api/admin/inscriptions?week=w02')).data.inscriptions.some((r) => r.id === id));
  const me = all.find((r) => r.id === id);
  assert.equal(me.sexe, 'nena');
  assert.equal(me.edat, 10);
  const has = async (q) => (await adminJar.call('GET', '/api/admin/inscriptions?' + q)).data.inscriptions.some((r) => r.id === id);
  assert.ok(await has('sexe=nena'));
  assert.ok(!(await has('sexe=nen')));
  assert.ok(await has('temporada=' + me.temporada));
  assert.ok(!(await has('temporada=1999')));
  assert.ok(!(await has('sexe=sense')));
  assert.ok(await has('edat_min=10&edat_max=10'));
  assert.ok(!(await has('edat_min=11')));
  assert.ok(!(await has('edat_max=9')));
  assert.ok(!(await adminJar.call('GET', '/api/admin/inscriptions?week=w09')).data.inscriptions.some((r) => r.id === id));
  assert.ok((await adminJar.call('GET', '/api/admin/inscriptions?tipus=' + encodeURIComponent('MATÍ C.VELA'))).data.inscriptions.some((r) => r.id === id));
  assert.ok((await adminJar.call('GET', '/api/admin/inscriptions?docs=incompleta')).data.inscriptions.some((r) => r.id === id));
  assert.ok((await adminJar.call('GET', '/api/admin/inscriptions?pagament=pendent')).data.inscriptions.some((r) => r.id === id));

  const csv = await adminJar.call('GET', `/api/admin/export.csv?q=12345678Z`);
  assert.equal(csv.status, 200);
  const text = csv.data.toString('utf8');
  assert.ok(text.startsWith('﻿Nom;Cognoms;Data de naixement;'), 'les primeres columnes són les dades de l\'infant en l\'ordre de l\'organització');
  assert.match(text.split('\r\n')[0], /Vens amb amics\? Quins\?;Vens amb un grup organitzat\? Quin\?/);
  assert.match(text.split('\r\n')[0], /Documents caducats;Caducitat document identitat;Caducitat carnet Cat Salut/);
  assert.ok(text.includes("'=HYPERLINK"), 'les fórmules han d\'estar neutralitzades');
  assert.ok(!/(^|;)=HYPERLINK/m.test(text));
  assert.ok(text.includes('11º Pagament'));
  assert.ok(text.includes('369')); // valor total sense coma decimal

  const zip = await adminJar.call('GET', `/api/admin/inscriptions/${id}/zip`);
  assert.equal(zip.status, 200);
  const zf = path.join(tmp, 'x.zip');
  await fs.writeFile(zf, zip.data);
  const listing = execFileSync('unzip', ['-l', zf]).toString();
  assert.match(listing, /dades\.json/);
  assert.match(listing, /documents\/autoritzacio\.pdf/);
  execFileSync('unzip', ['-t', zf]); // integritat CRC
  const extracted = execFileSync('unzip', ['-p', zf, '*/documents/autoritzacio.pdf']);
  assert.ok(Buffer.compare(extracted, PDF) === 0);
});

test('caducitat: obligatòria en pujar, alerta si caducat, bloqueja la validació i es pot corregir', async () => {
  const t = await newTutor('caduca@test.cat');
  const other = await newTutor('caduca-altre@test.cat');
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${id}`, validForm());
  const url = `/api/inscriptions/${id}/docs/identitat_infant`;

  // sense data / data invàlida -> 400
  const noDate = await t.call('PUT', url, PDF);
  assert.equal(noDate.status, 400);
  assert.equal(noDate.data.error.code, 'bad_expiry');
  assert.equal((await t.call('PUT', url, PDF, { headers: { 'X-Expires': '31/12/2030' } })).status, 400);
  assert.equal((await t.call('PUT', url, PDF, { headers: { 'X-Expires': '2030-02-31' } })).status, 400);
  // un document sense data no s'ha desat
  assert.equal((await t.call('GET', `/api/inscriptions/${id}`)).data.inscription.doc_status.identitat_infant, 'pendent');

  // data passada: s'accepta però queda marcat com a caducat
  const up = await t.call('PUT', url, PDF, { headers: { 'X-Expires': '2020-01-01' } });
  assert.equal(up.status, 201);
  assert.equal(up.data.file.expired, true);
  assert.equal(up.data.file.expires_at, '2020-01-01');
  const fid = up.data.file.id;
  const cur = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  assert.equal(cur.doc_status.identitat_infant, 'caducat');
  assert.deepEqual(cur.docs_caducats, ['identitat_infant']);
  assert.equal(cur.docs_completa, false);
  assert.equal(cur.docs.identitat_infant.expired, true);

  // l'admin ho veu a la llista, amb filtre, i al CSV
  const row = (await adminJar.call('GET', '/api/admin/inscriptions?docs=caducats')).data.inscriptions.find((r) => r.id === id);
  assert.ok(row);
  assert.deepEqual(row.docs_caducats, ['identitat_infant']);
  assert.ok(!(await adminJar.call('GET', '/api/admin/inscriptions?docs=caducats')).data.inscriptions.some((r) => r.docs_caducats.length === 0));
  const csv = (await adminJar.call('GET', '/api/admin/export.csv?docs=caducats')).data.toString('utf8');
  assert.match(csv.split('\r\n')[0], /Documents caducats;Caducitat document identitat;Caducitat carnet Cat Salut/);
  assert.ok(csv.includes('2020-01-01'));

  // no es pot validar un document caducat
  const v = await adminJar.call('POST', `${url}/${fid}/validate`, { status: 'validat' });
  assert.equal(v.status, 409);
  assert.equal(v.data.error.code, 'expired');

  // només el propietari (o l'admin) pot corregir la data; docs sense caducitat no la tenen
  assert.equal((await other.call('PATCH', `${url}/${fid}`, { expires_at: '2099-01-01' })).status, 404);
  assert.equal((await t.call('PATCH', `${url}/${fid}`, { expires_at: 'avui' })).status, 400);
  const autId = (await t.call('PUT', `/api/inscriptions/${id}/docs/autoritzacio`, PDF)).data.file.id;
  assert.equal((await t.call('PATCH', `/api/inscriptions/${id}/docs/autoritzacio/${autId}`, { expires_at: '2099-01-01' })).status, 404);

  const fix = await t.call('PATCH', `${url}/${fid}`, { expires_at: '2099-01-01' });
  assert.equal(fix.status, 200);
  assert.equal(fix.data.expired, false);
  const after = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  assert.equal(after.doc_status.identitat_infant, 'pujat');
  assert.deepEqual(after.docs_caducats, []);
  assert.ok(!(await adminJar.call('GET', '/api/admin/inscriptions?docs=caducats')).data.inscriptions.some((r) => r.id === id));

  // validat per l'admin; si la família canvia la data, cal tornar a validar
  assert.equal((await adminJar.call('POST', `${url}/${fid}/validate`, { status: 'validat' })).status, 200);
  assert.equal((await t.call('GET', `/api/inscriptions/${id}`)).data.inscription.doc_status.identitat_infant, 'validat');
  const chg = await t.call('PATCH', `${url}/${fid}`, { expires_at: '2098-06-01' });
  assert.equal(chg.data.status, 'pujat');
  // l'admin pot canviar-la sense perdre la validació
  await adminJar.call('POST', `${url}/${fid}/validate`, { status: 'validat' });
  assert.equal((await adminJar.call('PATCH', `${url}/${fid}`, { expires_at: '2097-06-01' })).data.status, 'validat');

  // reemplaçar un document també exigeix una nova data
  assert.equal((await t.call('PUT', url, PNG)).status, 400);
  assert.equal((await t.call('PUT', url, PNG, { headers: EXP })).status, 201);

  // auditoria
  const ev = (await adminJar.call('GET', '/api/admin/audit?limit=1000')).data.events;
  assert.ok(ev.some((e) => e.action === 'doc.update_expiry' && e.inscription_id === id));
});

test('RGPD: exportació de dades i supressió de compte amb fitxers físics', async () => {
  const t = await newTutor('rgpd@test.cat');
  const userId = (await t.call('GET', '/api/auth/me')).data.user.id;
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${id}`, validForm());
  await t.call('PUT', `/api/inscriptions/${id}/docs/cat_salut`, PNG, { headers: EXP });

  const exp = await t.call('GET', '/api/me/export');
  assert.equal(exp.status, 200);
  const zf = path.join(tmp, 'me.zip');
  await fs.writeFile(zf, exp.data);
  const listing = execFileSync('unzip', ['-l', zf]).toString();
  assert.match(listing, /compte\.json/);
  assert.match(listing, /cat_salut\.png/);
  const compte = execFileSync('unzip', ['-p', zf, 'compte.json']).toString();
  assert.ok(!compte.includes('password_hash'));

  assert.equal((await t.call('POST', '/api/me/delete', { confirm_email: 'incorrecte@x.cat' })).status, 400);
  const del = await t.call('POST', '/api/me/delete', { confirm_email: 'rgpd@test.cat' });
  assert.equal(del.status, 200);
  assert.equal(del.data.inscriptions_deleted, 1);
  await assert.rejects(fs.access(path.join(tmp, 'uploads', userId)));
  assert.ok(!(await fs.readdir(path.join(tmp, 'data', 'inscriptions'))).some((n) => n.startsWith(userId)));
  assert.equal((await t.call('GET', '/api/auth/me')).data.user, null);
  assert.equal((await client().call('POST', '/api/auth/login', { email: 'rgpd@test.cat', password: 'una-contrasenya-llarga' })).status, 401);
});

test('registre d\'auditoria: accessos, descàrregues i modificacions, sense valors', async () => {
  const some = (await adminJar.call('GET', '/api/admin/inscriptions')).data.inscriptions[0];
  assert.equal((await adminJar.call('GET', `/api/inscriptions/${some.id}`)).status, 200);
  const ev = (await adminJar.call('GET', '/api/admin/audit?limit=1000')).data.events;
  const actions = new Set(ev.map((e) => e.action));
  for (const a of ['auth.login', 'auth.register', 'inscription.create', 'inscription.update', 'inscription.submit', 'doc.upload', 'doc.download', 'doc.validate', 'admin.export', 'admin.zip', 'account.export', 'account.delete', 'auth.login_failed'])
    assert.ok(actions.has(a), `falta l'acció ${a}`);
  const raw = await fs.readFile(path.join(tmp, 'data', 'audit_log.jsonl'), 'utf8');
  for (const secret of ['SEPA1234567890', '12345678Z', 'Al·lèrgia', 'una-contrasenya-llarga']) assert.ok(!raw.includes(secret), `l'auditoria no ha de contenir "${secret}"`);
  const upd = ev.find((e) => e.action === 'inscription.update');
  assert.ok(Array.isArray(upd.fields));
  assert.ok(ev.some((e) => e.action === 'inscription.view' && e.actor_role === 'admin'), 'les lectures de l\'admin sobre dades d\'altri s\'auditen');
});

test('concurrència: 25 registres simultanis i 25 PATCH simultanis no corrompen els JSON', async () => {
  const emails = Array.from({ length: 25 }, (_, i) => `conc${i}@test.cat`);
  const results = await Promise.all(emails.map((e) => client().call('POST', '/api/auth/register', { email: e, password: 'una-contrasenya-llarga' })));
  assert.ok(results.every((r) => r.status === 201), results.map((r) => r.status).join(','));
  const db = JSON.parse(await fs.readFile(path.join(tmp, 'data', 'users.json'), 'utf8'));
  for (const e of emails) assert.ok(db.users.some((u) => u.email === e), `falta ${e}`);
  assert.equal(new Set(db.users.map((u) => u.id)).size, db.users.length);

  const t = await newTutor('conc-patch@test.cat');
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  const weeks = ['w01', 'w02', 'w03', 'w04', 'w05'];
  const rs = await Promise.all(Array.from({ length: 25 }, (_, i) => t.call('PATCH', `/api/inscriptions/${id}`, { tutor: { telefon_2: String(600000000 + i) }, calendar: { setmanes_mati: weeks.slice(0, (i % 5) + 1) } })));
  assert.ok(rs.every((r) => r.status === 200));
  const final = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  assert.ok(final.tutor.telefon_2.startsWith('6000000'));
  assert.ok(final.calendar.setmanes_mati.length >= 1);
  // sense fitxers .lock ni .tmp orfes
  const left = (await fs.readdir(path.join(tmp, 'data', 'inscriptions'))).filter((n) => n.endsWith('.lock') || n.endsWith('.tmp'));
  assert.deepEqual(left, []);
});

test('limitació d\'intents de login', async () => {
  const c = client();
  let last;
  for (let i = 0; i < 10; i++) last = await c.call('POST', '/api/auth/login', { email: 'brute@test.cat', password: 'incorrecta-1234' });
  assert.equal(last.status, 429);
});

test('la capçalera de seguretat i el fitxer estàtic funcionen', async () => {
  const r = await client().call('GET', '/api/catalog');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.ok(ROOT);
});

// ---------------------------------------------------------------- contractació: pressupost -> compra -> alta -> rebut
async function readyFamily(email) {
  const t = await newTutor(email);
  const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${id}`, validForm());
  const sub = await t.call('POST', `/api/inscriptions/${id}/submit`, {});
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  return { t, id };
}
const uploadAll = async (t, id, validate = false) => {
  const cur = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  for (const k of cur.required_docs) {
    const up = await t.call('PUT', `/api/inscriptions/${id}/docs/${k}`, PDF, { headers: EXP });
    assert.equal(up.status, 201, k);
    if (validate) assert.equal((await adminJar.call('POST', `/api/inscriptions/${id}/docs/${k}/${up.data.file.id}/validate`, { status: 'validat' })).status, 200);
  }
};

test('contractació: bloquejada fins a tenir dades enviades i documents; pressupost -> acceptació -> pagament -> alta -> factura', async () => {
  const { t, id } = await readyFamily('contracte@test.cat');
  let ins = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  assert.equal(ins.contract.status, 'sense_pressupost');
  assert.equal(ins.contract.unlocked, false);
  assert.equal((await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).status, 409);

  await uploadAll(t, id);
  ins = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  assert.equal(ins.contract.unlocked, true);

  // pressupost: matí vela 2 setm. (200) + tarda 1 (40) + dinar 2 setm. (96) + 3 dies solts (33) = 369, tarifa PVP/PROMO segons la data
  const q = await t.call('POST', `/api/inscriptions/${id}/quotes`, {});
  assert.equal(q.status, 201, JSON.stringify(q.data));
  const quote = q.data.quote;
  assert.match(quote.number, /^P-2026-\d{4}$/);
  assert.equal(quote.economy.total_brut, 369);
  assert.equal(q.data.inscription.contract.status, 'pressupost_emes');
  const pdf = await t.call('GET', `/api/inscriptions/${id}/quotes/${quote.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.headers.get('content-disposition'), /attachment/);

  // preu desactualitzat -> 409; calendari canviat després del pressupost -> 409 stale
  assert.equal((await t.call('POST', `/api/inscriptions/${id}/quotes/${quote.id}/accept`, { total_brut: 1 })).status, 409);
  await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: { ...validForm().calendar, setmanes_tarda: [] } });
  assert.equal((await t.call('POST', `/api/inscriptions/${id}/quotes/${quote.id}/accept`, { total_brut: 369 })).data.error.code, 'stale');
  await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: validForm().calendar });
  const q2 = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  assert.notEqual(q2.number, quote.number);

  // un altre tutor no pot veure ni acceptar
  const other = await newTutor('contracte-altre@test.cat');
  assert.equal((await other.call('GET', `/api/inscriptions/${id}/quotes/${q2.id}/pdf`)).status, 404);
  assert.equal((await other.call('POST', `/api/inscriptions/${id}/quotes/${q2.id}/accept`, { total_brut: 369 })).status, 404);

  // l'acceptació fixa la tarifa i bloqueja les setmanes
  const acc = await t.call('POST', `/api/inscriptions/${id}/quotes/${q2.id}/accept`, { total_brut: 369 });
  assert.equal(acc.status, 200, JSON.stringify(acc.data));
  assert.equal(acc.data.inscription.contract.status, 'pendent_pagament');
  assert.equal(acc.data.inscription.contract.accepted_quote_id, q2.id);
  const locked = await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: { ...validForm().calendar, setmanes_mati: ['w01'] } });
  assert.equal(locked.status, 409);
  assert.equal(locked.data.error.code, 'locked');

  // un canvi de tarifes ja no afecta el pressupost acceptat
  const tar = (await adminJar.call('GET', '/api/admin/tariffs')).data.tariffs;
  const bump = structuredClone(tar.prices);
  for (const tier of ['pre_ss', 'promo', 'pvp']) bump.tarda[tier] = [999, 999, 999, 999, 999];
  assert.equal((await adminJar.call('PUT', '/api/admin/tariffs', { prices: bump })).status, 200);
  assert.equal((await t.call('GET', `/api/inscriptions/${id}`)).data.inscription.economy.valor_total, 369);

  // alta: l'admin necessita cobrament complet i documents validats; la família no pot
  assert.equal((await t.call('POST', `/api/admin/inscriptions/${id}/alta`, {})).status, 403);
  const early = await adminJar.call('POST', `/api/admin/inscriptions/${id}/alta`, {});
  assert.equal(early.status, 409);
  assert.equal(early.data.error.code, 'not_ready_alta');
  assert.equal((await t.call('GET', `/api/inscriptions/${id}/receipt.pdf`)).status, 404);

  await adminJar.call('PATCH', `/api/inscriptions/${id}`, { pagaments: [{ numero_pagament: 1, import: 369, data_pagament: '2026-05-01', metode_pagament: 'Transferència' }] });
  assert.equal((await adminJar.call('POST', `/api/admin/inscriptions/${id}/alta`, {})).data.error.code, 'not_ready_alta'); // falten validar documents
  await uploadAll(t, id, true);
  // sense dades fiscals de l'organització no es pot emetre la factura
  const nofis = await adminJar.call('POST', `/api/admin/inscriptions/${id}/alta`, {});
  assert.equal(nofis.status, 409);
  assert.match(nofis.data.error.message, /dades fiscals/);
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { org: { legal_name: 'RocRoi SL', nif: 'B12345678', address: 'C/ Mar 1, Vilanova', vat_percent: 0, tax_note: 'Operació exempta d\'IVA' } })).status, 200);
  const alta = await adminJar.call('POST', `/api/admin/inscriptions/${id}/alta`, {});
  assert.equal(alta.status, 200, JSON.stringify(alta.data));
  assert.match(alta.data.receipt.number, /^F-2026-\d{4}$/);
  assert.equal(alta.data.inscription.contract.status, 'rebut_emes');
  const rec = await t.call('GET', `/api/inscriptions/${id}/receipt.pdf`);
  assert.equal(rec.status, 200);
  assert.equal(rec.data.subarray(0, 5).toString(), '%PDF-');
  assert.match(rec.headers.get('content-disposition'), /factura-F-2026-\d{4}\.pdf/);
  // no es pot emetre dues vegades ni anul·lar després del rebut
  assert.equal((await adminJar.call('POST', `/api/admin/inscriptions/${id}/alta`, {})).status, 409);
  assert.equal((await adminJar.call('POST', `/api/admin/inscriptions/${id}/quotes/cancel`, {})).status, 409);
  // llista admin: filtre i columnes
  const list = (await adminJar.call('GET', '/api/admin/inscriptions?contracte=rebut_emes')).data.inscriptions;
  assert.ok(list.some((r) => r.id === id && r.num_rebut === alta.data.receipt.number));
});

test('contractació: l\'admin pot anul·lar el pressupost i es desbloqueja el calendari; configuració de l\'organització', async () => {
  const { t, id } = await readyFamily('anula@test.cat');
  await uploadAll(t, id);
  const q = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  await t.call('POST', `/api/inscriptions/${id}/quotes/${q.id}/accept`, { total_brut: q.economy.total_brut });
  assert.equal((await t.call('POST', `/api/admin/inscriptions/${id}/quotes/cancel`, {})).status, 403);
  const c = await adminJar.call('POST', `/api/admin/inscriptions/${id}/quotes/cancel`, { reason: 'Error de setmanes' });
  assert.equal(c.status, 200);
  assert.equal(c.data.inscription.contract.status, 'sense_pressupost');
  const ok = await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: { ...validForm().calendar, setmanes_mati: ['w01'], dinar_setmanes_completes: ['w01'] } });
  assert.equal(ok.status, 200);

  assert.equal((await t.call('GET', '/api/admin/settings')).status, 403);
  const s = await adminJar.call('PUT', '/api/admin/settings', { org: { legal_name: 'RocRoi SL', nif: 'B12345678', address: 'C/ Mar 1', iban: 'es91 2100 0418 4502 0005 1332' } });
  assert.equal(s.status, 200);
  assert.equal(s.data.settings.org.iban, 'ES9121000418450200051332');
  assert.deepEqual(s.data.missing_fiscal, []);
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { org: { iban: 'xx' } })).status, 422);
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { org: { vat_percent: 99 } })).status, 422);
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { org: { vat_percent: '21' } })).data.settings.org.vat_percent, 21);
});

test('preus editables per l\'admin: tarifes, dinar, monoparental i dates', async () => {
  const cur = (await adminJar.call('GET', '/api/admin/tariffs')).data.tariffs;
  const r = await adminJar.call('PUT', '/api/admin/tariffs', { lunch: { per_week: 50, per_day: 12 }, discounts: { monoparental_percent: 15 }, tiers: [{ id: 'promo', until: '2026-06-15' }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.tariffs.lunch.per_week, 50);
  assert.equal(r.data.tariffs.tiers[1].until, '2026-06-15');
  assert.equal((await adminJar.call('PUT', '/api/admin/tariffs', { lunch: { per_week: -3 } })).status, 422);
  await adminJar.call('PUT', '/api/admin/tariffs', { lunch: cur.lunch, discounts: cur.discounts, tiers: cur.tiers });
});

test('tipus de casal: afegir, desactivar (mai esborrar) i reactivar; les famílies només veuen els actius', async () => {
  const put = (b) => adminJar.call('PUT', '/api/admin/tariffs', b);
  const r = await put({ types_added: ['campus sup'] });
  assert.equal(r.status, 200);
  assert.ok(r.data.tariffs.types_added.includes('CAMPUS SUP'));
  assert.equal(r.data.tariffs.type_group['CAMPUS SUP'], null);
  const off = await put({ types_inactive: ['SUMMER CAMP', 'CAMPUS SUP'] });
  assert.equal(off.status, 200);
  const pub = await client().call('GET', '/api/catalog');
  assert.ok(!pub.data.casal_types.includes('SUMMER CAMP'));
  assert.ok(pub.data.casal_types_all.includes('SUMMER CAMP'), 'el tipus desactivat no s\'esborra');
  assert.ok(off.data.tariffs.type_group['SUMMER CAMP'] !== undefined);
  assert.equal((await put({ types_inactive: [] })).status, 200);
  assert.ok((await client().call('GET', '/api/catalog')).data.casal_types.includes('SUMMER CAMP'));
});

test('extres: els inactius es conserven i no es mostren a les famílies', async () => {
  const put = (b) => adminJar.call('PUT', '/api/admin/tariffs', b);
  const cur = (await adminJar.call('GET', '/api/admin/tariffs')).data.tariffs;
  const extras = [...cur.extras, { label: 'Test desactivable', price: 5, unit: 'inscripcio', active: false }];
  const r = await put({ extras });
  assert.equal(r.status, 200);
  assert.ok(r.data.tariffs.extras.some((x) => x.label === 'Test desactivable' && x.active === false));
  const pub = await client().call('GET', '/api/catalog');
  assert.ok(!pub.data.extras.some((x) => x.label === 'Test desactivable'));
  await put({ extras: cur.extras });
});

test('documents de l\'any anterior: el mateix infant reutilitza el DNI i la CatSalut vigents, sense tornar-los a pujar', async () => {
  const t = await newTutor('docs-prev@test.cat');
  const child = { infant_nom: 'Ona', infant_cognoms: 'Riba', data_naixement: '2018-03-03' };
  const old = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${old}`, { participant: child });
  const up = await t.call('PUT', `/api/inscriptions/${old}/docs/identitat_infant`, PDF, { headers: EXP });
  assert.equal(up.status, 201);
  assert.equal((await adminJar.call('POST', `/api/inscriptions/${old}/docs/identitat_infant/${up.data.file.id}/validate`, { status: 'validat' })).status, 200);
  const nu = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${nu}`, { participant: child });
  assert.deepEqual((await t.call('GET', `/api/inscriptions/${nu}`)).data.inscription.docs_previous, ['identitat_infant']);
  const imp = await t.call('POST', `/api/inscriptions/${nu}/docs/import-previous`, {});
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  assert.deepEqual(imp.data.copied, ['identitat_infant']);
  assert.equal((await t.call('GET', `/api/inscriptions/${nu}`)).data.inscription.docs_previous.length, 0);
  const fid = imp.data.inscription.docs.identitat_infant.id;
  const dl = await t.call('GET', `/api/inscriptions/${nu}/docs/identitat_infant/${fid}`);
  assert.equal(dl.status, 200);
  assert.ok(Buffer.from(dl.data).toString('latin1').includes('SECRET-CONTENT-12345'));
  // un altre infant no rep els documents
  const other = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
  await t.call('PATCH', `/api/inscriptions/${other}`, { participant: { infant_nom: 'Ona', infant_cognoms: 'Riba', data_naixement: '2015-01-01' } });
  assert.equal((await t.call('GET', `/api/inscriptions/${other}`)).data.inscription.docs_previous.length, 0);
});

// ---------------------------------------------------------------- tot configurable des de l'admin
test('admin: grup nou + assignació de Summer Camp + més setmanes als preus + extres que la família pot afegir', async () => {
  const put = (b) => adminJar.call('PUT', '/api/admin/tariffs', b);
  assert.equal((await put({ max_weeks: 7 })).data.tariffs.prices.tarda.pvp.length, 7);
  assert.equal((await put({ max_weeks: 20 })).status, 422);
  const g = await put({ new_groups: [{ id: 'summer_camp', label: 'Summer Camp' }] });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.tariffs.prices.mati.summer_camp.pvp.length, 7);
  assert.equal((await put({ new_groups: [{ id: 'Mal Id', label: 'x' }] })).status, 422);
  const row = [30, 60, 90, 120, 150, 180, 210];
  const prices = structuredClone(g.data.tariffs.prices);
  for (const tier of ['pre_ss', 'promo', 'pvp']) {
    prices.mati.summer_camp[tier] = row;
    prices.tot_dia.summer_camp[tier] = row;
  }
  assert.equal((await put({ prices, type_group: { 'SUMMER CAMP': 'summer_camp', 'NO EXISTEIX': 'summer_camp' } })).status, 200);
  assert.equal((await put({ type_group: { 'SUMMER CAMP': 'inventat' } })).status, 422);
  const ex = await put({ extras: [{ label: 'Samarreta oficial', price: 12.5, unit: 'inscripcio' }, { label: 'Material', price: 4, unit: 'setmana' }, { label: 'Antic', price: 1, active: false }] });
  assert.equal(ex.status, 200, JSON.stringify(ex.data));
  const ids = ex.data.tariffs.extras.map((x) => x.id);
  assert.deepEqual(ids, ['samarreta_oficial', 'material', 'antic']);
  const cat = (await fetch(`${base}/api/catalog`).then((r) => r.json()));
  assert.deepEqual(cat.extras.map((x) => x.id), ['samarreta_oficial', 'material']); // només els actius

  const { t, id } = await readyFamily('extres@test.cat');
  await uploadAll(t, id);
  const cal = { ...validForm().calendar, tipus_casal: 'SUMMER CAMP', setmanes_mati: ['w01', 'w02', 'w03'], setmanes_tarda: [], requereix_dinar: false, dinar_setmanes_completes: [], dinar_dies_concrets: [], extras: ['samarreta_oficial', 'material', 'antic', 'fals'] };
  assert.equal((await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: cal })).status, 200);
  const q = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  // Summer Camp 3 setm. = 90 + samarreta 12,50 + material 3 setm. x 4 = 12 (l'extra inactiu i l'inventat s'ignoren)
  assert.equal(q.economy.suma_extres, 24.5);
  assert.equal(q.economy.total_brut, 114.5);
  assert.deepEqual(q.economy.lines.filter((l) => l.key === 'extra').map((l) => l.amount), [12.5, 12]);
  assert.equal(q.economy.tarifes_pendents, false);
  // 7 setmanes = un sol preu (ja no s'encadenen blocs de 5 + resta)
  const cal7 = { ...cal, setmanes_mati: ['w01', 'w02', 'w03', 'w04', 'w05', 'w06', 'w07'], extras: [] };
  await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: cal7 });
  assert.equal((await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote.economy.total_brut, 210);
  // el descompte monoparental no s'aplica als extres: es comprova al motor
  await put({ max_weeks: 5 });
});

test('admin: SMTP (contrasenya xifrada) i regla de temporada configurables', async () => {
  const bad = await adminJar.call('PUT', '/api/admin/settings', { smtp: { host: 'mail rocroi', port: 587 } });
  assert.equal(bad.status, 422);
  const ok = await adminJar.call('PUT', '/api/admin/settings', { smtp: { host: 'smtp.rocroi.test', port: 465, secure: true, user: 'casals@rocroi.test', pass: 'super-secret-pass', from: 'Casals <casals@rocroi.test>' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.settings.smtp.pass_set, true);
  assert.ok(!JSON.stringify(ok.data).includes('super-secret-pass'));
  const stored = await fs.readFile(path.join(tmp, 'data', 'settings.json'), 'utf8');
  assert.ok(!stored.includes('super-secret-pass'), 'la contrasenya SMTP es desa xifrada');
  const again = await adminJar.call('PUT', '/api/admin/settings', { smtp: { port: 587, secure: false } }); // sense pass: es conserva
  assert.equal(again.data.settings.smtp.pass_set, true);
  assert.equal((await adminJar.call('GET', '/api/admin/settings')).data.mail_configured, true);
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { smtp: { clear_pass: true } })).data.settings.smtp.pass_set, false);
  await adminJar.call('PUT', '/api/admin/settings', { smtp: { host: '' } });

  // temporada: validació i bloqueig quan hi ha pressupostos acceptats
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { season: { start_anchor: '13-40', end_anchor: '09-01' } })).status, 422);
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { season: { start_anchor: '09-01', end_anchor: '06-22' } })).status, 422);
  const lock = await adminJar.call('PUT', '/api/admin/settings', { season: { start_anchor: '06-29', end_anchor: '09-01' } });
  assert.equal(lock.status, 409);
  assert.equal(lock.data.error.code, 'season_locked');
  // la mateixa temporada no és un canvi
  assert.equal((await adminJar.call('PUT', '/api/admin/settings', { season: { start_anchor: '06-22', end_anchor: '09-01' } })).status, 200);
});

test('índex en memòria: alta, edició, esborrat i invalidació es reflecteixen a la llista sense rellegir tot', async () => {
  const actor = { id: 'idx-user', email: 'idx@test.cat', name: 'Idx', role: 'user' };
  const admin = { id: 'idx-admin', email: 'idxadmin@test.cat', name: 'Admin', role: 'admin' };
  const { rec } = await app.insc.create(actor);
  let rows = await app.insc.listAll({});
  assert.ok(rows.some((r) => r.id === rec.id), 'l\'alta apareix a la llista');

  await app.insc.patch(rec.id, { participant: { infant_nom: 'Zebedeu' } }, actor, '127.0.0.1');
  rows = await app.insc.listAll({ q: 'zebedeu' });
  assert.equal(rows.length, 1, 'la cerca troba el nom editat');
  assert.equal(rows[0].infant_nom, 'Zebedeu');

  app.insc.invalidateIndex();
  rows = await app.insc.listAll({ q: 'zebedeu' });
  assert.equal(rows.length, 1, 'després d\'invalidar, es reconstrueix i la dada es manté');

  await app.insc.removeInscription(rec.id, admin);
  rows = await app.insc.listAll({ q: 'zebedeu' });
  assert.equal(rows.length, 0, 'l\'esborrat desapareix de la llista');
  assert.ok((await app.insc.seasons(2026)).includes(2026), 'l\'any actual sempre apareix al filtre');
});

test('amics, grup per setmana i llibre setmanal (xlsx): dades a la llista, al CSV i als fulls', async () => {
  const actor = { id: 'amics-user', email: 'amics@test.cat', name: 'Amics', role: 'user' };
  const admin = { id: 'amics-admin', email: 'amicsadmin@test.cat', name: 'Admin', role: 'admin' };
  const week = app.catalog.weeks[0].id;
  const { rec } = await app.insc.create(actor);
  await app.insc.patch(rec.id, {
    participant: { infant_nom: 'Amic', infant_cognoms: 'Prova', vens_amb_amics: true, amics: [{ nom: 'Bernat', cognoms: 'Test' }, { nom: '', cognoms: '' }] },
    calendar: { setmanes_mati: [week] },
  }, actor, '127.0.0.1');
  await app.insc.patch(rec.id, { admin: { grups: { [week]: { mati: 'K02', tarda: '' } } } }, admin, '127.0.0.1');

  const row = (await app.insc.listAll({ week })).find((r) => r.id === rec.id);
  assert.ok(row, 'la inscripció és a la setmana');
  assert.equal(row.grup_o_amics, true, 'marcada per ressaltar a la llista');
  assert.equal(row.amics, 1, 'la fila buida no compta com a amic');
  assert.equal(row.grups[week].mati, 'K02');

  const csv = await app.insc.csvExport({ week });
  assert.match(csv, /Sí: Bernat Test/);

  const xl = await app.insc.weeklyExport({ week }, { K02: 'LUCAS' });
  assert.equal(xl.subarray(0, 2).toString(), 'PK', 'és un fitxer ZIP (xlsx)');
  const txt = xl.toString('utf8');
  for (const s of ['xl/worksheets/sheet1.xml', 'GENERAL', 'K02', 'LUCAS', 'Bernat Test', 'MENJADOR', 'RECOMPTE']) assert.ok(txt.includes(s), `falta ${s}`);

  assert.ok(!/<t[^>]*>(true|false)<\/t>/.test(txt), 'cap cel·la no pot mostrar un booleà en brut');
  await assert.rejects(app.insc.weeklyExport({}, {}), (e) => e.status === 400);
  const { parseMonitors } = await import('../src/lib/settings.js');
  assert.deepEqual(parseMonitors('K02=LUCAS\nT01: HECTOR\n\nlínia sense format'), { K02: 'LUCAS', T01: 'HECTOR' });
});

test('exportació setmanal: fulls per grup amb monitor, amics destacats i recompte', async () => {
  const actor = { id: 'wk-user', email: 'wk@test.cat', name: 'Wk', role: 'user' };
  const admin = { id: 'wk-admin', email: 'wkadmin@test.cat', name: 'Admin', role: 'admin' };
  const { rec } = await app.insc.create(actor);
  await app.insc.patch(rec.id, {
    participant: { infant_nom: 'Ferran', infant_cognoms: 'Setmanal', vens_amb_amics: true, amics: [{ nom: 'Lluc', cognoms: 'Ruiz' }] },
    calendar: { tipus_casal: 'MATÍ C.VELA', setmanes_mati: ['w01'] },
    logistics: { acollida_dies: ['DLL', 'DX'] },
  }, actor, '127.0.0.1');
  await app.insc.patch(rec.id, { admin: { grups: { w01: { mati: 'K02', tarda: '' } } } }, admin, '127.0.0.1');
  await app.insc.cancelDays(rec.id, { dates: ['2026-06-22'], tipus: 'antelacio' }, admin); // dilluns de w01: baixa d'un dia

  const buf = await app.insc.weeklyExport({ week: 'w01' }, { K02: 'LUCAS' });
  const zf = path.join(tmp, 'setmana-test.xlsx');
  await fs.writeFile(zf, buf);
  const wb = execFileSync('unzip', ['-p', zf, 'xl/workbook.xml']).toString();
  for (const name of ['GENERAL', 'ACOLLIDA', 'K02', 'PER EDATS', 'MENJADOR', 'RECOMPTE', 'AVISOS']) assert.match(wb, new RegExp(`name="${name}"`), `full ${name}`);
  const grup = execFileSync('unzip', ['-p', zf, 'xl/worksheets/sheet3.xml']).toString();
  assert.match(grup, /Monitor: LUCAS/, 'el full del grup mostra el monitor');
  assert.match(grup, /Ferran/, 'el participant apareix al full del grup');
  assert.match(grup, /Lluc Ruiz/, 'els amics apareixen a la columna de grup o amics');
  const row = (await app.insc.listAll({})).find((r) => r.id === rec.id);
  assert.equal(row.grup_o_amics, true, 'la llista marca la fila per ressaltar-la');
  const general = execFileSync('unzip', ['-p', zf, 'xl/worksheets/sheet1.xml']).toString();
  assert.match(general, /DLL, DX/, 'el General mostra els dies d\'acollida marcats');
  assert.match(general, /BAIXA/, 'el dia de baixa apareix marcat a l\'exportació');
  const acol = execFileSync('unzip', ['-p', zf, 'xl/worksheets/sheet2.xml']).toString();
  assert.match(acol, /Ferran/, 'l\'acollida inclou el participant amb dies marcats');
  const pdf = await app.insc.weeklyExport({ week: 'w01' }, { K02: 'LUCAS' }, 'pdf');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-', 'la versió PDF és un PDF vàlid');
  assert.match(pdf.toString('latin1'), /\/Count [1-9]/, 'el PDF té pàgines');
});

test('grups: proposta, aplicació dels codis i avisos a la llista per a una setmana', async () => {
  const admin = { id: 'gr-admin', email: 'gradmin@test.cat', name: 'Admin', role: 'admin' };
  const mk = async (nom, cognoms, naix, extra = {}) => {
    const actor = { id: `gr-${nom}`, email: `gr-${nom.toLowerCase()}@test.cat`, name: nom, role: 'user' };
    const { rec } = await app.insc.create(actor);
    await app.insc.patch(rec.id, {
      participant: { infant_nom: nom, infant_cognoms: cognoms, data_naixement: naix, ...extra },
      calendar: { tipus_casal: 'MATÍ C.VELA', setmanes_mati: ['w02'] },
    }, actor, '127.0.0.1');
    return rec;
  };
  const ana = await mk('Ana', 'Grup', '2016-05-10', { vens_amb_amics: true, amics: [{ nom: 'Bea', cognoms: 'Grup' }, { nom: 'Dani', cognoms: 'Grup' }] });
  const bea = await mk('Bea', 'Grup', '2016-03-01');
  const dani = await mk('Dani', 'Grup', '2014-03-01'); // edat diferent: avís per a l'Ana

  const prop = await app.insc.proposeGroupsFor({ week: 'w02' });
  assert.ok(prop.grups.length >= 1, 'hi ha grups proposats');
  assert.ok(prop.avisos.some((a) => a.id === ana.id && a.textos.join(' ').match(/Dani Grup té \d+ anys/)), 'avís per edat diferent');

  const res = await app.insc.applyGroups({ week: 'w02' }, admin);
  assert.ok(res.updated >= 3, 's\'han escrit els codis');
  const rows = await app.insc.listAll({ week: 'w02' });
  const rAna = rows.find((r) => r.id === ana.id);
  const rBea = rows.find((r) => r.id === bea.id);
  assert.ok(rAna.grups.w02.mati, 'l\'Ana té codi de grup assignat');
  assert.equal(rAna.grups.w02.mati, rBea.grups.w02.mati, 'l\'Ana i la Bea (amigues, mateixa edat) són al mateix grup');
  assert.match(rAna.avis_grup, /Dani Grup/, 'la llista mostra l\'avís d\'amic');
  assert.equal(rBea.avis_grup, '', 'la Bea no té avisos');
});

test('codis de descompte: l\'admin en genera; la família l\'aplica abans del pressupost; descompte del codi; desactivat no s\'aplica; admin el treu; bloquejat amb pressupost acceptat', async () => {
  const { t, id } = await readyFamily('codi@test.cat');
  // només l'admin genera codis; percentatge fora de la llista -> 400
  assert.equal((await t.call('POST', '/api/admin/codis', { pct: 15 })).status, 403);
  assert.equal((await adminJar.call('POST', '/api/admin/codis', { pct: 12 })).status, 400);
  const cr = await adminJar.call('POST', '/api/admin/codis', { pct: 15 });
  assert.equal(cr.status, 201, JSON.stringify(cr.data));
  const codi = cr.data.codi;
  assert.match(codi, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  // codi inexistent -> 400; la família l'aplica (en minúscules també)
  assert.equal((await t.call('POST', `/api/inscriptions/${id}/codi`, { codi: 'NO-EXISTEIX' })).status, 400);
  const ap = await t.call('POST', `/api/inscriptions/${id}/codi`, { codi: codi.toLowerCase() });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.inscription.codi.pct, 15);
  assert.equal(ap.data.inscription.economy.dte_origen, 'codi');
  assert.equal(ap.data.inscription.economy.dte_percentatge, 15);
  const ins = (await t.call('GET', `/api/inscriptions/${id}`)).data.inscription;
  assert.ok(ins.economy.descompte > 0);
  // desactivat: no es pot aplicar a una altra inscripció
  assert.equal((await adminJar.call('POST', `/api/admin/codis/${codi}/actiu`, { actiu: false })).status, 200);
  const other = await readyFamily('codi-altre@test.cat');
  assert.equal((await other.t.call('POST', `/api/inscriptions/${other.id}/codi`, { codi })).status, 400);
  assert.equal((await adminJar.call('POST', `/api/admin/codis/${codi}/actiu`, { actiu: true })).status, 200);
  // només l'admin el treu; després el descompte torna a ser 0
  assert.equal((await t.call('DELETE', `/api/inscriptions/${id}/codi`)).status, 403);
  const rm = await adminJar.call('DELETE', `/api/inscriptions/${id}/codi`);
  assert.equal(rm.status, 200);
  assert.equal(rm.data.inscription.codi, null);
  assert.equal(rm.data.inscription.economy.descompte, 0);
  // llista de codis per a l'admin
  const list = (await adminJar.call('GET', '/api/admin/codis')).data.codis;
  assert.ok(list.some((c) => c.codi === codi && c.pct === 15));
  // amb pressupost acceptat no es pot canviar el codi
  await uploadAll(t, id);
  const q = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  await t.call('POST', `/api/inscriptions/${id}/quotes/${q.id}/accept`, { total_brut: q.economy.total_brut });
  const late = await t.call('POST', `/api/inscriptions/${id}/codi`, { codi });
  assert.equal(late.status, 409);
  assert.equal(late.data.error.code, 'locked_quote');
});

test('subvenció: l\'admin en assigna 75 % o 100 %; la família paga la part que toca; justificant Word omplert només amb pressupost acceptat', async () => {
  const { t, id } = await readyFamily('subv@test.cat');
  await uploadAll(t, id);
  assert.equal((await t.call('POST', `/api/admin/inscriptions/${id}/subvencio`, { pct: 75 })).status, 403);
  assert.equal((await adminJar.call('POST', `/api/admin/inscriptions/${id}/subvencio`, { pct: 50 })).status, 400);
  const set = await adminJar.call('POST', `/api/admin/inscriptions/${id}/subvencio`, { pct: 75 });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  assert.equal(set.data.inscription.subvencio.pct, 75);
  // el justificant no existeix fins que hi ha pressupost acceptat
  assert.equal((await t.call('GET', `/api/inscriptions/${id}/justificant-subvencio`)).status, 409);
  const q = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  assert.equal(q.economy.subvencio_pct, 75);
  assert.equal(q.economy.familia_paga, Math.round(q.economy.valor_total * 25) / 100);
  await t.call('POST', `/api/inscriptions/${id}/quotes/${q.id}/accept`, { total_brut: q.economy.total_brut });
  // amb pressupost acceptat no es pot canviar la subvenció
  assert.equal((await adminJar.call('POST', `/api/admin/inscriptions/${id}/subvencio`, { pct: 0 })).data.error.code, 'locked_quote');
  const doc = await t.call('GET', `/api/inscriptions/${id}/justificant-subvencio`);
  assert.equal(doc.status, 200, JSON.stringify(doc.data));
  assert.match(doc.headers.get('content-type'), /wordprocessingml/);
  assert.match(doc.headers.get('content-disposition'), /justificant-subvencio-.*\.docx/);
  const xml = readZip(Buffer.from(doc.data)).find((e) => e.name === 'word/document.xml').data.toString('utf8');
  const text = [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('|');
  assert.match(text, /Nº de setmanes contractades: \d+/);
  assert.ok(text.includes('Total pagat: ' + q.economy.familia_paga.toFixed(2).replace('.', ',') + ' €'), text);
  assert.ok(text.includes('Preu total del Casal: ' + q.economy.valor_total.toFixed(2).replace('.', ',') + ' €'));
  assert.ok(text.includes('Amb dinar: '));
  // dades personals al document (tutor i participant)
  assert.ok(text.includes('Anna Puig Roca'));
  assert.ok(text.includes('Vilanova i la Geltrú'));
  // un altre tutor no hi té accés
  const other = await newTutor('subv-altre@test.cat');
  assert.equal((await other.call('GET', `/api/inscriptions/${id}/justificant-subvencio`)).status, 404);
});

test('places per setmana: una setmana plena no es pot afegir (la família); l\'admin la pot obrir; només l\'admin canvia les places', async () => {
  const W = validForm().calendar.setmanes_mati[0];
  const TIPUS = validForm().calendar.tipus_per_setmana?.[W] || validForm().calendar.tipus_casal;
  const K = `${W}|${TIPUS}`;
  await readyFamily('places-a@test.cat');
  await readyFamily('places-b@test.cat'); // ja tenen W: ocupació >= 2
  // només l'admin canvia les places
  const tut = await newTutor('places-tut@test.cat');
  assert.equal((await tut.call('PUT', '/api/admin/places', { places: { [K]: 1 } })).status, 403);
  assert.equal((await adminJar.call('PUT', '/api/admin/places', { places: { [K]: 1.5 } })).status, 400);
  assert.equal((await adminJar.call('PUT', '/api/admin/places', { places: { [K]: 1 } })).status, 200);
  try {
    const cat = (await tut.call('GET', '/api/catalog')).data;
    const w = cat.weeks.find((x) => x.id === W);
    assert.equal(w.places[TIPUS].max, 1);
    assert.ok(w.places[TIPUS].ocupades >= 2);
    // nova família: no pot afegir W perquè ja és plena
    const t = await newTutor('places-c@test.cat');
    const id = (await t.call('POST', '/api/inscriptions', {})).data.inscription.id;
    const r = await t.call('PATCH', `/api/inscriptions/${id}`, validForm());
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.error.code, 'plena');
  } finally {
    // obrir de nou les places (per no afectar la resta de tests)
    assert.equal((await adminJar.call('PUT', '/api/admin/places', { places: { [K]: null } })).status, 200);
  }
  const t2 = await newTutor('places-d@test.cat');
  const id2 = (await t2.call('POST', '/api/inscriptions', {})).data.inscription.id;
  assert.equal((await t2.call('PATCH', `/api/inscriptions/${id2}`, validForm())).status, 200);
});

test('dies d\'assistència a l\'API: una setmana sense dies no es pressuposta; amb dies parcials el total és més baix', async () => {
  const { t, id } = await readyFamily('dies@test.cat');
  await uploadAll(t, id);
  const cal = validForm().calendar;
  const W = cal.setmanes_mati[0];
  const q1 = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  // dies parcials: 1 dia de 5 a la setmana -> 50 % del preu setmanal
  assert.equal((await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: { ...cal, dies_setmana: { [W]: ['DLL'] } } })).status, 200);
  const q2 = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  // es compara el matí: el descompte de tot el dia només compta les setmanes completes
  assert.ok(q2.economy.suma_matins < q1.economy.suma_matins, `${q2.economy.suma_matins} < ${q1.economy.suma_matins}`);
  // cap dia seleccionat: no es pot generar el pressupost
  await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: { ...cal, dies_setmana: { [W]: [] } } });
  const bad = await t.call('POST', `/api/inscriptions/${id}/quotes`, {});
  assert.equal(bad.status, 422);
  assert.ok(JSON.stringify(bad.data).includes('calendar.dies_setmana'), JSON.stringify(bad.data));
  // setmana completa de nou (els 5 dies): torna al preu original
  await t.call('PATCH', `/api/inscriptions/${id}`, { calendar: { ...cal, dies_setmana: {} } });
  const q3 = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  assert.equal(q3.economy.total_brut, q1.economy.total_brut);
  assert.equal(q3.economy.suma_matins, q1.economy.suma_matins);
});

test('subvenció del 100 %: la família no paga res i el justificant ho diu; el justificant indica si hi ha dinar', async () => {
  const { t, id } = await readyFamily('subv100@test.cat');
  await uploadAll(t, id);
  assert.equal((await adminJar.call('POST', `/api/admin/inscriptions/${id}/subvencio`, { pct: 100 })).status, 200);
  const q = (await t.call('POST', `/api/inscriptions/${id}/quotes`, {})).data.quote;
  assert.equal(q.economy.subvencio_pct, 100);
  assert.equal(q.economy.familia_paga, 0);
  await t.call('POST', `/api/inscriptions/${id}/quotes/${q.id}/accept`, { total_brut: q.economy.total_brut });
  const doc = await t.call('GET', `/api/inscriptions/${id}/justificant-subvencio`);
  assert.equal(doc.status, 200, JSON.stringify(doc.data));
  const xml = readZip(Buffer.from(doc.data)).find((e) => e.name === 'word/document.xml').data.toString('utf8');
  const text = [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('|');
  assert.ok(text.includes('Total pagat: 0,00 €'), text);
  assert.match(text, /Amb dinar: (Sí|No)/);
  // restableix la subvenció per no afectar altres tests
  await adminJar.call('POST', `/api/admin/inscriptions/${id}/subvencio`, { pct: 0 }).catch(() => {});
});

test('exportació de la selecció a Excel (POST amb els ids al cos): 400 sense ids; 200 amb xlsx', async () => {
  const { id } = await readyFamily('seleccio-xls@test.cat');
  assert.equal((await adminJar.call('POST', '/api/admin/export-seleccio.xlsx', { ids: [] })).status, 400);
  const ok = await adminJar.call('POST', '/api/admin/export-seleccio.xlsx', { ids: [id, 'no-es-uuid'] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.match(ok.headers.get('content-type'), /spreadsheetml/);
});
