import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/core/db.js';
import { makeNodeCrypto } from '../src/core/crypto.js';
import { createApi } from '../src/core/router.js';
import { seedContent } from '../src/core/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL = await initSqlJs({ locateFile: (f) => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
const crypto = await makeNodeCrypto();

let ipCounter = 0;
const nextIp = () => `10.0.0.${++ipCounter}`;

function makeWorld() {
  const db = createDb(SQL);
  const api = createApi({ db, crypto, env: 'test', mediaUrl: (id) => `/media/${id}` });
  seedContent(db, crypto);
  const call = async (method, url, { body, token, ip } = {}) => {
    const [p, qs] = url.split('?');
    const query = Object.fromEntries(new URLSearchParams(qs || ''));
    try {
      const out = await api.handle({ method, path: p, query, body, token, ip: ip || nextIp(), ua: 'test' });
      return out;
    } catch (err) {
      return { status: err.status || 500, body: { error: { code: err.code, message: err.message, fields: err.fields } } };
    }
  };
  return { db, api, call };
}

const goodReg = { name: 'Test Member', email: 'member@example.com', password: 'Sup3rSecret123', dob: '1995-04-12', confirm18: true, acceptTerms: true };

test('registration validates age, terms and password strength', async () => {
  const { call } = makeWorld();
  let r = await call('POST', '/auth/register', { body: { ...goodReg, dob: '2012-01-01' } });
  assert.equal(r.status, 403);
  r = await call('POST', '/auth/register', { body: { ...goodReg, acceptTerms: false } });
  assert.equal(r.status, 422);
  r = await call('POST', '/auth/register', { body: { ...goodReg, confirm18: false } });
  assert.equal(r.status, 422);
  r = await call('POST', '/auth/register', { body: { ...goodReg, password: 'short' } });
  assert.equal(r.status, 422);
  r = await call('POST', '/auth/register', { body: { ...goodReg, password: 'alllettersonly' } });
  assert.equal(r.status, 422);
  r = await call('POST', '/auth/register', { body: goodReg });
  assert.equal(r.status, 201);
  assert.ok(r.token);
  r = await call('POST', '/auth/register', { body: goodReg });
  assert.equal(r.status, 409);
});

test('login rejects wrong password and unknown email without leaking which', async () => {
  const { call } = makeWorld();
  await call('POST', '/auth/register', { body: goodReg });
  let r = await call('POST', '/auth/login', { body: { email: goodReg.email, password: 'WrongPass123' } });
  assert.equal(r.status, 401);
  const msg1 = r.body.error.message;
  r = await call('POST', '/auth/login', { body: { email: 'nobody@example.com', password: 'WrongPass123' } });
  assert.equal(r.status, 401);
  assert.equal(r.body.error.message, msg1);
});

test('passwords are stored as salted PBKDF2 hashes, never plaintext', async () => {
  const { db, call } = makeWorld();
  await call('POST', '/auth/register', { body: goodReg });
  const row = db.get('SELECT password_hash FROM users WHERE email = ?', [goodReg.email]);
  assert.match(row.password_hash, /^pbkdf2\$sha256\$210000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.ok(!row.password_hash.includes(goodReg.password));
});

test('role based access control on every admin route', async () => {
  const { call } = makeWorld();
  const reg = await call('POST', '/auth/register', { body: { ...goodReg, email: 'm1@example.com' } });
  for (const [m, p] of [['GET', '/admin/stats'], ['GET', '/admin/profiles'], ['GET', '/admin/requests'], ['GET', '/admin/members'], ['GET', '/admin/settings'], ['GET', '/admin/logs'], ['POST', '/admin/profiles']]) {
    const anon = await call(m, p, { body: {} });
    assert.equal(anon.status, 401, `${p} anonymous`);
    const member = await call(m, p, { body: {}, token: reg.token });
    assert.equal(member.status, 403, `${p} member`);
  }
});

test('bootstrap creates the first admin once and only once', async () => {
  const { call } = makeWorld();
  let r = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, 'admin');
  r = await call('POST', '/auth/bootstrap', { body: { name: 'Evil', email: 'evil@example.com', password: 'EvilPass1234' } });
  assert.equal(r.status, 409);
});

