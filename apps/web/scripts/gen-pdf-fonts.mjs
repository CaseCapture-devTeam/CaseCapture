/**
 * Builds the two Arabic fonts the PDF export embeds (public/fonts/plexar-400.ttf, plexar-700.ttf).
 *
 * The app already ships IBM Plex Sans Arabic as WOFF through @fontsource/ibm-plex-sans-arabic, but a PDF library
 * needs a plain TrueType file. A WOFF 1.0 file is the same font with each table zlib-compressed, so this script just
 * unpacks every table and writes them back inside an ordinary sfnt container (nothing is re-drawn or re-hinted, the
 * GSUB / GPOS / GDEF shaping tables are carried over byte for byte).
 *
 * Run from apps/web:  node scripts/gen-pdf-fonts.mjs
 * Licence of the font: SIL Open Font License 1.1 (see public/fonts/plexar-OFL.txt).
 */
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import process from 'node:process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'public', 'fonts');
const pkgDir = dirname(require.resolve('@fontsource/ibm-plex-sans-arabic/package.json'));

/** WOFF 1.0 bytes → sfnt (TrueType / OpenType) bytes. */
export function woffToSfnt(buf) {
  if (buf.toString('latin1', 0, 4) !== 'wOFF') throw new Error('not a WOFF 1.0 file');
  const flavor = buf.readUInt32BE(4);
  const numTables = buf.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < numTables; i++) {
    const p = 44 + i * 20;
    const tag = buf.toString('latin1', p, p + 4);
    const offset = buf.readUInt32BE(p + 4);
    const compLength = buf.readUInt32BE(p + 8);
    const origLength = buf.readUInt32BE(p + 12);
    const checksum = buf.readUInt32BE(p + 16);
    const raw = buf.subarray(offset, offset + compLength);
    const data = compLength < origLength ? inflateSync(raw) : Buffer.from(raw);
    if (data.length !== origLength) throw new Error(`table ${tag}: length mismatch`);
    tables.push({ tag, data, checksum });
  }
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1)); // the sfnt directory must be sorted by tag
  let searchRange = 1;
  let entrySelector = 0;
  while (searchRange * 2 <= numTables) {
    searchRange *= 2;
    entrySelector++;
  }
  searchRange *= 16;
  const rangeShift = numTables * 16 - searchRange;
  const head = Buffer.alloc(12 + numTables * 16);
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(numTables, 4);
  head.writeUInt16BE(searchRange, 6);
  head.writeUInt16BE(entrySelector, 8);
  head.writeUInt16BE(rangeShift, 10);
  let offset = head.length;
  const parts = [head];
  tables.forEach((t, i) => {
    const p = 12 + i * 16;
    head.write(t.tag, p, 'latin1');
    head.writeUInt32BE(t.checksum >>> 0, p + 4);
    head.writeUInt32BE(offset, p + 8);
    head.writeUInt32BE(t.data.length, p + 12);
    const pad = (4 - (t.data.length % 4)) % 4;
    parts.push(t.data, Buffer.alloc(pad));
    offset += t.data.length + pad;
  });
  return Buffer.concat(parts);
}

mkdirSync(out, { recursive: true });
for (const w of [400, 700]) {
  const src = join(pkgDir, 'files', `ibm-plex-sans-arabic-arabic-${w}-normal.woff`);
  const ttf = woffToSfnt(readFileSync(src));
  writeFileSync(join(out, `plexar-${w}.ttf`), ttf);
  process.stdout.write(`plexar-${w}.ttf  ${ttf.length} bytes
`);
}
