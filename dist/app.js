/* NIGHTLINK — client application.
   Talks to /api on the server, or to the in-browser database in standalone demo mode. */

const S = {
  meta: null,
  user: null,
  token: localStorage.getItem('nl_token') || null,
  gate: localStorage.getItem('nl_age_ok') === '1',
  drawer: false,
  adminSection: 'overview',
  adminData: {},
  lastFocus: null
};

/* ---------------- utilities ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const e = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const attr = (v) => e(v).replace(/`/g, '&#96;');
const money = (n) => String(n);
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
};
const whenTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })}`;
};

const ICONS = {
  heart: '<path d="M12 20s-7-4.4-9.3-8.2A5 5 0 0 1 12 6.3a5 5 0 0 1 9.3 5.5C19 15.6 12 20 12 20z"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  pin: '<path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10z"/><circle cx="12" cy="11" r="2.4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  shield: '<path d="M12 3l7 3v6c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h9"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  lock: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  wa: '<path d="M20 12a8 8 0 1 1-4-6.9"/><path d="M4 20l1.3-3.6"/><path d="M9 9c0 4 3 6 6 6"/>',
  eye: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/>'
};
const icon = (name, cls = 'icon') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;

function toast(msg, kind = '') {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(8px)'; el.style.transition = 'all .3s'; setTimeout(() => el.remove(), 320); }, 4200);
}

function openModal(html, { wide = false } = {}) {
  const root = $('#modal');
  S.lastFocus = document.activeElement;
  root.innerHTML = `<div class="modal ${wide ? 'modal--wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  root.hidden = false;
  document.body.style.overflow = 'hidden';
  const close = () => closeModal();
  $$('[data-close]', root).forEach((b) => b.addEventListener('click', close));
  root.addEventListener('click', (ev) => { if (ev.target === root) close(); }, { once: true });
  const focusable = root.querySelector('input,select,textarea,button');
  if (focusable) setTimeout(() => focusable.focus(), 60);
  return { close, root };
}
function closeModal() {
  const root = $('#modal');
  root.hidden = true;
  root.innerHTML = '';
  document.body.style.overflow = '';
  if (S.lastFocus?.focus) S.lastFocus.focus();
}
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('#modal').hidden) closeModal(); });

/* ---------------- api ---------------- */
async function api(path, { method = 'GET', body, query } = {}) {
  if (window.NL_LOCAL) {
    const out = await window.NL_LOCAL.api({ method, path, query, body, token: S.token });
    if (out?.token) setToken(out.token);
    if (out?.clearToken) setToken(null);
    if (out && typeof out.status === 'number' && out.status >= 400) {
      const err = new Error(out.body?.error?.message || 'Something went wrong.');
      err.code = out.body?.error?.code;
      err.fields = out.body?.error?.fields || {};
      err.status = out.status;
      throw err;
    }
    return out?.body ?? out;
  }
  const url = new URL('/api' + path, location.origin);
  if (query) Object.entries(query).forEach(([k, v]) => { if (v !== '' && v != null) url.searchParams.set(k, v); });
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'x-nightlink': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok) {
    const err = new Error(data?.error?.message || 'Something went wrong.');
    err.code = data?.error?.code;
    err.fields = data?.error?.fields || {};
    err.status = res.status;
    throw err;
  }
  return data;
}
function setToken(t) {
  S.token = t;
  if (t) localStorage.setItem('nl_token', t); else localStorage.removeItem('nl_token');
}

function fieldError(form, name, msg) {
  const el = form.querySelector(`[data-err="${name}"]`);
  if (el) el.textContent = msg || '';
  const input = form.querySelector(`[name="${name}"]`);
  if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
}
function showErrors(form, err) {
  $$('.err', form).forEach((n) => (n.textContent = ''));
  if (err?.fields) for (const [k, v] of Object.entries(err.fields)) fieldError(form, k, { required: 'Required', invalid: 'Check this value', too_short: 'Too short', too_long: 'Too long', weak: 'Use letters and numbers', taken: 'Already in use', wrong: 'Incorrect', underage: 'Must be 18+', past: 'Choose a future date', type: 'Unsupported file', too_large: 'File too large' }[v] || 'Check this value');
  toast(err?.message || 'Something went wrong.', 'bad');
}

/* ---------------- header / footer ---------------- */
const NAV = [['#/discover', 'Discover'], ['#/how-it-works', 'How it works'], ['#/safety', 'Safety & consent'], ['#/contact', 'Contact']];

function renderChrome() {
  const top = $('#topbar');
  top.className = 'topbar' + (window.scrollY > 10 ? ' is-stuck' : '');
  const active = location.hash || '#/';
  const links = NAV.map(([href, label]) => `<a href="${href}" class="${active.startsWith(href) ? 'is-active' : ''}">${label}</a>`).join('');
  const session = S.user
    ? `<a class="btn btn--quiet btn--sm" href="#/account">${icon('user', 'icon icon--sm')} ${e(S.user.name.split(' ')[0])}</a>
       ${S.user.role === 'admin' ? '<a class="btn btn--ghost btn--sm" href="#/admin">Console</a>' : ''}
       <button class="btn btn--quiet btn--sm" data-logout title="Sign out">${icon('logout', 'icon icon--sm')}</button>`
    : `<a class="btn btn--ghost btn--sm" href="#/login">Sign in</a><a class="btn btn--primary btn--sm" href="#/register">Join NIGHTLINK</a>`;
  top.innerHTML = `
    <div class="wrap topbar__inner">
      <a href="#/" class="logo" aria-label="NIGHTLINK home"><span class="logo__mark">NL</span><span>NIGHTLINK<small>PRIVATE INTRODUCTIONS</small></span></a>
      <nav class="nav" aria-label="Main">${links}</nav>
      <div class="nav__cta">${session}<button class="burger" data-burger aria-label="Open menu" aria-expanded="${S.drawer}">${icon('menu')}</button></div>
    </div>
    ${S.drawer ? `<div class="drawer">${NAV.map(([h, l]) => `<a href="${h}" data-nav>${l}</a>`).join('')}
      ${S.user ? `<a href="#/account" data-nav>My account</a><a href="#/requests" data-nav>My requests</a>${S.user.role === 'admin' ? '<a href="#/admin" data-nav>Admin console</a>' : ''}<a href="#" data-logout data-nav>Sign out</a>` : '<a href="#/login" data-nav>Sign in</a><a href="#/register" data-nav>Join NIGHTLINK</a>'}
    </div>` : ''}`;
  $$('[data-burger]').forEach((b) => b.addEventListener('click', () => { S.drawer = !S.drawer; renderChrome(); }));
  $$('[data-nav]').forEach((a) => a.addEventListener('click', () => { S.drawer = false; }));
  $$('[data-logout]').forEach((b) => b.addEventListener('click', async (ev) => { ev.preventDefault(); await doLogout(); }));

  const f = $('#footer');
  const s = S.meta?.settings || {};
  f.innerHTML = `<div class="wrap">
    <div class="footer__grid">
      <div>
        <a href="#/" class="logo" style="margin-bottom:1rem"><span class="logo__mark">NL</span><span>NIGHTLINK<small>PRIVATE INTRODUCTIONS</small></span></a>
        <p class="small" style="max-width:34ch">${e(s.tagline || 'Meet. Connect. Make Tonight Count.')}<br />A consent-first introduction service, managed personally by our concierge.</p>
        <div style="display:flex;gap:.6rem;align-items:center"><span class="age-badge">18+</span><span class="tiny dim">Adults only. Introductions, not escort services.</span></div>
      </div>
      <div><h5>Explore</h5><ul><li><a href="#/discover">All introductions</a></li><li><a href="#/discover">Available tonight</a></li><li><a href="#/how-it-works">How it works</a></li><li><a href="#/safety">Safety &amp; consent</a></li></ul></div>
      <div><h5>Members</h5><ul><li><a href="#/register">Create an account</a></li><li><a href="#/login">Sign in</a></li><li><a href="#/requests">My requests</a></li><li><a href="#/favorites">My favourites</a></li></ul></div>
      <div><h5>Concierge</h5><ul>
        <li><a href="mailto:${attr(s.contact_email || 'concierge@nightlink.example')}">${e(s.contact_email || 'concierge@nightlink.example')}</a></li>
        <li><a href="https://wa.me/${attr((s.whatsapp_number || '').replace(/\D/g, ''))}" target="_blank" rel="noopener">Official WhatsApp</a></li>
        <li><a href="#/privacy">Privacy notice</a></li><li><a href="#/terms">Terms</a></li></ul></div>
    </div>
    <div class="footer__bottom">
      <span>© ${new Date().getFullYear()} NIGHTLINK. All rights reserved.</span>
      <span>${e(s.support_hours || '')}</span>
      <span>Consent verified · Never share personal contact details · 18+</span>
    </div>
  </div>`;
}

/* ---------------- components ---------------- */
function availPill(a) {
  const live = a === 'Available Today' || a === 'Available Tonight' || a === 'Available This Weekend';
  const soon = a === 'Temporarily Unavailable';
  const cls = live ? 'pill--live' : soon ? 'pill--soon' : 'pill--off';
  return `<span class="pill ${cls}"><span class="dot"></span>${e(a)}</span>`;
}

function profileCard(p) {
  const fav = p.isFavorite ? 'is-on' : '';
  return `<article class="profile fade-up">
    <a href="#/p/${attr(p.slug)}" class="profile__media" aria-label="View ${attr(p.name)}">
      ${p.mediaUrl ? `<img src="${attr(p.mediaUrl)}" alt="" loading="lazy" />` : `<div style="height:100%;display:grid;place-items:center;color:#5b5370">No photo</div>`}
      <div class="profile__badges">
        ${availPill(p.availability)}
        ${p.featured ? '<span class="pill pill--featured">Featured</span>' : ''}
      </div>
    </a>
    <button class="profile__fav ${fav}" data-fav="${attr(p.id)}" aria-label="Save ${attr(p.name)} to favourites" style="position:absolute;top:12px;right:12px;z-index:4">${icon('heart')}</button>
    <div class="profile__body">
      <div class="profile__name">${e(p.name)} <span>${p.age}</span></div>
      <div class="profile__line">${icon('pin', 'icon icon--sm')} ${e(p.location)}${p.area ? ' · ' + e(p.area) : ''}</div>
      <p class="profile__headline">${e(p.headline || p.bio || 'Details shared privately with the concierge.')}</p>
      <div class="profile__foot">
        <span class="chip">${e(p.category)}</span>
        <a href="#/p/${attr(p.slug)}" class="profile__arrow" aria-label="Open profile">${icon('arrow', 'icon icon--sm')}</a>
      </div>
    </div>
  </article>`;
}

function skeletonGrid(n = 6) {
  return `<div class="grid">${Array.from({ length: n }, () => '<div class="skeleton sk-card"></div>').join('')}</div>`;
}

function emptyState(title, text, cta) {
  return `<div class="empty"><div class="empty__icon">${icon('sparkle')}</div><h3>${e(title)}</h3><p>${e(text)}</p>${cta || ''}</div>`;
}

