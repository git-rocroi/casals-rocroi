import path from 'node:path';
import { sha256, randomToken } from './crypto.js';

/** Tokens de recuperació de contrasenya: d'un sol ús, caduquen, i només es desa el hash SHA-256 (storage/data/password_resets.json). */
export function createResets({ store, minutes = 60 }) {
  const file = path.join(store.dirs.data, 'password_resets.json');
  return {
    minutes,
    async create(userId) {
      const token = randomToken(32);
      await store.update(file, { tokens: {} }, (db) => {
        const now = Date.now();
        for (const [k, t] of Object.entries(db.tokens)) if (t.expires < now || t.user_id === userId) delete db.tokens[k];
        db.tokens[sha256(token)] = { user_id: userId, expires: now + minutes * 60e3 };
      });
      return token;
    },
    /** Consumeix el token (un sol ús). Retorna l'user_id o null si no és vàlid / ha caducat. */
    consume(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 200) return Promise.resolve(null);
      return store.update(file, { tokens: {} }, (db) => {
        const k = sha256(token);
        const t = db.tokens[k];
        if (!t) return null;
        delete db.tokens[k];
        return t.expires > Date.now() ? t.user_id : null;
      });
    },
  };
}
