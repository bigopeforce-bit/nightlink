// NIGHTLINK core API — environment agnostic.
// Express (server.js) and the browser demo both call api.handle({method, path, body, token, ip}).
// Every authorisation check lives here, server-side of the UI.

import { CATEGORIES, AVAILABILITY, LOCATIONS, REQUEST_STATUSES, STATUS_LABELS, seedSettings } from './db.js';

const PUBLIC_SETTING_KEYS = ['site_name', 'tagline', 'whatsapp_number', 'contact_email', 'support_hours', 'announcement', 'min_age', 'safety_intro', 'terms_text', 'privacy_text'];
const ADMIN_SETTING_KEYS = ['site_name', 'tagline', 'whatsapp_number', 'contact_email', 'support_hours', 'announcement', 'maintenance_mode', 'min_age', 'safety_intro', 'terms_text', 'privacy_text'];
const SESSION_DAYS = 7;
const MAX_IMAGE_BYTES = 900 * 1024;
const ALLOWED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'];

const TRANSITIONS = {
  pending: ['under_review', 'awaiting_consent', 'declined', 'cancelled'],
  under_review: ['awaiting_consent', 'approved', 'declined', 'cancelled'],
  awaiting_consent: ['approved', 'declined', 'cancelled'],
  approved: ['completed', 'cancelled'],
  declined: [],
  completed: [],
  cancelled: []
};

class HttpError extends Error {
  constructor(status, code, message, fields) { super(message); this.status = status; this.code = code; this.fields = fields; }
}
const fail = (status, code, message, fields) => { throw new HttpError(status, code, message, fields); };

const nowIso = () => new Date().toISOString();
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'profile';
const sha = (value) => String(value || '').trim().toLowerCase();
const int = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d);

function str(v, { min = 0, max = 500, field = 'field', required = true, trim = true } = {}) {
  let s = v === undefined || v === null ? '' : String(v);
  if (trim) s = s.trim();
  if (!s && !required) return '';
  if (!s && required) fail(422, 'validation', `${field} is required`, { [field]: 'required' });
  if (s.length < min) fail(422, 'validation', `${field} must be at least ${min} characters`, { [field]: 'too_short' });
  if (s.length > max) fail(422, 'validation', `${field} must be at most ${max} characters`, { [field]: 'too_long' });
  return s;
}

function email(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s) || s.length > 190) fail(422, 'validation', 'Enter a valid email address', { email: 'invalid' });
  return s;
}

function password(v) {
  const s = String(v || '');
  if (s.length < 10) fail(422, 'validation', 'Password must be at least 10 characters', { password: 'too_short' });
  if (s.length > 200) fail(422, 'validation', 'Password is too long', { password: 'too_long' });
  if (!/[A-Za-z]/.test(s) || !/[0-9]/.test(s)) fail(422, 'validation', 'Use at least one letter and one number', { password: 'weak' });
  return s;
}

function phone(v) {
  const s = String(v || '').replace(/[\s().-]/g, '');
  if (!/^\+?\d{7,15}$/.test(s)) fail(422, 'validation', 'Enter a valid phone number', { contactPhone: 'invalid' });
  return s;
}

function ageFromDob(dob) {
  const d = new Date(String(dob || ''));
  if (Number.isNaN(d.getTime())) return null;
  const t = new Date();
  let a = t.getFullYear() - d.getFullYear();
  const m = t.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && t.getDate() < d.getDate())) a--;
  return a;
}

function availabilityUntil(kind, from = new Date()) {
  const d = new Date(from);
  if (kind === 'Available Today') { d.setHours(23, 59, 59, 0); return d.toISOString(); }
  if (kind === 'Available Tonight') { d.setDate(d.getDate() + 1); d.setHours(4, 0, 0, 0); return d.toISOString(); }
  if (kind === 'Available This Weekend') {
    const day = d.getDay();
    const add = day === 0 ? 1 : (7 - day);
    d.setDate(d.getDate() + (day === 6 || day === 0 ? 1 : add));
    d.setHours(23, 59, 59, 0);
    return d.toISOString();
  }
  return null;
}

