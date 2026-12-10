// Crypto adapter interface.
// Node: node:crypto PBKDF2. Browser: WebCrypto PBKDF2. Same hash format both sides,
// so a database exported from the server verifies in the browser demo and vice versa.
// Format: pbkdf2$sha256$<iterations>$<saltHex>$<hashHex>

export const ITERATIONS = 210000;

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/.{2}/g) || [], (h) => parseInt(h, 16));

export function constantTimeEqual(a, b) {
  const x = toHex(a), y = toHex(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export async function makeNodeCrypto() {
  const { pbkdf2, randomBytes, createHash, timingSafeEqual } = await import('node:crypto');
  const derive = (password, salt, iterations) =>
    new Promise((resolve, reject) => {
      pbkdf2(password, salt, iterations, 32, 'sha256', (err, key) => (err ? reject(err) : resolve(new Uint8Array(key))));
    });
  return {
    async hashPassword(password) {
      const salt = randomBytes(16);
      const key = await derive(password, salt, ITERATIONS);
      return `pbkdf2$sha256$${ITERATIONS}$${toHex(salt)}$${toHex(key)}`;
    },
    async verifyPassword(password, stored) {
      const parts = String(stored || '').split('$');
      if (parts.length !== 5 || parts[0] !== 'pbkdf2' || parts[1] !== 'sha256') return false;
      const iterations = Number(parts[2]);
      if (!iterations || iterations < 10000 || iterations > 1000000) return false;
      const salt = fromHex(parts[3]);
      const expected = fromHex(parts[4]);
      const actual = await derive(password, salt, iterations);
      return constantTimeEqual(actual, expected);
    },
    randomToken(bytes = 32) { return randomBytes(bytes).toString('hex'); },
    randomId() { return randomBytes(12).toString('hex'); },
    sha256(value) { return createHash('sha256').update(String(value)).digest('hex'); },
    safeEqual: (a, b) => {
      const ab = Buffer.from(String(a)), bb = Buffer.from(String(b));
      return ab.length === bb.length && timingSafeEqual(ab, bb);
    }
  };
}

export async function makeBrowserCrypto() {
  const enc = new TextEncoder();
  const derive = async (password, salt, iterations) => {
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256
    );
    return new Uint8Array(bits);
  };
  return {
    async hashPassword(password) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await derive(password, salt, ITERATIONS);
      return `pbkdf2$sha256$${ITERATIONS}$${toHex(salt)}$${toHex(key)}`;
    },
    async verifyPassword(password, stored) {
      const parts = String(stored || '').split('$');
      if (parts.length !== 5 || parts[0] !== 'pbkdf2' || parts[1] !== 'sha256') return false;
      const iterations = Number(parts[2]);
      if (!iterations || iterations < 10000 || iterations > 1000000) return false;
      const actual = await derive(password, fromHex(parts[3]), iterations);
      return constantTimeEqual(actual, fromHex(parts[4]));
    },
    randomToken(bytes = 32) {
      return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
    },
    randomId() { return this.randomToken(12); },
    async sha256(value) {
      const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(value)));
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    },
    safeEqual: (a, b) => String(a) === String(b)
  };
}
