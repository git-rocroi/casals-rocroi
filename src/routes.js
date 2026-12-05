import { pickLang, resetMail, changedMail, baixaMail } from './lib/i18n-mail.js';
import { todayISO, weekIsClosed } from './lib/calendar.js';
import { DIES_PCT_DEFAULT } from './lib/subsidy-rules.js';
import { HttpError, notFound, cookieString, readBody } from './lib/http.js';
import { hashPassword, verifyPassword, randomToken } from './lib/crypto.js';
import { normEmail } from './lib/accounts.js';
import { DOCS } from './lib/schema.js';
import { isUuid } from './lib/inscriptions.js';
import { parseMonitors } from './lib/settings.js';
import { segonaSamarretaMin } from './lib/pricing.js';

export const SESSION_COOKIE = 'sid';

const OAUTH = {
  google: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    info: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
    map: (j) => ({ sub: String(j.sub ?? ''), email: j.email, verified: j.email_verified === true, name: j.name }),
  },
  facebook: {
    auth: 'https://www.facebook.com/v19.0/dialog/oauth',
    token: 'https://graph.facebook.com/v19.0/oauth/access_token',
    info: 'https://graph.facebook.com/me?fields=id,name,email',
    scope: 'email public_profile',
    map: (j) => ({ sub: String(j.id ?? ''), email: j.email, verified: false, name: j.name }),
  },
};

const safeUser = (u) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, has_password: !!u.password_hash, providers: Object.keys(u.providers ?? {}),
});

