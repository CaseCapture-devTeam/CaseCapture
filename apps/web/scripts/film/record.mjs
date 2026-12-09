/* global process, console, localStorage, Buffer */
// DEVELOPER TOOL: records the home page film as a crisp H.264 video (and optional still pictures) for the owner to watch.
//
//   node scripts/film/record.mjs --name=landing-film-phone --w=390 --h=844 --lang=en --seconds=30 [--scheme=light] [--reduced] [--click=<css>] [--pick=<specialty>]
//
// The browser's own screencast gives timed JPEG frames at the device's real resolution (2x); they are joined with ffmpeg by their timestamps (so a pause in the
// page is a pause in the video). The page must be served at --base (default http://localhost:5377). Output: docs/round-26-preview/<name>.mp4
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import os from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const repo = resolve(web, '../..');
const req = createRequire(resolve(web, 'package.json'));
const { chromium } = req('@playwright/test');

const arg = (name, d) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  return hit === undefined ? d : hit.includes('=') ? hit.slice(name.length + 3) : true;
};
const name = arg('name', 'landing-film');
const W = Number(arg('w', 390));
const H = Number(arg('h', 844));
const lang = arg('lang', 'en');
const seconds = Number(arg('seconds', 30));
const scheme = arg('scheme', 'light');
const reduced = arg('reduced', false) === true;
const pick = arg('pick', '');
const click = arg('click', '');
const base = arg('base', 'http://localhost:5377');
const dsf = Number(arg('dsf', 2));
const out = resolve(repo, 'docs/round-26-preview');
const work = resolve(os.tmpdir(), `film-record-${name}`);
mkdirSync(out, { recursive: true });
mkdirSync(work, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: dsf, colorScheme: scheme, reducedMotion: reduced ? 'reduce' : 'no-preference', locale: lang === 'ar' ? 'ar' : 'en-US' });
await ctx.addInitScript((l) => {
  try {
    localStorage.setItem('cc.lang', l);
  } catch {
    /* storage blocked */
  }
}, lang);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 300)));
// --reduced = Motion Off (stills). A phone that merely asks for less motion plays the film gently; a dev server lets the address force the mode.
await page.goto(`${base}/${reduced ? '?motion=off' : ''}`, { waitUntil: 'networkidle' });
// the film is on screen from the first moment: bring it into view the way a visitor sees it (top of the page on a PC, the picture on a phone)
const cdp = await ctx.newCDPSession(page);
const frames = [];
let n = 0;
cdp.on('Page.screencastFrame', async (f) => {
  const file = resolve(work, `f${String(n++).padStart(5, '0')}.jpg`);
  writeFileSync(file, Buffer.from(f.data, 'base64'));
  frames.push({ file, t: f.metadata.timestamp });
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W * dsf, maxHeight: H * dsf, everyNthFrame: 1 });
const started = Date.now();
if (pick) {
  await page.waitForTimeout(2500);
  const all = await page.locator('[data-testid="film-more"]').count();
  if (all && !(await page.locator(`[data-film-specialty="${pick}"]`).count())) await page.locator('[data-testid="film-more"]').click();
  await page.locator(`[data-film-specialty="${pick}"]`).click();
}
if (click) {
  await page.waitForTimeout(1500);
  await page.locator(click).first().click();
}
while (Date.now() - started < seconds * 1000) await page.waitForTimeout(250);
await cdp.send('Page.stopScreencast');
await browser.close();

if (frames.length < 2) throw new Error('no frames were recorded');
// a list for ffmpeg: every frame for as long as it stayed on screen (the last one, the call to action, stays 4 s so it can be read)
const lines = ['ffconcat version 1.0'];
frames.forEach((f, i) => {
  const next = frames[i + 1];
  lines.push(`file '${f.file.replaceAll('\\', '/')}'`, `duration ${next ? Math.max(0.001, next.t - f.t).toFixed(4) : '4'}`);
});
lines.push(`file '${frames.at(-1).file.replaceAll('\\', '/')}'`);
const list = resolve(work, 'list.txt');
writeFileSync(list, lines.join('\n'));
const target = resolve(out, `${name}.mp4`);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', arg('crf', '24'), '-preset', 'slow', '-movflags', '+faststart', target], { stdio: 'inherit' });
console.log('wrote', target, existsSync(target) ? 'ok' : 'missing', `${frames.length} frames`);