test('public listing excludes drafts and deactivated profiles', async () => {
  const { db, call } = makeWorld();
  const pub = db.get("SELECT * FROM profiles WHERE status='published' LIMIT 1");
  db.run("UPDATE profiles SET status='draft' WHERE id = ?", [pub.id]);
  const list = await call('GET', '/profiles');
  assert.ok(!list.body.profiles.some((p) => p.id === pub.id));
  const detail = await call('GET', `/profiles/${pub.slug}`);
  assert.equal(detail.status, 404);
});

test('members cannot see each other favourites or requests', async () => {
  const { call } = makeWorld();
  const a = await call('POST', '/auth/register', { body: { ...goodReg, email: 'a@example.com' } });
  const b = await call('POST', '/auth/register', { body: { ...goodReg, email: 'b@example.com' } });
  const list = await call('GET', '/profiles');
  const p = list.body.profiles[0];
  await call('POST', `/favorites/${p.id}`, { token: a.token });
  const fa = await call('GET', '/favorites', { token: a.token });
  const fb = await call('GET', '/favorites', { token: b.token });
  assert.equal(fa.body.profiles.length, 1);
  assert.equal(fb.body.profiles.length, 0);

  const req = await call('POST', '/requests', { token: a.token, body: { profileId: p.id, arrangement: 'Dinner', contactPhone: '08012345678' } });
  assert.equal(req.status, 201);
  const rb = await call('GET', '/requests/mine', { token: b.token });
  assert.equal(rb.body.requests.length, 0);
  const hijack = await call('POST', `/requests/${req.body.request.id}/cancel`, { token: b.token });
  assert.equal(hijack.status, 403);
  const wa = await call('GET', `/requests/${req.body.request.id}/whatsapp`, { token: b.token });
  assert.equal(wa.status, 403);
});

test('duplicate open requests are refused and cancelled requests can be re-sent', async () => {
  const { call } = makeWorld();
  const a = await call('POST', '/auth/register', { body: goodReg });
  const p = (await call('GET', '/profiles')).body.profiles[0];
  const r1 = await call('POST', '/requests', { token: a.token, body: { profileId: p.id, arrangement: 'Dinner', contactPhone: '08012345678' } });
  const r2 = await call('POST', '/requests', { token: a.token, body: { profileId: p.id, arrangement: 'Dinner', contactPhone: '08012345678' } });
  assert.equal(r2.status, 409);
  await call('POST', `/requests/${r1.body.request.id}/cancel`, { token: a.token });
  const r3 = await call('POST', '/requests', { token: a.token, body: { profileId: p.id, arrangement: 'Lunch', contactPhone: '08012345678' } });
  assert.equal(r3.status, 201);
});

test('requests cannot target unavailable or expired listings', async () => {
  const { db, call } = makeWorld();
  const a = await call('POST', '/auth/register', { body: goodReg });
  const p = db.get("SELECT * FROM profiles WHERE availability='Temporarily Unavailable' LIMIT 1");
  const r = await call('POST', '/requests', { token: a.token, body: { profileId: p.id, arrangement: 'Dinner', contactPhone: '08012345678' } });
  assert.equal(r.status, 409);
});

test('WhatsApp link is generated but never claims delivery', async () => {
  const { call } = makeWorld();
  const a = await call('POST', '/auth/register', { body: goodReg });
  const p = (await call('GET', '/profiles')).body.profiles[0];
  const req = await call('POST', '/requests', { token: a.token, body: { profileId: p.id, arrangement: 'Overnight', contactPhone: '08012345678' } });
  const wa = await call('GET', `/requests/${req.body.request.id}/whatsapp`, { token: a.token });
  assert.equal(wa.status, 200);
  assert.match(wa.body.url, /^https:\/\/wa\.me\/\d+\?text=/);
  assert.match(decodeURIComponent(wa.body.url), new RegExp(req.body.request.ref));
  assert.equal(wa.body.delivered, false);
  assert.match(wa.body.note, /does not confirm delivery/i);
});

test('admin profile publishing requires recorded consent', async () => {
  const { call } = makeWorld();
  const admin = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  const base = { name: 'Test Listing', age: 26, category: 'Friendship', location: 'Lagos', status: 'published', availability: 'Available Today' };
  let r = await call('POST', '/admin/profiles', { token: admin.token, body: base });
  assert.equal(r.status, 409);
  r = await call('POST', '/admin/profiles', { token: admin.token, body: { ...base, consentConfirmed: true } });
  assert.equal(r.status, 201);
  const p = r.body.profile;
  assert.equal(p.status, 'published');
  const publicList = await call('GET', '/profiles');
  assert.ok(publicList.body.profiles.some((x) => x.id === p.id));

  const edit = await call('PATCH', `/admin/profiles/${p.id}`, { token: admin.token, body: { ...p, age: 12 } });
  assert.equal(edit.status, 422);
});

