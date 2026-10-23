#!/usr/bin/env node
/* global console, Buffer */
/**
 * Renders the two-tone CaseCapture wordmark used inside exported decks (PPTX/PDF) and the
 * interactive web page, from the master vector in brand-source/CaseCapture.svg:
 *   public/brand/wordmark-color.png       navy icon + "Case", cyan "Capture" (for light backgrounds)
 *   public/brand/wordmark-color-dark.png  light icon + "Case", bright cyan "Capture" (for dark backgrounds)
 * Paths are grouped by the x of their first move-to: < 5000 icon, < 8300 "Case", else "Capture".
 *
 * Run from apps/web: `npm run deck-logos`
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VIEWBOX = '118 332 1216 338'; // icon + wordmark crop (matches FULL_VIEWBOX in src/ui/brandPaths.ts)
const WIDTH = 1400;

const TONES = {
  'wordmark-color.png': { icon: '#0B3C7D', case: '#0B3C7D', capture: '#0896C0' },
  'wordmark-color-dark.png': { icon: '#E6EDF5', case: '#E6EDF5', capture: '#35C3EA' },
};

const src = await readFile(join(root, 'brand-source', 'CaseCapture.svg'), 'utf8');
const paths = [...src.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1].replace(/\s+/g, ' '));
const group = (d) => {
  const x = Number(/^M(\d+)/.exec(d)?.[1] ?? 0);
  return x < 5000 ? 'icon' : x < 8300 ? 'case' : 'capture';
};

for (const [file, tone] of Object.entries(TONES)) {
  const body = paths.map((d) => `<path fill="${tone[group(d)]}" d="${d}"/>`).join('');
  const [, , w, h] = VIEWBOX.split(' ').map(Number);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${Math.round((WIDTH * h) / w)}" viewBox="${VIEWBOX}"><g transform="translate(0,1024) scale(0.1,-0.1)" stroke="none">${body}</g></svg>`;
  const out = join(root, 'public', 'brand', file);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(out);
  console.log(`wrote ${out}`);
}
