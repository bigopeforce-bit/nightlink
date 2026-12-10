#!/usr/bin/env node
// Builds the standalone (static hosting) edition into dist/.
// The same UI and the same domain core run in the browser on a WASM SQLite database.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const copy = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(DIST, to), { recursive: true });
copy('public', '.');
fs.mkdirSync(path.join(DIST, 'core'), { recursive: true });
for (const f of ['db.js', 'router.js', 'crypto.js', 'seed.js', 'art.js']) {
  fs.copyFileSync(path.join(ROOT, 'src', 'core', f), path.join(DIST, 'core', f));
}
fs.mkdirSync(path.join(DIST, 'vendor'), { recursive: true });
for (const f of ['sql-wasm.js', 'sql-wasm.wasm']) {
  fs.copyFileSync(path.join(ROOT, 'node_modules', 'sql.js', 'dist', f), path.join(DIST, 'vendor', f));
}

const indexPath = path.join(DIST, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
html = html.replace('<head>', '<head>\n  <script>window.NIGHTLINK_STANDALONE = true;</script>');
html = html.replace('<meta name="description"', '<meta name="description" data-standalone="true"');
fs.writeFileSync(indexPath, html);

// Correct absolute paths inside app.js for a project-scoped GitHub Pages URL.
const appPath = path.join(DIST, 'app.js');
let app = fs.readFileSync(appPath, 'utf8');
app = app.replace(/"\/media\/seed-(\d)\.svg"/g, '"media/seed-$1.svg"');
app = app.replace("import('/demo.js')", "import('./demo.js')");
fs.writeFileSync(appPath, app);

const readme = `NIGHTLINK — standalone preview build
------------------------------------
This folder is the static build deployed to GitHub Pages. It contains the complete
application UI plus the domain core compiled to WebAssembly SQLite. Data is stored in
your browser (IndexedDB) and never leaves the device.

The full multi-user edition (Node + SQLite, server-side sessions and authorisation)
lives in the repository root. See README.md and DEPLOYMENT.md.
`;
fs.writeFileSync(path.join(DIST, 'README.txt'), readme);
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
console.log('Standalone build written to dist/');
