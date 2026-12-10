# Deploying NIGHTLINK

NIGHTLINK ships in two editions. They share the same UI and the same server-side
authorisation core, and they have genuinely different hosting needs. This document explains
what each one is, how to put it online, and where the honest limits are.

| | Static edition (`dist/`) | Server edition (repository root) |
| --- | --- | --- |
| Backend | SQLite/WASM inside the browser | Node + SQLite on a server |
| Storage | IndexedDB, per browser | One database file on the server |
| Accounts | Real, but local to that browser | Real and shared between all users |
| Cost | Free forever (GitHub Pages) | Free tier with caveats, or ~$5/month |
| Best for | Public preview, design review, offline demo | Actual use by several members and an admin |

The static edition is not a mock: registration, password hashing, the request workflow,
admin actions and persistence all run for real. What it cannot do is share one database
between devices — each browser is its own island. A real introduction service needs the
server edition.

---

## 1. Static edition on GitHub Pages (free, permanent)

The build in `dist/` is ready to publish.

```bash
npm install
npm run build:demo
```

Then publish the contents of `dist/` to a `gh-pages` branch (`.nojekyll` is included so
GitHub serves the files unchanged):

```bash
git subtree push --prefix dist origin gh-pages
```

Or, with the GitHub CLI, create the repository and enable Pages:

```bash
gh repo create nightlink --public --source=. --push
gh api -X POST repos/:owner/nightlink/pages \
  -f 'source[branch]=gh-pages' -f 'source[path]=/'
```

The site appears at `https://<user>.github.io/nightlink/`. No build step, server or
database is needed, and it does not expire.

### What the static edition does and does not do

- Works: age gate, browsing and filtering, registration, login, favourites, real requests,
  the full admin console, photo upload, settings, audit log, persistence across reloads.
- Per-browser: two visitors do not see each other's listings or requests. Clearing site data
  resets that browser to the seed content.
- The first visitor to `#/admin` in a given browser initialises that browser's administrator.
  That is the intended behaviour for a local edition, and it is why the static build must not
  be presented as the shared production service.
- Everything stays on the device; no data is sent anywhere.

This is the edition linked as the **live demo**. It is a real, working application, but it is
a demonstration of the product, not a multi-tenant deployment.

---

## 2. Server edition — the real multi-user service

### Locally, or on any machine with Node 20+

```bash
npm install
npm run seed                                   # optional sample listings
node scripts/create-admin.js you@example.com "Your Name"
PORT=3000 DATA_DIR=./data npm start
```

Open `http://localhost:3000`. The SQLite file lives at `$DATA_DIR/nightlink.sqlite`.

### Docker

```bash
docker build -t nightlink .
docker run -d -p 3000:3000 -v nightlink-data:/data \
  -e DATA_DIR=/data -e NODE_ENV=production --name nightlink nightlink
docker exec -it nightlink node scripts/create-admin.js you@example.com "Your Name"
```

### Render (free tier available)

`render.yaml` in the repository is a ready blueprint. Push the repository to GitHub, then in
Render choose **New → Blueprint** and point it at the repository.

Honest caveats for Render's free plan:

- The service sleeps after ~15 minutes without traffic and takes ~1 minute to wake.
- The free plan has **no persistent disk**. Every deploy or idle restart resets the database
  to empty. That is fine for trying the service, not for real members.
- Durable use needs either the Starter plan plus a 1 GB disk mounted at `/data`
  (a few dollars a month), or any small VPS.
- Free instances are served over HTTPS on `*.onrender.com`, so secure cookies work as-is.

`render.yaml` is written for the paid-disk configuration (a 1 GB disk at `/data`), because
that is the only configuration where a real deployment keeps its data. Remove the `disk:`
block if you only want to try the free tier and accept the resets.

### Any VPS (smallest honest option)

A €4–5/month instance with 512 MB RAM is enough. Point a domain at it, run behind Caddy or
nginx for HTTPS, keep `NODE_ENV=production`, and back up `nightlink.sqlite` on a schedule:

```bash
# /etc/cron.daily/nightlink-backup
sqlite3 /srv/nightlink/data/nightlink.sqlite ".backup '/srv/backups/nightlink-$(date +%F).sqlite'"
```

Because SQLite is a single file, a backup is a file copy — no dump tooling, no separate
database server.

### Why not a free "always on" host with a database?

Most free tiers either sleep, reset storage, or require a managed database that itself has no
permanent free plan. Rather than promise something that silently loses members' requests, the
project ships a configuration that is free to preview and cheap to run for real. Nothing in
the application requires a paid dependency; the cost is only the machine that keeps the file.

---

## 3. First administrator

There are two ways, and neither puts credentials in the source tree.

**Command line (recommended for a server).** Run once, note the password printed, discard it
after signing in and changing it:

```bash
node scripts/create-admin.js you@example.com "Your Name"
# or choose your own:
ADMIN_PASSWORD='a long passphrase' node scripts/create-admin.js you@example.com "Your Name"
```

`DATA_DIR` must match the directory the server uses.

**First-run form.** Visit `/#/admin` on a fresh database. The page shows an initialisation
form because no administrator exists. The endpoint behind it (`POST /api/auth/bootstrap`) is
permanently disabled the moment the first administrator is created, so it cannot be used
later to take over the site.

There is no default account and no seed password. The `owner@nightlink.test` account used by
the automated tests exists only in throwaway test databases.

---

## 4. Production checklist

- [ ] `NODE_ENV=production` (enables HSTS).
- [ ] Serve over HTTPS. Session cookies are `HttpOnly` and `SameSite=Lax`; put the app behind
      a TLS-terminating proxy and keep `trust proxy` semantics in mind if you customise it.
- [ ] Change the default WhatsApp number, contact email and support hours in
      **Admin → Settings**. The seeded number is a placeholder and is never published to
      members' screens — it is only used to build the hand-off link.
- [ ] Replace the sample listings and generated artwork with real, consent-recorded content,
      or delete them.
- [ ] Keep `data/` out of version control (it already is, via `.gitignore`).
- [ ] Schedule the SQLite backup shown above.
- [ ] Review the terms, privacy and safety copy in Settings — the defaults are sensible but
      are not legal advice.
