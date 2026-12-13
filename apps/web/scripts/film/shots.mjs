/* global process, console, Buffer, localStorage */
// DEVELOPER TOOL: the two still pictures for the owner that a video does not show well.
//
//   node scripts/film/shots.mjs            (the web app must be running at --base, default http://localhost:5377)
//
//   landing-film-specialty-phone.png  the chips under the film, with another specialty playing (Implants, then Periodontics from "More...")
//   landing-film-still-phone.png      "less motion" mode: each beat is a still picture, with its caption and a Next button
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const repo = resolve(web, '../..');
const req = createRequire(resolve(web, 'package.json'));
const { chromium } = req('@playwright/test');
const sharp = createRequire(resolve(repo, 'package.json'))('sharp');
const base = (process.argv.find((a) => a.startsWith('--base=')) ?? '--base=http://localhost:5377').slice(7);
const out = resolve(repo, 'docs/round-26-preview');
const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const browser = await chromium.launch();

async function open(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'en-US', ...opts });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('cc.lang', 'en');
    } catch {
      /* storage blocked */
    }
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 300)));
  // "less motion" on a phone is the GENTLE mode now (the film still plays); the stills are Motion = Off, which a dev server lets the address force
  await page.goto(`${base}/${opts.reducedMotion === 'reduce' ? '?motion=off' : ''}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  return { ctx, page, film: page.locator('[data-testid="home-film"]') };
}

/** Panels side by side, each with a number and a line of words above it. */
async function board(file, title, panels) {
  const metas = await Promise.all(panels.map((p) => sharp(p.buf).metadata()));
  const cell = 390;
  const scaled = await Promise.all(panels.map((p) => sharp(p.buf).resize({ width: cell }).png().toBuffer()));
  const heights = await Promise.all(scaled.map(async (b) => (await sharp(b).metadata()).height));
  const ch = Math.max(...heights);
  const pad = 18;
  const head = 70;
  const gap = 18;
  const W = pad * 2 + panels.length * cell + (panels.length - 1) * gap;
  const H = head + 56 + ch + pad;
  const text = [`<text x="${pad}" y="38" font-size="26" font-weight="800" fill="#16191f">${esc(title)}</text>`];
  panels.forEach((p, i) => {
    const x = pad + i * (cell + gap);
    text.push(`<rect x="${x}" y="${head}" width="30" height="30" rx="9" fill="#0780a6"/><text x="${x + 15}" y="${head + 21}" font-size="17" font-weight="800" fill="#fff" text-anchor="middle">${i + 1}</text>`);
    text.push(`<text x="${x + 40}" y="${head + 22}" font-size="18" font-weight="700" fill="#16191f">${esc(p.label)}</text>`);
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#eef1f5"/><g font-family="${FONT}">${text.join('')}</g></svg>`;
  await sharp({ create: { width: W, height: H, channels: 3, background: '#eef1f5' } })
    .composite([{ input: Buffer.from(svg), left: 0, top: 0 }, ...scaled.map((b, i) => ({ input: b, left: pad + i * (cell + gap), top: head + 46 }))])
    .png()
    .toFile(resolve(out, file));
  console.log('wrote', file, `${W}x${H}`, metas.length, 'panels');
}

// --- the specialty row, with another specialty playing
{
  const { ctx, page, film } = await open();
  await page.locator('[data-film-specialty="implant"]').click();
  await page.waitForTimeout(14500);
  const a = await film.screenshot();
  await page.locator('[data-testid="film-more"]').click();
  await page.locator('[data-film-specialty="perio"]').click();
  await page.waitForTimeout(6500);
  const b = await film.screenshot();
  await board('landing-film-specialty-phone.png', 'See it for your specialty (phone)', [
    { label: 'Tap Implants: it plays again', buf: a },
    { label: 'More... then Periodontics', buf: b },
  ]);
  await ctx.close();
}

// --- Motion = Off: still pictures, a caption each, a Next button
{
  const { ctx, page, film } = await open({ reducedMotion: 'reduce' });
  const shots = [];
  const labels = ['The finished result, as a still', 'Next: the photos sorted', 'Next, Next: the findings', 'Further on: the files'];
  const steps = [0, 1, 1, 2];
  for (let i = 0; i < labels.length; i++) {
    for (let k = 0; k < steps[i]; k++) await page.locator('[data-testid="film-next"]').click();
    await page.waitForTimeout(500);
    shots.push({ label: labels[i], buf: await film.screenshot() });
  }
  await board('landing-film-still-phone.png', 'Less motion: every beat is a still picture with a caption and a Next button', shots);
  await ctx.close();
}

await browser.close();