/* ---------------- pages ---------------- */
async function pageHome() {
  const main = $('#main');
  main.innerHTML = `<section class="hero"><div class="wrap hero__grid">
    <div class="fade-up">
      <div class="hero__tag"><span></span> Private introductions · Lagos &amp; Abuja</div>
      <h1><span class="line">Meet. Connect.</span><span class="line"><em>Make Tonight Count.</em></span></h1>
      <p class="lead">A discreet introduction service for adults. Browse available listings, choose who catches your eye, and send one private request to our concierge — who confirms consent before anything moves forward.</p>
      <div class="hero__actions">
        <a href="#/discover" class="btn btn--primary btn--lg">Browse introductions ${icon('arrow')}</a>
        <a href="#/how-it-works" class="btn btn--ghost btn--lg">How it works</a>
      </div>
      <div class="hero__meta">
        <div><strong id="home-count">—</strong><span>Live listings</span></div>
        <div><strong>${S.meta?.locations?.length || 10}+</strong><span>Locations</span></div>
        <div><strong>1:1</strong><span>Managed requests</span></div>
        <div><strong>18+</strong><span>Adults only</span></div>
      </div>
    </div>
    <div class="hero__art fade-up">
      <img src="media/seed-1.svg" alt="Abstract portrait artwork" />
      <span class="hero__float"><span class="dot"></span> Concierge online</span>
      <div class="hero__card">
        <div><h4>Every request is reviewed</h4><p class="muted">Consent confirmed on both sides before an introduction.</p></div>
        ${icon('shield')}
      </div>
    </div>
  </div></section>

  <div class="strip"><div class="strip__track">
    ${Array.from({ length: 2 }, () => `<span>Available Tonight <i>◆</i> Verified consent <i>◆</i> Discreet by design <i>◆</i> One concierge, every introduction <i>◆</i> Lagos · Lekki · Ikoyi · Abuja <i>◆</i></span>`).join('')}
  </div></div>

  <section class="section"><div class="wrap">
    <div class="section-head">
      <div><div class="eyebrow">Tonight's edit</div><h2>Featured <em class="grad-text" style="font-style:italic">introductions</em></h2><p>Hand-picked listings, published with explicit consent and live availability.</p></div>
      <a href="#/discover" class="btn btn--ghost btn--sm">View all ${icon('arrow', 'icon icon--sm')}</a>
    </div>
    <div id="featured">${skeletonGrid(3)}</div>
  </div></section>

  <section class="section section--tight"><div class="wrap">
    <div class="section-head"><div><div class="eyebrow">Browse by mood</div><h2>What are you looking for?</h2></div></div>
    <div class="grid" id="home-cats"></div>
  </div></section>

  <section class="section"><div class="wrap">
    <div class="section-head"><div><div class="eyebrow">The process</div><h2>Simple, private, respectful.</h2><p>No direct messaging, no public contact details. Every introduction passes through one trusted concierge.</p></div></div>
    <div class="steps">
      ${[
        ['01', 'Create your account', 'Confirm you are 18+ and join privately. Your details never appear publicly.'],
        ['02', 'Find someone', 'Filter by location, category and live availability. Save favourites for later.'],
        ['03', 'Send a request', 'Choose your preferred arrangement and date. It goes only to the concierge.'],
        ['04', 'We confirm consent', 'Both sides are contacted. Only then is an introduction agreed.']
      ].map(([n, t, d]) => `<div class="step reveal"><div class="step__num">${n}</div><h3>${e(t)}</h3><p>${e(d)}</p></div>`).join('')}
    </div>
  </div></section>

  <section class="section"><div class="wrap trust">
    <div>
      <div class="eyebrow">Consent &amp; safety</div>
      <h2>Discretion is the product.<br /><em class="grad-text" style="font-style:italic">Consent is the rule.</em></h2>
      <p>NIGHTLINK is built for adults who value privacy and respect. Listings are published only with documented consent, and requests are never forwarded to members.</p>
      <ul class="trust__list">
        ${[
          ['Written consent before publication', 'Every person represented confirms, in writing, that their listing and photographs may be published.'],
          ['One administrator, one inbox', 'Requests go exclusively to the concierge — never to the member or the listed person directly.'],
          ['No public personal data', 'No phone numbers, exact addresses or live locations are ever shown on the platform.'],
          ['Right to withdraw', 'Listings and accounts can be removed on request. Reports are reviewed personally.']
        ].map(([t, d]) => `<li><span class="trust__check">${icon('check', 'icon icon--sm')}</span><div><strong>${e(t)}</strong><span>${e(d)}</span></div></li>`).join('')}
      </ul>
    </div>
    <div class="trust__panel">
      <h3 style="font-size:1.7rem;margin-bottom:.4rem">The NIGHTLINK promise</h3>
      <p class="small">What you can expect every time, without exception.</p>
      <div class="attest">${icon('lock')} Your requests are visible only to you and the concierge.</div>
      <div class="attest">${icon('shield')} Nobody is contacted without their consent.</div>
      <div class="attest">${icon('clock')} Listings expire automatically when availability ends.</div>
      <div class="attest">${icon('star')} 18+ only. No coercion, no exploitation, no exceptions.</div>
      <a href="#/safety" class="btn btn--ghost btn--block" style="margin-top:1rem">Read our safety standards</a>
    </div>
  </div></section>

  <section class="section section--tight"><div class="wrap">
    <div class="card card--glow" style="text-align:center;padding:clamp(2rem,5vw,4rem) 1.5rem">
      <div class="eyebrow" style="justify-content:center">Members only</div>
      <h2 style="margin-bottom:1rem">Ready when you are.</h2>
      <p class="lead" style="margin-inline:auto">Create a private account to save favourites and send introduction requests. It takes under a minute.</p>
      <div style="display:flex;gap:.8rem;justify-content:center;flex-wrap:wrap;margin-top:1.6rem">
        <a href="#/register" class="btn btn--primary btn--lg">Create my account</a>
        <a href="#/discover" class="btn btn--ghost btn--lg">Keep browsing</a>
      </div>
    </div>
  </div></section>`;

  const catLetters = { 'Short Time': 'An hour, well spent', 'One Night Stand': 'One night, no expectations', 'Overnight': 'Until morning', 'Casual Dating': 'Easy, unhurried', 'Serious Relationship': 'Something real', 'Friendship': 'Good company' };
  $('#home-cats').innerHTML = (S.meta?.categories || []).map((c) => `<a class="card card--flat" href="#/discover" data-cat="${attr(c)}" style="display:block"><div style="display:flex;justify-content:space-between;align-items:center"><h3 style="font-family:var(--sans);font-size:1rem;font-weight:600">${e(c)}</h3>${icon('arrow', 'icon icon--sm')}</div><p class="small" style="margin:.3rem 0 0">${e(catLetters[c] || '')}</p></a>`).join('');
  $$('[data-cat]').forEach((a) => a.addEventListener('click', () => { S.pendingCategory = a.dataset.cat; }));

  try {
    const d = await api('/profiles/featured');
    $('#featured').innerHTML = d.profiles.length ? `<div class="grid">${d.profiles.slice(0, 3).map(profileCard).join('')}</div>` : emptyState('No live listings yet', 'The concierge is preparing tonight’s introductions. Check back shortly.');
    $('#home-count').textContent = (S.meta?.counts?.profiles ?? d.profiles.length) + '';
    bindFavs();
  } catch (err) { console.error('featured failed', err); $('#featured').innerHTML = emptyState('Could not load listings', 'Please refresh the page in a moment.'); }
}

async function pageDiscover() {
  const main = $('#main');
  const state = S.discover || (S.discover = { q: '', location: '', category: S.pendingCategory || '', availability: '', sort: '', page: 1, perPage: 9 });
  S.pendingCategory = '';
  main.innerHTML = `<section class="section section--tight" style="padding-top:2.5rem"><div class="wrap">
    <div class="eyebrow">Discover</div>
    <h1 style="font-size:clamp(2.2rem,4.5vw,3.4rem)">Tonight's introductions</h1>
    <p class="lead" style="margin-top:.8rem">Published listings with live availability. Every profile is managed and consent-verified by the concierge.</p>
    <div style="height:2rem"></div>
    <form class="filters" id="filters">
      <div class="field" style="justify-content:center"><label for="f-q" class="sr">Search</label><input class="input" id="f-q" name="q" placeholder="Search name, mood or location" value="${attr(state.q)}" /></div>
      <div class="field" style="justify-content:center"><label for="f-loc" class="sr">Location</label>
        <select class="select" id="f-loc" name="location"><option value="">All locations</option>${(S.meta?.locations || []).map((l) => `<option ${state.location === l ? 'selected' : ''}>${e(l)}</option>`).join('')}</select></div>
      <div class="field" style="justify-content:center"><label for="f-av" class="sr">Availability</label>
        <select class="select" id="f-av" name="availability"><option value="">Any availability</option>${(S.meta?.availability || []).slice(0, 3).map((a) => `<option ${state.availability === a ? 'selected' : ''}>${e(a)}</option>`).join('')}</select></div>
      <div class="field" style="justify-content:center"><button class="btn btn--primary" type="submit" style="height:48px">Search</button></div>
    </form>
    <div class="chips" id="cat-chips">
      <button class="chip-btn ${!state.category ? 'is-on' : ''}" data-c="">All categories</button>
      ${(S.meta?.categories || []).map((c) => `<button class="chip-btn ${state.category === c ? 'is-on' : ''}" data-c="${attr(c)}">${e(c)}</button>`).join('')}
    </div>
    <div class="results-line"><span id="count">Loading…</span><select class="select" id="sort" style="width:auto;padding:.45rem .8rem;font-size:.8rem"><option value="">Newest first</option><option value="views" ${state.sort === 'views' ? 'selected' : ''}>Most viewed</option><option value="name" ${state.sort === 'name' ? 'selected' : ''}>Name A–Z</option></select></div>
    <div id="results">${skeletonGrid(6)}</div>
    <div id="pager"></div>
  </div></section>`;

  const form = $('#filters');
  form.addEventListener('submit', (ev) => { ev.preventDefault(); state.q = $('#f-q').value.trim(); state.location = $('#f-loc').value; state.availability = $('#f-av').value; state.page = 1; load(); });
  $('#f-loc').addEventListener('change', () => { state.location = $('#f-loc').value; state.page = 1; load(); });
  $('#f-av').addEventListener('change', () => { state.availability = $('#f-av').value; state.page = 1; load(); });
  $('#sort').addEventListener('change', () => { state.sort = $('#sort').value; load(); });
  $$('#cat-chips .chip-btn').forEach((b) => b.addEventListener('click', () => {
    state.category = b.dataset.c; state.page = 1;
    $$('#cat-chips .chip-btn').forEach((x) => x.classList.toggle('is-on', x === b));
    load();
  }));

  async function load() {
    if (!$('#results')) return;
    $('#results').innerHTML = skeletonGrid(6);
    try {
      const d = await api('/profiles', { query: state });
      if (!$('#results')) return;
      const total = d.total;
      $('#count').innerHTML = total ? `<strong style="color:var(--text)">${total}</strong> ${total === 1 ? 'introduction' : 'introductions'}${state.location ? ' in ' + e(state.location) : ''}` : 'No matches';
      $('#results').innerHTML = d.profiles.length ? `<div class="grid">${d.profiles.map(profileCard).join('')}</div>` : emptyState('Nothing matches those filters', 'Try a different location or category — new listings are added daily.', '<a href="#/discover" class="btn btn--ghost btn--sm" id="clear-filters">Clear filters</a>');
      $('#clear-filters')?.addEventListener('click', () => { Object.assign(state, { q: '', location: '', category: '', availability: '', sort: '', page: 1 }); document.dispatchEvent(new HashChangeEvent('hashchange')); });
      $('#pager').innerHTML = d.pages > 1 ? `<div class="pager">${Array.from({ length: d.pages }, (_, i) => `<button class="${d.page === i + 1 ? 'is-on' : ''}" data-page="${i + 1}">${i + 1}</button>`).join('')}</div>` : '';
      $$('#pager [data-page]').forEach((b) => b.addEventListener('click', () => { state.page = Number(b.dataset.page); load(); window.scrollTo({ top: 200, behavior: 'smooth' }); }));
      bindFavs();
    } catch {
      $('#results').innerHTML = emptyState('We could not load listings', 'Please check your connection and try again.');
    }
  }
  load();
}

