/* global process, console, Buffer, localStorage */
// DEVELOPER TOOL: looks at every beat of the film for every specialty, so that no card is ever empty.
//
//   node scripts/film/check.mjs --lang=en [--only=ortho,tmd] [--out=<folder>]
//
// For each specialty it takes, for the photos, findings, plan and patient beats, the FIRST moment of the beat (just after a jump while playing) and the FINISHED
// picture (a jump while paused), and lays them out in sheets of five specialties (written to the folder in --out, default the temp folder).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const repo = resolve(web, '../..');
const req = createRequire(resolve(web, 'package.json'));
const { chromium } = req('@playwright/test');
const sharp = createRequire(resolve(repo, 'package.json'))('sharp');

const arg = (name, d) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? d : hit.slice(name.length + 3);
};
const lang = arg('lang', 'en');
const base = arg('base', 'http://localhost:5377');
const out = arg('out', resolve(os.tmpdir(), 'film-check'));
mkdirSync(out, { recursive: true });
const ALL = ['ortho', 'implant', 'cosmetic', 'endo', 'prostho', 'aligner', 'perio', 'fullrehab', 'surgery', 'pedo', 'resto', 'oralmed', 'tmd', 'sleep', 'general'];
const only = arg('only', '') ? arg('only', '').split(',') : ALL;
const FEATURED = new Set(['ortho', 'implant', 'cosmetic', 'endo', 'prostho']);
const BEATS = ['photos', 'findings', 'plan', 'patient'];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: lang === 'ar' ? 'ar' : 'en-US' });
await ctx.addInitScript((l) => {
  try {
    localStorage.setItem('cc.lang', l);
  } catch {
    /* storage blocked */
  }
}, lang);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 300)));
await page.goto(`${base}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);
const stage = page.locator('[data-testid="film-stage"]');
const toggle = page.locator('[data-testid="film-toggle"]');
const playing = async () => /Pause/.test((await toggle.getAttribute('aria-label')) ?? '') || /أوقف/.test((await toggle.getAttribute('aria-label')) ?? '');

const rows = [];
for (const sp of only) {
  if (!FEATURED.has(sp)) {
    if ((await page.locator('[data-testid="film-more-list"]').count()) === 0) await page.locator('[data-testid="film-more"]').click();
  }
  await page.locator(`[data-film-specialty="${sp}"]`).click();
  await page.waitForTimeout(1200);
  const cells = [];
  for (const beat of BEATS) {
    const seg = page.locator(`[data-testid="film-segment-${beat}"]`);
    if (!(await playing())) await toggle.click();
    await seg.click();
    await page.waitForTimeout(120);
    cells.push(await stage.screenshot());
    await toggle.click(); // pause
    await seg.click(); // jump while paused: the finished picture
    await page.waitForTimeout(700);
    cells.push(await stage.screenshot());
  }
  rows.push({ sp, cells });
  console.log('looked at', sp);
}
await browser.close();

const cw = 150;
const per = 5;
for (let s = 0; s * per < rows.length; s++) {
  const group = rows.slice(s * per, s * per + per);
  const imgs = [];
  for (const [r, row] of group.entries()) for (const [c, buf] of row.cells.entries()) imgs.push({ input: await sharp(buf).resize({ width: cw }).png().toBuffer(), left: 70 + c * (cw + 4), top: r * 150 });
  const file = resolve(out, `check-${lang}-${s + 1}.png`);
  const labels = group.map((row, r) => `<text x="4" y="${r * 150 + 70}" font-size="13" font-family="sans-serif" font-weight="700" fill="#fff">${row.sp}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${70 + 8 * (cw + 4)}" height="${group.length * 150}">${labels}</svg>`;
  await sharp({ create: { width: 70 + 8 * (cw + 4), height: group.length * 150, channels: 3, background: '#333' } })
    .composite([...imgs, { input: Buffer.from(svg), left: 0, top: 0 }])
    .png()
    .toFile(file);
  console.log('wrote', file);
}
