import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Persistència flat-file (JSON) amb:
 *  - cua en procés (serialitza escriptures sobre el mateix fitxer dins d'un procés Node)
 *  - bloqueig entre processos via directori `<fitxer>.lock` (mkdir és atòmic), amb detecció de locks caducats
 *  - escriptura atòmica (fitxer temporal + fsync + rename): mai es llegeix un JSON a mig escriure
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tails = new Map();

function serialize(key, fn) {
  const prev = tails.get(key) ?? Promise.resolve();
  const run = prev.then(fn);
  const tail = run.then(
    () => {},
    () => {},
  );
  tails.set(key, tail);
  tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}

async function acquire(lockDir, { timeout = 10000, stale = 20000 } = {}) {
  const start = Date.now();
  for (;;) {
    try {
      await fs.mkdir(lockDir);
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = await fs.stat(lockDir);
        if (Date.now() - st.mtimeMs > stale) {
          await fs.rm(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue; // el lock s'ha alliberat entre mkdir i stat
      }
      if (Date.now() - start > timeout) throw new Error(`Timeout esperant el bloqueig de ${path.basename(lockDir)}`);
      await sleep(10 + Math.random() * 30);
    }
  }
}

export async function createStore(root) {
  const dirs = {
    root,
    data: path.join(root, 'data'),
    inscriptions: path.join(root, 'data', 'inscriptions'),
    uploads: path.join(root, 'uploads'),
  };
  for (const d of Object.values(dirs)) await fs.mkdir(d, { recursive: true, mode: 0o700 });
  const files = {
    users: path.join(dirs.data, 'users.json'),
    sessions: path.join(dirs.data, 'sessions.json'),
    audit: path.join(dirs.data, 'audit_log.jsonl'),
    codes: path.join(dirs.data, 'codis.json'),
    places: path.join(dirs.data, 'places.json'),
  };

  async function readJSON(file, def) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return structuredClone(def);
      throw e;
    }
  }

  async function writeFileAtomic(file, data) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const fh = await fs.open(tmp, 'w', 0o600);
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.rename(tmp, file);
  }

  const writeJSON = (file, obj) => writeFileAtomic(file, JSON.stringify(obj, null, 2));

  function withLock(file, fn) {
    return serialize(file, async () => {
      const lockDir = `${file}.lock`;
      await acquire(lockDir);
      try {
        return await fn();
      } finally {
        await fs.rm(lockDir, { recursive: true, force: true });
      }
    });
  }

  /** Llegeix, deixa mutar l'objecte in situ i el desa, tot sota bloqueig. Retorna el que retorni fn. */
  function update(file, def, fn) {
    return withLock(file, async () => {
      const cur = await readJSON(file, def);
      const ret = await fn(cur);
      await writeJSON(file, cur);
      return ret;
    });
  }

  function appendLine(file, line) {
    return serialize(`append:${file}`, () => fs.appendFile(file, line + '\n', { mode: 0o600 }));
  }

  return { dirs, files, readJSON, writeJSON, writeFileAtomic, withLock, update, appendLine };
}
