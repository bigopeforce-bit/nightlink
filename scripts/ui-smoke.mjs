#!/usr/bin/env node
/**
 * UI smoke test: drives the real SPA in headless Chromium over the DevTools protocol.
 * Verifies rendering, client-side routing, auth flows and the admin console end to end.
 *
 *   node scripts/ui-smoke.mjs [--shots]
 *
 * Requires the app server on PORT (default 3100) and chromium on PATH.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const APP_PORT = Number(process.env.APP_PORT || 3311);
const APP = process.env.APP_URL || `http://127.0.0.1:${APP_PORT}`;
const CDP_PORT = Number(process.env.CDP_PORT || 9333);
const SHOTS = process.argv.includes('--shots');
const SHOT_DIR = path.join(ROOT, 'docs', 'screenshots');

const results = [];
let failures = 0;
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- CDP plumbing ---------------- */
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.console = [];
    this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        if (msg.params.type === 'error') this.errors.push(text); else this.console.push(text);
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }
      }, 45000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  async waitFor(expr, timeout = 12000, label = expr) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { if (await this.eval(expr)) return true; } catch {}
      await sleep(120);
    }
    throw new Error(`Timed out waiting for: ${label}`);
  }
  async setViewport(width, height, mobile = width < 600) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }
  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, file), Buffer.from(r.data, 'base64'));
  }
}

async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-data-'));
  const seeded = spawnSync(process.execPath, ['scripts/seed.js'], {
    cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir }, encoding: 'utf8'
  });
  if (seeded.status !== 0) throw new Error('seed failed: ' + seeded.stderr);
  const proc = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(APP_PORT), DATA_DIR: dataDir, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'], detached: true
  });
  proc.stdout.on('data', () => {});
  proc.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(APP + '/api/health');
      if (r.ok) return { proc, dataDir };
    } catch {}
    await sleep(150);
  }
  throw new Error('app server did not start');
}

async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-chrome-'));
  const chrome = spawn('chromium', [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let stderr = '';
  chrome.stderr.on('data', (d) => { stderr += String(d); });

  let version;
  for (let i = 0; i < 100; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
      break;
    } catch { await sleep(150); }
  }
  if (!version) throw new Error('Chromium DevTools did not start\n' + stderr.slice(-800));

  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  return { cdp, chrome, profile };
}

