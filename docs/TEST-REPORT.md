# NIGHTLINK — Test Report

**Date:** 10 December 2026
**Build:** NIGHTLINK 1.0.0 (`package.json`), source at repository root
**Environment:** Node.js v24.22.3, Chromium (headless), Alpine Linux on Android via Buddy Linux

Everything below was executed against the real application. No test stubs the domain logic,
the database, the authentication or the HTTP layer.

---

## Summary

| Suite | Command | Result |
| --- | --- | --- |
| Domain and HTTP tests | `node --test tests/` | **28 / 28 passed** |
| Browser journey (server edition) | `node scripts/ui-smoke.mjs` | **37 / 37 passed** |
| Browser journey (standalone build) | `node scripts/ui-smoke-standalone.mjs` | **13 / 13 passed** |
| **Total** | | **78 / 78 passed** |

Raw output is stored in `docs/ui-smoke.json` and `docs/ui-smoke-standalone.json`.
Screenshots are in `docs/screenshots/`.

---

## 1. Domain and HTTP tests — 28 passed

`tests/api.test.js` (21 tests) drives the real router against a real in-memory SQLite
database. `tests/http.test.js` (7 tests) boots the Express server on a port, speaks HTTP with
a cookie jar, and inspects headers, cookies and persistence.

| # | Test | What it proves |
| --- | --- | --- |
| 1 | Registration validates age, terms and password strength | Under-18, unaccepted terms and weak passwords are refused with field-level errors |
| 2 | Login rejects wrong password and unknown email without leaking which | Identical error and timing-independent response for both cases |
| 3 | Passwords are stored as salted PBKDF2 hashes, never plaintext | Stored value matches `pbkdf2$sha256$210000$…`, unique salt per user, verifies correctly |
| 4 | Role-based access control on every admin route | A member token gets `403` on listings, media, requests, members, reports, settings, logs and export |
| 5 | Bootstrap creates the first admin once and only once | First call succeeds; every later call is refused even with valid input |
| 6 | Public listing excludes drafts and deactivated profiles | Drafts are absent from list, featured and detail; admin still sees them |
| 7 | Members cannot see each other's favourites or requests | Two members, separate scopes, no cross-read |
| 8 | Duplicate open requests are refused, cancelled requests can be re-sent | One live request per member per listing |
| 9 | Requests cannot target unavailable or expired listings | `Unavailable` and past-window listings are refused |
| 10 | WhatsApp link is generated but never claims delivery | Normalised number, encoded message, response carries `delivered: false` |
| 11 | Admin profile publishing requires recorded consent | Publish without attestation returns `409 consent_required`; record consent and it succeeds |
| 12 | Profile lifecycle: deactivate, renew and delete | Each transition leaves the expected state and audit entry |
| 13 | Availability expiry is enforced automatically | Expired windows flip to unavailable without a background worker |
| 14 | Admin request transitions follow the workflow and terminal states lock | Legal moves succeed; illegal moves and moves out of terminal states fail |
| 15 | Suspension blocks login and kills existing sessions | Live cookie stops working immediately |
| 16 | Account deletion removes requests and favourites | No orphaned rows, session cleared |
| 17 | Password change invalidates other sessions | Old token rejected, new token works |
| 18 | Upload validation rejects unsupported and oversized payloads | MIME allow-list and 900 KB ceiling enforced server-side |
| 19 | Settings validation and maintenance mode | Bad WhatsApp input normalised/rejected; maintenance returns `503` for members but not admin |
| 20 | Search is parameterised against SQL injection | Injection payloads return empty results, schema intact |
| 21 | Report flow is created privately and moderated | Member sees own report only; admin can mark reviewed/actioned |
| 22 | Anonymous visitors can browse but not act | Public listings `200`, favourites/requests `401` |
| 23 | Health endpoint and security headers | CSP, `X-Content-Type-Options`, frame denial, referrer policy present |
| 24 | Static assets, SPA fallback and unknown API routes | Deep links serve the app; unknown API paths return JSON `404` |
| 25 | CSRF protection rejects mutations without the custom header | Missing `x-nightlink` header → `403` |
| 26 | Full member journey over HTTP with cookies | Register → browse → favourite → request → track → sign out, one cookie jar |
| 27 | Media upload served back with right type and cache policy | `image/png`, correct length, immutable cache header |
| 28 | Database persists across restarts | Write, stop server, start new process, data still present |

