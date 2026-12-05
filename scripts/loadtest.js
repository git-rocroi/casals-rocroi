// Prova de càrrega amb dades sintètiques (NO fa servir dades reals).
// Ús: node scripts/loadtest.js [families=3000] [concurrencia=20] [pic=300]
// Arrenca l'app en un directori temporal, crea les famílies, fa un pic d'enviaments alhora
// i mesura les exportacions de l'admin. Al final esborra el directori temporal.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/server.js';
import { loadCatalog } from '../src/lib/calendar.js';

const N = Number(process.argv[2] || 3000);
const C = Number(process.argv[3] || 20);
const PIC = Number(process.argv[4] || 300);
const KEY = crypto.randomBytes(32).toString('base64');
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)} s]`, ...a);

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'rocroi-load-'));
const config = loadConfig({
  STORAGE_DIR: tmp, ENCRYPTION_KEY: KEY, PORT: '0', ADMIN_EMAIL: 'admin@rocroi.test', ADMIN_PASSWORD: 'admin-password-123',
  COOKIE_SECURE: 'false', REGISTER_LIMIT_PER_HOUR: '1000000',
});
const catalog = await loadCatalog(config.catalogFile);
// tarifes linials per a totes les tiers (com als tests)
const tar = JSON.parse(await fs.readFile(config.tariffsDefaultFile, 'utf8'));
const lin = (per) => [1, 2, 3, 4, 5].map((n) => per * n);
for (const tier of ['pre_ss', 'promo', 'pvp']) {
  for (const g of Object.keys(tar.prices.mati)) { tar.prices.mati[g][tier] = lin(100); tar.prices.tot_dia[g][tier] = lin(188); }
  tar.prices.tarda[tier] = lin(40);
}
await fs.mkdir(path.join(tmp, 'data'), { recursive: true });
await fs.writeFile(path.join(tmp, 'data', `tariffs_${catalog.year}.json`), JSON.stringify(tar));
const weeks = catalog.weeks.map((w) => w.id);
const app = await createApp(config, { catalog });
await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.server.address().port}`;
log(`app en marxa (${base}), ${catalog.weeks.length} setmanes, temporada ${catalog.year}`);

// petit client HTTP amb cookies
function client() {
  const jar = {};
  const call = async (method, url, body) => {
    const h = { 'X-Requested-With': 'fetch' };
    if (Object.keys(jar).length) h.Cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    let payload;
    if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const t = performance.now();
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const ms = performance.now() - t;
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i);
      if (/Max-Age=0/i.test(c)) delete jar[k]; else jar[k] = pair.slice(i + 1);
    }
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, ms };
  };
  return { call, jar };
}

const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const stats = (name, rows) => {
  const ok = rows.filter((r) => r.status < 400).length;
  const ms = rows.map((r) => r.ms);
  console.log(`${name.padEnd(34)} n=${rows.length} ok=${ok} errors=${rows.length - ok} p50=${pct(ms, 50).toFixed(0)} ms p95=${pct(ms, 95).toFixed(0)} ms max=${Math.max(0, ...ms).toFixed(0)} ms`);
};
const errorCodes = new Map();

// una família sintètica: nom únic per no coincidir amb altres infants
function familyForm(i) {
  const pick = (arr, k) => arr[k % arr.length];
  const w = [pick(weeks, i), pick(weeks, i + 1)];
  return {
    tutor: { tutor_nom: `Tutor${i}`, tutor_cognoms: 'Sintètic Test', telefon_1: `6${String(10000000 + i).slice(0, 8)}`, adreca_carrer: 'Carrer Test 1', adreca_ciutat: 'Vilanova i la Geltrú', adreca_codi_postal: '08800', adreca_provincia: 'Barcelona' },
    participant: { infant_nom: `Infant${i}`, infant_cognoms: 'Prova Sintètica', data_naixement: '2016-05-10', talla_samarreta: '10', sexe: i % 2 ? 'nen' : 'nena', dni_nie: '', num_cat_salut: 'SEPA1234567890', escola_i_curs: 'Escola Test', te_malaltia: false, cartilla_vacunacio_dia: true, sap_nedar: true, apte_esport: true, ve_amb_grup: false },
    logistics: { servei_acollida: false, pot_marxar_sol: false, adults_autoritzats: [{ nom_complet: 'Adult Test', dni: '12345678Z', relacio: 'Avi' }] },
    calendar: { tipus_casal: catalog.casal_types[0], setmanes_mati: w, setmanes_tarda: [], requereix_dinar: false },
    es_familia_monoparental: false,
    consents: { accepta_privacitat: true, accepta_salut: true, accepta_newsletter: false },
  };
}

