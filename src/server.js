import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';
import { createDb } from './core/db.js';
import { makeNodeCrypto } from './core/crypto.js';
import { createApi } from './core/router.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'nightlink.sqlite');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

fs.mkdirSync(DATA_DIR, { recursive: true });

const SQL = await initSqlJs({ locateFile: (f) => path.join(ROOT, 'node_modules/sql.js/dist', f) });
const existing = fs.existsSync(DB_FILE) ? new SQL.Database(fs.readFileSync(DB_FILE)) : null;
const db = createDb(SQL, { existing });
const crypto = await makeNodeCrypto();

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const bytes = db.exportBytes();
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, Buffer.from(bytes));
      fs.renameSync(tmp, DB_FILE);
    } catch (err) {
      console.error('[nightlink] database save failed:', err.message);
    }
  }, 150);
}
const api = createApi({ db, crypto, env: 'server', mediaUrl: (id) => `/media/${id}` });
api.sweepExpired();
persist();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'", 'https://wa.me'],
      upgradeInsecureRequests: null
    }
  },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  hsts: process.env.NODE_ENV === 'production' ? { maxAge: 15552000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

app.use(express.json({ limit: '1.6mb' }));
app.use(cookieParser());

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

app.use('/api', async (req, res) => {
  try {
    if (MUTATING.has(req.method)) {
      // CSRF defence: custom header required, plus same-origin check when an Origin is sent.
      if (req.get('x-nightlink') !== '1') return res.status(403).json({ error: { code: 'csrf', message: 'Missing request header.' } });
      const origin = req.get('origin');
      if (origin) {
        let ok = false;
        try { ok = new URL(origin).host === req.get('host'); } catch { ok = false; }
        if (!ok) return res.status(403).json({ error: { code: 'csrf', message: 'Cross-origin request refused.' } });
      }
    }
    const token = req.cookies?.nl_session || (req.get('authorization') || '').replace(/^Bearer\s+/i, '') || null;
    const result = await api.handle({
      method: req.method,
      path: req.path,
      query: req.query,
      body: req.body,
      token,
      ip: req.ip,
      ua: req.get('user-agent') || ''
    });
    if (result.token) {
      res.cookie('nl_session', result.token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.secure || req.get('x-forwarded-proto') === 'https',
        maxAge: 7 * 864e5,
        path: '/'
      });
    }
    if (result.clearToken) res.clearCookie('nl_session', { path: '/' });
    if (MUTATING.has(req.method)) persist();
    res.set('Cache-Control', 'no-store');
    res.status(result.status).json(result.body);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[nightlink] api error:', err);
    res.status(status).json({ error: { code: err.code || 'server_error', message: status >= 500 ? 'Something went wrong. Please try again.' : err.message, fields: err.fields } });
  }
});

app.get('/media/:id', (req, res, next) => {
  const row = db.get('SELECT mime, data, bytes FROM media WHERE id = ?', [String(req.params.id)]);
  if (!row) return next();
  const buf = Buffer.from(row.data, 'base64');
  res.set({
    'Content-Type': row.mime,
    'Content-Length': String(buf.length),
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(buf);
});

app.use(express.static(path.join(ROOT, 'public'), { maxAge: 0, etag: true, index: 'index.html', setHeaders: (res, file) => {
  res.setHeader('Cache-Control', 'no-cache');
} }));

app.get('/healthz', (req, res) => res.json({ ok: true, service: 'nightlink', time: new Date().toISOString() }));

app.get('*', (req, res) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/media')) return res.status(404).json({ error: { code: 'not_found', message: 'Not found' } });
  res.sendFile(path.join(ROOT, 'public', 'index.html'));
});

process.on('SIGTERM', () => { try { fs.writeFileSync(DB_FILE, Buffer.from(db.exportBytes())); } catch {} process.exit(0); });
process.on('SIGINT', () => { try { fs.writeFileSync(DB_FILE, Buffer.from(db.exportBytes())); } catch {} process.exit(0); });

app.listen(PORT, HOST, () => {
  const admins = db.get("SELECT COUNT(*) AS c FROM users WHERE role='admin'")?.c || 0;
  console.log(`[nightlink] listening on http://${HOST}:${PORT}`);
  console.log(`[nightlink] admins: ${admins}${admins === 0 ? ' — initialise one with: npm run admin' : ''}`);
});