## 2. Browser journey, server edition — 37 passed

Driven through the Chrome DevTools Protocol in headless Chromium at 1440×900, then 390×844.
The script starts its own server on a temporary port with a freshly seeded database and
deletes both afterwards, so it never touches development data.

Verified end to end:

- Age gate appears before any content, records the answer, and persists it
- Homepage featured cards render with images loaded from `/media`; live listing count present
- Discover returns all 9 published listings; category filter narrows to *Overnight*; text
  search narrows to *Lekki · Admiralty Way*
- Profile detail shows availability and a single request action
- **No phone number, exact address or live location appears on a public profile**
- Favouriting while signed out redirects to sign in
- Registration creates a real account and signs the member in
- Favourite is saved and appears on the favourites page
- A request is created with a reference (`NL-…`)
- WhatsApp is offered with the explicit statement that opening it does not confirm delivery
- The member sees only their own request and its status
- Sign out works; `#/admin` is gated for anonymous visitors
- First administrator can be initialised from the UI
- Overview shows live counts; audit log records actions; listings table shows 9 rows
- Publishing without recorded consent is refused; the same listing publishes once consent is
  recorded
- Concierge sees the member request; status advances through the workflow
- Member directory lists the registered member
- Settings save and the site reflects the change; audit log includes admin actions
- Member sees the concierge note and the new status
- Mobile layout fits a 390 px viewport; the mobile menu opens
- Unknown routes render the styled 404 page
- **No uncaught JavaScript errors during the whole journey**

## 3. Standalone (GitHub Pages) build — 13 passed

The static build is served over plain HTTP and driven in a fresh browser profile.

- Age gate renders before the app
- SQLite/WASM backend starts in the browser with no failure notice
- Sample listings are seeded locally and images are embedded data URLs
- Registration works against the local database
- A request is stored with a reference
- Session and database survive a full page reload
- The saved request is still present after reload
- Administrator console works in the browser edition and sees the request
- A second member registered in the same browser cannot see the first member's request
- No uncaught JavaScript errors

---

## Screenshots

| File | Screen |
| --- | --- |
| `01-age-gate.png` | 18+ gate |
| `02-home.png` | Home, desktop |
| `03-discover.png` | Browse and filters |
| `04-request-received.png` | Private request receipt with reference |
| `05-admin-overview.png` | Admin overview |
| `06-admin-requests.png` | Admin request queue |
| `07-mobile-home.png` | Home, 390 px |
| `08-standalone-home.png` | Standalone build |
| `09-standalone-admin.png` | Standalone admin console |

---

## Known limitations

These are stated plainly rather than hidden.

1. **Permanent free multi-user hosting is not available without an account.** The project did
   not have access to a hosting provider account, and creating one needs an email address and
   a captcha, which cannot be done on the user's behalf. What is deployed is the static
   edition on GitHub Pages: a real, working application per browser, not a shared service.
   The server edition runs anywhere Node runs, and `render.yaml` and a `Dockerfile` are
   included, but a durable instance needs either a free plan that resets storage or a cheap
   machine with a disk. `DEPLOYMENT.md` documents both without pretending otherwise.
2. **No SMS/email delivery.** Nothing in the product sends messages. The WhatsApp option
   opens WhatsApp with a pre-filled message and explicitly does not claim the message was
   sent. There is no notification system beyond the member's request page.
3. **Payments are out of scope.** There is no checkout, no subscription and no card handling.
4. **Photos are stored in SQLite.** Fine for a concierge-managed catalogue of this size;
   a CDN or object store would be the next step at scale.
5. **Rate limiting is in-memory.** It resets on restart and is per-process, so a multi-instance
   deployment would need a shared store.
6. **No email verification or password reset by email.** An admin can reset a member's
   password through the console; there is no self-service email loop, because no mail service
   is configured.
7. **Sample listings are fictional**, and their artwork is generated abstract SVG. No
   photographs of real people are included.
8. **The seeded WhatsApp number and contact email are placeholders** and must be replaced in
   Settings before real use.
9. **The UI smoke tests use Chromium.** Safari and Firefox were not exercised; the app uses
   standard ES modules and CSS and is expected to work there, but that is not a measured
   claim.

## Reproducing

```bash
npm install
npm test
node scripts/ui-smoke.mjs
npm run build:demo
node scripts/ui-smoke-standalone.mjs
```

Each browser script starts and stops its own server and browser profile and prints a pass/fail
line per check.
