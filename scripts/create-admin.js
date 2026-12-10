#!/usr/bin/env node
// Creates or resets an administrator directly in the SQLite file.
// Usage:
//   node scripts/create-admin.js you@example.com "Your Name"            (generates a password)
//   ADMIN_PASSWORD='...' node scripts/create-admin.js you@example.com  (uses it)
// Credentials are printed once to this terminal and never stored in source.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';
import { createDb } from '../src/core/db.js';
import { makeNodeCrypto } from '../src/core/crypto.js';
import { createApi } from '../src/core/router.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'nightlink.sqlite');
const email = String(process.argv[2] || '').trim().toLowerCase();
const name = String(process.argv[3] || 'Administrator').trim();
if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
  console.error('Usage: node scripts/create-admin.js <email> ["Name"]');
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });
const SQL = await initSqlJs({ locateFile: (f) => path.join(ROOT, 'node_modules/sql.js/dist', f) });
const existing = fs.existsSync(DB_FILE) ? new SQL.Database(fs.readFileSync(DB_FILE)) : null;
const db = createDb(SQL, { existing });
const crypto = await makeNodeCrypto();
createApi({ db, crypto });

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const generated = Array.from({ length: 20 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
const password = process.env.ADMIN_PASSWORD || `${generated}7!`;
const hash = await crypto.hashPassword(password);
const existingUser = db.get('SELECT * FROM users WHERE email = ?', [email]);
const now = new Date().toISOString();
if (existingUser) {
  db.run('UPDATE users SET role = ?, status = ?, password_hash = ?, name = ? WHERE id = ?', ['admin', 'active', hash, name, existingUser.id]);
  console.log(`Updated existing account ${email} to administrator.`);
} else {
  db.run('INSERT INTO users(id, role, name, email, password_hash, status, tos_accepted_at, created_at) VALUES(?,?,?,?,?,?,?,?)',
    [crypto.randomId(), 'admin', name, email, hash, 'active', now, now]);
  console.log(`Created administrator ${email}.`);
}
db.run('INSERT INTO audit_log(id, actor_id, actor_role, action, entity, meta, created_at) VALUES(?,?,?,?,?,?,?)',
  [crypto.randomId(), null, 'system', 'admin.provisioned_cli', 'user', JSON.stringify({ email }), now]);
fs.writeFileSync(DB_FILE, Buffer.from(db.exportBytes()));
console.log('\n  Email:    ' + email);
console.log('  Password: ' + password + '\n');
console.log('Store this password in a password manager now. It cannot be retrieved later.');
