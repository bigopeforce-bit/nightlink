#!/usr/bin/env node
// Generates the static artwork used by the landing page and writes it to public/media.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { artSvg } from '../src/core/art.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(__dirname, '..', 'public', 'media');
fs.mkdirSync(out, { recursive: true });
for (let i = 0; i < 8; i++) {
  fs.writeFileSync(path.join(out, `seed-${i + 1}.svg`), artSvg(i));
}
console.log('Artwork generated in public/media');
