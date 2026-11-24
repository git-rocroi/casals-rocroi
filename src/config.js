import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** Carrega la configuració de .env + variables d'entorn (+ overrides, útil per als tests). */
export function loadConfig(overrides = {}) {
  const env = { ...parseEnvFile(path.join(ROOT, '.env')), ...process.env, ...overrides };
  const port = Number(env.PORT || 3000);
  const publicUrl = (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, '');
  return {
    port,
    host: env.HOST || '127.0.0.1',
    publicUrl,
    storageDir: path.resolve(ROOT, env.STORAGE_DIR || 'storage'),
    encryptionKey: env.ENCRYPTION_KEY,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : publicUrl.startsWith('https://'),
    trustProxy: env.TRUST_PROXY === 'true',
    sessionDays: Number(env.SESSION_DAYS || 7),
    timezone: env.TIMEZONE || 'Europe/Madrid',
    seasonYear: env.SEASON_YEAR ? Number(env.SEASON_YEAR) : null,
    registerLimitPerHour: Number(env.REGISTER_LIMIT_PER_HOUR || 20),
    maxUploadBytes: Number(env.MAX_UPLOAD_MB || 10) * 1024 * 1024,
    adminEmail: env.ADMIN_EMAIL || '',
    adminPassword: env.ADMIN_PASSWORD || '',
    oauth: {
      google: { id: env.GOOGLE_CLIENT_ID || '', secret: env.GOOGLE_CLIENT_SECRET || '' },
      facebook: { id: env.FACEBOOK_APP_ID || '', secret: env.FACEBOOK_APP_SECRET || '' },
    },
    smtp: {
      host: env.SMTP_HOST || '',
      port: Number(env.SMTP_PORT || (env.SMTP_SECURE === 'true' ? 465 : 587)),
      secure: env.SMTP_SECURE === 'true',
      starttls: env.SMTP_STARTTLS !== 'false',
      user: env.SMTP_USER || '',
      pass: env.SMTP_PASS || '',
      from: env.MAIL_FROM || (env.SMTP_USER ? `Casals RocRoi <${env.SMTP_USER}>` : 'Casals RocRoi <no-reply@localhost>'),
      rejectUnauthorized: env.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false',
    },
    resetMinutes: Number(env.RESET_TOKEN_MINUTES || 60),
    catalogFile: path.join(ROOT, 'config', 'catalog.json'),
    tariffsDefaultFile: path.join(ROOT, 'config', 'tariffs.default.json'),
    publicDir: path.join(ROOT, 'public'),
  };
}