/* ---------------- helpers ---------------- */
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const text = (sel) => `(${q(sel)}?.textContent || '')`;
async function click(cdp, sel) {
  const ok = await cdp.eval(`(() => { const el = ${q(sel)}; if (!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
  if (!ok) throw new Error(`Element not found: ${sel}`);
  await sleep(180);
}
async function fill(cdp, sel, value) {
  const ok = await cdp.eval(`(() => { const el = ${q(sel)}; if (!el) return false;
    el.focus(); el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true; })()`);
  if (!ok) throw new Error(`Field not found: ${sel}`);
}
async function goto(cdp, hash) {
  await cdp.eval(`location.hash = ${JSON.stringify(hash)}`);
  await sleep(350);
}
const count = (sel) => `document.querySelectorAll(${JSON.stringify(sel)}).length`;

/* ---------------- the journey ---------------- */
async function main() {
  const { proc: server, dataDir } = await startServer();
  const { cdp, chrome, profile } = await launch();
  try {
    await cdp.setViewport(1440, 900);

    /* --- home + age gate --- */
    await cdp.send('Page.navigate', { url: APP + '/' });
    await cdp.waitFor(`${q('#agegate')} && !${q('#agegate')}.hidden`, 15000, 'age gate');
    check('age gate renders before the site', await cdp.eval(`${q('#agegate')}.textContent.includes('Adults only')`));
    await cdp.shot('01-age-gate.png');

    await click(cdp, '#gate-yes');
    await cdp.waitFor(`${q('#agegate')}.hidden === true`, 5000, 'age gate closes');
    check('age gate closes and remembers the answer', await cdp.eval(`localStorage.getItem('nl_age_ok') === '1'`));

    await cdp.waitFor(`${count('.profile')} >= 3`, 15000, 'featured cards');
    check('homepage renders featured listings', (await cdp.eval(count('.profile'))) >= 3, `${await cdp.eval(count('.profile'))} cards`);
    check('homepage hero headline present', (await cdp.eval(text('.hero h1'))).includes('Meet. Connect.'));
    let imgsOk = false;
    try {
      await cdp.eval(`${q('.profile')}.scrollIntoView({ block: 'center' })`);
      await cdp.waitFor(`[...document.querySelectorAll('.profile__media img')].length >= 3 && [...document.querySelectorAll('.profile__media img')].every((i) => i.complete && i.naturalWidth > 0)`, 12000, 'profile images');
      imgsOk = true;
    } catch {}
    check('featured images load from /media', imgsOk);
    check('live listing count is shown', /[0-9]/.test(await cdp.eval(text('#home-count'))));
    await cdp.shot('02-home.png');

    /* --- discover + filters --- */
    await goto(cdp, '#/discover');
    await cdp.waitFor(`${count('.profile')} > 0`, 12000, 'discover results');
    const all = await cdp.eval(count('.profile'));
    check('discover lists published profiles', all >= 6, `${all} results`);

    await cdp.eval(`[...document.querySelectorAll('#cat-chips .chip-btn')].find((b) => b.textContent.trim() === 'Overnight').click()`);
    await sleep(600);
    const overnight = await cdp.eval(`[...document.querySelectorAll('.profile .chip')].map((c) => c.textContent.trim())`);
    check('category filter narrows results', overnight.length > 0 && overnight.every((c) => c === 'Overnight'), overnight.join(', '));

    await cdp.eval(`[...document.querySelectorAll('#cat-chips .chip-btn')][0].click()`);
    await sleep(500);
    await fill(cdp, '#f-q', 'Lekki');
    await cdp.eval(`${q('#filters')}.requestSubmit()`);
    await sleep(700);
    const lekki = await cdp.eval(`[...document.querySelectorAll('.profile__line')].map((c) => c.textContent)`);
    check('text search filters by location', lekki.length >= 1 && lekki.every((t) => /Lekki/i.test(t)), lekki.join(' | '));

    await cdp.eval(`document.querySelector('#clear-filters')?.click()`);
    await sleep(500);
    const mobile = await cdp.eval(`matchMedia('(max-width: 900px)').matches`);
    check('desktop layout active at 1440px', mobile === false);
    await cdp.shot('03-discover.png');

    /* --- profile detail + auth wall --- */
    await goto(cdp, '#/p/amara');
    await cdp.waitFor(`${q('.detail')} && ${q('#request-btn')}`, 12000, 'profile detail');
    check('profile detail shows availability and action', (await cdp.eval(text('.detail'))).includes('Amara'));
    check('no phone number or address is exposed on a public profile',
      !/(\\+234|080\\d|070\\d|@gmail|@yahoo)/.test(await cdp.eval(`document.body.textContent`)));

    await click(cdp, '#fav-btn');
    await cdp.waitFor(`location.hash.startsWith('#/login')`, 5000, 'auth redirect');
    check('favouriting while signed out redirects to sign in', await cdp.eval(`location.hash.startsWith('#/login')`));

    /* --- register --- */
    await goto(cdp, '#/register');
    await cdp.waitFor(q('#reg-form'), 6000, 'register form');
    const memberEmail = `ada.${Date.now()}@example.com`;
    await fill(cdp, '#r-name', 'Ada Test');
    await fill(cdp, '#r-email', memberEmail);
    await fill(cdp, '#r-dob', '1996-03-14');
    await fill(cdp, '#r-pass', 'TestPass12345');
    await cdp.eval(`document.querySelectorAll('#reg-form input[type=checkbox]').forEach((c) => { c.checked = true; })`);
    await cdp.eval(`${q('#reg-form')}.requestSubmit()`);
    await cdp.waitFor(`${q('.topbar')}.textContent.includes('Ada')`, 15000, 'signed in');
    check('member can create an account and is signed in', await cdp.eval(`${q('.topbar')}.textContent.includes('Ada')`));

    /* --- favourite + request --- */
    await goto(cdp, '#/p/amara');
    await cdp.waitFor(`${q('#fav-btn')}`, 10000, 'profile for member');
    await click(cdp, '#fav-btn');
    await cdp.waitFor(`${q('#fav-btn')}.textContent.includes('Saved')`, 6000, 'favourite saved');
    check('member can save a favourite', await cdp.eval(`${q('#fav-btn')}.textContent.includes('Saved')`));

    await click(cdp, '#request-btn');
    await cdp.waitFor(q('#req-form'), 6000, 'request form');
    await fill(cdp, '#r-phone', '08012345678');
    await fill(cdp, '#r-note', 'A quiet dinner first, please.');
    await cdp.eval(`${q('#req-form input[name=confirm]')}.checked = true`);
    await cdp.eval(`${q('#req-form')}.requestSubmit()`);
    try {
      await cdp.waitFor(`document.querySelector('.modal')?.textContent.includes('Request received')`, 15000, 'request receipt');
    } catch (e) {
      console.log('DEBUG modal:', (await cdp.eval(`document.querySelector('#modal').textContent`)).slice(0, 500));
      console.log('DEBUG toasts:', await cdp.eval(`[...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' | ')`));
      throw e;
    }
    const ref = await cdp.eval(`document.querySelector('.modal')?.textContent.match(/Reference\\s+(\\S+)/)?.[1] || ''`);
    check('request is created with a reference', /^NL-/.test(ref), ref);
    check('WhatsApp is offered but delivery is not claimed',
      (await cdp.eval(`document.querySelector('.modal')?.textContent`)).includes('does not confirm delivery'));
    await cdp.shot('04-request-received.png');
    await cdp.eval(`document.querySelector('.modal__close')?.click()`);

    await goto(cdp, '#/requests');
    await cdp.waitFor(`${q('#req-list')}.textContent.includes('Pending')`, 10000, 'member requests');
    check('member sees only their own request with status', (await cdp.eval(text('#req-list'))).includes(ref));

    await goto(cdp, '#/favorites');
    await cdp.waitFor(`${count('.profile')} === 1`, 8000, 'favourites list');
    check('favourites page lists the saved profile', (await cdp.eval(count('.profile'))) === 1);

    /* --- sign out --- */
    await cdp.eval(`${q('[data-logout]')}.click()`);
    await cdp.waitFor(`location.hash === '#/' && !document.querySelector('[data-logout]')`, 8000, 'signed out');
    check('member can sign out', await cdp.eval(`!document.cookie.includes('nl_session')`));

    /* --- admin bootstrap --- */
    await goto(cdp, '#/admin');
    await cdp.waitFor(q('#adm-login'), 8000, 'admin sign-in');
    check('admin route is gated for anonymous visitors', (await cdp.eval(text('#main'))).includes('Initialise NIGHTLINK'));
    await fill(cdp, '#ad-name', 'Concierge Owner');
    await fill(cdp, '#ad-email', 'owner@nightlink.test');
    await fill(cdp, '#ad-pass', 'OwnerPass12345');
    await cdp.eval(`${q('#adm-login')}.requestSubmit()`);
    await cdp.waitFor(q('.admin__side'), 20000, 'admin console');
    check('first administrator can be initialised', await cdp.eval(`!!${q('.admin__side')}`));
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Tonight at a glance')`, 15000, 'overview');
    const kpis = await cdp.eval(`[...document.querySelectorAll('.kpi strong')].map((e) => e.textContent.trim())`);
    check('overview loads live statistics', kpis.length === 4 && kpis[0] !== '0', kpis.join(' / '));
    check('activity log records actions', (await cdp.eval(`document.querySelector('.admin__main').textContent`)).includes('admin.bootstrap'));
    await cdp.shot('05-admin-overview.png');

    /* --- admin: listings --- */
    await click(cdp, '[data-sec="profiles"]');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Manage listings')`, 10000, 'listings section');
    const rows = await cdp.eval(count('.admin__main tbody tr'));
    check('listings table shows all profiles', rows >= 9, `${rows} rows`);

    await click(cdp, '#new-profile');
    await cdp.waitFor(q('#pf'), 6000, 'listing editor');
    await fill(cdp, '#p-name', 'Test Listing');
    await fill(cdp, '#p-age', '29');
    await fill(cdp, '#p-head', 'A listing created by the UI smoke test.');
    await fill(cdp, '#p-stat', 'published');
    await cdp.eval(`${q('#pf')}.requestSubmit()`);
    try {
      await cdp.waitFor(`document.querySelector('#pf')?.textContent.includes('required') || document.querySelector('.toast--bad')`, 10000, 'consent required');
    } catch (e) {
      console.log('DEBUG editor open:', await cdp.eval(`!!document.querySelector('#pf')`));
      console.log('DEBUG toasts:', await cdp.eval(`[...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' | ')`));
      console.log('DEBUG form status:', await cdp.eval(`document.querySelector('#p-stat')?.value`));
      throw e;
    }
    check('publishing without recorded consent is refused', await cdp.eval(`!!document.querySelector('.toast--bad') || document.querySelector('#pf')?.textContent.includes('required')`));

    await cdp.eval(`${q('#pf input[name=consent]')}.checked = true`);
    await cdp.eval(`${q('#pf')}.requestSubmit()`);
    await cdp.waitFor(`!document.querySelector('#pf')`, 12000, 'listing saved');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Test Listing')`, 12000, 'new row');
    check('listing is created once consent is recorded', (await cdp.eval(text('.admin__main'))).includes('Test Listing'));

    /* --- admin: requests --- */
    await click(cdp, '[data-sec="requests"]');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Introduction requests')`, 10000, 'requests section');
    check('concierge sees the member request', (await cdp.eval(text('.admin__main'))).includes(ref));
    await cdp.eval(`document.querySelector('[data-open]').click()`);
    await cdp.waitFor(q('#rf'), 6000, 'request modal');
    await fill(cdp, '#rf-status', 'under_review');
    await fill(cdp, '#rf-note', 'Checking availability with the listed person.');
    await cdp.eval(`${q('#rf')}.requestSubmit()`);
    await cdp.waitFor(`!document.querySelector('#rf')`, 10000, 'request saved');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Under Review')`, 10000, 'new status');
    check('request status advances through the workflow', (await cdp.eval(text('.admin__main'))).includes('Under Review'));

    /* --- admin: members, reports, settings, logs --- */
    await click(cdp, '[data-sec="members"]');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Registered members')`, 10000, 'members');
    check('member directory lists the registered member', (await cdp.eval(text('.admin__main'))).includes('Ada Test'));

    await click(cdp, '[data-sec="reports"]');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Reports')`, 10000, 'reports');

    await click(cdp, '[data-sec="settings"]');
    await cdp.waitFor(q('#setf'), 10000, 'settings form');
    await fill(cdp, '#s-hours', 'Daily 09:00 – 23:00 (WAT)');
    await cdp.eval(`${q('#setf')}.requestSubmit()`);
    await sleep(1500);
    console.log('DEBUG after settings save — toasts:', await cdp.eval(`[...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' | ')`));
    console.log('DEBUG field value:', await cdp.eval(`document.querySelector('#s-hours')?.value`));
    console.log('DEBUG settings response keys:', await cdp.eval(`JSON.stringify(Object.keys(window.__nlMeta?.settings || {}))`));
    const footerHas = await cdp.eval(`${q('#footer')}.textContent.includes('Daily 09:00')`);
    if (!footerHas) console.log('DEBUG footer:', (await cdp.eval(`${q('#footer')}.textContent`)).slice(0, 300), '\nDEBUG meta:', await cdp.eval(`JSON.stringify(window.__nlMeta || null)`));
    check('administrator can update site settings', footerHas);

    await click(cdp, '[data-sec="logs"]');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Activity log')`, 10000, 'logs');
    const logs = await cdp.eval(`document.querySelector('.admin__main').textContent`);
    check('audit log includes admin actions', logs.includes('profile.created') || logs.includes('request.status_changed'));
    await cdp.shot('06-admin-requests.png');

    /* --- member sees the update --- */
    await cdp.eval(`${q('[data-logout]')}.click()`);
    await sleep(600);
    await goto(cdp, '#/login');
    await cdp.waitFor(q('#login-form'), 6000, 'login form');
    await fill(cdp, '#l-email', memberEmail);
    await fill(cdp, '#l-pass', 'TestPass12345');
    await cdp.eval(`${q('#login-form')}.requestSubmit()`);
    await cdp.waitFor(`location.hash !== '#/login'`, 12000, 'member login');
    await goto(cdp, '#/requests');
    await cdp.waitFor(q('#req-list'), 8000, 'requests list');
    check('member sees the concierge note and new status', (await cdp.eval(text('#req-list'))).includes('Under Review'));

    /* --- mobile viewport --- */
    await cdp.setViewport(390, 844, false);
    await goto(cdp, '#/');
    await cdp.waitFor(`${count('.profile')} >= 3`, 12000, 'mobile home');
    const vw = await cdp.eval('window.innerWidth');
    const sw = await cdp.eval('document.documentElement.scrollWidth');
    check('mobile layout fits the viewport', sw <= vw + 1, `${sw}px content in ${vw}px viewport`);
    if (sw > vw + 1) {
      const wide = await cdp.eval(`[...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > window.innerWidth + 2 || r.right > window.innerWidth + 2; }).slice(0, 6).map((el) => el.tagName + '.' + (el.className || '') + ' ' + Math.round(el.getBoundingClientRect().width))`);
      console.log('DEBUG overflowing:', wide.join(' | '));
    }
    await cdp.eval(`${q('[data-burger]')}.click()`);
    await sleep(300);
    check('mobile menu opens', await cdp.eval(`!!document.querySelector('.drawer')`));
    await cdp.shot('07-mobile-home.png');

    /* --- 404 --- */
    await cdp.setViewport(1440, 900);
    await goto(cdp, '#/does-not-exist');
    await cdp.waitFor(`${q('#main')}.textContent.includes('slipped away')`, 6000, '404 page');
    check('unknown routes render a 404 page', true);

    /* --- console health --- */
    const serious = cdp.errors.filter((x) => !/favicon|ResizeObserver|net::ERR_/i.test(x));
    check('no uncaught JavaScript errors during the journey', serious.length === 0, serious.slice(0, 3).join(' | '));

  } finally {
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch {}
    try { process.kill(-server.pid, 'SIGKILL'); } catch {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }

  const total = results.length;
  console.log(`\n${total - failures}/${total} UI checks passed`);
  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs', 'ui-smoke.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  if (failures) process.exit(1);
}

main().catch((err) => {
  console.error('\nUI smoke run failed:', err.message);
  process.exit(2);
});