export function createApi({ db, crypto, mediaUrl = (id) => `/media/${id}`, env = 'server' }) {
  seedSettings(db);
  const limits = new Map();

  const settingsAll = () => Object.fromEntries(db.all('SELECT key, value FROM settings').map((r) => [r.key, r.value]));
  const setting = (k) => settingsAll()[k];
  const publicSettings = () => {
    const s = settingsAll();
    return Object.fromEntries(PUBLIC_SETTING_KEYS.map((k) => [k, s[k] ?? '']));
  };

  const audit = (actor, action, entity, entityId, meta, ip) => {
    db.run('INSERT INTO audit_log(id, actor_id, actor_role, action, entity, entity_id, meta, ip, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [crypto.randomId(), actor?.id || null, actor?.role || null, action, entity || null, entityId || null, meta ? JSON.stringify(meta) : null, ip || null, nowIso()]);
  };

  const rate = (key, max, windowMs) => {
    const t = Date.now();
    const rec = limits.get(key);
    if (!rec || t - rec.start > windowMs) { limits.set(key, { start: t, count: 1 }); return; }
    rec.count += 1;
    if (rec.count > max) fail(429, 'rate_limited', 'Too many attempts. Please wait a little and try again.');
  };

  const sweepExpired = () => {
    const t = nowIso();
    const due = db.all("SELECT id, slug FROM profiles WHERE status = 'published' AND available_until IS NOT NULL AND available_until < ?", [t]);
    if (!due.length) return;
    db.tx(() => {
      for (const p of due) {
        db.run("UPDATE profiles SET status='expired', availability='Unavailable', updated_at=? WHERE id=?", [t, p.id]);
        audit(null, 'profile.expired', 'profile', p.id, { reason: 'availability_window_ended' }, null);
      }
    });
  };

  const uid = () => crypto.randomId();
  const future = (days) => new Date(Date.now() + days * 864e5).toISOString();

  const profileRow = (id) => db.get('SELECT * FROM profiles WHERE id = ?', [id]);
  const profileBySlug = (slug) => db.get('SELECT * FROM profiles WHERE slug = ?', [slug]);

  const mediaFor = (id) => {
    if (!id) return null;
    const m = db.get('SELECT id, mime FROM media WHERE id = ?', [id]);
    return m ? mediaUrl(m.id) : null;
  };

  const publicProfile = (p, viewer) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    age: p.age,
    category: p.category,
    location: p.location,
    area: p.area || '',
    headline: p.headline || '',
    bio: p.bio || '',
    interests: (p.interests || '').split(',').map((s) => s.trim()).filter(Boolean),
    preferences: p.preferences || '',
    availability: p.availability,
    availableUntil: p.available_until,
    featured: !!p.is_featured,
    views: p.views,
    mediaUrl: mediaFor(p.media_id),
    status: p.status,
    isFavorite: viewer ? !!db.get('SELECT 1 AS x FROM favorites WHERE member_id = ? AND profile_id = ?', [viewer.id, p.id]) : false
  });

  const adminProfile = (p) => ({ ...publicProfile(p, null), preferences: p.preferences || '', consentConfirmed: !!p.consent_confirmed, consentNote: p.consent_note || '', consentAt: p.consent_at, createdAt: p.created_at, updatedAt: p.updated_at, mediaId: p.media_id });
  const requestView = (r, { withProfile = true } = {}) => {
    const p = withProfile ? profileRow(r.profile_id) : null;
    return {
      id: r.id, ref: r.ref, arrangement: r.arrangement, preferredDate: r.preferred_date, preferredTime: r.preferred_time,
      note: r.note || '', contactPhone: r.contact_phone || '', status: r.status, statusLabel: STATUS_LABELS[r.status] || r.status,
      adminNote: r.admin_note || '', whatsappOpenedAt: r.whatsapp_opened_at, createdAt: r.created_at, updatedAt: r.updated_at,
      profile: p ? { id: p.id, slug: p.slug, name: p.name, age: p.age, mediaUrl: mediaFor(p.media_id), location: p.location } : null
    };
  };

  const memberView = (u) => ({
    id: u.id, name: u.name, email: u.email, role: u.role, status: u.status,
    createdAt: u.created_at, lastLoginAt: u.last_login_at,
    requestCount: db.get('SELECT COUNT(*) AS c FROM requests WHERE member_id = ?', [u.id]).c,
    favoriteCount: db.get('SELECT COUNT(*) AS c FROM favorites WHERE member_id = ?', [u.id]).c
  });

  const whatsappMessage = (p, r, member) => {
    const lines = [
      `Hello NIGHTLINK concierge,`,
      ``,
      `I would like to request a private introduction.`,
      ``,
      `Reference: ${r.ref}`,
      `Profile: ${p.name}, ${p.age} — ${p.location}`,
      `Category: ${p.category}`,
      `Arrangement: ${r.arrangement}`,
      r.preferred_date ? `Preferred date: ${r.preferred_date}${r.preferred_time ? ' at ' + r.preferred_time : ''}` : null,
      `Member: ${member.name}`,
      ``,
      r.note ? `Note: ${r.note}` : null,
      r.note ? `` : null,
      `Please confirm availability and consent before anything moves forward.`
    ];
    return lines.filter((l) => l !== null).join('\n');
  };

  async function handle(req) {
    const method = String(req.method || 'GET').toUpperCase();
    const path = '/' + String(req.path || '/').replace(/^\/+/, '').replace(/\/+$/, '');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const ip = req.ip || 'unknown';
    const token = req.token || null;

    sweepExpired();

    let session = null;
    if (token) {
      const hash = await crypto.sha256(token);
      const row = db.get('SELECT * FROM sessions WHERE token_hash = ?', [hash]);
      if (row && row.expires_at > nowIso()) {
        const user = db.get('SELECT * FROM users WHERE id = ?', [row.user_id]);
        if (user && user.status === 'active') session = { ...row, user };
      } else if (row) {
        db.run('DELETE FROM sessions WHERE token_hash = ?', [hash]);
      }
    }
    const me = session?.user || null;
    const needAuth = () => { if (!me) fail(401, 'auth_required', 'Please sign in to continue.'); return me; };
    const needAdmin = () => { if (!me) fail(401, 'auth_required', 'Please sign in to continue.'); if (me.role !== 'admin') fail(403, 'forbidden', 'Administrator access only.'); return me; };
    const s = settingsAll();
    const maintenance = s.maintenance_mode === '1';

    if (maintenance && !path.startsWith('/admin') && !path.startsWith('/auth') && !path.startsWith('/meta') && me?.role !== 'admin') {
      fail(503, 'maintenance', 'NIGHTLINK is briefly under maintenance. Please check back shortly.');
    }

    // ---------- meta & health ----------
    if (method === 'GET' && path === '/health') return { status: 200, body: { ok: true, service: 'nightlink', time: nowIso() } };

    if (method === 'GET' && path === '/meta') {
      const published = db.get("SELECT COUNT(*) AS c FROM profiles WHERE status='published'")?.c || 0;
      return {
        status: 200,
        body: {
          settings: publicSettings(),
          categories: CATEGORIES,
          locations: [...new Set([...LOCATIONS, ...db.all("SELECT DISTINCT location FROM profiles WHERE location <> ''").map((r) => r.location)])],
          availability: AVAILABILITY,
          statuses: STATUS_LABELS,
          counts: { profiles: published },
          adminInitialized: (db.get("SELECT COUNT(*) AS c FROM users WHERE role='admin'")?.c || 0) > 0,
          demoMode: env === 'browser'
        }
      };
    }

    // ---------- auth ----------
    if (method === 'POST' && path === '/auth/register') {
      rate(`reg:${ip}`, 8, 3600e3);
      const name = str(body.name, { min: 2, max: 60, field: 'name' });
      const mail = email(body.email);
      const pass = password(body.password);
      const dob = String(body.dob || '');
      const age = ageFromDob(dob);
      if (age === null) fail(422, 'validation', 'Enter your date of birth', { dob: 'invalid' });
      if (age < 18) fail(403, 'age', 'You must be at least 18 to join NIGHTLINK.', { dob: 'underage' });
      if (age > 120) fail(422, 'validation', 'Enter a valid date of birth', { dob: 'invalid' });
      if (body.confirm18 !== true) fail(422, 'validation', 'You must confirm that you are 18 or older.', { confirm18: 'required' });
      if (body.acceptTerms !== true) fail(422, 'validation', 'Please accept the terms and privacy notice.', { acceptTerms: 'required' });
      if (db.get('SELECT 1 AS x FROM users WHERE email = ?', [mail])) fail(409, 'email_taken', 'An account with that email already exists.', { email: 'taken' });
      const hash = await crypto.hashPassword(pass);
      const id = uid();
      db.run('INSERT INTO users(id, role, name, email, password_hash, dob, status, tos_accepted_at, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [id, 'member', name, mail, hash, dob, 'active', nowIso(), nowIso()]);
      const newToken = await createSession(id, ip, req.ua);
      audit({ id, role: 'member' }, 'account.registered', 'user', id, null, ip);
      return { status: 201, token: newToken, body: { user: { id, name, email: mail, role: 'member' }, message: 'Welcome to NIGHTLINK.' } };
    }

    if (method === 'POST' && path === '/auth/login') {
      rate(`login:${ip}`, 15, 900e3);
      const mail = email(body.email);
      rate(`login:${sha(mail)}`, 8, 900e3);
      const user = db.get('SELECT * FROM users WHERE email = ?', [mail]);
      const ok = user ? await crypto.verifyPassword(String(body.password || ''), user.password_hash) : false;
      if (!user || !ok) fail(401, 'bad_credentials', 'Email or password is incorrect.');
      if (user.status === 'suspended') fail(403, 'suspended', 'This account is suspended. Contact the concierge.');
      if (user.status !== 'active') fail(403, 'inactive', 'This account is not active.');
      db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [nowIso(), user.id]);
      const newToken = await createSession(user.id, ip, req.ua);
      audit({ id: user.id, role: user.role }, 'account.login', 'user', user.id, null, ip);
      return { status: 200, token: newToken, body: { user: { id: user.id, name: user.name, email: user.email, role: user.role } } };
    }

    if (method === 'POST' && path === '/auth/logout') {
      if (token) {
        const hash = await crypto.sha256(token);
        db.run('DELETE FROM sessions WHERE token_hash = ?', [hash]);
      }
      return { status: 200, clearToken: true, body: { ok: true } };
    }

    if (method === 'POST' && path === '/auth/bootstrap') {
      // First-run only: creates the very first administrator. Refused once an admin exists.
      const admins = db.get("SELECT COUNT(*) AS c FROM users WHERE role='admin'")?.c || 0;
      if (admins > 0) fail(409, 'already_initialized', 'An administrator already exists.');
      rate(`boot:${ip}`, 5, 3600e3);
      const name = str(body.name, { min: 2, max: 60, field: 'name' });
      const mail = email(body.email);
      const pass = password(body.password);
      if (db.get('SELECT 1 AS x FROM users WHERE email = ?', [mail])) fail(409, 'email_taken', 'That email is already registered.');
      const hash = await crypto.hashPassword(pass);
      const id = uid();
      db.run('INSERT INTO users(id, role, name, email, password_hash, status, tos_accepted_at, created_at) VALUES(?,?,?,?,?,?,?,?)',
        [id, 'admin', name, mail, hash, 'active', nowIso(), nowIso()]);
      const newToken = await createSession(id, ip, req.ua);
      audit({ id, role: 'admin' }, 'admin.bootstrap', 'user', id, null, ip);
      return { status: 201, token: newToken, body: { user: { id, name, email: mail, role: 'admin' } } };
    }

    if (method === 'GET' && path === '/me') {
      const user = needAuth();
      const counts = {
        requests: db.get('SELECT COUNT(*) AS c FROM requests WHERE member_id = ?', [user.id]).c,
        favorites: db.get('SELECT COUNT(*) AS c FROM favorites WHERE member_id = ?', [user.id]).c,
        openRequests: db.get("SELECT COUNT(*) AS c FROM requests WHERE member_id = ? AND status IN ('pending','under_review','awaiting_consent','approved')", [user.id]).c
      };
      return { status: 200, body: { user: { id: user.id, name: user.name, email: user.email, role: user.role, dob: user.dob, phone: user.phone || '', createdAt: user.created_at, status: user.status }, counts } };
    }

    if (method === 'PATCH' && path === '/me') {
      const user = needAuth();
      const name = body.name !== undefined ? str(body.name, { min: 2, max: 60, field: 'name' }) : user.name;
      const ph = body.phone !== undefined ? (body.phone ? phone(body.phone) : '') : user.phone;
      let mail = user.email;
      if (body.email !== undefined && sha(body.email) !== user.email) {
        mail = email(body.email);
        if (db.get('SELECT 1 AS x FROM users WHERE email = ? AND id <> ?', [mail, user.id])) fail(409, 'email_taken', 'That email is already in use.', { email: 'taken' });
      }
      db.run('UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?', [name, mail, ph, user.id]);
      audit(user, 'account.updated', 'user', user.id, null, ip);
      return { status: 200, body: { user: { id: user.id, name, email: mail, phone: ph, role: user.role } } };
    }

    if (method === 'POST' && path === '/me/password') {
      const user = needAuth();
      rate(`pw:${user.id}`, 6, 3600e3);
      const ok = await crypto.verifyPassword(String(body.currentPassword || ''), user.password_hash);
      if (!ok) fail(401, 'bad_password', 'Your current password is incorrect.', { currentPassword: 'wrong' });
      const pass = password(body.newPassword);
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', [await crypto.hashPassword(pass), user.id]);
      db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', [user.id, session.token_hash]);
      audit(user, 'account.password_changed', 'user', user.id, null, ip);
      return { status: 200, body: { ok: true } };
    }

    if (method === 'DELETE' && path === '/me') {
      const user = needAuth();
      if (String(body.confirm || '') !== 'DELETE') fail(422, 'validation', 'Type DELETE to confirm account deletion.', { confirm: 'required' });
      if (user.role === 'admin') fail(403, 'forbidden', 'Administrator accounts are removed from the server, not from the site.');
      db.run('DELETE FROM users WHERE id = ?', [user.id]);
      audit({ id: null, role: 'member' }, 'account.deleted', 'user', user.id, null, ip);
      return { status: 200, clearToken: true, body: { ok: true } };
    }

    // ---------- public profiles ----------
    if (method === 'GET' && path === '/profiles') {
      const q = req.query || {};
      const where = ["status = 'published'"];
      const params = [];
      if (q.q) { where.push('(name LIKE ? OR headline LIKE ? OR bio LIKE ? OR location LIKE ? OR category LIKE ?)'); const like = `%${String(q.q).slice(0, 60)}%`; params.push(like, like, like, like, like); }
      if (q.location) { where.push('location = ?'); params.push(String(q.location)); }
      if (q.category && CATEGORIES.includes(String(q.category))) { where.push('category = ?'); params.push(String(q.category)); }
      if (q.availability && AVAILABILITY.includes(String(q.availability))) { where.push('availability = ?'); params.push(String(q.availability)); }
      else where.push("availability NOT IN ('Unavailable')");
      const sort = q.sort === 'name' ? 'name ASC' : q.sort === 'views' ? 'views DESC' : 'is_featured DESC, created_at DESC';
      const perPage = Math.min(24, Math.max(4, int(q.perPage, 9)));
      const page = Math.max(1, int(q.page, 1));
      const total = db.get(`SELECT COUNT(*) AS c FROM profiles WHERE ${where.join(' AND ')}`, params)?.c || 0;
      const rows = db.all(`SELECT * FROM profiles WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT ? OFFSET ?`, [...params, perPage, (page - 1) * perPage]);
      const roots = db.all("SELECT DISTINCT location FROM profiles WHERE status='published'");
      return {
        status: 200,
        body: {
          profiles: rows.map((p) => publicProfile(p, me)),
          page, perPage, total, pages: Math.max(1, Math.ceil(total / perPage)),
          locations: [...new Set([...LOCATIONS, ...roots.map((r) => r.location)])],
          categories: CATEGORIES
        }
      };
    }

    if (method === 'GET' && path === '/profiles/featured') {
      const rows = db.all("SELECT * FROM profiles WHERE status='published' AND availability <> 'Unavailable' ORDER BY is_featured DESC, views DESC, created_at DESC LIMIT 6");
      return { status: 200, body: { profiles: rows.map((p) => publicProfile(p, me)) } };
    }

    let m = path.match(/^\/profiles\/([a-z0-9-]{1,80})$/);
    if (method === 'GET' && m) {
      const p = profileBySlug(m[1]);
      if (!p || p.status !== 'published') fail(404, 'not_found', 'That profile is not listed.');
      db.run('UPDATE profiles SET views = views + 1 WHERE id = ?', [p.id]);
      const similar = db.all("SELECT * FROM profiles WHERE status='published' AND category = ? AND id <> ? AND availability <> 'Unavailable' ORDER BY created_at DESC LIMIT 3", [p.category, p.id]);
      return { status: 200, body: { profile: publicProfile({ ...p, views: p.views + 1 }, me), similar: similar.map((x) => publicProfile(x, me)) } };
    }

    // ---------- favorites ----------
    if (path === '/favorites' && method === 'GET') {
      const user = needAuth();
      const rows = db.all('SELECT p.* FROM favorites f JOIN profiles p ON p.id = f.profile_id WHERE f.member_id = ? ORDER BY f.created_at DESC', [user.id]);
      return { status: 200, body: { profiles: rows.map((p) => publicProfile(p, user)) } };
    }
    let fm = path.match(/^\/favorites\/([\w-]{1,40})$/);
    if (fm && (method === 'POST' || method === 'DELETE')) {
      const user = needAuth();
      const p = profileRow(fm[1]);
      if (!p) fail(404, 'not_found', 'Profile not found.');
      if (method === 'POST') {
        db.run('INSERT OR IGNORE INTO favorites(member_id, profile_id, created_at) VALUES(?,?,?)', [user.id, p.id, nowIso()]);
        return { status: 201, body: { favorited: true } };
      }
      db.run('DELETE FROM favorites WHERE member_id = ? AND profile_id = ?', [user.id, p.id]);
      return { status: 200, body: { favorited: false } };
    }

    // ---------- requests ----------
    if (path === '/requests' && method === 'POST') {
      const user = needAuth();
      rate(`req:${user.id}`, 12, 3600e3);
      const p = profileRow(String(body.profileId || ''));
      if (!p || p.status !== 'published') fail(404, 'not_found', 'That profile is not available for requests.');
      if (!String(p.availability).startsWith('Available')) fail(409, 'unavailable', 'That profile is not accepting requests right now.');
      if (p.available_until && p.available_until < nowIso()) fail(409, 'expired', 'That listing has just expired.');
      const arrangement = str(body.arrangement, { min: 3, max: 160, field: 'arrangement' });
      const note = str(body.note, { min: 0, max: 800, field: 'note', required: false });
      const preferredDate = body.preferredDate ? String(body.preferredDate) : null;
      if (preferredDate && !/^\d{4}-\d{2}-\d{2}$/.test(preferredDate)) fail(422, 'validation', 'Choose a valid date.', { preferredDate: 'invalid' });
      if (preferredDate && preferredDate < new Date().toISOString().slice(0, 10)) fail(422, 'validation', 'Choose today or a future date.', { preferredDate: 'past' });
      const preferredTime = body.preferredTime ? str(body.preferredTime, { max: 20, field: 'preferredTime' }) : null;
      const contact = phone(body.contactPhone);
      const open = db.get("SELECT 1 AS x FROM requests WHERE member_id = ? AND profile_id = ? AND status IN ('pending','under_review','awaiting_consent','approved')", [user.id, p.id]);
      if (open) fail(409, 'duplicate', 'You already have an open request for this profile.');
      const id = uid();
      const ref = 'NL-' + crypto.randomToken(3).toUpperCase();
      const t = nowIso();
      db.run('INSERT INTO requests(id, ref, member_id, profile_id, arrangement, preferred_date, preferred_time, note, contact_phone, status, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, ref, user.id, p.id, arrangement, preferredDate, preferredTime, note || null, contact, 'pending', t, t]);
      audit(user, 'request.created', 'request', id, { profile: p.id, ref }, ip);
      return { status: 201, body: { request: requestView(db.get('SELECT * FROM requests WHERE id = ?', [id])) } };
    }

    if (path === '/requests/mine' && method === 'GET') {
      const user = needAuth();
      const rows = db.all('SELECT * FROM requests WHERE member_id = ? ORDER BY created_at DESC', [user.id]);
      return { status: 200, body: { requests: rows.map((r) => requestView(r)) } };
    }

    let rm = path.match(/^\/requests\/([\w-]{1,40})(?:\/(cancel))?$/);
    if (rm && method === 'POST' && rm[2] === 'cancel') {
      const user = needAuth();
      const r = db.get('SELECT * FROM requests WHERE id = ?', [rm[1]]);
      if (!r) fail(404, 'not_found', 'Request not found.');
      if (r.member_id !== user.id && user.role !== 'admin') fail(403, 'forbidden', 'Not your request.');
      if (['completed', 'cancelled', 'declined'].includes(r.status)) fail(409, 'terminal', 'This request is already closed.');
      db.run("UPDATE requests SET status='cancelled', updated_at=? WHERE id=?", [nowIso(), r.id]);
      audit(user, 'request.cancelled_by_member', 'request', r.id, null, ip);
      return { status: 200, body: { request: requestView(db.get('SELECT * FROM requests WHERE id = ?', [r.id])) } };
    }

    let wm = path.match(/^\/requests\/([\w-]{1,40})\/whatsapp$/);
    if (wm && (method === 'GET' || method === 'POST')) {
      const user = needAuth();
      const r = db.get('SELECT * FROM requests WHERE id = ?', [wm[1]]);
      if (!r) fail(404, 'not_found', 'Request not found.');
      if (r.member_id !== user.id) fail(403, 'forbidden', 'Not your request.');
      const p = profileRow(r.profile_id);
      const number = String(setting('whatsapp_number') || '').replace(/[^\d]/g, '');
      if (!number) fail(409, 'no_whatsapp', 'The official WhatsApp contact has not been configured yet.');
      const message = whatsappMessage(p, r, user);
      db.run('UPDATE requests SET whatsapp_opened_at = COALESCE(whatsapp_opened_at, ?) WHERE id = ?', [nowIso(), r.id]);
      return { status: 200, body: { url: `https://wa.me/${number}?text=${encodeURIComponent(message)}`, message, delivered: false, note: 'Opening WhatsApp does not confirm delivery. Your request is saved here and reviewed by the concierge.' } };
    }

    // ---------- reports ----------
    if (path === '/reports' && method === 'POST') {
      const user = needAuth();
      rate(`report:${user.id}`, 8, 86400e3);
      const p = profileRow(String(body.profileId || ''));
      if (!p) fail(404, 'not_found', 'Profile not found.');
      const reason = str(body.reason, { min: 3, max: 80, field: 'reason' });
      const details = str(body.details, { min: 0, max: 800, field: 'details', required: false });
      const id = uid();
      db.run('INSERT INTO reports(id, member_id, profile_id, reason, details, status, created_at) VALUES(?,?,?,?,?,?,?)', [id, user.id, p.id, reason, details || null, 'open', nowIso()]);
      audit(user, 'report.created', 'report', id, { profile: p.id }, ip);
      return { status: 201, body: { ok: true, message: 'Thank you. Our concierge will review this report.' } };
    }

    // ================= ADMIN =================
    if (path.startsWith('/admin')) {
      const admin = needAdmin();

      if (path === '/admin/stats' && method === 'GET') {
        const c = (sql, params = []) => db.get(sql, params)?.c || 0;
        const byStatus = Object.fromEntries(REQUEST_STATUSES.map((k) => [k, c('SELECT COUNT(*) AS c FROM requests WHERE status = ?', [k])]));
        const days = [];
        for (let i = 13; i >= 0; i--) {
          const d = new Date(); d.setDate(d.getDate() - i);
          const key = d.toISOString().slice(0, 10);
          days.push({ date: key, requests: c('SELECT COUNT(*) AS c FROM requests WHERE substr(created_at,1,10) = ?', [key]), members: c('SELECT COUNT(*) AS c FROM users WHERE role = \'member\' AND substr(created_at,1,10) = ?', [key]) });
        }
        return {
          status: 200,
          body: {
            totals: {
              profiles: c('SELECT COUNT(*) AS c FROM profiles'),
              published: c("SELECT COUNT(*) AS c FROM profiles WHERE status='published'"),
              drafts: c("SELECT COUNT(*) AS c FROM profiles WHERE status='draft'"),
              expired: c("SELECT COUNT(*) AS c FROM profiles WHERE status='expired'"),
              members: c("SELECT COUNT(*) AS c FROM users WHERE role='member'"),
              suspended: c("SELECT COUNT(*) AS c FROM users WHERE status='suspended'"),
              requests: c('SELECT COUNT(*) AS c FROM requests'),
              openRequests: c("SELECT COUNT(*) AS c FROM requests WHERE status IN ('pending','under_review','awaiting_consent')"),
              reports: c("SELECT COUNT(*) AS c FROM reports WHERE status='open'"),
              views: c('SELECT COALESCE(SUM(views),0) AS c FROM profiles')
            },
            byStatus, days,
            recent: db.all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 12').map((l) => ({ ...l, meta: l.meta ? JSON.parse(l.meta) : null }))
          }
        };
      }

      if (path === '/admin/profiles' && method === 'GET') {
        const q = req.query || {};
        const where = ['1=1']; const params = [];
        if (q.status) { where.push('status = ?'); params.push(String(q.status)); }
        if (q.q) { where.push('(name LIKE ? OR location LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
        const rows = db.all(`SELECT * FROM profiles WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`, params);
        return { status: 200, body: { profiles: rows.map(adminProfile) } };
      }

      if (path === '/admin/profiles' && method === 'POST') {
        const data = validateProfile(body);
        const id = uid();
        let slug = slugify(data.name);
        if (db.get('SELECT 1 AS x FROM profiles WHERE slug = ?', [slug])) slug = `${slug}-${crypto.randomToken(2)}`;
        db.run(`INSERT INTO profiles(id, slug, name, age, category, location, area, headline, bio, interests, preferences, availability, available_until, status, media_id, is_featured, consent_confirmed, consent_note, consent_at, created_at, updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [id, slug, data.name, data.age, data.category, data.location, data.area, data.headline, data.bio, data.interests, data.preferences, data.availability,
            data.availableUntil, data.status, data.mediaId, data.isFeatured ? 1 : 0, data.consentConfirmed ? 1 : 0, data.consentNote, data.consentConfirmed ? nowIso() : null, nowIso(), nowIso()]);
        audit(admin, 'profile.created', 'profile', id, { name: data.name, status: data.status }, ip);
        return { status: 201, body: { profile: adminProfile(profileRow(id)) } };
      }

      let pm = path.match(/^\/admin\/profiles\/([\w-]{1,40})$/);
      if (pm && method === 'PATCH') {
        const p = profileRow(pm[1]);
        if (!p) fail(404, 'not_found', 'Profile not found.');
        const data = validateProfile({ ...adminProfile(p), ...body }, p);
        db.run(`UPDATE profiles SET name=?, age=?, category=?, location=?, area=?, headline=?, bio=?, interests=?, preferences=?, availability=?, available_until=?, status=?, media_id=?, is_featured=?, consent_confirmed=?, consent_note=?, consent_at=?, updated_at=? WHERE id=?`,
          [data.name, data.age, data.category, data.location, data.area, data.headline, data.bio, data.interests, data.preferences, data.availability, data.availableUntil, data.status, data.mediaId, data.isFeatured ? 1 : 0, data.consentConfirmed ? 1 : 0, data.consentNote, data.consentConfirmed ? (p.consent_at || nowIso()) : null, nowIso(), p.id]);
        audit(admin, 'profile.updated', 'profile', p.id, { status: data.status }, ip);
        return { status: 200, body: { profile: adminProfile(profileRow(p.id)) } };
      }
      if (pm && method === 'DELETE') {
        const p = profileRow(pm[1]);
        if (!p) fail(404, 'not_found', 'Profile not found.');
        if (p.media_id) db.run('DELETE FROM media WHERE id = ?', [p.media_id]);
        db.run('DELETE FROM profiles WHERE id = ?', [p.id]);
        audit(admin, 'profile.deleted', 'profile', p.id, { name: p.name }, ip);
        return { status: 200, body: { ok: true } };
      }

      let am = path.match(/^\/admin\/profiles\/([\w-]{1,40})\/(publish|deactivate|renew|duplicate)$/);
      if (am && method === 'POST') {
        const p = profileRow(am[1]);
        if (!p) fail(404, 'not_found', 'Profile not found.');
        const action = am[2];
        if (action === 'publish') {
          if (!p.consent_confirmed) fail(409, 'consent_required', 'Record written consent from the person represented before publishing.');
          db.run("UPDATE profiles SET status='published', updated_at=?, available_until=COALESCE(available_until, ?) WHERE id=?", [nowIso(), availabilityUntil(p.availability), p.id]);
        } else if (action === 'deactivate') {
          db.run("UPDATE profiles SET status='deactivated', updated_at=? WHERE id=?", [nowIso(), p.id]);
        } else if (action === 'renew') {
          const until = body.availableUntil || availabilityUntil(body.availability || p.availability);
          db.run("UPDATE profiles SET status='published', updated_at=?, available_until=?, availability=? WHERE id=?", [nowIso(), until, body.availability || p.availability, p.id]);
        } else if (action === 'duplicate') {
          const id = uid();
          let slug = slugify(p.name) + '-' + crypto.randomToken(2);
          db.run(`INSERT INTO profiles(id, slug, name, age, category, location, area, headline, bio, interests, preferences, availability, available_until, status, media_id, is_featured, consent_confirmed, consent_note, consent_at, created_at, updated_at)
                  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [id, slug, p.name, p.age, p.category, p.location, p.area, p.headline, p.bio, p.interests, p.preferences, p.availability, p.available_until, 'draft', p.media_id, 0, p.consent_confirmed, p.consent_note, p.consent_at, nowIso(), nowIso()]);
          audit(admin, 'profile.duplicated', 'profile', id, { from: p.id }, ip);
          return { status: 201, body: { profile: adminProfile(profileRow(id)) } };
        }
        audit(admin, `profile.${action}`, 'profile', p.id, null, ip);
        return { status: 200, body: { profile: adminProfile(profileRow(p.id)) } };
      }

      // media upload (data URL, already resized by the client)
      if (path === '/admin/media' && method === 'POST') {
        const dataUrl = String(body.dataUrl || '');
        const mm = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
        if (!mm) fail(422, 'validation', 'Upload a JPEG, PNG or WebP image.', { file: 'invalid' });
        if (!ALLOWED_IMAGE_MIME.includes(mm[1])) fail(422, 'validation', 'Unsupported image type.', { file: 'type' });
        const bytes = Math.floor(mm[2].length * 0.75);
        if (bytes > MAX_IMAGE_BYTES) fail(413, 'too_large', 'Image must be under 900 KB after resizing.', { file: 'too_large' });
        const id = uid();
        db.run('INSERT INTO media(id, mime, bytes, data, alt, created_by, created_at) VALUES(?,?,?,?,?,?,?)', [id, mm[1], bytes, mm[2], String(body.alt || '').slice(0, 160), admin.id, nowIso()]);
        audit(admin, 'media.uploaded', 'media', id, { bytes }, ip);
        return { status: 201, body: { media: { id, url: mediaUrl(id), bytes } } };
      }

      let mm2 = path.match(/^\/admin\/media\/([\w-]{1,40})$/);
      if (mm2 && method === 'DELETE') {
        db.run('UPDATE profiles SET media_id = NULL WHERE media_id = ?', [mm2[1]]);
        db.run('DELETE FROM media WHERE id = ?', [mm2[1]]);
        audit(admin, 'media.deleted', 'media', mm2[1], null, ip);
        return { status: 200, body: { ok: true } };
      }

      if (path === '/admin/requests' && method === 'GET') {
        const q = req.query || {};
        const where = ['1=1']; const params = [];
        if (q.status && REQUEST_STATUSES.includes(String(q.status))) { where.push('r.status = ?'); params.push(String(q.status)); }
        if (q.q) { where.push('(r.ref LIKE ? OR u.name LIKE ? OR u.email LIKE ? OR p.name LIKE ?)'); const l = `%${q.q}%`; params.push(l, l, l, l); }
        const rows = db.all(`SELECT r.*, u.name AS member_name, u.email AS member_email, p.name AS profile_name, p.slug AS profile_slug
          FROM requests r JOIN users u ON u.id = r.member_id LEFT JOIN profiles p ON p.id = r.profile_id
          WHERE ${where.join(' AND ')} ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'under_review' THEN 1 WHEN 'awaiting_consent' THEN 2 ELSE 3 END, r.created_at DESC`, params);
        return {
          status: 200,
          body: {
            requests: rows.map((r) => ({ ...requestView(r), member: { id: r.member_id, name: r.member_name, email: r.member_email } })),
            statuses: STATUS_LABELS
          }
        };
      }

      let rmm = path.match(/^\/admin\/requests\/([\w-]{1,40})$/);
      if (rmm && method === 'PATCH') {
        const r = db.get('SELECT * FROM requests WHERE id = ?', [rmm[1]]);
        if (!r) fail(404, 'not_found', 'Request not found.');
        const next = String(body.status || '');
        if (!REQUEST_STATUSES.includes(next)) fail(422, 'validation', 'Unknown status.', { status: 'invalid' });
        if (next !== r.status && !(TRANSITIONS[r.status] || []).includes(next)) fail(409, 'invalid_transition', `Cannot move a ${STATUS_LABELS[r.status]} request to ${STATUS_LABELS[next]}.`);
        const adminNote = body.adminNote !== undefined ? String(body.adminNote).slice(0, 800) : r.admin_note;
        db.run('UPDATE requests SET status=?, admin_note=?, updated_at=? WHERE id=?', [next, adminNote || null, nowIso(), r.id]);
        audit(admin, 'request.status_changed', 'request', r.id, { from: r.status, to: next }, ip);
        return { status: 200, body: { request: requestView(db.get('SELECT * FROM requests WHERE id = ?', [r.id])) } };
      }

      if (path === '/admin/members' && method === 'GET') {
        const q = req.query || {};
        const where = ["role = 'member'"]; const params = [];
        if (q.status) { where.push('status = ?'); params.push(String(q.status)); }
        if (q.q) { where.push('(name LIKE ? OR email LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
        const rows = db.all(`SELECT * FROM users WHERE ${where.join(' AND ')} ORDER BY created_at DESC`, params);
        return { status: 200, body: { members: rows.map(memberView) } };
      }

      let um = path.match(/^\/admin\/members\/([\w-]{1,40})$/);
      if (um && method === 'PATCH') {
        const u = db.get('SELECT * FROM users WHERE id = ?', [um[1]]);
        if (!u) fail(404, 'not_found', 'Member not found.');
        if (u.role === 'admin') fail(403, 'forbidden', 'Administrators cannot be modified here.');
        const status = String(body.status || '');
        if (!['active', 'suspended'].includes(status)) fail(422, 'validation', 'Status must be active or suspended.', { status: 'invalid' });
        db.run('UPDATE users SET status = ? WHERE id = ?', [status, u.id]);
        if (status === 'suspended') db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
        audit(admin, `member.${status}`, 'user', u.id, null, ip);
        return { status: 200, body: { member: memberView(db.get('SELECT * FROM users WHERE id = ?', [u.id])) } };
      }
      if (um && method === 'DELETE') {
        const u = db.get('SELECT * FROM users WHERE id = ?', [um[1]]);
        if (!u) fail(404, 'not_found', 'Member not found.');
        if (u.role === 'admin') fail(403, 'forbidden', 'Administrators cannot be deleted here.');
        db.run('DELETE FROM users WHERE id = ?', [u.id]);
        audit(admin, 'member.deleted', 'user', u.id, null, ip);
        return { status: 200, body: { ok: true } };
      }

      if (path === '/admin/reports' && method === 'GET') {
        const rows = db.all(`SELECT rp.*, p.name AS profile_name, p.slug AS profile_slug, u.name AS member_name, u.email AS member_email
          FROM reports rp LEFT JOIN profiles p ON p.id = rp.profile_id LEFT JOIN users u ON u.id = rp.member_id ORDER BY rp.created_at DESC`);
        return { status: 200, body: { reports: rows } };
      }
      let rp = path.match(/^\/admin\/reports\/([\w-]{1,40})$/);
      if (rp && method === 'PATCH') {
        const status = String(body.status || '');
        if (!['open', 'reviewed', 'actioned'].includes(status)) fail(422, 'validation', 'Invalid status.', { status: 'invalid' });
        db.run('UPDATE reports SET status = ? WHERE id = ?', [status, rp[1]]);
        audit(admin, `report.${status}`, 'report', rp[1], null, ip);
        return { status: 200, body: { ok: true } };
      }

      if (path === '/admin/settings' && method === 'GET') {
        return { status: 200, body: { settings: settingsAll(), categories: CATEGORIES, availability: AVAILABILITY, locations: LOCATIONS } };
      }
      if (path === '/admin/settings' && method === 'PATCH') {
        const allowed = ADMIN_SETTING_KEYS;
        const changes = {};
        for (const [k, v] of Object.entries(body)) {
          if (!allowed.includes(k)) continue;
          let value = String(v ?? '').slice(0, 4000);
          if (k === 'whatsapp_number') {
            const raw = value.trim();
            if (raw && !/^[+\d\s().-]+$/.test(raw)) fail(422, 'validation', 'WhatsApp number must contain digits only, e.g. 2348031234567.', { whatsapp_number: 'invalid' });
            value = raw.replace(/[^\d]/g, '');
            if (value && (value.length < 8 || value.length > 16)) fail(422, 'validation', 'WhatsApp number must be in international format, e.g. 2348031234567.', { whatsapp_number: 'invalid' });
          }
          if (k === 'contact_email' && value && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(value)) fail(422, 'validation', 'Enter a valid contact email.', { contact_email: 'invalid' });
          if (k === 'min_age') value = '18';
          changes[k] = value;
        }
        db.tx(() => { for (const [k, v] of Object.entries(changes)) db.run('INSERT INTO settings(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, v]); });
        audit(admin, 'settings.updated', 'settings', null, { keys: Object.keys(changes) }, ip);
        return { status: 200, body: { settings: settingsAll() } };
      }

      if (path === '/admin/logs' && method === 'GET') {
        const page = Math.max(1, int(req.query?.page, 1));
        const per = 50;
        const total = db.get('SELECT COUNT(*) AS c FROM audit_log')?.c || 0;
        const rows = db.all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ? OFFSET ?', [per, (page - 1) * per]);
        return { status: 200, body: { logs: rows.map((l) => ({ ...l, meta: l.meta ? JSON.parse(l.meta) : null })), total, page, pages: Math.max(1, Math.ceil(total / per)) } };
      }

      if (path === '/admin/export' && method === 'GET') {
        const dump = {
          exportedAt: nowIso(),
          settings: settingsAll(),
          users: db.all('SELECT id, role, name, email, status, created_at FROM users'),
          profiles: db.all('SELECT id, slug, name, age, category, location, area, headline, bio, interests, preferences, availability, available_until, status, is_featured, consent_confirmed, created_at FROM profiles'),
          requests: db.all('SELECT id, ref, member_id, profile_id, arrangement, preferred_date, preferred_time, note, status, created_at FROM requests')
        };
        audit(admin, 'data.exported', 'system', null, null, ip);
        return { status: 200, body: dump };
      }
    }

    fail(404, 'not_found', 'Endpoint not found.');
  }

  async function createSession(userId, ip, ua) {
    const token = crypto.randomToken(32);
    const hash = await crypto.sha256(token);
    const t = new Date();
    db.run('INSERT INTO sessions(token_hash, user_id, created_at, expires_at, ip, ua) VALUES(?,?,?,?,?,?)', [hash, userId, t.toISOString(), future(SESSION_DAYS), ip || null, String(ua || '').slice(0, 200)]);
    return token;
  }

  function validateProfile(body, existing = null) {
    const name = str(body.name, { min: 2, max: 50, field: 'name' });
    const age = int(body.age, 0);
    if (age < 18 || age > 99) fail(422, 'validation', 'Age must be between 18 and 99.', { age: 'invalid' });
    const category = String(body.category || '');
    if (!CATEGORIES.includes(category)) fail(422, 'validation', 'Choose a valid category.', { category: 'invalid' });
    const location = str(body.location, { min: 2, max: 60, field: 'location' });
    const availability = String(body.availability || 'Unavailable');
    if (!AVAILABILITY.includes(availability)) fail(422, 'validation', 'Choose a valid availability.', { availability: 'invalid' });
    const status = String(body.status || existing?.status || 'draft');
    if (!['draft', 'published', 'deactivated', 'expired'].includes(status)) fail(422, 'validation', 'Invalid profile status.', { status: 'invalid' });
    const consentConfirmed = body.consentConfirmed === true || body.consentConfirmed === 1 || body.consentConfirmed === 'true';
    if (status === 'published' && !consentConfirmed) fail(409, 'consent_required', 'Written consent from the person represented is required before publishing.');
    const mediaId = body.mediaId ? String(body.mediaId).slice(0, 60) : null;
    if (mediaId && !db.get('SELECT 1 AS x FROM media WHERE id = ?', [mediaId])) fail(422, 'validation', 'That image is no longer available.', { mediaId: 'invalid' });
    let availableUntil = body.availableUntil ? String(body.availableUntil) : (existing?.availableUntil || null);
    if (availability === 'Unavailable' || availability === 'Temporarily Unavailable') availableUntil = availableUntil || null;
    if (body.renewWindow === true || (!existing && availableUntil === null && availability.startsWith('Available'))) availableUntil = availabilityUntil(availability);
    if (availableUntil && Number.isNaN(Date.parse(availableUntil))) fail(422, 'validation', 'Invalid availability end date.', { availableUntil: 'invalid' });
    const interests = Array.isArray(body.interests) ? body.interests.join(', ') : String(body.interests || '');
    return {
      name, age, category, location,
      area: str(body.area, { max: 60, field: 'area', required: false }),
      headline: str(body.headline, { max: 120, field: 'headline', required: false }),
      bio: str(body.bio, { max: 1500, field: 'bio', required: false }),
      interests: interests.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 12).join(', '),
      preferences: str(body.preferences, { max: 400, field: 'preferences', required: false }),
      availability, availableUntil, status, mediaId,
      isFeatured: body.isFeatured === true || body.isFeatured === 1 || body.isFeatured === 'true',
      consentConfirmed,
      consentNote: str(body.consentNote, { max: 400, field: 'consentNote', required: false })
    };
  }

  return { handle, createSession, settingsAll, publicSettings, sweepExpired };
}