test('profile lifecycle: deactivate, renew and delete', async () => {
  const { call } = makeWorld();
  const admin = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  const p = (await call('GET', '/admin/profiles', { token: admin.token })).body.profiles[0];
  let r = await call('POST', `/admin/profiles/${p.id}/deactivate`, { token: admin.token });
  assert.equal(r.body.profile.status, 'deactivated');
  assert.equal((await call('GET', `/profiles/${p.slug}`)).status, 404);
  r = await call('POST', `/admin/profiles/${p.id}/renew`, { token: admin.token, body: { availability: 'Available Tonight' } });
  assert.equal(r.body.profile.status, 'published');
  assert.ok(r.body.profile.availableUntil);
  r = await call('DELETE', `/admin/profiles/${p.id}`, { token: admin.token });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/admin/profiles', { token: admin.token })).body.profiles.some((x) => x.id === p.id), false);
});

test('availability expiry is enforced automatically', async () => {
  const { db, call, api } = makeWorld();
  const p = db.get("SELECT * FROM profiles WHERE status='published' LIMIT 1");
  db.run("UPDATE profiles SET available_until = ? WHERE id = ?", [new Date(Date.now() - 60000).toISOString(), p.id]);
  api.sweepExpired();
  const row = db.get('SELECT status, availability FROM profiles WHERE id = ?', [p.id]);
  assert.equal(row.status, 'expired');
  assert.equal(row.availability, 'Unavailable');
  assert.equal((await call('GET', `/profiles/${p.slug}`)).status, 404);
});

test('admin request transitions follow the workflow and terminal states lock', async () => {
  const { call } = makeWorld();
  const admin = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  const member = await call('POST', '/auth/register', { body: goodReg });
  const p = (await call('GET', '/profiles')).body.profiles[0];
  const req = (await call('POST', '/requests', { token: member.token, body: { profileId: p.id, arrangement: 'Dinner', contactPhone: '08012345678' } })).body.request;
  let r = await call('PATCH', `/admin/requests/${req.id}`, { token: admin.token, body: { status: 'completed' } });
  assert.equal(r.status, 409);
  r = await call('PATCH', `/admin/requests/${req.id}`, { token: admin.token, body: { status: 'under_review', adminNote: 'Checking availability' } });
  assert.equal(r.body.request.status, 'under_review');
  r = await call('PATCH', `/admin/requests/${req.id}`, { token: admin.token, body: { status: 'awaiting_consent' } });
  assert.equal(r.body.request.status, 'awaiting_consent');
  r = await call('PATCH', `/admin/requests/${req.id}`, { token: admin.token, body: { status: 'approved', adminNote: 'Consent confirmed. Details sent.' } });
  assert.equal(r.body.request.status, 'approved');
  const mine = await call('GET', '/requests/mine', { token: member.token });
  assert.equal(mine.body.requests[0].status, 'approved');
  assert.equal(mine.body.requests[0].adminNote, 'Consent confirmed. Details sent.');
  r = await call('PATCH', `/admin/requests/${req.id}`, { token: admin.token, body: { status: 'pending' } });
  assert.equal(r.status, 409);
});

test('suspension blocks login and kills existing sessions', async () => {
  const { db, call } = makeWorld();
  const admin = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  const member = await call('POST', '/auth/register', { body: goodReg });
  const u = db.get('SELECT id FROM users WHERE email = ?', [goodReg.email]);
  await call('PATCH', `/admin/members/${u.id}`, { token: admin.token, body: { status: 'suspended' } });
  assert.equal((await call('GET', '/me', { token: member.token })).status, 401);
  const login = await call('POST', '/auth/login', { body: { email: goodReg.email, password: goodReg.password } });
  assert.equal(login.status, 403);
});

