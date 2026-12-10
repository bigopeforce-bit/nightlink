#!/usr/bin/env node
/**
 * Standalone (GitHub Pages) edition smoke test.
 * Serves dist/ over plain HTTP and drives it in headless Chromium.
 *
 *   node scripts/ui-smoke-standalone.mjs [--shots]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SITE_DIR = process.env.SITE_DIR || DIST;
const BASE_PATH = process.env.BASE_PATH || '';
const PORT = Number(process.env.DEMO_PORT || 3210);
const REMOTE = process.env.APP_URL || '';
const APP = REMOTE ? REMOTE.replace(/\/$/, '') : `http://127.0.0.1:${PORT}${BASE_PATH}`;
const CDP_PORT = Number(process.env.CDP_PORT || 9334);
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

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 45000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  async waitFor(expr, timeout = 15000, label = expr) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { if (await this.eval(expr)) return true; } catch {}
      await sleep(120);
    }
    throw new Error('Timed out waiting for: ' + label);
  }
  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, file), Buffer.from(r.data, 'base64'));
  }
}

const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const text = (sel) => `(${q(sel)}?.textContent || '')`;
const count = (sel) => `document.querySelectorAll(${JSON.stringify(sel)}).length`;
async function click(cdp, sel) {
  const ok = await cdp.eval(`(() => { const el = ${q(sel)}; if (!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
  if (!ok) throw new Error('Element not found: ' + sel);
  await sleep(200);
}
async function fill(cdp, sel, value) {
  const ok = await cdp.eval(`(() => { const el = ${q(sel)}; if (!el) return false;
    el.focus(); el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  if (!ok) throw new Error('Field not found: ' + sel);
}
async function goto(cdp, hash) {
  await cdp.eval(`location.hash = ${JSON.stringify(hash)}`);
  await sleep(400);
}
async function reload(cdp) {
  await cdp.send('Page.reload', { ignoreCache: false });
  await sleep(1500);
}

async function main() {
  if (!REMOTE && !fs.existsSync(path.join(SITE_DIR, BASE_PATH, 'index.html'))) throw new Error('build missing — run node scripts/build-demo.js');
  let site = null;
  if (!REMOTE) {
    site = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', SITE_DIR], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    site.stderr.on('data', () => {});
    await sleep(1200);
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-chrome-'));
  const chrome = spawn('chromium', [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  chrome.stderr.on('data', () => {});

  let version;
  for (let i = 0; i < 120; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json(); break; } catch { await sleep(150); }
  }
  if (!version) throw new Error('Chromium did not start');
  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  try {
    await cdp.send('Page.navigate', { url: APP + '/' });
    await cdp.waitFor(`${q('#agegate')} && !${q('#agegate')}.hidden`, 20000, 'age gate');
    check('standalone build loads the age gate', true);
    await click(cdp, '#gate-yes');

    await cdp.waitFor(`!!window.NL_LOCAL`, 30000, 'wasm database');
    check('WASM SQLite backend starts in the browser', await cdp.eval(`typeof window.NL_LOCAL.api === 'function'`));
    check('no database failure notice shown', await cdp.eval(`!document.querySelector('.notice--bad')`));

    try {
      await cdp.waitFor(`${count('.profile')} >= 3`, 30000, 'seeded profiles');
    } catch (e) {
      console.log('DEBUG meta:', JSON.stringify(await cdp.eval(`window.NL_LOCAL.api({ method: 'GET', path: '/meta' }).then(r => ({ status: r.status, body: r.body })).catch(err => ({ err: String(err && err.stack || err) }))`)).slice(0, 800));
      console.log('DEBUG profiles:', JSON.stringify(await cdp.eval(`window.NL_LOCAL.api({ method: 'GET', path: '/profiles' }).then(r => ({ status: r.status, n: (r.body.profiles||[]).length })).catch(err => ({ err: String(err && err.stack || err) }))`)).slice(0, 800));
      console.log('DEBUG main:', (await cdp.eval(`document.querySelector('#main').textContent`)).slice(0, 300));
      console.log('DEBUG featured:', JSON.stringify(await cdp.eval(`window.NL_LOCAL.api({ method: 'GET', path: '/profiles/featured' }).then(r => ({ status: r.status, n: (r.body.profiles||[]).length })).catch(err => ({ err: String(err && err.stack || err) }))`)).slice(0, 500));
      console.log('DEBUG featured html:', (await cdp.eval(`document.querySelector('#featured')?.innerHTML`)).slice(0, 300));
      console.log('DEBUG errors:', cdp.errors.slice(0, 3).join(' | '));
      throw e;
    }
    check('sample listings are seeded locally', (await cdp.eval(count('.profile'))) >= 3, `${await cdp.eval(count('.profile'))} cards`);
    check('profile images are embedded data URLs', await cdp.eval(`[...document.querySelectorAll('.profile__media img')].every((i) => i.src.startsWith('data:image/svg+xml'))`));
    await cdp.shot('08-standalone-home.png');

    /* register locally */
    await goto(cdp, '#/register');
    await cdp.waitFor(q('#reg-form'), 10000, 'register form');
    const email = `local.${Date.now()}@example.com`;
    await fill(cdp, '#r-name', 'Local Member');
    await fill(cdp, '#r-email', email);
    await fill(cdp, '#r-dob', '1993-07-19');
    await fill(cdp, '#r-pass', 'LocalPass12345');
    await cdp.eval(`document.querySelectorAll('#reg-form input[type=checkbox]').forEach((c) => { c.checked = true; })`);
    await cdp.eval(`${q('#reg-form')}.requestSubmit()`);
    await cdp.waitFor(`document.querySelector('.topbar').textContent.includes('Local')`, 25000, 'local register');
    check('member can register in the standalone edition', true);

    /* request */
    await goto(cdp, '#/p/amara');
    await cdp.waitFor(q('#request-btn'), 15000, 'profile');
    await click(cdp, '#request-btn');
    await cdp.waitFor(q('#req-form'), 8000, 'request form');
    await fill(cdp, '#r-phone', '08012345678');
    await cdp.eval(`${q('#req-form input[name=confirm]')}.checked = true`);
    await cdp.eval(`${q('#req-form')}.requestSubmit()`);
    await cdp.waitFor(`document.querySelector('.modal')?.textContent.includes('Reference')`, 25000, 'request receipt');
    const ref = await cdp.eval(`document.querySelector('.modal')?.textContent.match(/Reference\\s+(\\S+)/)?.[1] || ''`);
    check('request is stored in the local database', /^NL-/.test(ref), ref);
    await cdp.eval(`document.querySelector('.modal__close')?.click()`);

    /* persistence across reload */
    await reload(cdp);
    await cdp.waitFor(`document.querySelector('.topbar')?.textContent.includes('Local')`, 30000, 'session after reload');
    check('session and database persist across a reload', await cdp.eval(`document.querySelector('.topbar').textContent.includes('Local')`));
    await goto(cdp, '#/requests');
    await cdp.waitFor(`${q('#req-list')}.textContent.includes('${ref}')`, 20000, 'saved request');
    check('saved request is still there after reload', true);

    /* admin in the same browser */
    await cdp.eval(`${q('[data-logout]')}.click()`);
    await sleep(700);
    await goto(cdp, '#/admin');
    await cdp.waitFor(q('#adm-login'), 10000, 'admin form');
    await fill(cdp, '#ad-name', 'Local Owner');
    await fill(cdp, '#ad-email', 'owner@local.test');
    await fill(cdp, '#ad-pass', 'OwnerPass12345');
    await cdp.eval(`${q('#adm-login')}.requestSubmit()`);
    await cdp.waitFor(q('.admin__side'), 25000, 'admin console');
    await cdp.waitFor(`${q('.admin__main')}.textContent.includes('Tonight at a glance')`, 20000, 'overview');
    check('administrator console works in the browser edition', (await cdp.eval(`[...document.querySelectorAll('.kpi strong')].map((e) => e.textContent.trim()).join('/')`)).length > 0);
    check('the request is visible to the local administrator', await cdp.eval(`(async () => { const d = await window.NL_LOCAL.api({ method: 'GET', path: '/admin/requests', token: localStorage.getItem('nl_token') }); return d.body.requests.length === 1; })()`));
    await cdp.shot('09-standalone-admin.png');

    /* member scoping in the browser DB */
    const scoped = await cdp.eval(`(async () => {
      const reg = await window.NL_LOCAL.api({ method: 'POST', path: '/auth/register', body: { name: 'Other', email: 'other${Date.now()}@example.com', password: 'OtherPass12345', dob: '1990-01-01', confirm18: true, acceptTerms: true } });
      const r = await window.NL_LOCAL.api({ method: 'GET', path: '/requests/mine', token: reg.token });
      return r.body.requests.length;
    })()`);
    check('other members cannot see the request', scoped === 0);

    const serious = cdp.errors.filter((x) => !/favicon|ResizeObserver|net::ERR_|Failed to load resource/i.test(x));
    check('no uncaught JavaScript errors in the standalone edition', serious.length === 0, serious.slice(0, 2).join(' | '));
  } finally {
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch {}
    if (site) { try { process.kill(-site.pid, 'SIGKILL'); } catch {} }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }

  const total = results.length;
  console.log(`\n${total - failures}/${total} standalone checks passed`);
  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs', 'ui-smoke-standalone.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  if (failures) process.exit(1);
}

main().catch((err) => { console.error('\nStandalone smoke run failed:', err.message); process.exit(2); });
