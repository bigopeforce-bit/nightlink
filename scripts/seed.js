#!/usr/bin/env node
// Seeds the server database with sample listings (consent-marked) and default settings.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';
import { createDb } from '../src/core/db.js';
import { makeNodeCrypto } from '../src/core/crypto.js';
import { createApi } from '../src/core/router.js';
import { seedContent } from '../src/core/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'nightlink.sqlite');
fs.mkdirSync(DATA_DIR, { recursive: true });

const SQL = await initSqlJs({ locateFile: (f) => path.join(ROOT, 'node_modules/sql.js/dist', f) });
const existing = fs.existsSync(DB_FILE) ? new SQL.Database(fs.readFileSync(DB_FILE)) : null;
const db = createDb(SQL, { existing });
const crypto = await makeNodeCrypto();
createApi({ db, crypto });
const n = seedContent(db, crypto);
fs.writeFileSync(DB_FILE, Buffer.from(db.exportBytes()));
console.log(n ? `Seeded ${n} sample listings into ${DB_FILE}` : 'Database already contains listings — nothing seeded.');