// 1. Creació de famílies (registre + esborrany + dades + enviament)
const families = [];
const regRows = [], createRows = [], patchRows = [];
let next = 0;
async function worker() {
  while (next < N) {
    const i = next++;
    const c = client();
    const email = `sintetic${i}@test.cat`;
    const reg = await c.call('POST', '/api/auth/register', { email, password: 'una-contrasenya-llarga', name: `Tutor${i}` });
    regRows.push(reg);
    if (reg.status !== 201) { errorCodes.set(`register ${reg.status}`, (errorCodes.get(`register ${reg.status}`) ?? 0) + 1); continue; }
    const cr = await c.call('POST', '/api/inscriptions', {});
    createRows.push(cr);
    if (cr.status !== 201) continue;
    const id = cr.data.inscription.id;
    const pa = await c.call('PATCH', `/api/inscriptions/${id}`, familyForm(i));
    patchRows.push(pa);
    families.push({ c, id, i });
  }
}
log(`creant ${N} famílies amb concurrència ${C}...`);
await Promise.all(Array.from({ length: C }, worker));
log(`famílies creades: ${families.length}`);
stats('registre', regRows);
stats('crear inscripció', createRows);
stats('desar formulari (PATCH)', patchRows);

// 2. Pic d'enviaments alhora (inici de la inscripció)
const burst = families.slice(0, Math.min(PIC, families.length));
log(`pic: ${burst.length} enviaments alhora`);
const subRows = await Promise.all(burst.map(async (f) => {
  const r = await f.c.call('POST', `/api/inscriptions/${f.id}/submit`, {});
  if (r.status >= 400) { const k = `submit ${r.status} ${r.data?.error?.code ?? ''}`; errorCodes.set(k, (errorCodes.get(k) ?? 0) + 1); }
  return r;
}));
stats('pic d\'enviaments', subRows);

// 3. Vistes i exportacions de l'admin
const admin = client();
await admin.call('POST', '/api/auth/login', { email: 'admin@rocroi.test', password: 'admin-password-123' });
const memMB = () => Math.round(process.memoryUsage().rss / 1048576);
const adminRows = [];
const measure = async (name, url) => {
  const r = await admin.call('GET', url);
  adminRows.push(r);
  console.log(`${name.padEnd(34)} status=${r.status} ${r.ms.toFixed(0)} ms, RSS ${memMB()} MB`);
  return r;
};
await measure('llista admin (totes)', '/api/admin/inscriptions');
await measure('exportació CSV (totes)', '/api/admin/export.csv');
await measure('Excel setmana w01', `/api/admin/export-setmana.xlsx?week=${weeks[0]}`);
const ids = families.slice(0, 500).map((f) => f.id).join(',');
{ const r = await admin.call('POST', '/api/admin/export-seleccio.xlsx', { ids: families.slice(0, 500).map((f) => f.id) }); adminRows.push(r); console.log(`Excel selecció (500) POST status=${r.status} ${r.ms.toFixed(0)} ms, RSS ${memMB()} MB`); }

// 4. Ocupació de disc
const dirSize = async (d) => { let n = 0; for (const e of await fs.readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); n += e.isDirectory() ? await dirSize(p) : (await fs.stat(p)).size; } return n; };
const storageMB = ((await dirSize(tmp)) / 1048576).toFixed(1);
const perFamilyKB = ((await dirSize(tmp)) / 1024 / Math.max(1, families.length)).toFixed(1);

console.log('\n--- resum ---');
console.log(`famílies: ${families.length} · pic: ${burst.length} · RSS final: ${memMB()} MB · disc: ${storageMB} MB (${perFamilyKB} KB per família)`);
if (errorCodes.size) console.log('errors:', Object.fromEntries(errorCodes));
console.log(`temps total: ${((Date.now() - T0) / 1000).toFixed(0)} s`);

await new Promise((r) => app.server.close(r));
await fs.rm(tmp, { recursive: true, force: true });
