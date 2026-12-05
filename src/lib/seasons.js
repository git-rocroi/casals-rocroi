import path from 'node:path';
import { loadCatalog } from './calendar.js';
import { applyTypes } from './tariffs.js';

/**
 * Temporades passades congelades (opció A).
 * Cada any té `storage/data/tariffs_{any}.json` (preus i tipus) i les setmanes es calculen dels ancoratges de la temporada.
 * Quan una temporada acaba, es desa una còpia fixa `storage/data/season_{any}.json` amb les setmanes, les tarifes i els tipus,
 * de manera que els imports, les etiquetes i els exports d'aquella temporada no canvien quan canvien els preus o les dates de l'any actual.
 * Les inscripcions de la temporada actual fan servir el catàleg en viu (`catalog`).
 */
export function createSeasons({ store, catalog, config }) {
  const dir = store.dirs.data;
  const past = new Map(); // any -> catàleg congelat
  const tariffsFile = (y) => path.join(dir, `tariffs_${y}.json`);
  const frozenFile = (y) => path.join(dir, `season_${y}.json`);

  async function freeze(y) {
    const existing = await store.readJSON(frozenFile(y), null);
    if (existing) return existing;
    const t = await store.readJSON(tariffsFile(y), null);
    if (!t) return null;
    const base = await loadCatalog(config.catalogFile, { year: y, tz: config.timezone });
    const tmp = { casal_types: base.casal_types ?? [] };
    applyTypes(tmp, t);
    const snap = {
      year: y,
      frozen_at: new Date().toISOString(),
      weeks: base.weeks,
      tariffs: t,
      casal_types: tmp.casal_types,
      casal_types_all: tmp.casal_types_all,
    };
    await store.writeJSON(frozenFile(y), snap);
    return snap;
  }

  /** En arrencar: congela les temporades passades que encara no ho estiguin. */
  async function load() {
    const names = await (await import('node:fs/promises')).readdir(dir);
    for (const n of names) {
      const m = /^tariffs_(\d{4})\.json$/.exec(n);
      if (!m) continue;
      const y = Number(m[1]);
      if (y >= catalog.year) continue;
      const snap = await freeze(y);
      if (snap) past.set(y, { ...catalog, year: y, weeks: snap.weeks, tariffs: snap.tariffs, casal_types: snap.casal_types, casal_types_all: snap.casal_types_all });
    }
    return past;
  }

  /** Catàleg per a un any de temporada (sincrònic). Sense còpia fixa, retorna el catàleg actual. */
  function forYear(y) {
    const n = Number(y);
    if (!n || n === catalog.year) return catalog;
    return past.get(n) ?? catalog;
  }

  return { load, forYear, freeze, past };
}
