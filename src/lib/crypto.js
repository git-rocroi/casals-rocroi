import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

/** Accepta 32 bytes en base64 o 64 caràcters hex. */
export function parseKey(raw) {
  if (!raw) throw new Error('ENCRYPTION_KEY no definida. Genera-la amb: npm run gen-key');
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('ENCRYPTION_KEY ha de ser de 32 bytes (base64 o hex de 64 caràcters)');
  return buf;
}

/**
 * Xifratge AES-256-GCM. De la clau mestra se'n deriven (HKDF) dues subclaus independents:
 * una per als blobs JSON i una altra per als fitxers pujats.
 * L'AAD (id d'inscripció / nom de fitxer) lliga el xifrat al seu context: un blob copiat
 * a una altra inscripció no es pot desxifrar.
 */
export function createCrypto(masterKey) {
  const derive = (info) => Buffer.from(crypto.hkdfSync('sha256', masterKey, Buffer.alloc(0), info, 32));
  const jsonKey = derive('casals-json-v1');
  const fileKey = derive('casals-file-v1');

  const seal = (key, plain, aad) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), ct]);
  };
  const open = (key, blob, aad) => {
    if (blob.length < 28) throw new Error('Blob xifrat invàlid');
    const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
    d.setAuthTag(blob.subarray(12, 28));
    d.setAAD(Buffer.from(aad));
    return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
  };

  return {
    encryptJSON: (obj, aad) => 'v1.' + seal(jsonKey, Buffer.from(JSON.stringify(obj)), aad).toString('base64'),
    decryptJSON: (str, aad) => {
      if (typeof str !== 'string' || !str.startsWith('v1.')) throw new Error('Format xifrat desconegut');
      return JSON.parse(open(jsonKey, Buffer.from(str.slice(3), 'base64'), aad).toString('utf8'));
    },
    encryptFile: (buf, aad) => seal(fileKey, buf, aad),
    decryptFile: (blob, aad) => open(fileKey, blob, aad),
  };
}

// ---- Contrasenyes (scrypt, paràmetres OWASP: N=2^15, r=8, p=1) ----
const SCRYPT = { N: 32768, r: 8, p: 1 };
const scryptOpts = (N, r, p) => ({ N, r, p, maxmem: 128 * N * r * 2 });

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64, scryptOpts(SCRYPT.N, SCRYPT.r, SCRYPT.p));
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [alg, N, r, p, saltB64, hashB64] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, scryptOpts(+N, +r, +p));
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
