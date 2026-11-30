import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';

/**
 * Client SMTP mínim sense dependències (TLS implícit al 465, STARTTLS al 587, AUTH PLAIN/LOGIN).
 * Si no hi ha SMTP configurat, el missatge es registra a la consola només en desenvolupament (localhost).
 */
const CRLF = '\r\n';
const clean = (s) => {
  if (/[\r\n\0]/.test(String(s))) throw new Error('Capçalera de correu no vàlida');
  return String(s);
};
const addrOf = (s) => /<([^<>\s]+)>/.exec(s)?.[1] ?? clean(s).trim();
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const isLoopback = (h) => ['localhost', '127.0.0.1', '::1'].includes(h);

function reader(sock, timeoutMs) {
  let buf = '';
  let waiter = null;
  let err = null;
  const tryResolve = () => {
    if (!waiter) return;
    if (err) return waiter.reject(err), (waiter = null);
    const lines = buf.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
        const reply = { code: Number(lines[i].slice(0, 3)), lines: lines.slice(0, i + 1) };
        buf = lines.slice(i + 1).join('\r\n');
        const w = waiter;
        waiter = null;
        clearTimeout(w.t);
        return w.resolve(reply);
      }
    }
  };
  sock.on('data', (d) => ((buf += d.toString('utf8')), tryResolve()));
  sock.on('error', (e) => ((err = e), tryResolve()));
  sock.on('close', () => ((err ??= new Error('Connexió SMTP tancada')), tryResolve()));
  return () =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Temps d\'espera SMTP esgotat')), timeoutMs);
      waiter = { resolve, reject, t };
      tryResolve();
    });
}

export function createMailer(config, getOverride = () => null) {
  const effective = () => {
    const o = getOverride();
    const base = o ? { ...config.smtp, ...o } : config.smtp;
    const from = config.smtp.from || base.from || (base.user ? `Casals RocRoi <${base.user}>` : 'Casals RocRoi <no-reply@localhost>');
    return { ...base, from };
  };
  /** Adreça de correu del remitent (sense el nom), per mostrar-la com a contacte als missatges. */
  const fromAddress = () => {
    const f = effective().from;
    const m = /<([^>]+)>/.exec(f);
    return (m ? m[1] : f).trim();
  };
  const isConfigured = () => !!effective().host;
  const devLogOn = () => !isConfigured() && /^https?:\/\/(localhost|127\.0\.0\.1)/.test(config.publicUrl);

  async function deliver(msg, c) {
    const timeout = c.timeoutMs ?? 15000;
    const from = clean(c.from);
    const to = clean(msg.to);
    let sock = await new Promise((resolve, reject) => {
      const s = c.secure
        ? tls.connect({ host: c.host, port: c.port, servername: c.host, rejectUnauthorized: c.rejectUnauthorized }, () => resolve(s))
        : net.connect({ host: c.host, port: c.port }, () => resolve(s));
      s.once('error', reject);
      s.setTimeout(timeout, () => s.destroy(new Error('Temps d\'espera SMTP esgotat')));
    });
    let encrypted = !!c.secure;
    let read = reader(sock, timeout);
    const cmd = async (line, ok) => {
      if (line !== null) sock.write(line + CRLF);
      const r = await read();
      if (!ok.includes(r.code)) throw new Error(`SMTP ${r.code}: ${r.lines.at(-1).slice(4)}`);
      return r;
    };
    try {
      await cmd(null, [220]);
      const name = clean(c.ehloName || os.hostname() || 'localhost');
      let ehlo = await cmd(`EHLO ${name}`, [250]);
      if (!c.secure && ehlo.lines.some((l) => /STARTTLS/i.test(l)) && c.starttls !== false) {
        await cmd('STARTTLS', [220]);
        sock.removeAllListeners('data');
        sock = tls.connect({ socket: sock, servername: c.host, rejectUnauthorized: c.rejectUnauthorized });
        await new Promise((res, rej) => (sock.once('secureConnect', res), sock.once('error', rej)));
        encrypted = true;
        read = reader(sock, timeout);
        ehlo = await cmd(`EHLO ${name}`, [250]);
      }
      if (c.user) {
        if (!encrypted && !isLoopback(c.host)) throw new Error('SMTP: es nega enviar les credencials sense xifrar (activa SMTP_SECURE o STARTTLS)');
        const auth = ehlo.lines.join(' ');
        if (/AUTH[^\r\n]*PLAIN/i.test(auth) || !/AUTH/i.test(auth)) await cmd(`AUTH PLAIN ${b64(`\0${c.user}\0${c.pass}`)}`, [235]);
        else {
          await cmd('AUTH LOGIN', [334]);
          await cmd(b64(c.user), [334]);
          await cmd(b64(c.pass), [235]);
        }
      }
      await cmd(`MAIL FROM:<${addrOf(from)}>`, [250]);
      await cmd(`RCPT TO:<${addrOf(to)}>`, [250, 251]);
      await cmd('DATA', [354]);
      const body = b64(msg.text).replace(/(.{76})/g, '$1\r\n');
      const data = [
        `From: ${from}`,
        `To: ${to}`,
        `Subject: =?UTF-8?B?${b64(clean(msg.subject))}?=`,
        `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
        `Message-ID: <${crypto.randomUUID()}@${addrOf(from).split('@')[1] ?? 'localhost'}>`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        body,
      ].join(CRLF);
      await cmd(data + CRLF + '.', [250]);
      sock.write('QUIT' + CRLF);
    } finally {
      sock.destroy();
    }
  }

  return {
    get configured() {
      return isConfigured();
    },
    fromAddress,
    /** Retorna true si s'ha lliurat al servidor SMTP (o s'ha registrat en mode desenvolupament). No llança: registra l'error. */
    async send(msg) {
      const c = effective();
      if (!c.host) {
        const devLog = devLogOn();
        if (devLog) console.log(`[mail:dev] Per a ${msg.to} — ${msg.subject}\n${msg.text}\n`);
        else console.warn('[mail] SMTP no configurat: no s\'envia cap correu. Defineix SMTP_HOST, SMTP_USER, SMTP_PASS i MAIL_FROM.');
        return devLog;
      }
      try {
        await deliver(msg, c);
        return true;
      } catch (e) {
        console.error('[mail] error enviant correu:', e.message);
        return false;
      }
    },
  };
}