async function pageProfile(slug) {
  const main = $('#main');
  main.innerHTML = `<div class="wrap section--tight" style="padding:3rem 0">${skeletonGrid(2)}</div>`;
  let d;
  try { d = await api(`/profiles/${encodeURIComponent(slug)}`); }
  catch (err) {
    main.innerHTML = `<div class="wrap section">${emptyState('Profile not available', err.message || 'This listing may have expired or been removed.', '<a class="btn btn--ghost" href="#/discover">Browse available listings</a>')}</div>`;
    return;
  }
  const p = d.profile;
  const live = p.availability === 'Available Today' || p.availability === 'Available Tonight' || p.availability === 'Available This Weekend';
  main.innerHTML = `<div class="wrap" style="padding:2.5rem 0 4rem">
    <div class="small dim" style="margin-bottom:1.5rem"><a href="#/discover">Discover</a> / <a href="#/discover">${e(p.category)}</a> / <span style="color:var(--muted)">${e(p.name)}</span></div>
    <div class="detail">
      <div>
        <div class="detail__media fade-up">${p.mediaUrl ? `<img src="${attr(p.mediaUrl)}" alt="Portrait artwork for ${attr(p.name)}" />` : ''}</div>
        <div class="info-grid">
          <div class="info"><span>Category</span><strong>${e(p.category)}</strong></div>
          <div class="info"><span>Location</span><strong>${e(p.location)}${p.area ? ' · ' + e(p.area) : ''}</strong></div>
          <div class="info"><span>Availability</span><strong>${e(p.availability)}</strong></div>
          <div class="info"><span>Published</span><strong>Managed listing</strong></div>
        </div>
        ${p.bio ? `<div style="margin-top:1rem"><div class="eyebrow">About</div><p style="color:#c8c1d4;white-space:pre-line">${e(p.bio)}</p></div>` : ''}
        ${p.interests.length ? `<div style="margin-top:1.2rem"><div class="eyebrow">Interests</div><div class="tag-list">${p.interests.map((i) => `<span class="tag">${e(i)}</span>`).join('')}</div></div>` : ''}
        ${p.preferences ? `<div style="margin-top:1.2rem"><div class="eyebrow">Arrangement notes</div><p style="color:#c8c1d4">${e(p.preferences)}</p></div>` : ''}
      </div>
      <aside class="detail__side">
        <div class="card fade-up">
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:1rem">${availPill(p.availability)}${p.featured ? '<span class="pill pill--featured">Featured</span>' : ''}</div>
          <h1 style="font-size:clamp(2rem,4vw,2.8rem)">${e(p.name)} <span style="font-size:.45em;color:var(--muted);font-family:var(--sans)">${p.age}</span></h1>
          <div class="profile__line" style="margin-top:.6rem">${icon('pin', 'icon icon--sm')} ${e(p.location)}${p.area ? ' · ' + e(p.area) : ''}</div>
          <p style="margin-top:1rem">${e(p.headline || '')}</p>
          <div class="detail__actions">
            ${live ? `<button class="btn btn--primary" id="request-btn">${icon('lock', 'icon icon--sm')} Request an introduction</button>`
                  : `<button class="btn btn--ghost" disabled>Not accepting requests</button>`}
            <button class="btn btn--ghost" id="fav-btn">${icon('heart', 'icon icon--sm')} ${p.isFavorite ? 'Saved to favourites' : 'Save to favourites'}</button>
            <a class="btn btn--quiet" href="#/discover">Back to discover</a>
          </div>
          <div class="safety-note">${icon('shield', 'icon icon--sm')}<div>Requests go privately to the NIGHTLINK concierge. Contact details are never published, and nobody is contacted without consent.</div></div>
          <button class="btn btn--quiet btn--sm" id="report-btn" style="width:100%;margin-top:.6rem">Report this listing</button>
        </div>
      </aside>
    </div>
    ${d.similar?.length ? `<div style="margin-top:3.5rem"><div class="section-head"><div><div class="eyebrow">Similar</div><h2 style="font-size:1.9rem">You might also like</h2></div></div><div class="grid">${d.similar.map(profileCard).join('')}</div></div>` : ''}
  </div>`;
  if (live) $('#request-btn').addEventListener('click', () => requestModal(p));
  $('#fav-btn').addEventListener('click', async () => {
    if (!requireAuth()) return;
    try {
      const r = await api(`/favorites/${p.id}`, { method: p.isFavorite ? 'DELETE' : 'POST' });
      p.isFavorite = r.favorited;
      $('#fav-btn').innerHTML = `${icon('heart', 'icon icon--sm')} ${p.isFavorite ? 'Saved to favourites' : 'Save to favourites'}`;
      toast(p.isFavorite ? 'Saved to your favourites.' : 'Removed from favourites.', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  });
  $('#report-btn').addEventListener('click', () => reportModal(p));
  bindFavs();
}

function requireAuth() {
  if (S.user) return true;
  toast('Sign in to continue.', 'bad');
  location.hash = '#/login';
  return false;
}
function bindFavs() {
  $$('[data-fav]').forEach((b) => b.addEventListener('click', async (ev) => {
    ev.preventDefault();
    if (!requireAuth()) return;
    const id = b.dataset.fav;
    const on = b.classList.contains('is-on');
    try {
      const r = await api(`/favorites/${id}`, { method: on ? 'DELETE' : 'POST' });
      b.classList.toggle('is-on', r.favorited);
      toast(r.favorited ? 'Saved to your favourites.' : 'Removed from favourites.', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  }));
}

/* ---------------- requests ---------------- */
function requestModal(p) {
  const today = new Date().toISOString().slice(0, 10);
  const { root, close } = openModal(`
    <div class="modal__head"><div><div class="eyebrow">Private request</div><h3>An introduction with ${e(p.name)}</h3></div><button class="modal__close" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="modal__body">
      <div class="row-item" style="margin-bottom:1.2rem"><div class="row-item__thumb">${p.mediaUrl ? `<img src="${attr(p.mediaUrl)}" alt=""/>` : ''}</div><div><h4>${e(p.name)}, ${p.age}</h4><p class="muted">${e(p.category)} · ${e(p.location)}</p><p class="tiny dim">${e(p.availability)}</p></div></div>
      <form class="form" id="req-form" novalidate>
        <div class="field"><label for="r-arr">Preferred arrangement</label>
          <select class="select" id="r-arr" name="arrangement">${['Short time', 'One night', 'Overnight', 'Dinner & drinks', 'Casual date', 'Something more serious'].map((a) => `<option>${a}</option>`).join('')}</select></div>
        <div class="form-row">
          <div class="field"><label for="r-date">Preferred date</label><input class="input" type="date" id="r-date" name="preferredDate" min="${today}" value="${today}" /><div class="err" data-err="preferredDate"></div></div>
          <div class="field"><label for="r-time">Preferred time</label><input class="input" type="time" id="r-time" name="preferredTime" value="20:00" /></div>
        </div>
        <div class="field"><label for="r-phone">Contact number for the concierge</label><input class="input" id="r-phone" name="contactPhone" inputmode="tel" placeholder="+234 801 234 5678" autocomplete="tel" /><div class="err" data-err="contactPhone"></div>
          <span class="hint">Never shown publicly. Used only to coordinate your introduction.</span></div>
        <div class="field"><label for="r-note">Note for the concierge (optional)</label><textarea class="textarea" id="r-note" name="note" maxlength="800" placeholder="Anything the concierge should know — venue preference, discretion, timing."></textarea></div>
        <label class="check"><input type="checkbox" name="confirm" required /> I confirm I am 18+ and that my request is respectful, consensual and non-binding until the concierge confirms availability and consent.</label>
        <div class="notice">${icon('lock', 'icon icon--sm')} Your request is saved privately and reviewed by the concierge. Nothing is shared with other members.</div>
        <button class="btn btn--primary btn--block" type="submit">Send to the concierge</button>
        <p class="tiny dim" style="margin:0;text-align:center">Prefer WhatsApp? You can open a prepared message after submitting.</p>
      </form>
    </div>`);
  const form = $('#req-form', root);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    if (!form.confirm.checked) { toast('Please confirm you are 18+ and agree to the request terms.', 'bad'); return; }
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const payload = {
        profileId: p.id,
        arrangement: form.arrangement.value,
        preferredDate: form.preferredDate.value,
        preferredTime: form.preferredTime.value,
        contactPhone: form.contactPhone.value,
        note: form.note.value
      };
      const r = await api('/requests', { method: 'POST', body: payload });
      close();
      requestSuccess(r.request, p);
    } catch (err) {
      showErrors(form, err);
      btn.disabled = false; btn.textContent = 'Send to the concierge';
    }
  });
}

function requestSuccess(req, p) {
  const { root, close } = openModal(`
    <div class="modal__head"><div><div class="eyebrow">Request received</div><h3>Reference ${e(req.ref)}</h3></div><button class="modal__close" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="modal__body">
      <p>Your request for <strong style="color:var(--text)">${e(p.name)}</strong> is with the concierge and is currently <span class="status status--pending">Pending</span>.</p>
      <div class="notice notice--ok">${icon('check', 'icon icon--sm')} Saved privately to your account. You can track its status any time under My requests.</div>
      <div class="card card--flat" style="margin:1.2rem 0;padding:1rem">
        <div class="tiny dim">What happens now</div>
        <ol class="small muted" style="padding-left:1.1rem;margin:.5rem 0 0">
          <li>The concierge reviews your request and the listing's availability.</li>
          <li>The person listed is contacted to confirm their consent.</li>
          <li>You are updated here once both sides agree — or if it cannot go ahead.</li>
        </ol>
      </div>
      <div style="display:grid;gap:.6rem">
        <button class="btn btn--primary" id="wa">${icon('wa', 'icon icon--sm')} Also send via WhatsApp</button>
        <a class="btn btn--ghost" href="#/requests">View my requests</a>
      </div>
      <p class="tiny dim" style="margin-top:1rem">Opening WhatsApp does not confirm delivery. Your saved request is the record the concierge works from.</p>
    </div>`);
  $('#wa', root).addEventListener('click', async () => {
    try {
      const d = await api(`/requests/${req.id}/whatsapp`);
      window.open(d.url, '_blank', 'noopener');
      toast('WhatsApp opened with a prepared message. Sending is up to you.', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function reportModal(p) {
  if (!requireAuth()) return;
  const { root, close } = openModal(`
    <div class="modal__head"><div><div class="eyebrow">Report</div><h3>Report this listing</h3></div><button class="modal__close" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="modal__body"><form class="form" id="rep-form">
      <p class="small">Reports are reviewed personally by the concierge. If someone is in immediate danger, contact local emergency services first.</p>
      <div class="field"><label for="rep-reason">Reason</label><select class="select" id="rep-reason" name="reason">
        <option>Photographs used without consent</option><option>Misleading listing</option><option>Harassment or pressure</option><option>Suspected exploitation</option><option>Underage concern</option><option>Other</option></select></div>
      <div class="field"><label for="rep-details">Details</label><textarea class="textarea" id="rep-details" name="details" maxlength="800" placeholder="Tell us what happened."></textarea></div>
      <button class="btn btn--primary btn--block" type="submit">Submit report</button>
    </form></div>`);
  const form = $('#rep-form', root);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await api('/reports', { method: 'POST', body: { profileId: p.id, reason: form.reason.value, details: form.details.value } });
      close(); toast('Thank you. The concierge will review this report.', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

/* ---------------- auth pages ---------------- */
function pageLogin() {
  const main = $('#main');
  main.innerHTML = `<div class="auth">
    <div class="auth__art"><img src="media/seed-2.svg" alt="" /><div class="auth__quote"><h3>“Discretion,<br />without the guesswork.”</h3><p>One concierge. Verified consent. No public contact details.</p></div></div>
    <div class="auth__box">
      <div class="eyebrow">Members</div>
      <h1 style="font-size:clamp(2rem,4vw,2.8rem)">Welcome back.</h1>
      <p style="margin-top:.6rem">Sign in to see your favourites and track your requests.</p>
      <form class="form" id="login-form" novalidate>
        <div class="field"><label for="l-email">Email</label><input class="input" id="l-email" name="email" type="email" autocomplete="email" required /><div class="err" data-err="email"></div></div>
        <div class="field"><label for="l-pass">Password</label><input class="input" id="l-pass" name="password" type="password" autocomplete="current-password" required /><div class="err" data-err="password"></div></div>
        <button class="btn btn--primary btn--block" type="submit">Sign in</button>
      </form>
      <div class="form__foot">New here? <a href="#/register" style="color:#d8b4fe">Create a private account</a></div>
      <div class="notice" style="margin-top:1.2rem">${icon('lock', 'icon icon--sm')} NIGHTLINK never contacts members on behalf of anyone else. If someone claims otherwise, report it.</div>
    </div>
  </div>`;
  const form = $('#login-form');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const d = await api('/auth/login', { method: 'POST', body: { email: form.email.value, password: form.password.value } });
      S.user = d.user;
      toast(`Welcome back, ${d.user.name.split(' ')[0]}.`, 'ok');
      const back = new URLSearchParams(location.hash.split('?')[1] || '');
      location.hash = back.get('next') || (d.user.role === 'admin' ? '#/admin' : '#/discover');
      renderChrome();
    } catch (err) { showErrors(form, err); btn.disabled = false; }
  });
}

function pageRegister() {
  const main = $('#main');
  main.innerHTML = `<div class="auth">
    <div class="auth__art"><img src="media/seed-3.svg" alt="" /><div class="auth__quote"><h3>“Adults only.<br />Consent always.”</h3><p>Joined by people who value privacy and respect. No public profiles for members.</p></div></div>
    <div class="auth__box">
      <div class="eyebrow">Adults 18+</div>
      <h1 style="font-size:clamp(2rem,4vw,2.8rem)">Create your private account.</h1>
      <p style="margin-top:.6rem">Your details are never published. Members cannot contact each other.</p>
      <form class="form" id="reg-form" novalidate>
        <div class="field"><label for="r-name">Display name</label><input class="input" id="r-name" name="name" autocomplete="name" required /><div class="err" data-err="name"></div></div>
        <div class="field"><label for="r-email">Email</label><input class="input" id="r-email" name="email" type="email" autocomplete="email" required /><div class="err" data-err="email"></div></div>
        <div class="form-row">
          <div class="field"><label for="r-dob">Date of birth</label><input class="input" id="r-dob" name="dob" type="date" required /><div class="err" data-err="dob"></div></div>
          <div class="field"><label for="r-pass">Password</label><input class="input" id="r-pass" name="password" type="password" autocomplete="new-password" minlength="10" required /><div class="err" data-err="password"></div></div>
        </div>
        <span class="hint" style="margin-top:-.5rem">At least 10 characters, with letters and numbers.</span>
        <label class="check"><input type="checkbox" name="confirm18" /> I confirm I am at least 18 years old.</label>
        <label class="check"><input type="checkbox" name="acceptTerms" /> I accept the <a href="#/terms" style="color:#d8b4fe">terms</a> and the <a href="#/privacy" style="color:#d8b4fe">privacy notice</a>, and I agree to treat everyone with respect.</label>
        <button class="btn btn--primary btn--block" type="submit">Create my account</button>
      </form>
      <div class="form__foot">Already a member? <a href="#/login" style="color:#d8b4fe">Sign in</a></div>
    </div>
  </div>`;
  const form = $('#reg-form');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      const d = await api('/auth/register', {
        method: 'POST',
        body: { name: form.name.value, email: form.email.value, dob: form.dob.value, password: form.password.value, confirm18: form.confirm18.checked, acceptTerms: form.acceptTerms.checked }
      });
      S.user = d.user;
      toast('Welcome to NIGHTLINK.', 'ok');
      location.hash = '#/discover';
      renderChrome();
    } catch (err) { showErrors(form, err); btn.disabled = false; }
  });
}

/* ---------------- member pages ---------------- */
function pageAccount() {
  if (!requireAuth()) return;
  const main = $('#main');
  main.innerHTML = `<div class="wrap" style="padding:2.5rem 0 4rem">
    <div class="page-head"><div class="eyebrow">Account</div><h1>Hello, ${e(S.user.name.split(' ')[0])}.</h1><p style="margin-top:.6rem">Manage your private details, password and account status.</p></div>
    <div class="grid grid--2">
      <div class="card">
        <h3 style="font-family:var(--sans);font-size:1.05rem;font-weight:600;margin-bottom:1rem">Your details</h3>
        <form class="form" id="acc-form" style="margin-top:0">
          <div class="field"><label for="a-name">Display name</label><input class="input" id="a-name" name="name" value="${attr(S.user.name)}" required /><div class="err" data-err="name"></div></div>
          <div class="field"><label for="a-email">Email</label><input class="input" id="a-email" name="email" type="email" value="${attr(S.user.email)}" required /><div class="err" data-err="email"></div></div>
          <div class="field"><label for="a-phone">Phone (optional)</label><input class="input" id="a-phone" name="phone" value="${attr(S.user.phone || '')}" autocomplete="tel" /></div>
          <button class="btn btn--primary" type="submit">Save changes</button>
        </form>
      </div>
      <div style="display:grid;gap:1.4rem;align-content:start">
        <div class="card">
          <h3 style="font-family:var(--sans);font-size:1.05rem;font-weight:600;margin-bottom:1rem">Password</h3>
          <form class="form" id="pw-form" style="margin-top:0">
            <div class="field"><label for="p-cur">Current password</label><input class="input" id="p-cur" name="currentPassword" type="password" autocomplete="current-password" required /><div class="err" data-err="currentPassword"></div></div>
            <div class="field"><label for="p-new">New password</label><input class="input" id="p-new" name="newPassword" type="password" autocomplete="new-password" required /><div class="err" data-err="newPassword"></div></div>
            <button class="btn btn--ghost" type="submit">Update password</button>
          </form>
        </div>
        <div class="card card--flat">
          <h3 style="font-family:var(--sans);font-size:1.05rem;font-weight:600;margin-bottom:.5rem">Privacy</h3>
          <p class="small">Your requests and favourites are private. Other members cannot see them. Deleting your account permanently removes your data.</p>
          <button class="btn btn--danger btn--sm" id="del-btn">Delete my account</button>
        </div>
      </div>
    </div>
  </div>`;
  $('#acc-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      const d = await api('/me', { method: 'PATCH', body: { name: f.name.value, email: f.email.value, phone: f.phone.value } });
      S.user = { ...S.user, ...d.user };
      toast('Details updated.', 'ok');
      renderChrome();
    } catch (err) { showErrors(f, err); }
  });
  $('#pw-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await api('/me/password', { method: 'POST', body: { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value } });
      f.reset(); toast('Password updated.', 'ok');
    } catch (err) { showErrors(f, err); }
  });
  $('#del-btn').addEventListener('click', () => {
    const { root, close } = openModal(`<div class="modal__head"><h3>Delete your account?</h3><button class="modal__close" data-close>${icon('x')}</button></div>
      <div class="modal__body"><p class="small">This permanently removes your account, favourites and requests. It cannot be undone.</p>
      <form class="form" id="del-form"><div class="field"><label for="d-c">Type DELETE to confirm</label><input class="input" id="d-c" name="confirm" autocomplete="off" /><div class="err" data-err="confirm"></div></div>
      <button class="btn btn--danger btn--block" type="submit">Permanently delete</button></form></div>`);
    $('#del-form', root).addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await api('/me', { method: 'DELETE', body: { confirm: ev.target.confirm.value } });
        S.user = null; setToken(null); close(); location.hash = '#/'; renderChrome(); toast('Your account has been deleted.', 'ok');
      } catch (err) { showErrors(ev.target, err); }
    });
  });
}

