/* global process, console, Buffer */
// DEVELOPER TOOL: a picture of frames from a recorded video, each labelled with its second, for the owner to look at without playing anything.
//
//   node scripts/film/strip.mjs --video=landing-film-phone --out=landing-film-frames-phone --times=1,4,7,10,13,16,19,23 --title="Home page film, phone" [--cell=300] [--cols=8]
//
// Reads docs/round-26-preview/<video>.mp4 and writes docs/round-26-preview/<out>.png (ffmpeg takes the frames, sharp lays them out).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../..');
const sharp = createRequire(resolve(repo, 'package.json'))('sharp');

const arg = (name, d) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? d : hit.slice(name.length + 3);
};
const video = resolve(repo, 'docs/round-26-preview', `${arg('video', '')}.mp4`);
const outFile = resolve(repo, 'docs/round-26-preview', `${arg('out', 'frames')}.png`);
const times = arg('times', '1,4,7,10,13,16,19,23').split(',').map(Number);
const title = arg('title', 'Home page film');
const cell = Number(arg('cell', 300));
const cols = Number(arg('cols', times.length));
const crop = arg('crop', ''); // "x,y,w,h" in video pixels (left out = the whole frame)
const work = resolve(os.tmpdir(), 'film-strip');
mkdirSync(work, { recursive: true });

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const label = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";

const cells = [];
for (const t of times) {
  const png = resolve(work, `t${t}.png`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', png]);
  let img = sharp(png);
  if (crop) {
    const [left, top, width, height] = crop.split(',').map(Number);
    img = img.extract({ left, top, width, height });
  }
  cells.push({ t, buf: await img.resize({ width: cell }).png().toBuffer() });
}
const meta = await sharp(cells[0].buf).metadata();
const ch = meta.height;
const pad = 14;
const head = 54;
const rows = Math.ceil(cells.length / cols);
const gap = 12;
const rowH = ch + 34;
const W = pad * 2 + cols * cell + (cols - 1) * gap;
const H = head + rows * rowH + pad;
const layers = [];
const labels = [];
cells.forEach((c, i) => {
  const x = pad + (i % cols) * (cell + gap);
  const y = head + Math.floor(i / cols) * rowH;
  layers.push({ input: c.buf, left: x, top: y + 30 });
  labels.push(`<rect x="${x}" y="${y}" width="26" height="26" rx="8" fill="#0780a6"/><text x="${x + 13}" y="${y + 19}" font-size="15" font-weight="800" fill="#fff" text-anchor="middle">${i + 1}</text>`);
  labels.push(`<text x="${x + 34}" y="${y + 19}" font-size="16" font-weight="700" fill="#16191f">at ${label(c.t)}</text>`);
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#eef1f5"/><text x="${pad}" y="34" font-size="24" font-weight="800" fill="#16191f" font-family="${FONT}">${esc(title)}</text><g font-family="${FONT}">${labels.join('')}</g></svg>`;
await sharp({ create: { width: W, height: H, channels: 3, background: '#eef1f5' } })
  .composite([{ input: Buffer.from(svg), left: 0, top: 0 }, ...layers])
  .png()
  .toFile(outFile);
console.log('wrote', outFile, `${W}x${H}`, readFileSync(outFile).length, 'bytes');
