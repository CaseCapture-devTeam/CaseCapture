/* global process, console */
// Developer tool: writes docs/round-25-preview/sample-illustrations*.html (every drawing kind for several test mouths).
// Usage (from apps/web):  node scripts/sample-art-sheet.mjs [--only=ortho,implant] [--out=<folder>] [--cols=4]
// Then take a picture of the page with a headless browser, for example Edge:
//   msedge --headless --disable-gpu --screenshot=out.png --window-size=1900,6000 file:///.../sample-illustrations.html
import { tsImport } from 'tsx/esm/api';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const arg = (name, d) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? `--${name}=${d}`).split('=')[1];
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, arg('out', '../../../docs/round-25-preview'));
const only = arg('only', '') ? arg('only', '').split(',') : undefined;
const cols = Number(arg('cols', 4));
const { buildSheet } = await tsImport('../src/features/sample/art/sheet.ts', import.meta.url);
mkdirSync(out, { recursive: true });
for (const lang of ['en', 'ar']) {
  const file = resolve(out, lang === 'en' ? 'sample-illustrations.html' : 'sample-illustrations-ar.html');
  writeFileSync(file, buildSheet({ lang, only, cols }), 'utf8');
  console.log('wrote', file);
}