async function pageRequests() {
  if (!requireAuth()) return;
  const main = $('#main');
  main.innerHTML = `<div class="wrap" style="padding:2.5rem 0 4rem">
    <div class="page-head"><div class="eyebrow">Private</div><h1>My requests</h1><p style="margin-top:.6rem">Only you and the concierge can see these. Statuses update as consent is confirmed.</p></div>
    <div id="req-list">${skeletonGrid(3)}</div></div>`;
  try {
    const d = await api('/requests/mine');
    if (!d.requests.length) {
      $('#req-list').innerHTML = emptyState('No requests yet', 'When you find someone you would like to meet, send a private request and it will appear here.', '<a class="btn btn--primary btn--sm" href="#/discover">Browse introductions</a>');
      return;
    }
    $('#req-list').innerHTML = `<div class="list">${d.requests.map((r) => `
      <div class="card card--flat" style="padding:1.1rem">
        <div style="display:flex;gap:1rem;align-items:flex-start;flex-wrap:wrap">
          <div class="row-item__thumb">${r.profile?.mediaUrl ? `<img src="${attr(r.profile.mediaUrl)}" alt=""/>` : ''}</div>
          <div style="flex:1;min-width:180px">
            <div style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap"><h4 style="margin:0;font-family:var(--serif);font-size:1.3rem">${e(r.profile?.name || 'Listing removed')}</h4><span class="status status--${attr(r.status)}">${e(r.statusLabel)}</span></div>
            <p class="small" style="margin:.25rem 0 0">${e(r.arrangement)}${r.preferredDate ? ' · ' + e(r.preferredDate) : ''}${r.preferredTime ? ' at ' + e(r.preferredTime) : ''}</p>
            <p class="tiny dim" style="margin:.3rem 0 0">Ref ${e(r.ref)} · submitted ${whenTime(r.createdAt)}</p>
            ${r.adminNote ? `<div class="notice" style="margin-top:.7rem">${icon('sparkle', 'icon icon--sm')} Concierge: ${e(r.adminNote)}</div>` : ''}
          </div>
          <div style="display:flex;gap:.4rem;flex-wrap:wrap">
            ${['pending', 'under_review', 'awaiting_consent', 'approved'].includes(r.status) ? `<button class="btn btn--ghost btn--sm" data-wa="${attr(r.id)}">${icon('wa', 'icon icon--sm')} WhatsApp</button><button class="btn btn--quiet btn--sm" data-cancel="${attr(r.id)}">Cancel</button>` : ''}
          </div>
        </div>
      </div>`).join('')}</div>`;
    $$('[data-wa]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const w = await api(`/requests/${b.dataset.wa}/whatsapp`);
        window.open(w.url, '_blank', 'noopener');
        toast('WhatsApp opened with a prepared message.', 'ok');
      } catch (err) { toast(err.message, 'bad'); }
    }));
    $$('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Cancel this request? The concierge will no longer review it.')) return;
      try { await api(`/requests/${b.dataset.cancel}/cancel`, { method: 'POST' }); toast('Request cancelled.', 'ok'); pageRequests(); }
      catch (err) { toast(err.message, 'bad'); }
    }));
  } catch (err) {
    $('#req-list').innerHTML = emptyState('Could not load requests', err.message);
  }
}

