/* global process, console, window, document, Buffer */
// DEVELOPER TOOL: makes the pictures and the small data file the home page film shows, for every specialty and both languages.
//
//   1. start the web app:            cd apps/web && npx vite --port 5377 --strictPort
//   2. in another terminal:          node scripts/film/gen.mjs [--only=ortho,implant] [--lang=en|ar]
//
// For each specialty and language it opens `gen.html` (which builds the drawn sample case with the app's own code and the app's own export engines),
// takes pictures of the real slide, PDF page, web page and patient page, and writes them as small webp files plus one `<specialty>.<lang>.json` into
// `src/features/home/film/assets/`. Nothing here is shipped by itself: only the files it writes. It needs @playwright/test and sharp (both are in the repo's dev tools).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '../..');
const req = createRequire(resolve(web, 'package.json'));
const root = createRequire(resolve(web, '../../package.json'));
const { chromium } = req('@playwright/test');
const sharp = root('sharp');

const arg = (name, d) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? `--${name}=${d}`).split('=')[1];
const ALL = ['ortho', 'aligner', 'endo', 'perio', 'prostho', 'fullrehab', 'implant', 'surgery', 'pedo', 'cosmetic', 'resto', 'oralmed', 'tmd', 'sleep', 'general'];
const only = arg('only', '') ? arg('only', '').split(',') : ALL;
const langs = arg('lang', '') ? [arg('lang', '')] : ['en', 'ar'];
const BASE = arg('base', 'http://localhost:5377');
const out = resolve(web, 'src/features/home/film/assets');
mkdirSync(out, { recursive: true });

const save = async (png, name, { width, quality = 70 }) => {
  const buf = await sharp(png).resize({ width }).webp({ quality, effort: 6 }).toBuffer();
  writeFileSync(resolve(out, name), buf);
  return buf.length;
};

/** Six pictures with variety: the cover ones first, then one of each other kind. */
function pickPhotos(photos) {
  const chosen = [];
  const kinds = new Set();
  const take = (p) => {
    if (chosen.length >= 6 || chosen.includes(p)) return;
    chosen.push(p);
    kinds.add(p.kind);
  };
  for (const p of photos) if (p.cover && !kinds.has(p.kind)) take(p);
  for (const p of photos) if (!kinds.has(p.kind)) take(p);
  for (const p of photos) take(p);
  return chosen;
}

const trim = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const browser = await chromium.launch();
const totals = {};

/** One specialty in one language: the pictures and the data file. Returns what it wrote, in bytes. */
async function makeOne(sp, lang) {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, colorScheme: 'light', deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log(`[${sp} ${lang}] pageerror`, String(e).slice(0, 300)));
  await page.goto(`${BASE}/scripts/film/gen.html?sp=${sp}&lang=${lang}`);
  await page.waitForFunction(() => window.__film, null, { timeout: 90000 });
  const d = await page.evaluate(() => window.__film.make());
  await page.waitForTimeout(2500);
  const sizes = {};

  // the slide and the PDF page
  sizes.slide = await save(await page.locator('#slide').screenshot(), `${sp}.${lang}.slide.webp`, { width: 800, quality: 72 });
  sizes.pdf = await save(await page.locator('#pdf').screenshot(), `${sp}.${lang}.pdf.webp`, { width: 800, quality: 72 });

  await page.waitForFunction(() => document.getElementById('web')?.contentDocument?.querySelector('.scroller'), null, { timeout: 20000 });
  // three screens of the web page (it scrolls inside itself): the top, the plan and the before / after
  const frames = await page.evaluate(() => {
    const doc = document.getElementById('web').contentDocument;
    const secs = [...doc.querySelectorAll('section.sec')];
    const at = (cls) => secs.find((s) => s.classList.contains(cls))?.offsetTop;
    const pickTop = [0, at('plan') ?? at('cols') ?? at('steps'), at('ba') ?? at('fpics') ?? at('gal')];
    return pickTop.map((t) => t ?? 0);
  });
  for (let i = 0; i < frames.length; i++) {
    await page.evaluate((top) => {
      const doc = document.getElementById('web').contentDocument;
      const sc = doc.querySelector('.scroller');
      sc.style.scrollBehavior = 'auto';
      sc.scrollTop = top;
    }, frames[i]);
    await page.waitForTimeout(700);
    sizes[`web${i + 1}`] = await save(await page.locator('#web').screenshot(), `${sp}.${lang}.web${i + 1}.webp`, { width: 390, quality: 66 });
}