test('account deletion removes requests and favourites', async () => {
  const { db, call } = makeWorld();
  const m = await call('POST', '/auth/register', { body: goodReg });
  const p = (await call('GET', '/profiles')).body.profiles[0];
  await call('POST', `/favorites/${p.id}`, { token: m.token });
  await call('POST', '/requests', { token: m.token, body: { profileId: p.id, arrangement: 'Dinner', contactPhone: '08012345678' } });
  const bad = await call('DELETE', '/me', { token: m.token, body: { confirm: 'nope' } });
  assert.equal(bad.status, 422);
  const ok = await call('DELETE', '/me', { token: m.token, body: { confirm: 'DELETE' } });
  assert.equal(ok.status, 200);
  assert.equal(db.get('SELECT COUNT(*) AS c FROM users WHERE email = ?', [goodReg.email]).c, 0);
  assert.equal(db.get('SELECT COUNT(*) AS c FROM requests').c, 0);
  assert.equal((await call('GET', '/me', { token: m.token })).status, 401);
});

test('password change invalidates other sessions', async () => {
  const { call } = makeWorld();
  const first = await call('POST', '/auth/register', { body: goodReg });
  const second = await call('POST', '/auth/login', { body: { email: goodReg.email, password: goodReg.password } });
  const bad = await call('POST', '/me/password', { token: first.token, body: { currentPassword: 'wrong', newPassword: 'NewSecret123' } });
  assert.equal(bad.status, 401);
  const ok = await call('POST', '/me/password', { token: first.token, body: { currentPassword: goodReg.password, newPassword: 'NewSecret123' } });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/me', { token: second.token })).status, 401);
  assert.equal((await call('GET', '/me', { token: first.token })).status, 200);
});

test('upload validation rejects unsupported and oversized payloads', async () => {
  const { call } = makeWorld();
  const admin = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  let r = await call('POST', '/admin/media', { token: admin.token, body: { dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' } });
  assert.equal(r.status, 422);
  r = await call('POST', '/admin/media', { token: admin.token, body: { dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(1400000) } });
  assert.equal(r.status, 413);
  const tiny = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  r = await call('POST', '/admin/media', { token: admin.token, body: { dataUrl: tiny } });
  assert.equal(r.status, 201);
  assert.match(r.body.media.url, /^\/media\//);
});

test('settings validation and maintenance mode', async () => {
  const { call } = makeWorld();
  const admin = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  let r = await call('PATCH', '/admin/settings', { token: admin.token, body: { whatsapp_number: 'abc' } });
  assert.equal(r.status, 422);
  r = await call('PATCH', '/admin/settings', { token: admin.token, body: { whatsapp_number: '+234 803 123 4567', contact_email: 'desk@nightlink.example' } });
  assert.equal(r.body.settings.whatsapp_number, '2348031234567');
  await call('PATCH', '/admin/settings', { token: admin.token, body: { maintenance_mode: '1' } });
  assert.equal((await call('GET', '/profiles')).status, 503);
  assert.equal((await call('GET', '/meta')).status, 200);
  assert.equal((await call('GET', '/admin/stats', { token: admin.token })).status, 200);
});

test('search is parameterised against SQL injection', async () => {
  const { call } = makeWorld();
  const r = await call('GET', "/profiles?q=%27%20OR%201%3D1%20--");
  assert.equal(r.status, 200);
  assert.equal(r.body.profiles.length, 0);
});

test('report flow is created privately and moderated by the admin', async () => {
  const { call } = makeWorld();
  const admin = await call('POST', '/auth/bootstrap', { body: { name: 'Owner', email: 'owner@example.com', password: 'OwnerPass1234' } });
  const m = await call('POST', '/auth/register', { body: goodReg });
  const p = (await call('GET', '/profiles')).body.profiles[0];
  const r = await call('POST', '/reports', { token: m.token, body: { profileId: p.id, reason: 'Misleading listing', details: 'Photos look different.' } });
  assert.equal(r.status, 201);
  const list = await call('GET', '/admin/reports', { token: admin.token });
  assert.equal(list.body.reports.length, 1);
  const upd = await call('PATCH', `/admin/reports/${list.body.reports[0].id}`, { token: admin.token, body: { status: 'reviewed' } });
  assert.equal(upd.status, 200);
});

test('anonymous visitors can browse but not act', async () => {
  const { call } = makeWorld();
  assert.equal((await call('GET', '/profiles')).status, 200);
  const p = (await call('GET', '/profiles')).body.profiles[0];
  assert.equal((await call('GET', `/profiles/${p.slug}`)).status, 200);
  assert.equal((await call('POST', '/requests', { body: { profileId: p.id, arrangement: 'x', contactPhone: '08012345678' } })).status, 401);
  assert.equal((await call('POST', '/reports', { body: { profileId: p.id, reason: 'x' } })).status, 401);
  assert.equal((await call('GET', '/favorites')).status, 401);
});
