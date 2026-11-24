import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/server.js';

let app, base, tmp, smtp;
const inbox = [];

// servidor SMTP fals (sense TLS, accepta AUTH PLAIN a loopback) que desa els missatges rebuts
function fakeSmtp() {
  const server = net.createServer((s) => {
    let data = false, msg = '', buf = '', rcpt = '', auth = '';
    s.write('220 fake ESMTP\r\n');
    s.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') {
            data = false;
            inbox.push({ rcpt, auth, raw: msg });
            msg = '';
            s.write('250 queued\r\n');
          } else msg += (line.startsWith('..') ? line.slice(1) : line) + '\r\n';
          continue;
        }
        if (/^EHLO/i.test(line)) s.write('250-fake\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN/i.test(line)) ((auth = Buffer.from(line.split(' ')[2], 'base64').toString().replace(/\0/g, '|')), s.write('235 ok\r\n'));
        else if (/^MAIL FROM/i.test(line)) s.write('250 ok\r\n');
        else if (/^RCPT TO:<([^>]+)>/i.test(line)) ((rcpt = /<([^>]+)>/.exec(line)[1]), s.write('250 ok\r\n'));
        else if (/^DATA/i.test(line)) ((data = true), s.write('354 go\r\n'));
        else if (/^QUIT/i.test(line)) (s.write('221 bye\r\n'), s.end());
        else s.write('500 ?\r\n');
      }
    });
    s.on('error', () => {});
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}
const decode = (m) => {
  const [head, ...body] = m.raw.split('\r\n\r\n');
  return { head, text: Buffer.from(body.join('').replace(/\r\n/g, ''), 'base64').toString('utf8') };
};
const waitMail = async (n) => {
  for (let i = 0; i < 50 && inbox.length < n; i++) await new Promise((r) => setTimeout(r, 40));
  return inbox[n - 1];
};

function client() {
  const jar = {};
  return async (method, url, body) => {
    const h = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' };
    if (Object.keys(jar).length) h.Cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (/Max-Age=0/i.test(c)) delete jar[pair.slice(0, i)];
      else jar[pair.slice(0, i)] = pair.slice(i + 1);
    }
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}

before(async () => {
  smtp = await fakeSmtp();
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'casals-reset-'));
  const config = loadConfig({
    STORAGE_DIR: tmp, ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'), PORT: '0', COOKIE_SECURE: 'false', REGISTER_LIMIT_PER_HOUR: '1000',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_USER: 'u@rocroi.test', SMTP_PASS: 'secret', MAIL_FROM: 'Casals <casals@rocroi.test>', STARTTLS: 'false',
    PUBLIC_URL: 'https://casals.example.org',
  });
  app = await createApp(config);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => {
  await new Promise((r) => app.server.close(r));
  smtp.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

test('recuperació de contrasenya: correu SMTP, enllaç d\'un sol ús, sessions tancades, sense revelar si el compte existeix', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/auth/register', { email: 'Mare@Test.cat', password: 'contrasenya-antiga-1', name: 'Marta' })).status, 201);
  const other = client();
  await other('POST', '/api/auth/login', { email: 'mare@test.cat', password: 'contrasenya-antiga-1' });
  assert.equal((await other('GET', '/api/inscriptions')).status, 200);

  // compte inexistent i existent: mateixa resposta
  const unknown = await client()('POST', '/api/auth/forgot', { email: 'ningu@test.cat' });
  const known = await client()('POST', '/api/auth/forgot', { email: 'mare@test.cat' });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.data, known.data);
  assert.equal((await client()('POST', '/api/auth/forgot', { email: 'no-es-correu' })).status, 400);

  const mail = await waitMail(1);
  assert.equal(inbox.length, 1, 'només s\'envia correu si el compte existeix');
  assert.equal(mail.rcpt, 'mare@test.cat');
  assert.equal(mail.auth, '|u@rocroi.test|secret');
  const { head, text } = decode(mail);
  assert.match(head, /Subject: =\?UTF-8\?B\?/);
  const token = /#\/reset\?token=([\w-]+)/.exec(text)?.[1];
  assert.ok(token, text);
  assert.ok(text.includes('https://casals.example.org/#/reset?token='));

  // contrasenya feble: no gasta el token; token invàlid: 400
  assert.equal((await client()('POST', '/api/auth/reset', { token, password: 'curta' })).data.error.code, 'weak_password');
  assert.equal((await client()('POST', '/api/auth/reset', { token: 'x'.repeat(43), password: 'contrasenya-nova-22' })).data.error.code, 'bad_token');

  const ok = await client()('POST', '/api/auth/reset', { token, password: 'contrasenya-nova-22' });
  assert.equal(ok.status, 200);
  assert.equal((await client()('POST', '/api/auth/reset', { token, password: 'contrasenya-nova-33' })).data.error.code, 'bad_token'); // un sol ús

  // la sessió oberta es tanca; la contrasenya antiga ja no val; la nova sí
  assert.equal((await other('GET', '/api/inscriptions')).status, 401);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'mare@test.cat', password: 'contrasenya-antiga-1' })).status, 401);
  assert.equal((await client()('POST', '/api/auth/login', { email: 'mare@test.cat', password: 'contrasenya-nova-22' })).status, 200);
  const notice = await waitMail(2);
  assert.match(decode(notice).text, /s'acaba de canviar/);

  // un enllaç nou invalida l'anterior
  await client()('POST', '/api/auth/forgot', { email: 'mare@test.cat' });
  await client()('POST', '/api/auth/forgot', { email: 'mare@test.cat' });
  const t1 = /token=([\w-]+)/.exec(decode(await waitMail(3)).text)[1];
  const t2 = /token=([\w-]+)/.exec(decode(await waitMail(4)).text)[1];
  assert.equal((await client()('POST', '/api/auth/reset', { token: t1, password: 'contrasenya-nova-44' })).status, 400);
  assert.equal((await client()('POST', '/api/auth/reset', { token: t2, password: 'contrasenya-nova-44' })).status, 200);

  // el fitxer només desa el hash del token
  const stored = await fs.readFile(path.join(tmp, 'data', 'password_resets.json'), 'utf8');
  assert.ok(!stored.includes(t1) && !stored.includes(t2));
});

test('limitació de sol·licituds de recuperació per correu', async () => {
  const c = client();
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await c('POST', '/api/auth/forgot', { email: 'spam@test.cat' })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
});