// the patient's page: the top of it (progress and the mouth), in the page's own language
await page.evaluate((l) => {
  const doc = document.getElementById('patient').contentDocument;
  const radio = doc.getElementById(`lg-${l}`);
  if (radio) radio.click();
}, lang);
await page.evaluate(() => {
  const f = document.getElementById('patient');
  f.style.height = '1100px';
});
await page.waitForTimeout(700);
sizes.patient = await save(await page.locator('#patient').screenshot(), `${sp}.${lang}.patient.webp`, { width: 390, quality: 68 });

// the small pictures of the "messy photos" scene (language-free: written once, from the English run)
const six = pickPhotos(d.photos);
if (lang === 'en' || !langs.includes('en')) {
  for (let i = 0; i < six.length; i++) {
    const url = d.jpegs[six[i].id];
    sizes[`p${i + 1}`] = await save(Buffer.from(url.split(',')[1], 'base64'), `${sp}.p${i + 1}.webp`, { width: 220, quality: 62 });
  }
}

const steps = [];
const perStage = new Map();
for (const s of d.steps) {
  const n = perStage.get(s.stage) ?? 0;
  if (n < 2) steps.push({ name: trim(s.name, 48), state: s.state });
  perStage.set(s.stage, n + 1);
}
const data = {
  specialty: d.specialty,
  lang: d.lang,
  specialtyName: d.specialtyName,
  caseType: d.caseType,
  patient: d.patient,
  dentition: d.dentition,
  findings: d.findings,
  planned: d.planned,
  keyFindings: d.keyFindings.slice(0, 4).map((f) => ({ text: trim(f.text, 34), flag: f.flag })),
  problem: d.problem.slice(0, 3).map((c) => ({ label: c.label, chips: c.chips.slice(0, 3).map((x) => trim(x, 34)) })),
  plan: [...d.plan]
      .sort((a, b) => (b.why ? 1 : 0) - (a.why ? 1 : 0))
      .slice(0, 4)
      .map((r) => ({ label: r.label, values: r.values.slice(0, 2).map((v) => trim(v, 52)), why: trim(r.why || '', 70) })),
  steps: steps.slice(0, 5),
  photos: six.map((p, i) => ({ file: `${sp}.p${i + 1}.webp`, label: trim(p.label, 24) })),
  webFrames: frames.length,
};
writeFileSync(resolve(out, `${sp}.${lang}.json`), `${JSON.stringify(data)}\n`);
const sum = Object.values(sizes).reduce((a, b) => a + b, 0);
console.log(`${sp} ${lang}: ${(sum / 1024).toFixed(0)} KB  ${JSON.stringify(sizes)}  kinds=${d.kinds.length}`);
await page.close();
return sum;
}

for (const sp of only) {
  for (const lang of langs) {
    // the dev server may reload the page under us while the source is being edited: try again
    for (let attempt = 1; ; attempt++) {
      try {
        totals[`${sp}.${lang}`] = await makeOne(sp, lang);
        break;
      } catch (e) {
        if (attempt >= 3) throw e;
        console.log(`${sp} ${lang}: try ${attempt} failed (${String(e).slice(0, 80)}), again`);
      }
    }
  }
}
await browser.close();
console.log('total', (Object.values(totals).reduce((a, b) => a + b, 0) / 1024 / 1024).toFixed(2), 'MB');
