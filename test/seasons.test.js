import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/lib/store.js';
import { loadCatalog } from '../src/lib/calendar.js';
import { createSeasons } from '../src/lib/seasons.js';
import { ROOT } from '../src/config.js';

test('temporades passades: es congelen una vegada (setmanes, tarifes i tipus) i no canvien amb les tarifes noves', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seasons-'));
  try {
    const store = await createStore(dir);
    const config = { catalogFile: path.join(ROOT, 'config', 'catalog.json'), timezone: 'Europe/Madrid' };
    const catalog = await loadCatalog(config.catalogFile, { year: 2027 });
    const DEF = JSON.parse(await fs.readFile(path.join(ROOT, 'config', 'tariffs.default.json'), 'utf8'));
    const old = { ...DEF, _meta: { seeded_from: 'test' } };
    for (const g of Object.keys(old.prices.mati)) for (const tier of ['pre_ss', 'promo', 'pvp']) old.prices.mati[g][tier] = [100, 190, 270, 340, 400];
    await fs.writeFile(path.join(store.dirs.data, 'tariffs_2026.json'), JSON.stringify(old));

    const seasons = createSeasons({ store, catalog, config });
    await seasons.load();
    const frozen = seasons.forYear(2026);
    assert.notEqual(frozen, catalog);
    assert.equal(frozen.year, 2026);
    assert.ok(frozen.weeks[0].start.startsWith('2026-'), frozen.weeks[0].start);
    assert.equal(frozen.tariffs.prices.mati[Object.keys(old.prices.mati)[0]].pvp[0], 100);
    // l'any actual va en viu
    assert.equal(seasons.forYear(2027), catalog);
    assert.equal(seasons.forYear(undefined), catalog);

    // canvis posteriors a les tarifes de 2026 no afecten la còpia congelada
    const changed = JSON.parse(JSON.stringify(old));
    for (const g of Object.keys(changed.prices.mati)) changed.prices.mati[g].pvp = [999, 999, 999, 999, 999];
    await fs.writeFile(path.join(store.dirs.data, 'tariffs_2026.json'), JSON.stringify(changed));
    const again = createSeasons({ store, catalog, config });
    await again.load();
    assert.equal(again.forYear(2026).tariffs.prices.mati[Object.keys(old.prices.mati)[0]].pvp[0], 100);
    // i el fitxer congelat existeix
    assert.ok(await store.readJSON(path.join(store.dirs.data, 'season_2026.json'), null));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('còpies de seguretat: si s\'esborra la còpia fixa o les tarifes d\'una temporada passada, es restauren en arrencar', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seasons-bak-'));
  const quiet = { log() {}, warn() {} };
  try {
    const store = await createStore(dir);
    const config = { catalogFile: path.join(ROOT, 'config', 'catalog.json'), timezone: 'Europe/Madrid' };
    const catalog = await loadCatalog(config.catalogFile, { year: 2027 });
    const DEF = JSON.parse(await fs.readFile(path.join(ROOT, 'config', 'tariffs.default.json'), 'utf8'));
    await fs.writeFile(path.join(store.dirs.data, 'tariffs_2026.json'), JSON.stringify({ ...DEF, _meta: { seeded_from: 'test' } }));
    const first = createSeasons({ store, catalog, config, log: quiet });
    await first.load();
    const price = first.forYear(2026).tariffs.prices.mati[Object.keys(DEF.prices.mati)[0]].pvp[0];
    const bakFile = path.join(store.dirs.root, 'backups', 'seasons', 'season_2026.json');
    assert.ok(await store.readJSON(bakFile, null), 'la còpia de seguretat existeix');

    // error: s'esborra la còpia fixa i les tarifes de 2026
    await fs.rm(path.join(store.dirs.data, 'season_2026.json'));
    await fs.rm(path.join(store.dirs.data, 'tariffs_2026.json'));
    const second = createSeasons({ store, catalog, config, log: quiet });
    await second.load();
    assert.equal(second.forYear(2026).tariffs.prices.mati[Object.keys(DEF.prices.mati)[0]].pvp[0], price);
    assert.ok(await store.readJSON(path.join(store.dirs.data, 'tariffs_2026.json'), null), 'tarifes regenerades');
    assert.ok(await store.readJSON(path.join(store.dirs.data, 'season_2026.json'), null), 'còpia fixa restaurada');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