export function buildRoutes(d) {
  const { config, catalog, users, sessions, insc, audit, limiter, tariffs, settings, contracts, mailer, resets, notifier } = d;
  const routes = [];
  const add = (method, pattern, auth, handler, opts = {}) => {
    const names = [];
    const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, n) => (names.push(n), '([^/]+)')) + '/?$');
    routes.push({ method, re, names, auth, handler, ...opts });
  };
  const actorOf = (ctx) => ({ id: ctx.user.id, role: ctx.user.role, email: ctx.user.email });
  const act = (ctx, action, extra = {}) =>
    audit.log({ actor_id: ctx.user?.id ?? null, actor_role: ctx.user?.role ?? null, action, ip: ctx.ip, ...extra });
  const secureCookie = config.cookieSecure;

  let dummyHash;
  const getDummyHash = async () => (dummyHash ??= await hashPassword(randomToken(8)));

  async function startSession(ctx, user) {
    const token = await sessions.create(user.id, ctx.ip);
    ctx.cookies.push(cookieString(SESSION_COOKIE, token, { maxAge: sessions.ttlSeconds, secure: secureCookie }));
    await users.patch(user.id, (u) => {
      u.last_login = new Date().toISOString();
    });
  }

  // ===================== catàleg i estat =====================
  add('GET', '/api/catalog', 'public', async (ctx) => {
    ctx.json(200, {
      year: catalog.year,
      weeks: await (async () => {
        const pl = await insc.placesInfo();
        return catalog.weeks.map((w, i) => ({
          ...w,
          tancada: weekIsClosed(w, todayISO()),
          places: Object.fromEntries(pl.weeks[i].buckets.map((b) => [b.tipus, { max: b.max, ocupades: b.ocupades }])),
        }));
      })(),
      casal_types: catalog.casal_types,
      casal_types_all: catalog.casal_types_all,
      shirt_sizes: catalog.shirt_sizes,
      payment_methods: catalog.payment_methods,
      max_payments: catalog.max_payments,
      lunch: catalog.tariffs.lunch,
      dies_pct: catalog.tariffs.dies_pct ?? DIES_PCT_DEFAULT,
      extras: (catalog.tariffs.extras ?? []).filter((x) => x.active),
      discounts: catalog.tariffs.discounts,
      tiers: catalog.tariffs.tiers,
      min_age_dni_required: catalog.min_age_dni_required,
      max_upload_bytes: config.maxUploadBytes,
      factura_text: settings.current().org.factura_text ?? '',
      segona_samarreta_min_setmanes: segonaSamarretaMin(catalog),
      docs: Object.entries(DOCS).map(([key, v]) => ({ key, label: v.label, required: !!v.required, multiple: !!v.multiple, expires: !!v.expires })),
    });
  });

  add('GET', '/api/auth/providers', 'public', async (ctx) => {
    ctx.json(200, Object.fromEntries(Object.keys(OAUTH).map((p) => [p, !!(config.oauth[p]?.id && config.oauth[p]?.secret)])));
  });

  add('GET', '/api/auth/me', 'public', async (ctx) => {
    ctx.json(200, { user: ctx.user ? safeUser(ctx.user) : null });
  });

  // ===================== autenticació email + contrasenya =====================
  add('POST', '/api/auth/register', 'public', async (ctx) => {
    if (!limiter.check(`register:${ctx.ip}`, config.registerLimitPerHour, 3600e3)) throw new HttpError(429, 'rate_limited', 'Massa registres des d\'aquesta adreça. Torna-ho a provar més tard.');
    const { email, password, name } = await ctx.body();
    const e = normEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 200) throw new HttpError(400, 'bad_email', 'Correu electrònic no vàlid');
    if (typeof password !== 'string' || password.length < 10 || password.length > 200)
      throw new HttpError(400, 'weak_password', 'La contrasenya ha de tenir com a mínim 10 caràcters');
    const user = await users.create({
      email: e,
      name: typeof name === 'string' ? name.trim().slice(0, 100) : '',
      password_hash: await hashPassword(password),
    });
    await startSession(ctx, user);
    ctx.user = user;
    await act(ctx, 'auth.register');
    ctx.json(201, { user: safeUser(user) });
  });

  add('POST', '/api/auth/login', 'public', async (ctx) => {
    const { email, password } = await ctx.body();
    const e = normEmail(email);
    const key = `login:${ctx.ip}:${e}`;
    if (!limiter.check(key, 8, 15 * 60e3) || !limiter.check(`loginip:${ctx.ip}`, 80, 15 * 60e3))
      throw new HttpError(429, 'rate_limited', 'Massa intents. Torna-ho a provar d\'aquí a uns minuts.');
    const user = await users.byEmail(e);
    const ok = await verifyPassword(String(password ?? ''), user?.password_hash ?? (await getDummyHash()));
    if (!user || !user.password_hash || !ok) {
      await audit.log({ actor_id: user?.id ?? null, action: 'auth.login_failed', ip: ctx.ip });
      throw new HttpError(401, 'bad_credentials', 'Correu o contrasenya incorrectes');
    }
    limiter.clear(key);
    await startSession(ctx, user);
    ctx.user = user;
    await act(ctx, 'auth.login');
    ctx.json(200, { user: safeUser(user) });
  });

  // ===================== recuperació de contrasenya =====================
  const GENERIC_FORGOT = 'Si hi ha un compte amb aquest correu, t\'hi hem enviat un enllaç per restablir la contrasenya.';
  add('POST', '/api/auth/forgot', 'public', async (ctx) => {
    const { email } = await ctx.body();
    const e = normEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 200) throw new HttpError(400, 'bad_email', 'Correu electrònic no vàlid');
    if (!limiter.check(`forgot-ip:${ctx.ip}`, 10, 3600e3) || !limiter.check(`forgot:${e}`, 3, 3600e3))
      throw new HttpError(429, 'rate_limited', 'Massa sol·licituds. Torna-ho a provar d\'aquí a una estona.');
    const user = await users.byEmail(e);
    if (user) {
      const token = await resets.create(user.id);
      const link = `${config.publicUrl}/#/reset?token=${token}`;
      // no s'espera l'enviament: la resposta (i el temps) és igual existeixi o no el compte
      mailer.send({
        to: user.email,
        ...resetMail(pickLang(ctx.headers['x-lang']), { name: user.name, minutes: resets.minutes, link }),
      });
      await audit.log({ actor_id: user.id, action: 'auth.forgot_requested', ip: ctx.ip });
    }
    ctx.json(200, { ok: true, message: GENERIC_FORGOT });
  });

  add('POST', '/api/auth/reset', 'public', async (ctx) => {
    const { token, password } = await ctx.body();
    if (!limiter.check(`reset-ip:${ctx.ip}`, 20, 3600e3)) throw new HttpError(429, 'rate_limited', 'Massa intents. Torna-ho a provar més tard.');
    if (typeof password !== 'string' || password.length < 10 || password.length > 200)
      throw new HttpError(400, 'weak_password', 'La contrasenya ha de tenir com a mínim 10 caràcters');
    const userId = await resets.consume(token);
    const user = userId ? await users.byId(userId) : null;
    if (!user) throw new HttpError(400, 'bad_token', 'L\'enllaç no és vàlid o ha caducat. Demana\'n un de nou.');
    const hash = await hashPassword(password);
    await users.patch(user.id, (u) => {
      u.password_hash = hash;
    });
    await sessions.destroyAllForUser(user.id); // tanca totes les sessions obertes
    await audit.log({ actor_id: user.id, action: 'auth.password_reset', ip: ctx.ip });
    mailer.send({ to: user.email, ...changedMail(pickLang(ctx.headers['x-lang'])) });
    ctx.json(200, { ok: true });
  });

  add('POST', '/api/auth/logout', 'public', async (ctx) => {
    const token = ctx.cookiesIn[SESSION_COOKIE];
    if (token) await sessions.destroy(token);
    ctx.cookies.push(cookieString(SESSION_COOKIE, '', { maxAge: 0, secure: secureCookie }));
    if (ctx.user) await act(ctx, 'auth.logout');
    ctx.json(200, { ok: true });
  });

  // ===================== OAuth2 (Google / Facebook) =====================
  const oauthConfigured = (p) => OAUTH[p] && config.oauth[p]?.id && config.oauth[p]?.secret;

  add('GET', '/auth/:provider', 'public', async (ctx) => {
    const p = ctx.params.provider;
    if (!oauthConfigured(p)) throw new HttpError(404, 'oauth_disabled', 'Aquest mètode d\'accés no està configurat');
    const state = randomToken(16);
    ctx.cookies.push(cookieString('oauth_state', state, { maxAge: 600, secure: secureCookie, path: '/auth' }));
    const u = new URL(OAUTH[p].auth);
    u.search = new URLSearchParams({
      client_id: config.oauth[p].id,
      redirect_uri: `${config.publicUrl}/auth/${p}/callback`,
      response_type: 'code',
      scope: OAUTH[p].scope,
      state,
    }).toString();
    ctx.redirect(u.toString());
  });

  add('GET', '/auth/:provider/callback', 'public', async (ctx) => {
    const p = ctx.params.provider;
    if (!oauthConfigured(p)) throw new HttpError(404, 'oauth_disabled', 'Aquest mètode d\'accés no està configurat');
    const fail = (code) => ctx.redirect(`/#/login?error=${code}`);
    ctx.cookies.push(cookieString('oauth_state', '', { maxAge: 0, secure: secureCookie, path: '/auth' }));
    const expected = ctx.cookiesIn.oauth_state;
    if (ctx.query.error || !ctx.query.code || !expected || expected !== ctx.query.state) return fail('oauth');
    try {
      const prov = OAUTH[p];
      const tokRes = await fetch(prov.token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          client_id: config.oauth[p].id,
          client_secret: config.oauth[p].secret,
          code: ctx.query.code,
          redirect_uri: `${config.publicUrl}/auth/${p}/callback`,
          grant_type: 'authorization_code',
        }),
      });
      const tok = await tokRes.json();
      if (!tokRes.ok || !tok.access_token) return fail('oauth');
      const infoRes = await fetch(prov.info, { headers: { Authorization: `Bearer ${tok.access_token}` } });
      const info = prov.map(await infoRes.json());
      if (!infoRes.ok || !info.sub) return fail('oauth');

      let user = await users.byProvider(p, info.sub);
      if (!user) {
        const email = normEmail(info.email);
        if (!email) return fail('oauth_no_email');
        const existing = await users.byEmail(email);
        if (existing) {
          // només enllacem comptes existents si el proveïdor garanteix que l'email està verificat
          if (!info.verified) return fail('oauth_email_exists');
          user = await users.patch(existing.id, (u) => {
            u.providers = { ...u.providers, [p]: info.sub };
          });
        } else {
          user = await users.create({ email, name: info.name ?? '', providers: { [p]: info.sub } });
        }
      }
      await startSession(ctx, user);
      ctx.user = user;
      await act(ctx, 'auth.login', { provider: p });
      ctx.redirect('/#/');
    } catch (e) {
      console.error(`[oauth:${p}]`, e.message);
      fail('oauth');
    }
  });

  // ===================== compte de l'usuari (RGPD) =====================
  add('GET', '/api/me/export', 'user', async (ctx) => {
    const zip = await insc.exportUserData(ctx.user);
    await act(ctx, 'account.export', { subject_user_id: ctx.user.id });
    ctx.send(200, zip, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="les-meves-dades.zip"' });
  });

  add('POST', '/api/me/delete', 'user', async (ctx) => {
    const { confirm_email } = await ctx.body();
    if (ctx.user.role === 'admin') throw new HttpError(403, 'forbidden', 'Els comptes d\'administració no es poden eliminar des d\'aquí');
    if (normEmail(confirm_email) !== ctx.user.email) throw new HttpError(400, 'confirm_mismatch', 'Escriu el teu correu electrònic per confirmar');
    const n = await insc.deleteUserData(ctx.user.id);
    await sessions.destroyAllForUser(ctx.user.id);
    await users.remove(ctx.user.id);
    // el registre d'auditoria conserva només l'identificador (sense dades personals)
    await audit.log({ actor_id: ctx.user.id, actor_role: 'tutor', action: 'account.delete', subject_user_id: ctx.user.id, inscriptions_deleted: n, ip: ctx.ip });
    ctx.cookies.push(cookieString(SESSION_COOKIE, '', { maxAge: 0, secure: secureCookie }));
    ctx.json(200, { ok: true, inscriptions_deleted: n });
  });

  // ===================== inscripcions =====================
  add('GET', '/api/inscriptions', 'user', async (ctx) => {
    ctx.json(200, { inscriptions: await insc.listForUser(ctx.user.id, actorOf(ctx)) });
  });

  add('POST', '/api/inscriptions', 'user', async (ctx) => {
    const body = await ctx.body().catch(() => ({}));
    const { rec, dec } = await insc.create(ctx.user, body ?? {});
    await act(ctx, 'inscription.create', { inscription_id: rec.id, subject_user_id: rec.user_id });
    ctx.json(201, { inscription: insc.toApi(rec, dec, actorOf(ctx)) });
  });

  add('GET', '/api/inscriptions/:id', 'user', async (ctx) => {
    const { rec, dec } = await insc.get(ctx.params.id, actorOf(ctx));
    if (rec.user_id !== ctx.user.id) await act(ctx, 'inscription.view', { inscription_id: rec.id, subject_user_id: rec.user_id });
    const api = insc.toApi(rec, dec, actorOf(ctx));
    if (rec.user_id === ctx.user.id) api.docs_previous = await insc.previousDocs(rec.id, actorOf(ctx));
    ctx.json(200, { inscription: api });
  });

  add('POST', '/api/inscriptions/:id/baixes', 'user', async (ctx) => {
    const body = await ctx.body();
    const r = await insc.cancelDays(ctx.params.id, body, actorOf(ctx));
    if (body?.dry !== true) {
      await act(ctx, 'inscription.baixa', { inscription_id: ctx.params.id, dates: body?.dates, tipus: body?.tipus });
      // avís a la família (no s'espera l'enviament; si falla, queda registrat al servidor)
      if (body?.avis !== false && r.mail?.to && r.added?.length) {
        const org = settings.current().org;
        const refund = Math.round(r.added.reduce((s, b) => s + b.refund, 0) * 100) / 100;
        const penalty = Math.round(r.added.reduce((s, b) => s + b.penalty, 0) * 100) / 100;
        mailer.send({
          to: r.mail.to,
          ...baixaMail(pickLang(r.mail.lang), {
            name: r.mail.name, child: r.mail.child, dies: r.added, refund, penalty,
            motiu: r.added[0]?.motiu, contacte: org.email || mailer.fromAddress(),
          }),
        });
      }
    }
    delete r.mail;
    ctx.json(200, r);
  });
  add('GET', '/api/admin/places', 'admin', async (ctx) => ctx.json(200, { weeks: await insc.placesInfo() }));
  add('PUT', '/api/admin/places', 'admin', async (ctx) => {
    const body = await ctx.body();
    const weeks = await insc.setPlaces(body?.places, ctx.user);
    await act(ctx, 'places.set', {});
    ctx.json(200, { weeks });
  });
  add('GET', '/api/admin/codis', 'admin', async (ctx) => ctx.json(200, await insc.listCodes()));
  add('POST', '/api/admin/codis', 'admin', async (ctx) => {
    const body = await ctx.body();
    const r = await insc.createCode(body?.pct, ctx.user);
    await act(ctx, 'codi.crear', { codi: r.codi, pct: r.pct });
    ctx.json(201, r);
  });
  add('POST', '/api/admin/codis/:codi/actiu', 'admin', async (ctx) => {
    const body = await ctx.body();
    const r = await insc.setCodeActive(ctx.params.codi, body?.actiu === true, ctx.user);
    await act(ctx, 'codi.actiu', { codi: r.codi, actiu: r.actiu });
    ctx.json(200, r);
  });
  add('POST', '/api/inscriptions/:id/codi', 'user', async (ctx) => {
    const body = await ctx.body();
    ctx.json(200, await insc.applyCode(ctx.params.id, body?.codi, actorOf(ctx)));
  });
  add('DELETE', '/api/inscriptions/:id/codi', 'admin', async (ctx) => {
    const r = await insc.removeCode(ctx.params.id, actorOf(ctx));
    await act(ctx, 'codi.treure', { inscription_id: ctx.params.id });
    ctx.json(200, r);
  });
  add('POST', '/api/admin/inscriptions/:id/subvencio', 'admin', async (ctx) => {
    const body = await ctx.body();
    const r = await insc.setSubvencio(ctx.params.id, body?.pct, actorOf(ctx));
    await act(ctx, 'subvencio.set', { inscription_id: ctx.params.id, pct: r.inscription.subvencio?.pct ?? 0 });
    ctx.json(200, { ...r, inscription: await freshInscription(ctx, ctx.params.id) });
  });

  add('GET', '/api/inscriptions/:id/justificant-subvencio', 'user', async (ctx) => {
    const { buf, filename, rec } = await contracts.justificantDocx(ctx.params.id, actorOf(ctx));
    await act(ctx, 'justificant.docx', { inscription_id: rec.id, subject_user_id: rec.user_id });
    ctx.send(200, buf, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
  });

  add('DELETE', '/api/inscriptions/:id/baixes/:date', 'user', async (ctx) => {
    const r = await insc.removeBaixa(ctx.params.id, ctx.params.date, actorOf(ctx));
    await act(ctx, 'inscription.baixa_eliminada', { inscription_id: ctx.params.id, date: ctx.params.date });
    ctx.json(200, r);
  });
  add('POST', '/api/inscriptions/:id/docs/import-previous', 'user', async (ctx) => {
    const copied = await insc.importPreviousDocs(ctx.params.id, actorOf(ctx));
    await act(ctx, 'doc.import_previous', { inscription_id: ctx.params.id, docs: copied });
    const { rec, dec } = await insc.get(ctx.params.id, actorOf(ctx));
    ctx.json(200, { copied, inscription: insc.toApi(rec, dec, actorOf(ctx)) });
  });

  add('PATCH', '/api/inscriptions/:id', 'user', async (ctx) => {
    const body = await ctx.body();
    const { changed, inscription } = await insc.patch(ctx.params.id, body, actorOf(ctx), ctx.ip);
    if (changed.length)
      await act(ctx, 'inscription.update', { inscription_id: inscription.id, subject_user_id: inscription.user_id, fields: changed });
    ctx.json(200, { inscription });
  });

  add('POST', '/api/inscriptions/:id/submit', 'user', async (ctx) => {
    await insc.setLang(ctx.params.id, actorOf(ctx), pickLang(ctx.headers['x-lang']));
    const inscription = await insc.submit(ctx.params.id, actorOf(ctx));
    await act(ctx, 'inscription.submit', { inscription_id: inscription.id, subject_user_id: inscription.user_id });
    notifier.sweep({ id: inscription.id }).catch(() => {}); // confirmació a la família (no bloqueja la resposta)
    ctx.json(200, { inscription });
  });

  add('DELETE', '/api/inscriptions/:id', 'user', async (ctx) => {
    const { user_id } = await insc.removeInscription(ctx.params.id, actorOf(ctx));
    await act(ctx, 'inscription.delete', { inscription_id: ctx.params.id, subject_user_id: user_id });
    ctx.json(200, { ok: true });
  });

  // ===================== documents =====================
  add('PUT', '/api/inscriptions/:id/docs/:key', 'user', async (ctx) => {
    const buf = await ctx.raw(config.maxUploadBytes);
    let name = 'document';
    try {
      name = decodeURIComponent(ctx.req.headers['x-filename'] ?? 'document');
    } catch {
      /* nom invàlid: es manté el per defecte */
    }
    const exp = ctx.req.headers['x-expires'];
    const meta = await insc.uploadDoc(ctx.params.id, ctx.params.key, buf, name, actorOf(ctx), typeof exp === 'string' ? exp : undefined);
    await act(ctx, 'doc.upload', { inscription_id: ctx.params.id, doc: ctx.params.key, file_id: meta.id, size: meta.size, expires_at: meta.expires_at });
    ctx.json(201, { file: meta });
  });

  add('GET', '/api/inscriptions/:id/docs/:key/:fileId', 'user', async (ctx) => {
    const { rec, meta, data } = await insc.readDoc(ctx.params.id, ctx.params.key, ctx.params.fileId, actorOf(ctx));
    const download = ctx.query.download === '1';
    await act(ctx, download ? 'doc.download' : 'doc.view', {
      inscription_id: rec.id, subject_user_id: rec.user_id, doc: ctx.params.key, file_id: meta.id,
    });
    const ascii = meta.original_name.replace(/[^\x20-\x7e]/g, '_');
    ctx.res.removeHeader('Content-Security-Policy'); // el visor de PDF del navegador no funciona amb object-src 'none'
    ctx.send(200, data, {
      'Content-Type': meta.mime,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(meta.original_name)}`,
    });
  });

  add('PATCH', '/api/inscriptions/:id/docs/:key/:fileId', 'user', async (ctx) => {
    const { expires_at } = await ctx.body();
    const r = await insc.setExpiry(ctx.params.id, ctx.params.key, ctx.params.fileId, expires_at, actorOf(ctx));
    await act(ctx, 'doc.update_expiry', { inscription_id: ctx.params.id, doc: ctx.params.key, file_id: ctx.params.fileId, expires_at: r.expires_at });
    ctx.json(200, r);
  });

  add('DELETE', '/api/inscriptions/:id/docs/:key/:fileId', 'user', async (ctx) => {
    await insc.deleteDoc(ctx.params.id, ctx.params.key, ctx.params.fileId, actorOf(ctx));
    await act(ctx, 'doc.delete', { inscription_id: ctx.params.id, doc: ctx.params.key, file_id: ctx.params.fileId });
    ctx.json(200, { ok: true });
  });

  add('POST', '/api/inscriptions/:id/docs/:key/:fileId/validate', 'admin', async (ctx) => {
    const { status } = await ctx.body();
    const r = await insc.validateDoc(ctx.params.id, ctx.params.key, ctx.params.fileId, status, actorOf(ctx));
    await act(ctx, 'doc.validate', { inscription_id: ctx.params.id, doc: ctx.params.key, file_id: ctx.params.fileId, status });
    ctx.json(200, r);
  });

  // ===================== administració =====================
  add('GET', '/api/admin/inscriptions', 'admin', async (ctx) => {
    // en carregar la llista, s'envien els correus pendents (confirmacions i recordatoris 15 dies abans); com a màxim cada 10 min
    notifier.sweep().catch(() => {});
    // anys de temporada existents (ordenats) + l'any actual, per al desplegable del filtre
    const seasons = await insc.seasons(catalog.year);
    ctx.json(200, { inscriptions: await insc.listAll(ctx.query), seasons });
  });

  add('GET', '/api/admin/export-setmana.xlsx', 'admin', async (ctx) => {
    const week = String(ctx.query.week ?? '');
    const buf = await insc.weeklyExport(ctx.query, parseMonitors(settings.current().org.grups_monitors));
    ctx.send(200, buf, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="setmana-${week.replace(/[^\w-]/g, '') || 'llistat'}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    });
  });

  add('GET', '/api/admin/grups/proposta', 'admin', async (ctx) => {
    ctx.json(200, await insc.proposeGroupsFor(ctx.query));
  });

  add('POST', '/api/admin/grups/aplica', 'admin', async (ctx) => {
    const body = await ctx.body();
    ctx.json(200, await insc.applyGroups({ week: String(body.week ?? '') }, ctx.user));
  });

  add('GET', '/api/admin/export-setmana.pdf', 'admin', async (ctx) => {
    const week = String(ctx.query.week ?? '');
    const buf = await insc.weeklyExport(ctx.query, parseMonitors(settings.current().org.grups_monitors), 'pdf');
    ctx.send(200, buf, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="setmana-${week.replace(/[^\w-]/g, '') || 'llistat'}-${new Date().toISOString().slice(0, 10)}.pdf"`,
    });
  });

  // POST amb els ids al cos (una selecció gran no cap a l'URL)
  add('POST', '/api/admin/export-seleccio.xlsx', 'admin', async (ctx) => {
    const body = await ctx.body();
    const ids = (Array.isArray(body?.ids) ? body.ids : []).map((x) => String(x).trim()).filter(isUuid).slice(0, 5000);
    if (!ids.length) throw new HttpError(400, 'no_selection', 'Cal seleccionar almenys una inscripció');
    const buf = await insc.selectionXlsx(ids);
    await act(ctx, 'admin.export', { seleccio: ids.length });
    ctx.send(200, buf, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="seleccio-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    });
  });
  add('GET', '/api/admin/export.csv', 'admin', async (ctx) => {
    const csv = await insc.csvExport(ctx.query);
    await act(ctx, 'admin.export', { filters: Object.keys(ctx.query) });
    ctx.send(200, Buffer.from(csv, 'utf8'), {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="inscripcions-${new Date().toISOString().slice(0, 10)}.csv"`,
    });
  });

  add('GET', '/api/admin/inscriptions/:id/zip', 'admin', async (ctx) => {
    const { zip, filename, rec } = await insc.zipForInscription(ctx.params.id, actorOf(ctx));
    await act(ctx, 'admin.zip', { inscription_id: rec.id, subject_user_id: rec.user_id });
    ctx.send(200, zip, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"` });
  });

  add('GET', '/api/admin/tariffs', 'admin', async (ctx) => {
    ctx.json(200, { tariffs: catalog.tariffs, casal_types: catalog.casal_types, casal_types_all: catalog.casal_types_all, casal_types_inactive: catalog.casal_types_inactive });
  });

  add('PUT', '/api/admin/tariffs', 'admin', async (ctx) => {
    const t = await tariffs.update(await ctx.body(), ctx.user.id);
    insc.invalidateIndex(); // els imports depenen de les tarifes
    await act(ctx, 'admin.tariffs_update', { year: t.year });
    ctx.json(200, { tariffs: t });
  });

  add('POST', '/api/admin/mail/test', 'admin', async (ctx) => {
    const ok = await mailer.send({ to: ctx.user.email, subject: 'Prova de correu · Casals RocRoi', text: 'Si llegeixes això, el servei de correu funciona correctament.\n' });
    ctx.json(200, { ok, configured: mailer.configured, to: ctx.user.email });
  });

  add('GET', '/api/admin/settings', 'admin', async (ctx) => {
    ctx.json(200, { settings: settings.view(), missing_fiscal: settings.missingFiscal(), mail_configured: mailer.configured, weeks: catalog.weeks });
  });

  add('PUT', '/api/admin/settings', 'admin', async (ctx) => {
    const body = await ctx.body();
    const s0 = catalog.season;
    if (body?.season && settings.validSeason(body.season) && (body.season.start_anchor !== s0.start_anchor || body.season.end_anchor !== s0.end_anchor)) {
      // canviar la temporada reassigna les setmanes (w01, w02…): no es permet si ja hi ha pressupostos acceptats
      const locked = (await insc.listAll({})).filter((r) => ['pendent_pagament', 'pagat', 'rebut_emes'].includes(r.contract_status));
      if (locked.length) throw new HttpError(409, 'season_locked', `No es pot canviar la temporada: hi ha ${locked.length} inscripcions amb pressupost acceptat. Cal anul·lar-los primer.`);
    }
    await settings.update(body, ctx.user.id);
    insc.invalidateIndex(); // la configuració (temporada, IVA…) afecta els resums
    await act(ctx, 'admin.settings_update', { sections: Object.keys(body ?? {}) });
    ctx.json(200, { settings: settings.view(), missing_fiscal: settings.missingFiscal(), mail_configured: mailer.configured, weeks: catalog.weeks });
  });

  // ===================== contractació: pressupost -> compra -> alta -> rebut =====================
  const freshInscription = async (ctx, id) => {
    const { rec, dec } = await insc.get(id, actorOf(ctx));
    return insc.toApi(rec, dec, actorOf(ctx));
  };

  add('POST', '/api/inscriptions/:id/quotes', 'user', async (ctx) => {
    const qid = await contracts.generateQuote(ctx.params.id, actorOf(ctx));
    const inscription = await freshInscription(ctx, ctx.params.id);
    const q = inscription.contract.quotes.find((x) => x.id === qid);
    await act(ctx, 'quote.generate', { inscription_id: ctx.params.id, subject_user_id: inscription.user_id, quote: q.number, total: q.economy.valor_total });
    ctx.json(201, { quote: q, inscription });
  });

  add('POST', '/api/inscriptions/:id/quotes/:qid/accept', 'user', async (ctx) => {
    const { total_brut } = await ctx.body();
    await contracts.acceptQuote(ctx.params.id, ctx.params.qid, total_brut, actorOf(ctx), ctx.ip);
    const inscription = await freshInscription(ctx, ctx.params.id);
    await act(ctx, 'quote.accept', { inscription_id: ctx.params.id, subject_user_id: inscription.user_id, quote_id: ctx.params.qid });
    ctx.json(200, { inscription });
  });

  add('GET', '/api/inscriptions/:id/quotes/:qid/pdf', 'user', async (ctx) => {
    const { buf, filename, rec, quote } = await contracts.quotePdf(ctx.params.id, ctx.params.qid, actorOf(ctx));
    await act(ctx, 'quote.pdf', { inscription_id: rec.id, subject_user_id: rec.user_id, quote: quote.number });
    ctx.res.removeHeader('Content-Security-Policy');
    ctx.send(200, buf, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` });
  });

  add('GET', '/api/inscriptions/:id/receipt.pdf', 'user', async (ctx) => {
    const { buf, filename, rec, receipt } = await contracts.receiptPdf(ctx.params.id, actorOf(ctx));
    await act(ctx, 'receipt.pdf', { inscription_id: rec.id, subject_user_id: rec.user_id, receipt: receipt.number });
    ctx.res.removeHeader('Content-Security-Policy');
    ctx.send(200, buf, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` });
  });

  add('POST', '/api/admin/inscriptions/:id/quotes/cancel', 'admin', async (ctx) => {
    const { reason } = await ctx.body();
    const r = await contracts.cancelQuote(ctx.params.id, reason, actorOf(ctx));
    await act(ctx, 'quote.cancel', { inscription_id: ctx.params.id });
    ctx.json(200, { ...r, inscription: await freshInscription(ctx, ctx.params.id) });
  });

  add('POST', '/api/admin/inscriptions/:id/alta', 'admin', async (ctx) => {
    const receipt = await contracts.confirmAlta(ctx.params.id, actorOf(ctx));
    await act(ctx, 'alta.confirm', { inscription_id: ctx.params.id, receipt: receipt.number });
    ctx.json(200, { receipt, inscription: await freshInscription(ctx, ctx.params.id) });
  });

  add('GET', '/api/admin/audit', 'admin', async (ctx) => {
    const limit = Math.min(1000, Math.max(1, Number(ctx.query.limit) || 200));
    ctx.json(200, { events: await audit.read({ limit, inscription_id: ctx.query.inscription_id, actor_id: ctx.query.actor_id }) });
  });

  return routes;
}

export const PARAM_VALIDATORS = {
  id: isUuid,
  fileId: isUuid,
  qid: isUuid,
  key: (v) => Object.hasOwn(DOCS, v),
  provider: (v) => Object.hasOwn(OAUTH, v),
};

export { notFound, readBody };
