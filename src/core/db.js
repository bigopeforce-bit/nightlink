// NIGHTLINK core — SQLite wrapper that runs on Node (sql.js WASM) and in the browser.
// All SQL is parameterised. Nothing here touches the filesystem or network.

export function createDb(SQL, opts = {}) {
  const db = opts.existing || new SQL.Database();

  db.run(`PRAGMA foreign_keys = ON;`);

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL DEFAULT 'member',
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      dob TEXT,
      phone TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      tos_accepted_at TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip TEXT,
      ua TEXT
    );
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      age INTEGER NOT NULL,
      category TEXT NOT NULL,
      location TEXT NOT NULL,
      area TEXT,
      headline TEXT,
      bio TEXT,
      interests TEXT,
      preferences TEXT,
      availability TEXT NOT NULL DEFAULT 'unavailable',
      available_until TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      media_id TEXT,
      is_featured INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      consent_confirmed INTEGER NOT NULL DEFAULT 0,
      consent_note TEXT,
      consent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      data TEXT NOT NULL,
      alt TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      ref TEXT NOT NULL UNIQUE,
      member_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      arrangement TEXT NOT NULL,
      preferred_date TEXT,
      preferred_time TEXT,
      note TEXT,
      contact_phone TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      admin_note TEXT,
      whatsapp_opened_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS favorites (
      member_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (member_id, profile_id)
    );
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      details TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id TEXT,
      meta TEXT,
      ip TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_profiles_status ON profiles(status, availability);
    CREATE INDEX IF NOT EXISTS idx_profiles_loc ON profiles(location);
    CREATE INDEX IF NOT EXISTS idx_requests_member ON requests(member_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_log ON audit_log(created_at);
  `);
  db.run(`PRAGMA foreign_keys = ON;`);

  const all = (sql, params = []) => {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      const out = [];
      while (stmt.step()) out.push(stmt.getAsObject());
      return out;
    } finally { stmt.free(); }
  };
  const get = (sql, params = []) => all(sql, params)[0] || null;
  const run = (sql, params = []) => {
    db.run(sql, params);
    const r = get('SELECT changes() AS c, last_insert_rowid() AS id');
    return { changes: r?.c || 0, lastId: r?.id || 0 };
  };
  const tx = (fn) => {
    db.run('BEGIN');
    try { const out = fn(); db.run('COMMIT'); return out; }
    catch (err) { try { db.run('ROLLBACK'); } catch {} throw err; }
  };
  const exportBytes = () => db.export();

  return { raw: db, all, get, run, tx, exportBytes };
}

export const DEFAULT_SETTINGS = {
  site_name: 'NIGHTLINK',
  tagline: 'Meet. Connect. Make Tonight Count.',
  whatsapp_number: '2348000000000',
  contact_email: 'concierge@nightlink.example',
  support_hours: 'Every day, 10:00 – 22:00 (WAT)',
  announcement: '',
  maintenance_mode: '0',
  min_age: '18',
  safety_intro:
    'NIGHTLINK is introductions only. Every listing is published with the explicit written consent of the person represented, every request is reviewed by our concierge, and nothing moves forward until everyone involved has confirmed.',
  terms_text:
    'Members must be 18 or older. Members agree to behave respectfully, to never pressure, coerce or exploit anyone, and to keep every introduction private. NIGHTLINK may decline or cancel any request, suspend or close any account, and remove any listing at its discretion. Nothing on this platform is an offer of sexual services; arrangements are social introductions between consenting adults.',
  privacy_text:
    'We store only the details needed to run the introduction service: your name, email, age confirmation, request details and favourites. Your requests are visible only to you and to the administrator — never to other members. We never publish phone numbers, exact addresses or live locations. You can delete your account and all of its requests at any time from your account page.'
};

export function seedSettings(db) {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    db.run('INSERT OR IGNORE INTO settings(key, value) VALUES(?,?)', [k, v]);
  }
}

export const CATEGORIES = [
  'Short Time',
  'One Night Stand',
  'Overnight',
  'Casual Dating',
  'Serious Relationship',
  'Friendship'
];

export const AVAILABILITY = [
  'Available Today',
  'Available Tonight',
  'Available This Weekend',
  'Temporarily Unavailable',
  'Unavailable'
];

export const LOCATIONS = [
  'Lagos',
  'Lekki',
  'Victoria Island',
  'Ikoyi',
  'Ikeja',
  'Ajah',
  'Surulere',
  'Yaba',
  'Abuja',
  'Port Harcourt'
];

export const REQUEST_STATUSES = [
  'pending', 'under_review', 'awaiting_consent', 'approved', 'declined', 'completed', 'cancelled'
];

export const STATUS_LABELS = {
  pending: 'Pending',
  under_review: 'Under Review',
  awaiting_consent: 'Awaiting Consent',
  approved: 'Approved',
  declined: 'Declined',
  completed: 'Completed',
  cancelled: 'Cancelled'
};