async function pageFavorites() {
  if (!requireAuth()) return;
  const main = $('#main');
  main.innerHTML = `<div class="wrap" style="padding:2.5rem 0 4rem"><div class="page-head"><div class="eyebrow">Private</div><h1>My favourites</h1><p style="margin-top:.6rem">Saved quietly. Only you can see this list.</p></div><div id="fav-list">${skeletonGrid(3)}</div></div>`;
  try {
    const d = await api('/favorites');
    $('#fav-list').innerHTML = d.profiles.length ? `<div class="grid">${d.profiles.map(profileCard).join('')}</div>` : emptyState('Nothing saved yet', 'Tap the heart on any listing to keep it here for later.', '<a class="btn btn--primary btn--sm" href="#/discover">Discover introductions</a>');
    bindFavs();
  } catch (err) { $('#fav-list').innerHTML = emptyState('Could not load favourites', err.message); }
}

/* ---------------- content pages ---------------- */
function pageContent(which) {
  const s = S.meta?.settings || {};
  const pages = {
    how: {
      eyebrow: 'The process', title: 'How NIGHTLINK works.',
      body: `
        <p class="lead">NIGHTLINK is not a chat app and not a directory of contact details. It is a small, personally managed introduction service. You tell us who interests you; the concierge does the rest, discreetly and with consent at the centre.</p>
        <div class="steps" style="margin:2.5rem 0">
          ${[
            ['01', 'Join privately', 'Create an account, confirm you are 18+, and browse published listings. Your details never appear publicly.'],
            ['02', 'Choose with care', 'Filter by location, category and live availability. Save favourites. Read the arrangement notes.'],
            ['03', 'Send one request', 'Tell the concierge your preferred arrangement, date and how to reach you. It is saved to your account.'],
            ['04', 'Consent is confirmed', 'The concierge contacts the listed person. Only when they agree is an introduction arranged — never before.']
          ].map(([n, t, d]) => `<div class="step"><div class="step__num">${n}</div><h3>${e(t)}</h3><p>${e(d)}</p></div>`).join('')}
        </div>
        <h2 style="font-size:2rem;margin-top:2rem">Statuses you will see</h2>
        <div class="list" style="margin-top:1.2rem">
          ${[['pending', 'Received by the concierge and queued for review.'], ['under_review', 'Being checked — availability, fit and any questions.'],
             ['awaiting_consent', 'The listed person has been contacted and their consent is being confirmed.'],
             ['approved', 'Both sides agreed. The concierge will share next steps with you.'],
             ['declined', 'It could not go ahead — no reason is shared about the other person.'],
             ['completed', 'The introduction took place and the request is closed.'],
             ['cancelled', 'Cancelled by you or the concierge.']].map(([k, d]) => `<div class="row-item" style="grid-template-columns:auto 1fr"><span class="status status--${k}">${e(S.meta?.statuses?.[k] || k)}</span><p class="small" style="margin:0">${e(d)}</p></div>`).join('')}
        </div>
        <h2 style="font-size:2rem;margin-top:3rem">What NIGHTLINK is not</h2>
        <p>It is not an escort agency, and nothing here is an offer of sexual services. It is a private introduction service for consenting adults. Members may not use it to harass, pressure, coerce or exploit anyone. Reports are reviewed personally and accounts can be closed immediately.</p>
        <div style="display:flex;gap:.8rem;flex-wrap:wrap;margin-top:1.5rem"><a class="btn btn--primary" href="#/discover">Browse introductions</a><a class="btn btn--ghost" href="#/safety">Safety &amp; consent</a></div>`
    },
    safety: {
      eyebrow: 'Standards', title: 'Safety & consent, in detail.',
      body: `
        <p class="lead">${e(s.safety_intro || '')}</p>
        <div class="grid grid--2" style="margin-top:2rem">
          ${[['Written consent for every listing', 'No profile or photograph is published without the explicit, documented consent of the person represented. Consent can be withdrawn at any time and the listing is removed.'],
             ['No public personal data', 'Phone numbers, home addresses, workplaces and live locations are never published. Members communicate only with the concierge.'],
             ['Adults only', 'Every member confirms they are 18+. Listings show an adult age, and any concern about a minor is treated as an emergency.'],
             ['No direct member contact', 'Members cannot message each other on NIGHTLINK. Requests are visible only to their author and the administrator.'],
             ['Right to say no', 'A request is an enquiry, not an agreement. The listed person may decline without explanation, at any time.'],
             ['Moderation', 'Every report is reviewed by the concierge. Listings can be deactivated instantly and accounts suspended.']
          ].map(([t, d]) => `<div class="card card--flat"><h3 style="font-family:var(--sans);font-size:1rem;font-weight:600">${e(t)}</h3><p class="small" style="margin:.4rem 0 0">${e(d)}</p></div>`).join('')}
        </div>
        <h2 style="font-size:2rem;margin-top:3rem">If something feels wrong</h2>
        <p>Stop. Do not send money, do not share documents or banking details, and do not travel to a private address arranged outside the platform. Report the listing using the button on its page — the concierge reads every report personally.</p>
        <div class="notice notice--bad" style="margin-top:1rem">If you or someone else is in immediate danger, contact local emergency services first. NIGHTLINK cannot provide emergency assistance.</div>
        <h2 style="font-size:2rem;margin-top:3rem">Consent withdrawal</h2>
        <p>Anyone represented on NIGHTLINK can ask for their listing to be removed at any time by contacting the concierge. Removal is immediate; associated photographs are deleted from storage.</p>
        <div style="display:flex;gap:.8rem;flex-wrap:wrap;margin-top:1.5rem"><a class="btn btn--primary" href="mailto:${attr(s.contact_email || '')}">Contact the concierge</a><a class="btn btn--ghost" href="#/terms">Read the terms</a></div>`
    },
    privacy: {
      eyebrow: 'Legal', title: 'Privacy notice.',
      body: `<div class="card card--flat"><p style="white-space:pre-line;color:#c8c1d4">${e(s.privacy_text || '')}</p></div>
        <h2 style="font-size:1.8rem;margin-top:2.5rem">What we store</h2>
        <ul class="muted"><li>Account: display name, email, date of birth (for age verification), optional phone.</li><li>Requests: the listing, your arrangement preference, date, note and contact number.</li><li>Favourites and security logs (sign-in and administrative actions).</li></ul>
        <h2 style="font-size:1.8rem;margin-top:2rem">What we never store or publish</h2>
        <ul class="muted"><li>Payment or banking details — NIGHTLINK never asks for them.</li><li>Exact residential addresses or live location.</li><li>Identity documents.</li></ul>
        <h2 style="font-size:1.8rem;margin-top:2rem">Your rights</h2>
        <p>You can correct your details, change your password, or permanently delete your account from the account page. Deletion removes your requests and favourites immediately. Administrative audit entries are retained without personal content.</p>`
    },
    terms: {
      eyebrow: 'Legal', title: 'Terms of use.',
      body: `<div class="card card--flat"><p style="white-space:pre-line;color:#c8c1d4">${e(s.terms_text || '')}</p></div>
        <h2 style="font-size:1.8rem;margin-top:2.5rem">Eligibility</h2><p>You must be at least 18 years old and legally able to enter into this agreement. Accounts found to belong to minors are deleted immediately.</p>
        <h2 style="font-size:1.8rem;margin-top:2rem">Conduct</h2><p>No harassment, coercion, threats, discrimination, or requests for anything unlawful. No attempts to identify or contact listed people outside the platform. No scraping, automation or attempts to access administrator functions.</p>
        <h2 style="font-size:1.8rem;margin-top:2rem">Introductions</h2><p>A request is an enquiry only. Nothing is agreed until the concierge confirms availability and the consent of everyone involved. NIGHTLINK does not guarantee any introduction.</p>
        <h2 style="font-size:1.8rem;margin-top:2rem">Liability</h2><p>NIGHTLINK provides an introduction and coordination service. Members are responsible for their own conduct and safety. To the extent permitted by law, NIGHTLINK is not liable for the actions of members.</p>`
    },
    contact: {
      eyebrow: 'Concierge', title: 'Speak to us directly.',
      body: `<div class="grid grid--2">
        <div class="card"><h3 style="font-family:var(--sans);font-size:1.05rem;font-weight:600">Official WhatsApp</h3><p class="small">The fastest way to reach the concierge. Use the number published here only — anyone else claiming to represent NIGHTLINK is not us.</p>
          <a class="btn btn--primary" href="https://wa.me/${attr((s.whatsapp_number || '').replace(/\D/g, ''))}" target="_blank" rel="noopener">${icon('wa', 'icon icon--sm')} Open WhatsApp</a></div>
        <div class="card"><h3 style="font-family:var(--sans);font-size:1.05rem;font-weight:600">Email</h3><p class="small">For consents, removals, reports and general questions.</p>
          <a class="btn btn--ghost" href="mailto:${attr(s.contact_email || '')}">${e(s.contact_email || '')}</a></div>
      </div>
      <div class="card card--flat" style="margin-top:1.4rem"><h3 style="font-family:var(--sans);font-size:1.05rem;font-weight:600">Hours</h3><p class="small" style="margin:0">${e(s.support_hours || '')} · Requests submitted outside these hours are reviewed the next morning.</p></div>
      <div class="notice" style="margin-top:1.4rem">${icon('shield', 'icon icon--sm')} Never send passwords, one-time codes or payment details to anyone, including the concierge.</div>`
    }
  };
  const pg = pages[which] || pages.how;
  $('#main').innerHTML = `<div class="wrap" style="padding:3rem 0 4rem;max-width:900px"><div class="eyebrow">${e(pg.eyebrow)}</div><h1 style="font-size:clamp(2.2rem,5vw,3.6rem)">${pg.title}</h1><div style="margin-top:2rem">${pg.body}</div></div>`;
}

