import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createStore } from './lib/store.js';
import { createCrypto, parseKey, hashPassword } from './lib/crypto.js';
import { createUsers, createSessions, createAudit, createLimiter, normEmail } from './lib/accounts.js';
import { createInscriptionService } from './lib/inscriptions.js';
import { loadCatalog, buildWeeks } from './lib/calendar.js';
import { createTariffs } from './lib/tariffs.js';
import { createSeasons } from './lib/seasons.js';
import { createSettings } from './lib/settings.js';
import { createContracts } from './lib/contracts.js';
import { createMailer } from './lib/mailer.js';
import { createNotifier } from './lib/notify.js';
import { createResets } from './lib/resets.js';
import { todayISO } from './lib/calendar.js';
import { HttpError, sendJSON, readBody, parseCookies, clientIp } from './lib/http.js';
import { buildRoutes, PARAM_VALIDATORS, SESSION_COOKIE } from './routes.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

export async function createApp(config, { catalog, closingDate } = {}) {
  catalog ??= await loadCatalog(config.catalogFile, { year: config.seasonYear, tz: config.timezone });
  const store = await createStore(config.storageDir);
  const cry = createCrypto(parseKey(config.encryptionKey));
  const tariffs = createTariffs({ store, catalog, config });
  await tariffs.load();
  const users = createUsers(store);
  const sessions = createSessions(store, config);
  const audit = createAudit(store);
  const limiter = createLimiter();
  const settings = createSettings({ store, cry, catalog, buildWeeks });
  await settings.load();
  const seasons = createSeasons({ store, catalog, config });
  await seasons.load();
  const insc = createInscriptionService({ store, cry, catalog, config, settings, closingDate, seasonCat: seasons });
  const contracts = createContracts({ store, catalog, insc, settings, today: () => todayISO(config.timezone) });
  const mailer = createMailer(config, () => settings.smtpEffective());
  const resets = createResets({ store, minutes: config.resetMinutes });
  insc.warmIndex().catch(() => {}); // desencripta una sola vegada en arrencar; després tot va per l'índex
  const notifier = createNotifier({ insc, catalog, settings, mailer, today: () => todayISO(config.timezone) });
  const routes = buildRoutes({ config, catalog, users, sessions, insc, audit, limiter, tariffs, settings, contracts, mailer, resets, notifier });

  // Admin inicial des de variables d'entorn (no es modifica si ja existeix)
  if (config.adminEmail && config.adminPassword) {
    const existing = await users.byEmail(config.adminEmail);
    if (!existing) {
      await users.create({ email: normEmail(config.adminEmail), name: 'Administració', role: 'admin', password_hash: await hashPassword(config.adminPassword) });
      console.log(`[setup] Admin creat: ${normEmail(config.adminEmail)}`);
    } else if (existing.role !== 'admin') {
      console.warn(`[setup] ${existing.email} existeix però no és admin. Usa "npm run create-admin" per promoure'l.`);
    }
  }

  function securityHeaders(res) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  async function getUser(cookiesIn) {
    const s = await sessions.get(cookiesIn[SESSION_COOKIE]);
    return s ? users.byId(s.user_id) : null;
  }

  async function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? '/index.html' : pathname;
    const file = path.normalize(path.join(config.publicDir, rel));
    if (!file.startsWith(config.publicDir + path.sep)) throw new HttpError(404, 'not_found', 'No trobat');
    try {
      const data = await fs.readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'EISDIR') throw new HttpError(404, 'not_found', 'No trobat');
      throw e;
    }
  }

  async function handle(req, res) {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      throw new HttpError(400, 'bad_url', 'URL no vàlida');
    }
    const pathname = url.pathname;
    let found = null;
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(pathname);
      if (!m) continue;
      const params = {};
      try {
        r.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1])));
      } catch {
        throw new HttpError(400, 'bad_url', 'URL no vàlida');
      }
      found = { route: r, params };
      break;
    }

    if (!found) {
      if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
      throw new HttpError(404, 'not_found', 'No trobat');
    }
    const { route, params } = found;
    for (const [n, v] of Object.entries(params)) if (PARAM_VALIDATORS[n] && !PARAM_VALIDATORS[n](v)) throw new HttpError(404, 'not_found', 'No trobat');

    const ctx = {
      req, res, params, config,
      query: Object.fromEntries(url.searchParams),
      ip: clientIp(req, config.trustProxy),
      headers: req.headers,
      cookiesIn: parseCookies(req.headers.cookie),
      cookies: [],
      user: null,
      json(status, obj) {
        sendJSON(res, status, obj, ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {});
      },
      send(status, buf, headers = {}) {
        res.writeHead(status, {
          'Content-Length': buf.length,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          ...headers,
          ...(ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {}),
        });
        res.end(buf);
      },
      redirect(location) {
        res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...(ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {}) });
        res.end();
      },
      async body() {
        const buf = await readBody(req, 1_000_000);
        if (!buf.length) return {};
        try {
          const v = JSON.parse(buf.toString('utf8'));
          return v && typeof v === 'object' ? v : {};
        } catch {
          throw new HttpError(400, 'bad_json', 'JSON no vàlid');
        }
      },
      raw: (limit) => readBody(req, limit),
    };

    ctx.user = await getUser(ctx.cookiesIn);
    if (route.auth !== 'public' && !ctx.user) throw new HttpError(401, 'unauthenticated', 'Cal iniciar sessió');
    if (route.auth === 'admin' && ctx.user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Accés restringit a l\'administració');
    // Defensa CSRF: les mutacions exigeixen una capçalera personalitzada (obliga a preflight CORS) + cookie SameSite=Lax
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'fetch')
      throw new HttpError(403, 'csrf', 'Petició no permesa');

    await route.handler(ctx);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) return res.destroy();
      if (err instanceof HttpError) {
        sendJSON(res, err.status, { error: { code: err.code, message: err.message, details: err.details } });
      } else {
        console.error('[error]', err);
        sendJSON(res, 500, { error: { code: 'internal', message: 'Error intern del servidor' } });
      }
    });
  });
  server.requestTimeout = 60_000;

  return { server, store, users, sessions, audit, insc, catalog, tariffs, settings, contracts, mailer, resets };
}
