# NIGHTLINK

**Private introductions. Consent first.**

NIGHTLINK is a complete, working adults-only (18+) introduction platform. Members browse
curated listings and send one private request to the concierge; the concierge — the only
administrator role — owns every listing, photo, availability window, request decision and
member account. Members never publish listings, never upload photos, never reach admin
functions, and never see another member's requests.

**Live demo:** https://bigopeforce-bit.github.io/nightlink/ — the standalone edition, a real
working application in each browser (see `DEPLOYMENT.md` for what that does and does not share).

Nothing here is simulated. Registration, sessions, authorisation, image upload, request
workflow, expiry, moderation, audit logging and the WhatsApp hand-off are real and covered
by the automated suites in `tests/`.

---

## What is in this repository

| Path | Contents |
| --- | --- |
| `src/core/auth.js`-style modules under `src/core/` | Database schema, password hashing, the entire HTTP API as one isomorphic router |
| `src/server.js` | Express host: security headers, sessions, CSRF, media streaming, SPA fallback, persistence |
| `public/` | The single-page app — member site and admin console, no build step |
| `scripts/` | Seed, admin bootstrap, asset generation, standalone build, UI smoke tests |
| `tests/` | 28 automated domain, RBAC and live-HTTP tests |
| `dist/` | Built standalone edition (static hosting, WASM SQLite, browser storage) |
| `docs/` | Test report, UI smoke results, screenshots |

The application logic lives in exactly one place — `src/core/router.js` — and is mounted by
both the Node server and the standalone browser edition. Authorisation is therefore written
once and exercised by the same tests in both environments.

---

## Requirements

- Node.js 20 or newer (developed and tested on Node 24)
- No external database, no build tools, no paid services

## Run it

```bash
npm install
npm run seed                 # optional: 9 sample consent-recorded listings
node scripts/create-admin.js you@example.com "Your Name"
npm start                    # http://localhost:3000
```

`create-admin.js` prints a generated password **once**. Set `ADMIN_PASSWORD` to choose your
own. The same account can be created from the UI: the first visitor to `#/admin` sees an
initialisation form, and `POST /api/auth/bootstrap` is permanently disabled as soon as one
administrator exists.

Environment variables: `PORT` (default 3000), `HOST` (default 0.0.0.0), `DATA_DIR`
(default `./data`), `NODE_ENV=production` (enables HSTS).

## Test it

```bash
npm test                     # 28 API + HTTP tests
node scripts/ui-smoke.mjs    # 37 browser checks, spawns its own server and database
node scripts/build-demo.js
node scripts/ui-smoke-standalone.mjs   # 13 checks against the static build
```

See `docs/TEST-REPORT.md` for the full results and the list of known limitations.

---

## The two roles

### Member

- Register and sign in (18+ declaration, terms acceptance, date of birth validated server-side)
- Browse, search and filter published listings by location, category, availability and text
- View a listing's description, category, general area, availability and preferences
- Save and remove favourites
- Submit **one private request** per listing to the concierge (never to the person listed)
- Track request status, read the concierge's notes, cancel a pending request
- Request the WhatsApp hand-off — the app opens WhatsApp with a formatted message and never
  claims the message was delivered
- Change name/password, export nothing, delete the account and its sessions

### Administrator

- Dashboard: listings, members, open requests, reports, 30-day request trend, recent activity
- Listings: create, edit, duplicate, publish, deactivate, renew an expired window, delete
- Photos: upload (JPEG/PNG/WebP, resized client-side, validated server-side, max 900 KB)
- Availability windows with automatic expiry; an expired listing leaves public view
- Publishing requires recorded written consent from the person represented (attested in the
  editor and stored on the listing); publishing without it is refused with `409`
- Requests: review, move through the workflow, leave a member-visible note, complete, decline
- Members: search, view activity, suspend (kills live sessions instantly), reactivate, delete
- Reports: read member reports, mark reviewed or actioned
- Settings: site name, tagline, WhatsApp number, contact email, support hours, announcement,
  minimum age, safety copy, terms, privacy, maintenance mode
- Audit log of every administrative and account action, plus a JSON data export

## Request lifecycle

```
pending → under_review → awaiting_consent → approved → completed
   └──────────┴──────────────┴──────────────┴─→ declined
   └──────────┴──────────────┴──────────────┴─→ cancelled
```

Terminal states are locked server-side. Every transition is authorised, validated and logged.

## Security

- Passwords: PBKDF2-SHA256, 210,000 iterations, per-user 16-byte salt, stored as
  `pbkdf2$sha256$<iterations>$<salt>$<hash>`; constant-time comparison on verify
- Sessions: 32 random bytes, only the SHA-256 hash is stored; `HttpOnly`, `SameSite=Lax`
  cookie, 7-day expiry, rotated on password change, revoked on suspension or deletion
- Role checks on the server for every admin route — never in the client
- CSRF: mutations require the `x-nightlink: 1` header and a same-origin `Origin`
- XSS: all user content is escaped before it reaches the DOM; CSP, `nosniff`, frame denial,
  referrer policy and HSTS (in production) are set by Helmet
- Input validation and normalisation on every field; parameterised SQL throughout
- Rate limiting on authentication and request creation; maintenance mode refuses member
  traffic while leaving the admin able to work
- No phone numbers, exact addresses or live locations are ever exposed publicly — the
  public API does not return them at all

## Consent and safety

NIGHTLINK is introductions only. Every listing carries a consent attestation before it can
be published, every request is reviewed by a human before anything moves forward, and
members are told plainly that opening WhatsApp does not confirm delivery. Listings use
generated abstract artwork in the sample data — no photographs of real people ship with the
project.

## Standalone edition

`npm run build:demo` writes `dist/`, a static build of the same UI with the same domain core
running on SQLite compiled to WebAssembly, persisted in IndexedDB. It is the edition deployed
to GitHub Pages. It is a genuine working single-browser edition — registrations, requests,
admin actions and persistence are real — but each browser has its own database, so it is not
a shared multi-user service. The Node edition is the multi-user one. `DEPLOYMENT.md` explains
both honestly.