/* ---------------- admin ---------------- */
async function pageAdmin() {
  const main = $('#main');
  if (!S.user || S.user.role !== 'admin') {
    const initialized = S.meta?.adminInitialized;
    main.innerHTML = `<div class="auth">
      <div class="auth__art"><img src="media/seed-4.svg" alt="" /><div class="auth__quote"><h3>Administrator<br />console.</h3><p>Restricted access. Every action is logged.</p></div></div>
      <div class="auth__box">
        <div class="eyebrow">Restricted</div>
        <h1 style="font-size:clamp(1.9rem,4vw,2.6rem)">${initialized ? 'Administrator sign in.' : 'Initialise NIGHTLINK.'}</h1>
        <p style="margin-top:.6rem">${initialized ? 'Sign in with your administrator account to manage listings and requests.' : 'No administrator exists yet. Create the first one now — this form disappears once an administrator exists.'}</p>
        <form class="form" id="adm-login" novalidate>
          ${initialized ? '' : '<div class="field"><label for="ad-name">Your name</label><input class="input" id="ad-name" name="name" required /></div>'}
          <div class="field"><label for="ad-email">Email</label><input class="input" id="ad-email" name="email" type="email" required /><div class="err" data-err="email"></div></div>
          <div class="field"><label for="ad-pass">Password</label><input class="input" id="ad-pass" name="password" type="password" required /><div class="err" data-err="password"></div></div>
          ${initialized ? '' : '<div class="notice">Choose a strong, unique password of at least 10 characters. It is never shown publicly.</div>'}
          <button class="btn btn--primary btn--block" type="submit">${initialized ? 'Sign in' : 'Create administrator'}</button>
        </form>
        ${initialized ? '' : '<div class="form__foot"><a href="#/" style="color:#d8b4fe">Back to NIGHTLINK</a></div>'}
      </div>
    </div>`;
    const f = $('#adm-login');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = f.querySelector('button'); btn.disabled = true;
      try {
        if (initialized) {
          const d = await api('/auth/login', { method: 'POST', body: { email: f.email.value, password: f.password.value } });
          if (d.user.role !== 'admin') { toast('That account is not an administrator.', 'bad'); btn.disabled = false; return; }
          S.user = d.user; toast('Welcome to the console.', 'ok'); renderChrome(); pageAdmin(); return;
        }
        const d = await api('/auth/bootstrap', { method: 'POST', body: { name: f.name.value, email: f.email.value, password: f.password.value } });
        S.user = d.user; S.meta.adminInitialized = true; toast('Administrator created. You are signed in.', 'ok'); renderChrome(); pageAdmin();
      } catch (err) { showErrors(f, err); btn.disabled = false; }
    });
    return;
  }

  const sections = [['overview', 'Overview', 'sparkle'], ['profiles', 'Listings', 'star'], ['requests', 'Requests', 'lock'], ['members', 'Members', 'user'], ['reports', 'Reports', 'shield'], ['settings', 'Settings', 'clock'], ['logs', 'Activity', 'eye']];
  main.innerHTML = `<div class="admin">
    <aside class="admin__side">
      <div class="admin__brand">NIGHTLINK Console</div>
      <nav class="admin__nav">${sections.map(([k, l, i]) => `<button data-sec="${k}" class="${S.adminSection === k ? 'is-on' : ''}">${icon(i, 'icon icon--sm')} ${l}</button>`).join('')}</nav>
      <div style="margin-top:2rem;padding:0 .8rem"><div class="tiny dim">Signed in as</div><div class="small" style="color:var(--text)">${e(S.user.name)}</div><div class="tiny dim" style="word-break:break-all">${e(S.user.email)}</div>
      <a href="#/" class="btn btn--quiet btn--sm" style="margin-top:.8rem;width:100%">View site</a></div>
    </aside>
    <section class="admin__main" id="admin-main"><div class="skeleton" style="height:300px"></div></section>
  </div>`;
  $$('.admin__nav button').forEach((b) => b.addEventListener('click', () => { S.adminSection = b.dataset.sec; pageAdmin(); }));
  const sec = S.adminSection;
  if (sec === 'overview') await adminOverview();
  else if (sec === 'profiles') await adminProfiles();
  else if (sec === 'requests') await adminRequests();
  else if (sec === 'members') await adminMembers();
  else if (sec === 'reports') await adminReports();
  else if (sec === 'settings') await adminSettings();
  else if (sec === 'logs') await adminLogs();
}

function adminLoading(text = 'Loading…') { $('#admin-main').innerHTML = `<div class="dim small">${e(text)}</div>`; }
function adminFail(err) { $('#admin-main').innerHTML = emptyState('Could not load this section', err.message || 'Please try again.'); }

async function adminOverview() {
  adminLoading();
  try {
    const d = await api('/admin/stats');
    const t = d.totals;
    const maxBar = Math.max(1, ...d.days.map((x) => x.requests));
    $('#admin-main').innerHTML = `
      <div class="admin__head"><div><div class="eyebrow">Overview</div><h2>Tonight at a glance</h2><p class="small" style="margin:.4rem 0 0">${new Date().toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
        <div style="display:flex;gap:.5rem"><button class="btn btn--ghost btn--sm" id="refresh">Refresh</button><button class="btn btn--primary btn--sm" id="new-profile">New listing</button></div></div>
      <div class="kpis">
        ${[['Live listings', t.published, `${t.profiles} total · ${t.expired} expired`], ['Members', t.members, `${t.suspended} suspended`], ['Open requests', t.openRequests, `${t.requests} all time`], ['Open reports', t.reports, `${t.views} profile views`]].map(([l, v, s]) => `<div class="kpi"><span>${l}</span><strong>${v}</strong><em>${s}</em></div>`).join('')}
      </div>
      <div class="grid grid--2">
        <div class="panel"><div class="panel__head"><h3>Requests · last 14 days</h3><span class="tiny dim">${d.days.reduce((a, b) => a + b.requests, 0)} total</span></div>
          <div class="panel__body"><div class="bars">${d.days.map((x) => `<div title="${x.date}: ${x.requests}" style="height:${Math.max(2, (x.requests / maxBar) * 100)}%"></div>`).join('')}</div>
          <div class="tiny dim" style="display:flex;justify-content:space-between;margin-top:.5rem"><span>${e(d.days[0]?.date || '')}</span><span>today</span></div></div></div>
        <div class="panel"><div class="panel__head"><h3>Requests by status</h3></div><div class="panel__body" style="display:grid;gap:.5rem">
          ${Object.entries(d.byStatus).map(([k, v]) => `<div style="display:flex;justify-content:space-between;align-items:center;font-size:.85rem"><span>${e(S.meta?.statuses?.[k] || k)}</span><span class="status status--${k}">${v}</span></div>`).join('')}
        </div></div>
      </div>
      <div class="panel" style="margin-top:1.4rem"><div class="panel__head"><h3>Recent activity</h3><button class="mini" id="all-logs">View all</button></div>
        <div class="panel__body" style="display:grid;gap:.2rem">
          ${d.recent.length ? d.recent.map((l) => `<div class="log-line"><span class="dim">${whenTime(l.created_at)}</span><span><code>${e(l.action)}</code> <span class="dim">· ${e(l.actor_role || 'system')}${l.ip ? ' · ' + e(l.ip) : ''}</span></span></div>`).join('') : '<div class="dim small">No activity yet.</div>'}
        </div></div>`;
    $('#refresh').addEventListener('click', adminOverview);
    $('#new-profile').addEventListener('click', () => profileEditor(null));
    $('#all-logs').addEventListener('click', () => { S.adminSection = 'logs'; pageAdmin(); });
  } catch (err) { adminFail(err); }
}

async function adminProfiles() {
  adminLoading();
  try {
    const d = await api('/admin/profiles');
    $('#admin-main').innerHTML = `
      <div class="admin__head"><div><div class="eyebrow">Listings</div><h2>Manage listings</h2><p class="small" style="margin:.4rem 0 0">Publish only with written consent. Availability expiries are enforced automatically.</p></div>
        <button class="btn btn--primary btn--sm" id="new-profile">New listing</button></div>
      ${d.profiles.length ? `<div class="panel"><div class="table-wrap"><table><thead><tr><th>Listing</th><th>Category</th><th>Location</th><th>Availability</th><th>Status</th><th>Views</th><th></th></tr></thead><tbody>
        ${d.profiles.map((p) => `<tr>
          <td><div class="t-name">${p.mediaUrl ? `<img class="t-thumb" src="${attr(p.mediaUrl)}" alt=""/>` : '<div class="t-thumb"></div>'}<div><strong>${e(p.name)}, ${p.age}</strong><div class="tiny dim">${e(p.slug)}</div></div></div></td>
          <td>${e(p.category)}</td><td>${e(p.location)}${p.area ? `<div class="tiny dim">${e(p.area)}</div>` : ''}</td>
          <td><span class="tiny">${e(p.availability)}</span>${p.availableUntil ? `<div class="tiny dim">until ${when(p.availableUntil)}</div>` : ''}</td>
          <td><span class="status status--${p.status === 'published' ? 'approved' : p.status === 'expired' ? 'declined' : 'pending'}">${e(p.status)}</span>${p.consentConfirmed ? '' : '<div class="tiny" style="color:#fbbf24">consent not recorded</div>'}</td>
          <td>${p.views}</td>
          <td><div class="t-actions">
            <button class="mini" data-edit="${attr(p.id)}">Edit</button>
            ${p.status === 'published' ? `<button class="mini" data-act="deactivate" data-id="${attr(p.id)}">Deactivate</button>` : `<button class="mini" data-act="publish" data-id="${attr(p.id)}">Publish</button>`}
            <button class="mini" data-act="renew" data-id="${attr(p.id)}">Renew</button>
            <button class="mini" data-view="${attr(p.slug)}">View</button>
            <button class="mini mini--danger" data-del="${attr(p.id)}">Delete</button>
          </div></td></tr>`).join('')}
      </tbody></table></div></div>` : emptyState('No listings yet', 'Create the first listing. Publishing requires recorded consent.', '<button class="btn btn--primary btn--sm" id="new-profile2">New listing</button>')}`;
    $('#new-profile')?.addEventListener('click', () => profileEditor(null));
    $('#new-profile2')?.addEventListener('click', () => profileEditor(null));
    $$('[data-edit]').forEach((b) => b.addEventListener('click', () => profileEditor(d.profiles.find((p) => p.id === b.dataset.edit))));
    $$('[data-view]').forEach((b) => b.addEventListener('click', () => { location.hash = `#/p/${b.dataset.view}`; }));
    $$('[data-act]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api(`/admin/profiles/${b.dataset.id}/${b.dataset.act}`, { method: 'POST', body: {} });
        toast('Listing updated.', 'ok'); adminProfiles(); pageAdminRefreshMeta();
      } catch (err) { toast(err.message, 'bad'); }
    }));
    $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Delete this listing permanently? This cannot be undone.')) return;
      try { await api(`/admin/profiles/${b.dataset.del}`, { method: 'DELETE' }); toast('Listing deleted.', 'ok'); adminProfiles(); pageAdminRefreshMeta(); }
      catch (err) { toast(err.message, 'bad'); }
    }));
  } catch (err) { adminFail(err); }
}

