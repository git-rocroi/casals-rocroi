import crypto from 'node:crypto';
import { HttpError } from './http.js';
import { sha256, randomToken } from './crypto.js';

export const normEmail = (e) => String(e ?? '').trim().toLowerCase();

export function createUsers(store) {
  const file = store.files.users;
  const read = () => store.readJSON(file, { users: [] });
  return {
    async all() {
      return (await read()).users;
    },
    async byId(id) {
      return (await read()).users.find((u) => u.id === id) ?? null;
    },
    async byEmail(email) {
      const e = normEmail(email);
      return (await read()).users.find((u) => u.email === e) ?? null;
    },
    async byProvider(provider, sub) {
      return (await read()).users.find((u) => u.providers?.[provider] === sub) ?? null;
    },
    create(fields) {
      return store.update(file, { users: [] }, (db) => {
        const email = normEmail(fields.email);
        if (db.users.some((u) => u.email === email)) throw new HttpError(409, 'email_taken', 'Ja existeix un compte amb aquest correu');
        const user = {
          id: crypto.randomUUID(),
          email,
          name: fields.name ?? '',
          role: fields.role ?? 'tutor',
          password_hash: fields.password_hash ?? null,
          providers: fields.providers ?? {},
          created_at: new Date().toISOString(),
          last_login: null,
        };
        db.users.push(user);
        return user;
      });
    },
    patch(id, fn) {
      return store.update(file, { users: [] }, (db) => {
        const u = db.users.find((x) => x.id === id);
        if (!u) throw new HttpError(404, 'not_found', 'Usuari no trobat');
        fn(u);
        return u;
      });
    },
    remove(id) {
      return store.update(file, { users: [] }, (db) => {
        db.users = db.users.filter((u) => u.id !== id);
      });
    },
  };
}

export function createSessions(store, config) {
  const file = store.files.sessions;
  const ttl = config.sessionDays * 86400 * 1000;
  return {
    ttlSeconds: ttl / 1000,
    async create(userId, ip) {
      const token = randomToken(32);
      await store.update(file, { sessions: {} }, (db) => {
        const now = Date.now();
        for (const [k, s] of Object.entries(db.sessions)) if (s.expires < now) delete db.sessions[k];
        db.sessions[sha256(token)] = { user_id: userId, created_at: new Date(now).toISOString(), expires: now + ttl, ip };
      });
      return token;
    },
    async get(token) {
      if (!token) return null;
      const db = await store.readJSON(file, { sessions: {} });
      const s = db.sessions[sha256(token)];
      return s && s.expires > Date.now() ? s : null;
    },
    destroy(token) {
      return store.update(file, { sessions: {} }, (db) => {
        delete db.sessions[sha256(token)];
      });
    },
    destroyAllForUser(userId) {
      return store.update(file, { sessions: {} }, (db) => {
        for (const [k, s] of Object.entries(db.sessions)) if (s.user_id === userId) delete db.sessions[k];
      });
    },
  };
}

/** Registre d'auditoria (JSON Lines): qui accedeix/modifica/descarrega què i quan. Mai s'hi registren valors de dades. */
export function createAudit(store) {
  const file = store.files.audit;
  return {
    async log(ev) {
      try {
        await store.appendLine(file, JSON.stringify({ ts: new Date().toISOString(), ...ev }));
      } catch (e) {
        console.error('[audit] error escrivint el registre:', e.message);
      }
    },
    async read({ limit = 200, inscription_id, actor_id } = {}) {
      let text = '';
      try {
        text = await (await import('node:fs/promises')).readFile(file, 'utf8');
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      const out = [];
      for (const line of text.split('\n')) {
        if (!line) continue;
        try {
          const ev = JSON.parse(line);
          if (inscription_id && ev.inscription_id !== inscription_id) continue;
          if (actor_id && ev.actor_id !== actor_id) continue;
          out.push(ev);
        } catch {
          /* línia corrupta: s'ignora */
        }
      }
      return out.slice(-limit).reverse();
    },
  };
}

/** Limitador senzill en memòria (finestra fixa) per a login/registre. */
export function createLimiter() {
  const hits = new Map();
  return {
    check(key, max, windowMs) {
      const now = Date.now();
      const e = hits.get(key);
      if (!e || e.reset < now) {
        hits.set(key, { n: 1, reset: now + windowMs });
        return true;
      }
      e.n++;
      return e.n <= max;
    },
    clear(key) {
      hits.delete(key);
    },
  };
}
