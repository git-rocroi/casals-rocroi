import fs from 'node:fs/promises';
import path from 'node:path';
import { loadCatalog } from './calendar.js';
import { applyTypes } from './tariffs.js';

/**
 * Temporades passades congelades.
 * - `storage/data/tariffs_{any}.json`: tarifes i tipus de l'any (editables mentre és l'any actual).
 * - `storage/data/season_{any}.json`: còpia fixa de la temporada quan acaba (setmanes, tarifes i tipus).
 *   Els imports d'aquelles inscripcions es calculen amb aquesta còpia, no amb l'any actual.
 * - `storage/backups/seasons/season_{any}.json`: còpia de seguretat de la còpia fixa.
 *   Si desapareix `season_{any}.json` es restaura des d'aquí, i si desapareix `tariffs_{any}.json`
 *   es regenera a partir de la còpia fixa (que conté les tarifes completes).
 * Les inscripcions de l'any actual fan servir el catàleg en viu (`catalog`).
 */
export function createSeasons({ store, catalog, config, log = console }) {
  const dir = store.dirs.data;
  const backupDir = path.join(store.dirs.root, 'backups', 'seasons');
  const past = new Map(); // any -> catàleg congelat
  const tariffsFile = (y) => path.join(dir, `tariffs_${y}.json`);
  const frozenFile = (y) => path.join(dir, `season_${y}.json`);
  const backupFile = (y) => path.join(backupDir, `season_${y}.json`);
  const exists = (f) => fs.access(f).then(() => true, () => false);

  async function writeIfMissing(file, obj) {
    if (await exists(file)) return false;
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await store.writeJSON(file, obj);
    return true;
  }

  async function freeze(y) {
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
    await writeIfMissing(frozenFile(y), snap);
    return snap;
  }

  /**
   * En arrencar: congela les temporades passades que encara no ho estiguin, restaura el que s'hagi esborrat
   * i manté la còpia de seguretat. No sobreescriu mai una còpia fixa existent.
   */
  async function load() {
    const years = new Set();
    for (const d of [dir, backupDir]) {
      if (!(await exists(d))) continue;
      for (const n of await fs.readdir(d)) {
        const m = /^(?:tariffs|season)_(\d{4})\.json$/.exec(n);
        if (m) years.add(Number(m[1]));
      }
    }
    for (const y of [...years].sort()) {
      if (y >= catalog.year) continue;
      let snap = await store.readJSON(frozenFile(y), null);
      const bak = await store.readJSON(backupFile(y), null);
      if (!snap && bak) {
        snap = bak;
        await store.writeJSON(frozenFile(y), snap);
        log.warn?.(`[temporades] restaurada la còpia fixa de ${y} des de la còpia de seguretat`);
      }
      if (!snap) snap = await freeze(y);
      if (!snap) continue;
      if (await writeIfMissing(tariffsFile(y), snap.tariffs)) log.warn?.(`[temporades] regenerat tariffs_${y}.json a partir de la còpia fixa`);
      if (await writeIfMissing(backupFile(y), snap)) log.log?.(`[temporades] còpia de seguretat de ${y} desada a storage/backups/seasons`);
      past.set(y, { ...catalog, year: y, weeks: snap.weeks, tariffs: snap.tariffs, casal_types: snap.casal_types, casal_types_all: snap.casal_types_all });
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