function profileEditor(p) {
  const isNew = !p;
  const cats = S.meta.categories;
  const avs = S.meta.availability;
  const locs = S.meta.locations;
  const { root, close } = openModal(`
    <div class="modal__head"><div><div class="eyebrow">${isNew ? 'New listing' : 'Edit listing'}</div><h3>${isNew ? 'Create a listing' : e(p.name)}</h3></div><button class="modal__close" data-close>${icon('x')}</button></div>
    <div class="modal__body"><form class="form" id="pf" style="margin-top:0" novalidate>
      <div class="upload">
        <div class="upload__preview" id="prev">${p?.mediaUrl ? `<img src="${attr(p.mediaUrl)}" alt=""/>` : icon('eye')}</div>
        <div style="flex:1"><div class="label">Photograph</div><div class="tiny dim" style="margin:.2rem 0 .5rem">JPEG/PNG/WebP, resized automatically. Publish only with documented consent.</div>
          <input type="file" id="file" accept="image/jpeg,image/png,image/webp" class="input" style="padding:.5rem;font-size:.8rem" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label for="p-name">Name</label><input class="input" id="p-name" name="name" value="${attr(p?.name || '')}" required /><div class="err" data-err="name"></div></div>
        <div class="field"><label for="p-age">Age (18+)</label><input class="input" id="p-age" name="age" type="number" min="18" max="99" value="${p?.age || ''}" required /><div class="err" data-err="age"></div></div>
      </div>
      <div class="form-row">
        <div class="field"><label for="p-cat">Category</label><select class="select" id="p-cat" name="category">${cats.map((c) => `<option ${p?.category === c ? 'selected' : ''}>${e(c)}</option>`).join('')}</select></div>
        <div class="field"><label for="p-loc">Location</label><select class="select" id="p-loc" name="location">${locs.map((l) => `<option ${p?.location === l ? 'selected' : ''}>${e(l)}</option>`).join('')}</select></div>
      </div>
      <div class="form-row">
        <div class="field"><label for="p-area">Area / neighbourhood (optional)</label><input class="input" id="p-area" name="area" value="${attr(p?.area || '')}" /></div>
        <div class="field"><label for="p-av">Availability</label><select class="select" id="p-av" name="availability">${avs.map((a) => `<option ${p?.availability === a ? 'selected' : ''}>${e(a)}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label for="p-head">Headline</label><input class="input" id="p-head" name="headline" maxlength="120" value="${attr(p?.headline || '')}" placeholder="A single line that sets the mood" /></div>
      <div class="field"><label for="p-bio">Description</label><textarea class="textarea" id="p-bio" name="bio" maxlength="1500" placeholder="Written by the person represented, or approved by them.">${e(p?.bio || '')}</textarea></div>
      <div class="form-row">
        <div class="field"><label for="p-int">Interests (comma separated)</label><input class="input" id="p-int" name="interests" value="${attr((p?.interests || []).join(', '))}" /></div>
        <div class="field"><label for="p-pref">Arrangement notes</label><input class="input" id="p-pref" name="preferences" value="${attr(p?.preferences || '')}" placeholder="e.g. Dinner first, discreet venues only" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label for="p-stat">Status</label><select class="select" id="p-stat" name="status"><option value="draft" ${p?.status === 'draft' ? 'selected' : ''}>Draft (hidden)</option><option value="published" ${p?.status === 'published' ? 'selected' : ''}>Published</option><option value="deactivated" ${p?.status === 'deactivated' ? 'selected' : ''}>Deactivated</option></select></div>
        <div class="field"><label for="p-until">Availability ends</label><input class="input" id="p-until" name="availableUntil" type="datetime-local" value="${p?.availableUntil ? new Date(p.availableUntil).toISOString().slice(0, 16) : ''}" /><span class="hint">Leave blank to use the availability window.</span></div>
      </div>
      <label class="check"><input type="checkbox" name="consent" ${p?.consentConfirmed ? 'checked' : ''} /> I have written consent from this person to publish their listing and photographs.</label>
      <div class="field"><label for="p-cnote">Consent note (private)</label><input class="input" id="p-cnote" name="consentNote" value="${attr(p?.consentNote || '')}" placeholder="e.g. WhatsApp confirmation received 12 Nov" /></div>
      <label class="check"><input type="checkbox" name="featured" ${p?.featured ? 'checked' : ''} /> Feature on the homepage</label>
      <div class="err" data-err="consentConfirmed"></div>
      <div style="display:flex;gap:.6rem;justify-content:flex-end"><button type="button" class="btn btn--quiet" data-close>Cancel</button><button class="btn btn--primary" type="submit">${isNew ? 'Create listing' : 'Save changes'}</button></div>
    </form></div>`, { wide: true });

  const form = $('#pf', root);
  let mediaId = p?.mediaId || null;
  $('#file', root).addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImage(file, 900, 0.82);
      const up = await api('/admin/media', { method: 'POST', body: { dataUrl, alt: form.name.value } });
      mediaId = up.media.id;
      $('#prev', root).innerHTML = `<img src="${attr(up.media.url)}" alt=""/>`;
      toast('Photograph uploaded.', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
    const payload = {
      name: form.name.value, age: Number(form.age.value), category: form.category.value, location: form.location.value,
      area: form.area.value, headline: form.headline.value, bio: form.bio.value, interests: form.interests.value,
      preferences: form.preferences.value, availability: form.availability.value, status: form.status.value,
      availableUntil: form.availableUntil.value ? new Date(form.availableUntil.value).toISOString() : null,
      mediaId, consentConfirmed: form.consent.checked, consentNote: form.consentNote.value, isFeatured: form.featured.checked
    };
    try {
      if (isNew) await api('/admin/profiles', { method: 'POST', body: payload });
      else await api(`/admin/profiles/${p.id}`, { method: 'PATCH', body: payload });
      close(); toast(isNew ? 'Listing created.' : 'Listing saved.', 'ok'); adminProfiles(); pageAdminRefreshMeta();
    } catch (err) { showErrors(form, err); btn.disabled = false; }
  });
}

function resizeImage(file, maxW, quality) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error('Choose a JPEG, PNG or WebP image.'));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be read.')); };
    img.src = url;
  });
}

async function adminRequests() {
  adminLoading();
  try {
    const d = await api('/admin/requests');
    $('#admin-main').innerHTML = `
      <div class="admin__head"><div><div class="eyebrow">Requests</div><h2>Introduction requests</h2><p class="small" style="margin:.4rem 0 0">Approve only after consent is confirmed with the listed person.</p></div>
        <button class="btn btn--ghost btn--sm" id="r-refresh">Refresh</button></div>
      ${d.requests.length ? `<div class="panel"><div class="table-wrap"><table><thead><tr><th>Ref</th><th>Member</th><th>Listing</th><th>Arrangement</th><th>Date</th><th>Status</th><th></th></tr></thead><tbody>
        ${d.requests.map((r) => `<tr>
          <td><strong>${e(r.ref)}</strong><div class="tiny dim">${whenTime(r.createdAt)}</div></td>
          <td>${e(r.member.name)}<div class="tiny dim">${e(r.member.email)}</div></td>
          <td>${e(r.profile?.name || 'removed')}</td>
          <td class="small">${e(r.arrangement)}</td>
          <td class="small">${e(r.preferredDate || '—')}${r.preferredTime ? `<div class="tiny dim">${e(r.preferredTime)}</div>` : ''}</td>
          <td><span class="status status--${attr(r.status)}">${e(r.statusLabel)}</span></td>
          <td><button class="mini" data-open="${attr(r.id)}">Open</button></td></tr>`).join('')}
      </tbody></table></div></div>` : emptyState('No requests yet', 'Member requests will appear here for review.')}`;
    $('#r-refresh').addEventListener('click', adminRequests);
    $$('[data-open]').forEach((b) => b.addEventListener('click', () => requestAdminModal(d.requests.find((r) => r.id === b.dataset.open))));
  } catch (err) { adminFail(err); }
}

function requestAdminModal(r) {
  const next = { pending: ['under_review', 'awaiting_consent', 'declined', 'cancelled'], under_review: ['awaiting_consent', 'approved', 'declined', 'cancelled'], awaiting_consent: ['approved', 'declined', 'cancelled'], approved: ['completed', 'cancelled'], declined: [], completed: [], cancelled: [] }[r.status] || [];
  const labels = S.meta.statuses;
  const { root, close } = openModal(`
    <div class="modal__head"><div><div class="eyebrow">Request ${e(r.ref)}</div><h3>${e(r.profile?.name || 'Listing removed')}</h3></div><button class="modal__close" data-close>${icon('x')}</button></div>
    <div class="modal__body">
      <div style="display:flex;gap:.6rem;flex-wrap:wrap;margin-bottom:1rem"><span class="status status--${attr(r.status)}">${e(r.statusLabel)}</span><span class="chip">${e(r.arrangement)}</span>${r.preferredDate ? `<span class="chip">${e(r.preferredDate)} ${e(r.preferredTime || '')}</span>` : ''}</div>
      <div class="info-grid">
        <div class="info"><span>Member</span><strong>${e(r.member.name)}</strong><div class="tiny dim">${e(r.member.email)}</div></div>
        <div class="info"><span>Contact number</span><strong>${e(r.contactPhone || '—')}</strong></div>
        <div class="info"><span>Submitted</span><strong>${whenTime(r.createdAt)}</strong></div>
        <div class="info"><span>WhatsApp opened</span><strong>${r.whatsappOpenedAt ? whenTime(r.whatsappOpenedAt) : 'Not yet'}</strong></div>
      </div>
      ${r.note ? `<div class="notice" style="margin:1rem 0">${icon('sparkle', 'icon icon--sm')} ${e(r.note)}</div>` : ''}
      <form class="form" id="rf" style="margin-top:1rem">
        <div class="field"><label for="rf-note">Concierge note (visible to the member)</label><textarea class="textarea" id="rf-note" name="adminNote" maxlength="800">${e(r.adminNote || '')}</textarea></div>
        <div class="field"><label for="rf-status">Move to</label><select class="select" id="rf-status" name="status" ${next.length ? '' : 'disabled'}>
          <option value="${attr(r.status)}">Keep ${e(labels?.[r.status] || r.status)}</option>
          ${next.map((s) => `<option value="${s}">${e(labels?.[s] || s)}</option>`).join('')}
        </select>${next.length ? '' : '<span class="hint">This request is closed and cannot be changed.</span>'}</div>
        <button class="btn btn--primary" type="submit" ${next.length ? '' : 'disabled'}>Save</button>
      </form>
      <div class="hr"></div>
      <div class="tiny dim">Consent checklist before approving</div>
      <ul class="small muted" style="padding-left:1.1rem;margin:.4rem 0 0">
        <li>You have spoken with the listed person and they agree to this introduction.</li>
        <li>The member's request is respectful and contains no coercion or unlawful intent.</li>
        <li>No personal contact details beyond what the concierge shares have been exchanged.</li>
      </ul>
    </div>`);
  $('#rf', root).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await api(`/admin/requests/${r.id}`, { method: 'PATCH', body: { status: ev.target.status.value, adminNote: ev.target.adminNote.value } });
      close(); toast('Request updated.', 'ok'); adminRequests();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

async function adminMembers() {
  adminLoading();
  try {
    const d = await api('/admin/members');
    $('#admin-main').innerHTML = `
      <div class="admin__head"><div><div class="eyebrow">Members</div><h2>Registered members</h2><p class="small" style="margin:.4rem 0 0">Suspending an account ends its sessions immediately.</p></div></div>
      ${d.members.length ? `<div class="panel"><div class="table-wrap"><table><thead><tr><th>Member</th><th>Joined</th><th>Last sign-in</th><th>Requests</th><th>Favourites</th><th>Status</th><th></th></tr></thead><tbody>
        ${d.members.map((u) => `<tr>
          <td><strong>${e(u.name)}</strong><div class="tiny dim">${e(u.email)}</div></td>
          <td class="small">${when(u.createdAt)}</td><td class="small">${u.lastLoginAt ? whenTime(u.lastLoginAt) : '—'}</td>
          <td>${u.requestCount}</td><td>${u.favoriteCount}</td>
          <td><span class="status status--${u.status === 'active' ? 'approved' : 'declined'}">${e(u.status)}</span></td>
          <td><div class="t-actions">
            ${u.status === 'active' ? `<button class="mini" data-suspend="${attr(u.id)}">Suspend</button>` : `<button class="mini" data-activate="${attr(u.id)}">Reactivate</button>`}
            <button class="mini mini--danger" data-del="${attr(u.id)}">Delete</button></div></td></tr>`).join('')}
      </tbody></table></div></div>` : emptyState('No members yet', 'Share the site to start receiving registrations.')}`;
    $$('[data-suspend]').forEach((b) => b.addEventListener('click', async () => { await memberAct(b.dataset.suspend, 'suspended'); }));
    $$('[data-activate]').forEach((b) => b.addEventListener('click', async () => { await memberAct(b.dataset.activate, 'active'); }));
    $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Delete this member and all their requests?')) return;
      try { await api(`/admin/members/${b.dataset.del}`, { method: 'DELETE' }); toast('Member deleted.', 'ok'); adminMembers(); }
      catch (err) { toast(err.message, 'bad'); }
    }));
    async function memberAct(id, status) {
      try { await api(`/admin/members/${id}`, { method: 'PATCH', body: { status } }); toast(status === 'suspended' ? 'Member suspended.' : 'Member reactivated.', 'ok'); adminMembers(); }
      catch (err) { toast(err.message, 'bad'); }
    }
  } catch (err) { adminFail(err); }
}

async function adminReports() {
  adminLoading();
  try {
    const d = await api('/admin/reports');
    $('#admin-main').innerHTML = `
      <div class="admin__head"><div><div class="eyebrow">Moderation</div><h2>Reports</h2><p class="small" style="margin:.4rem 0 0">Every report is reviewed personally. Serious concerns take priority.</p></div></div>
      ${d.reports.length ? `<div class="list">${d.reports.map((r) => `<div class="card card--flat" style="padding:1.1rem">
        <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap">
          <div><div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap"><strong>${e(r.profile_name || 'Listing removed')}</strong><span class="status status--${r.status === 'open' ? 'pending' : 'approved'}">${e(r.status)}</span></div>
          <p class="small" style="margin:.4rem 0 0"><strong style="color:var(--text)">${e(r.reason)}</strong>${r.details ? ' — ' + e(r.details) : ''}</p>
          <p class="tiny dim" style="margin:.3rem 0 0">From ${e(r.member_name || 'deleted member')} · ${whenTime(r.created_at)}</p></div>
          <div style="display:flex;gap:.4rem;align-items:flex-start">
            ${r.status === 'open' ? `<button class="mini" data-rep="${attr(r.id)}" data-s="reviewed">Mark reviewed</button><button class="mini mini--danger" data-rep="${attr(r.id)}" data-s="actioned">Action taken</button>` : ''}
          </div>
        </div></div>`).join('')}</div>` : emptyState('No reports', 'Reports from members will appear here.')}`;
    $$('[data-rep]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/admin/reports/${b.dataset.rep}`, { method: 'PATCH', body: { status: b.dataset.s } }); toast('Report updated.', 'ok'); adminReports(); }
      catch (err) { toast(err.message, 'bad'); }
    }));
  } catch (err) { adminFail(err); }
}

