// End-to-end tests against the real HTTP server: cookies, CSRF, headers, static assets, media.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightlink-'));
let server;

const H = { 'x-nightlink': '1', 'content-type': 'application/json' };
const jar = new Map();
function cookieHeader() { return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '); }
async function http(method, url, { body, headers = {}, withCookie = true } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...H, ...(withCookie && jar.size ? { cookie: cookieHeader() } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual'
  });
  for (const c of res.headers.getSetCookie?.() || []) {
    const [pair] = c.split(';');
    const [k, v] = pair.split('=');
    if (v === '' || /Max-Age=0/i.test(c)) jar.delete(k); else jar.set(k, v);
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, json, text };
}

test.before(async () => {
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server start timeout')), 20000);
    server.stdout.on('data', (d) => { if (String(d).includes('listening')) { clearTimeout(timer); resolve(); } });
    server.stderr.on('data', (d) => process.stderr.write(d));
  });
});
test.after(() => { server?.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

test('health endpoint and security headers', async () => {
  const r = await http('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  const page = await http('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-powered-by'), null);
  assert.match(page.headers.get('referrer-policy') || '', /strict-origin/);
});

test('static assets, SPA fallback and unknown api routes', async () => {
  assert.equal((await http('GET', '/styles.css')).status, 200);
  assert.equal((await http('GET', '/app.js')).status, 200);
  assert.equal((await http('GET', '/favicon.svg')).status, 200);
  assert.equal((await http('GET', '/media/seed-1.svg')).status, 200);
  const spa = await http('GET', '/some/deep/route');
  assert.equal(spa.status, 200);
  assert.match(spa.text, /NIGHTLINK/);
  assert.equal((await http('GET', '/api/nope')).status, 404);
  assert.equal((await http('GET', '/media/nope')).status, 404);
});

test('CSRF protection rejects mutations without the custom header', async () => {
  const res = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.co', password: 'x' }) });
  assert.equal(res.status, 403);
});

test('full member journey over HTTP with cookies', async () => {
  let r = await http('GET', '/api/meta');
  assert.equal(r.status, 200);
  assert.equal(r.json.adminInitialized, false);

  r = await http('POST', '/api/auth/register', { body: { name: 'HTTP Member', email: 'http@example.com', password: 'HttpMember123', dob: '1994-02-02', confirm18: true, acceptTerms: true } });
  assert.equal(r.status, 201);
  const setCookie = (r.headers.getSetCookie?.() || [])[0] || '';
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.ok(jar.has('nl_session'));

  r = await http('GET', '/api/me');
  assert.equal(r.status, 200);
  assert.equal(r.json.user.email, 'http@example.com');

  r = await http('POST', '/api/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  assert.equal(r.status, 201);
  assert.equal(r.json.user.role, 'admin');

  r = await http('GET', '/api/admin/stats');
  assert.equal(r.status, 200);
  assert.ok(r.json.totals);

  r = await http('POST', '/api/auth/logout');
  assert.equal(r.status, 200);
  assert.equal((await http('GET', '/api/me')).status, 401);
});

test('media upload is served back with the right type and cache policy', async () => {
  await http('POST', '/api/auth/login', { body: { email: 'owner@example.com', password: 'OwnerPass1234' } });
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const up = await http('POST', '/api/admin/media', { body: { dataUrl: png, alt: 'test' } });
  assert.equal(up.status, 201);
  const media = await http('GET', up.json.media.url);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.match(media.headers.get('cache-control') || '', /immutable/);
});

test('database persists across restarts', async () => {
  await new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGTERM'); });
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('restart timeout')), 20000);
    server.stdout.on('data', (d) => { if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
  });
  const r = await http('POST', '/api/auth/login', { body: { email: 'owner@example.com', password: 'OwnerPass1234' } });
  assert.equal(r.status, 200);
  const stats = await http('GET', '/api/admin/stats');
  assert.equal(stats.status, 200);
});
