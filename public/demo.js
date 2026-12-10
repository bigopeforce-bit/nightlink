/* NIGHTLINK standalone backend — the browser edition.
   Runs the exact same domain logic as the server (src/core/router.js) on a SQLite
   database compiled to WebAssembly, persisted in IndexedDB. Nothing leaves the device. */

import { createDb } from './core/db.js';
import { makeBrowserCrypto } from './core/crypto.js';
import { createApi } from './core/router.js';
import { seedContent } from './core/seed.js';

const IDB_NAME = 'nightlink-demo';
const IDB_STORE = 'kv';
const VENDOR = new URL('./vendor/', import.meta.url);

function loadSqlJs() {
  if (window.initSqlJs) return Promise.resolve(window.initSqlJs);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('sql-wasm.js', VENDOR).href;
    script.onload = () => (window.initSqlJs ? resolve(window.initSqlJs) : reject(new Error('sql.js missing')));
    script.onerror = () => reject(new Error('Could not load sql.js'));
    document.head.appendChild(script);
  });
}

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  try {
    const db = await idbOpen();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const r = tx.objectStore(IDB_STORE).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  } catch { return null; }
}
async function idbSet(key, value) {
  try {
    const db = await idbOpen();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

async function start() {
  const initSqlJs = await loadSqlJs();
  const SQL = await initSqlJs({ locateFile: (f) => new URL(f, VENDOR).href });
  const saved = await idbGet('db');
  let db;
  if (saved) {
    try { db = createDb(SQL, { existing: new SQL.Database(new Uint8Array(saved)) }); } catch { db = null; }
  }
  if (!db) db = createDb(SQL);

  const crypto = await makeBrowserCrypto();
  seedContent(db, crypto);

  const mediaUrl = (id) => {
    const m = db.get('SELECT mime, data FROM media WHERE id = ?', [id]);
    return m ? `data:${m.mime};base64,${m.data}` : '';
  };
  const api = createApi({ db, crypto, env: 'browser', mediaUrl });

  let queue = Promise.resolve();
  const persist = () => {
    queue = queue.then(() => idbSet('db', db.exportBytes())).catch(() => {});
    return queue;
  };
  persist();
  window.addEventListener('beforeunload', () => { try { persist(); } catch {} });

  window.NL_LOCAL = {
    api: async (req) => {
      const out = await api.handle({ ...req, ip: 'browser' });
      if (String(req.method || 'GET').toUpperCase() !== 'GET') await persist();
      return out;
    },
    reset: async () => {
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(IDB_NAME);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
      location.hash = '#/';
      location.reload();
    },
    exportDb: () => db.exportBytes()
  };
  window.dispatchEvent(new Event('nightlink:local-ready'));
}

export const ready = start().catch((err) => {
  console.error('NIGHTLINK standalone database failed to start', err);
  const box = document.createElement('div');
  box.className = 'notice notice--bad';
  box.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:20px;z-index:999;max-width:520px';
  box.textContent = 'The local preview database could not start in this browser. The server edition is available in the repository.';
  document.body.appendChild(box);
});