async function adminSettings() {
  adminLoading();
  try {
    const d = await api('/admin/settings');
    const s = d.settings;
    $('#admin-main').innerHTML = `
      <div class="admin__head"><div><div class="eyebrow">Configuration</div><h2>Site settings</h2><p class="small" style="margin:.4rem 0 0">Public content, contact details and policy text.</p></div></div>
      <form class="form" id="setf" style="max-width:760px;margin-top:0">
        <div class="form-row"><div class="field"><label for="s-name">Site name</label><input class="input" id="s-name" name="site_name" value="${attr(s.site_name)}" /></div>
        <div class="field"><label for="s-tag">Tagline</label><input class="input" id="s-tag" name="tagline" value="${attr(s.tagline)}" /></div></div>
        <div class="form-row"><div class="field"><label for="s-wa">Official WhatsApp number</label><input class="input" id="s-wa" name="whatsapp_number" value="${attr(s.whatsapp_number)}" placeholder="2348031234567" /><span class="hint">International format, digits only.</span></div>
        <div class="field"><label for="s-mail">Contact email</label><input class="input" id="s-mail" name="contact_email" value="${attr(s.contact_email)}" /></div></div>
        <div class="form-row"><div class="field"><label for="s-hours">Support hours</label><input class="input" id="s-hours" name="support_hours" value="${attr(s.support_hours)}" /></div>
        <div class="field"><label for="s-ann">Announcement banner</label><input class="input" id="s-ann" name="announcement" value="${attr(s.announcement)}" placeholder="Leave blank to hide" /></div></div>
        <div class="field"><label for="s-safety">Safety introduction</label><textarea class="textarea" id="s-safety" name="safety_intro">${e(s.safety_intro)}</textarea></div>
        <div class="field"><label for="s-terms">Terms of use</label><textarea class="textarea" id="s-terms" name="terms_text" style="min-height:160px">${e(s.terms_text)}</textarea></div>
        <div class="field"><label for="s-priv">Privacy notice</label><textarea class="textarea" id="s-priv" name="privacy_text" style="min-height:160px">${e(s.privacy_text)}</textarea></div>
        <label class="check"><input type="checkbox" name="maintenance_mode" ${s.maintenance_mode === '1' ? 'checked' : ''} /> Maintenance mode — members see a short notice; the console stays available.</label>
        <div class="notice">${icon('lock', 'icon icon--sm')} WhatsApp numbers are shown publicly. Never put personal numbers here without consent.</div>
        <div><button class="btn btn--primary" type="submit">Save settings</button></div>
      </form>`;
    $('#setf').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      const body = { site_name: f.site_name.value, tagline: f.tagline.value, whatsapp_number: f.whatsapp_number.value, contact_email: f.contact_email.value, support_hours: f.support_hours.value, announcement: f.announcement.value, safety_intro: f.safety_intro.value, terms_text: f.terms_text.value, privacy_text: f.privacy_text.value, maintenance_mode: f.maintenance_mode.checked ? '1' : '0' };
      try {
        const r = await api('/admin/settings', { method: 'PATCH', body });
        toast('Settings saved.', 'ok');
        S.meta.settings = { ...S.meta.settings, ...r.settings };
        renderChrome();
      } catch (err) { toast(err.message, 'bad'); }
    });
  } catch (err) { adminFail(err); }
}

async function adminLogs() {
  adminLoading();
  try {
    const d = await api('/admin/logs');
    $('#admin-main').innerHTML = `
      <div class="admin__head"><div><div class="eyebrow">Audit</div><h2>Activity log</h2><p class="small" style="margin:.4rem 0 0">${d.total} recorded events. Never includes passwords or private message content.</p></div>
        <a class="btn btn--ghost btn--sm" href="/api/admin/export" id="exp">Export data</a></div>
      <div class="panel"><div class="panel__body">
        ${d.logs.map((l) => `<div class="log-line"><span class="dim">${whenTime(l.created_at)}</span><span><code>${e(l.action)}</code> <span class="dim">· ${e(l.actor_role || 'system')}${l.entity ? ' · ' + e(l.entity) : ''}${l.ip ? ' · ' + e(l.ip) : ''}</span>${l.meta ? `<div class="tiny dim">${e(JSON.stringify(l.meta))}</div>` : ''}</span></div>`).join('') || '<div class="dim small">No activity yet.</div>'}
      </div></div>`;
    $('#exp')?.addEventListener('click', (ev) => {
      if (window.NL_LOCAL) {
        ev.preventDefault();
        api('/admin/export').then((data) => {
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'nightlink-export.json'; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }).catch((err) => toast(err.message, 'bad'));
      }
    });
  } catch (err) { adminFail(err); }
}

async function pageAdminRefreshMeta() {
  try {
    const m = await api('/meta');
    S.meta = { ...S.meta, ...m };
    renderChrome();
  } catch {}
}

/* ---------------- logout / gate / routing ---------------- */
async function doLogout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch {}
  setToken(null); S.user = null; closeModal(); renderChrome();
  toast('Signed out.', 'ok');
  location.hash = '#/';
  renderRoute();
}

function ageGate() {
  const root = $('#agegate');
  if (S.gate) { root.hidden = true; return; }
  root.hidden = false;
  root.innerHTML = `<div class="gate__box">
    <div class="logo" style="justify-content:center;margin-bottom:1rem"><span class="logo__mark">NL</span><span>NIGHTLINK<small>PRIVATE INTRODUCTIONS</small></span></div>
    <h2>Adults only.</h2>
    <p>This is a private introduction service for people aged 18 and over. By continuing you confirm you are at least 18 and that viewing this content is legal where you live.</p>
    <div class="gate__actions">
      <button class="btn btn--primary btn--lg btn--block" id="gate-yes">I am 18 or older — enter</button>
      <a class="tiny dim" href="#/underage" id="gate-no" style="margin-top:.4rem">I am under 18</a>
    </div>
    <p class="tiny dim" style="margin-top:1rem">No public contact details. Every introduction is coordinated with consent.</p>
  </div>`;
  $('#gate-yes').addEventListener('click', () => {
    try { localStorage.setItem('nl_age_ok', '1'); } catch {}
    S.gate = true; root.hidden = true;
    if (location.hash === '#/underage') location.hash = '#/';
  });
}

function parseRoute() {
  const raw = (location.hash || '#/').replace(/^#/, '') || '/';
  const [pathPart, qs] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  return { path: '/' + parts.join('/'), parts, query: new URLSearchParams(qs || '') };
}

function initReveals() {
  $$('.reveal').forEach((el, i) => {
    if (el.classList.contains('in')) return;
    setTimeout(() => el.classList.add('in'), 70 * i + 60);
  });
}

async function renderRoute() {
  const { parts } = parseRoute();
  S.drawer = false;
  renderChrome();
  window.scrollTo({ top: 0 });
  const root = parts[0] || '';
  try {
    if (!root) return await pageHome();
    if (root === 'discover') return await pageDiscover();
    if (root === 'p' && parts[1]) return await pageProfile(parts[1]);
    if (root === 'login') return pageLogin();
    if (root === 'register') return pageRegister();
    if (root === 'account') return pageAccount();
    if (root === 'requests') return await pageRequests();
    if (root === 'favorites') return await pageFavorites();
    if (root === 'how-it-works') return pageContent('how');
    if (root === 'safety') return pageContent('safety');
    if (root === 'privacy') return pageContent('privacy');
    if (root === 'terms') return pageContent('terms');
    if (root === 'contact') return pageContent('contact');
    if (root === 'admin') return await pageAdmin();
    if (root === 'underage') return pageUnderage();
    return pageNotFound();
  } catch (err) {
    console.error(err);
    $('#main').innerHTML = `<div class="wrap section">${emptyState('Something went wrong', err.message || 'Please try again.', '<a class="btn btn--ghost" href="#/">Return home</a>')}</div>`;
  } finally {
    initReveals();
  }
}

function pageUnderage() {
  $('#main').innerHTML = `<div class="wrap section center"><div class="eyebrow" style="justify-content:center">18+</div><h1>This site is for adults.</h1><p class="lead" style="margin:1rem auto 2rem">NIGHTLINK is only available to people aged 18 or over. Please close this page.</p><a class="btn btn--ghost" href="https://www.google.com">Leave NIGHTLINK</a></div>`;
}

function pageNotFound() {
  $('#main').innerHTML = `<div class="wrap section center"><div class="eyebrow" style="justify-content:center">404</div><h1>This page slipped away.</h1><p class="lead" style="margin:1rem auto 2rem">The link may be old, or the listing may have expired.</p><a class="btn btn--primary" href="#/discover">Browse introductions</a></div>`;
}

/* ---------------- boot ---------------- */
async function boot() {
  if (window.NIGHTLINK_STANDALONE && !window.NL_LOCAL) {
    try {
      const mod = await import('./demo.js');
      if (mod && mod.ready) await mod.ready;
    } catch (err) { console.error('demo init failed', err); }
  }
  ageGate();
  window.addEventListener('scroll', () => {
    const t = $('#topbar');
    if (t) t.classList.toggle('is-stuck', window.scrollY > 10);
  }, { passive: true });

  try {
    const m = await api('/meta');
    S.meta = m;
  } catch {
    S.meta = { settings: { site_name: 'NIGHTLINK', tagline: 'Meet. Connect. Make Tonight Count.' }, categories: [], availability: [], locations: [], counts: { profiles: 0 }, statuses: {} };
  }
  try {
    const me = await api('/me');
    S.user = me.user;
  } catch { S.user = null; }

  await renderRoute();
  window.addEventListener('hashchange', renderRoute);

  const ann = S.meta?.settings?.announcement;
  if (ann) {
    const bar = document.createElement('div');
    bar.className = 'strip';
    bar.style.borderTop = '0';
    bar.innerHTML = `<div class="wrap small" style="text-align:center">${e(ann)}</div>`;
    $('#topbar').insertAdjacentElement('afterend', bar);
  }
}

document.addEventListener('DOMContentLoaded', boot);
