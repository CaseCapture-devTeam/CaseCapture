/* global process, console, Buffer, localStorage, document, fetch, btoa */
// DEVELOPER TOOL: makes one sample video through the real studio of the running app (the drawn sample case of a specialty; no patient, nothing uploaded).
//
//   node scripts/video/makeSample.mjs --specialty=cosmetic --style=words --out=../../docs/round-28-preview/video-style-words-cosmetic.mp4
//        [--lang=en|ar] [--shape=story|square|wide] [--length=short|full] [--characters] [--hello=<clip file>] [--base=http://localhost:5393] [--shot=<png of the studio before making> [--shotOnly]] [--viewport=1280x900]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const req = createRequire(resolve(web, 'package.json'));
const { chromium } = req('@playwright/test');

const arg = (name, d) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`) || a === `--${name}`);
  if (hit === undefined) return d;
  return hit.includes('=') ? hit.slice(name.length + 3) : true;
};
const specialty = arg('specialty', 'cosmetic');
const style = arg('style', 'clean');
const lang = arg('lang', 'en');
const shape = arg('shape', 'story');
const length = arg('length', 'short');
const base = arg('base', 'http://localhost:5393');
const out = resolve(process.cwd(), arg('out', `sample-${style}.mp4`));
const hello = arg('hello', '');
const shot = arg('shot', '');
const shotOnly = !!arg('shotOnly', false);
const [vw, vh] = String(arg('viewport', '1280x900')).split('x').map(Number);
mkdirSync(dirname(out), { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, isMobile: vw < 500, hasTouch: vw < 500, deviceScaleFactor: 1, locale: lang === 'ar' ? 'ar' : 'en-US' });
await ctx.addInitScript((l) => {
  try {
    localStorage.setItem('cc.lang', l);
  } catch {
    /* storage blocked */
  }
}, lang);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 300)));
let network = 0;
page.on('request', (r) => {
  if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) network++;
});
await page.goto(base + "/studio-sample.html?specialty=" + specialty + "&lang=" + lang, { waitUntil: "networkidle" });
await page.locator('[data-testid="case-video-studio"]').waitFor();
await page.locator('[data-testid="studio-look"]').waitFor({ timeout: 60000 });
await page.locator(`[data-testid="shape-${shape}"]`).click();
await page.locator(`[data-testid="style-${style}"]`).click();
if (length === 'full') await page.getByRole('radio', { name: /Full story|القصة كاملة/ }).click();
if (arg('characters', false)) await page.locator('#vs-characters-switch').click();
if (hello) {
  await page.locator('[data-testid="hello-file"]').setInputFiles(resolve(process.cwd(), hello));
  await page.locator('[data-testid="hello-review"]').waitFor({ timeout: 30000 });
  await page.locator('[data-testid="hello-use"]').click();
  await page.locator('[data-testid="hello-attached"]').waitFor({ timeout: 10000 });
}
await page.waitForTimeout(1200);
if (shot) await page.screenshot({ path: resolve(process.cwd(), shot) });
if (shotOnly) {
  await browser.close();
  process.exit(0);
}
await page.locator('[data-testid="cv-make"]').click();
const done = page.locator('[data-testid="cv-done"]');
const problem = page.locator('[data-testid="cv-problem"]');
const t0 = Date.now();
await Promise.race([done.waitFor({ timeout: 8 * 60000 }), problem.waitFor({ timeout: 8 * 60000 }).then(() => Promise.reject(new Error('the studio reported a problem')))]);
const details = await page.locator('[data-testid="cv-details"]').textContent();
const bytes = await page.evaluate(async () => {
  const src = document.querySelector('[data-testid="cv-player"]').getAttribute('src').split('#')[0];
  const buf = new Uint8Array(await (await fetch(src)).arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
});
writeFileSync(out, Buffer.from(bytes, 'base64'));
console.log(JSON.stringify({ out, seconds: Math.round((Date.now() - t0) / 1000), details, outsideRequests: network }));
await browser.close();
