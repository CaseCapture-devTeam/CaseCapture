#!/usr/bin/env node
/**
 * MEASURE labelled pictures with the app's OWN sorter code, in a hidden browser, and write the training numbers (the same format as "Save sorter numbers").
 *
 *   node scripts/sorter/measure.mjs --manifest manifest.json --out numbers.json [--base http://localhost:5173] [--limit 400]
 *
 * manifest.json: [{ "path": "data/mio/a.jpg", "label": "intra", "group": "mio-17" }, ...]  (group = one patient / one series: the test keeps a group together)
 * The app must be running (`npm run dev -w apps/web`): the page imports the very modules the app sorts with (colour measurements, face check, fingerprint),
 * so what is learned matches what the app sees. Only numbers are written; the pictures stay where they are.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { chromium } from 'playwright';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const manifest = JSON.parse(readFileSync(arg('manifest'), 'utf8'));
const out = arg('out', 'numbers.json');
const base = arg('base', 'http://localhost:5173');
const limit = Number(arg('limit', '0')) || Infinity;
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp' };

// a limit keeps each label's share: the first N of every label
const byLabel = new Map();
for (const m of manifest) {
  const list = byLabel.get(m.label) ?? [];
  if (list.length < limit) list.push(m);
  byLabel.set(m.label, list);
}
const items = [...byLabel.values()].flat();
const groupNo = new Map();

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(base, { waitUntil: 'domcontentloaded' });
// load the app's sorter once (the same modules the Photos page uses)
await page.evaluate(async () => {
  const [proc, cls, face, emb, exif, stats] = await Promise.all([
    import('/src/features/photos/process.ts'),
    import('/src/features/photos/classifier.ts'),
    import('/src/features/photos/sorter/faceDetect.ts'),
    import('/src/features/photos/sorter/embedPhoto.ts'),
    import('/src/features/photos/phase/exifDate.ts'),
    import('/src/features/photos/sorter/trainingData.stats.ts'),
  ]);
  window.__measure = async (b64, mime) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: mime });
    const p = await proc.processImage(blob);
    if (!p.stats) return null;
    const [f, e, camera] = await Promise.all([face.faceCheck().check(p.thumb).catch(() => null), emb.photoEmbedder().embed(p.thumb), exif.readExifCamera(blob)]);
    if (!e) return null;
    const r3 = (n) => Math.round((n ?? 0) * 1000) / 1000;
    return {
      embed: Array.from(e),
      stats: stats.STAT_NAMES.map((k) => r3(p.stats[k])),
      face: f ? [f.found ? 1 : 0, r3(f.score), r3(f.areaFrac), f.sideways ? 1 : 0] : [0, 0, 0, 0],
      ar: r3(p.w / (p.h || 1)),
      camera: camera === true ? 1 : camera === false ? 0 : -1,
      gray: cls.isGrayscale(p.stats) ? 1 : 0,
    };
  };
});

const rows = [];
let done = 0, failed = 0;
for (const m of items) {
  try {
    const mime = MIME[extname(m.path).toLowerCase()] ?? 'image/jpeg';
    const b64 = readFileSync(m.path).toString('base64');
    const r = await page.evaluate(([b, t]) => window.__measure(b, t), [b64, mime]);
    if (!r) failed++;
    else {
      if (!groupNo.has(m.group)) groupNo.set(m.group, groupNo.size + 1);
      rows.push({ g: groupNo.get(m.group), specialty: 'public', label: m.label, ...(m.view ? { view: m.view } : {}), ...r });
    }
  } catch (e) {
    failed++;
    console.error(`could not measure ${m.path}: ${e.message}`);
  }
  if (++done % 50 === 0) console.log(`${done} / ${items.length} measured (${failed} failed)`);
}
await browser.close();
writeFileSync(out, JSON.stringify({ version: 1, source: 'public CC BY sets', made: new Date().toISOString().slice(0, 10), rows }));
console.log(`${rows.length} pictures measured, ${failed} failed -> ${out}`);
