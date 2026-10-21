// Makes the ready-made chat link cards (1200 x 630 JPEG) in apps/web/public/og/: one branded card per specialty and language, one for the patient page, one for the landing page.
// These are what a chat app shows when a link has no card picture of its own yet (an older link, or a picture the store lost) and for the landing page itself.
//
// It draws with the very drawing code the dentist's device uses (apps/web/src/features/chatPreview/drawCard.ts), in a headless browser, so the ready-made cards and the live ones always look alike.
// Run it from the repo root after a change to the drawing or the wording:   node scripts/chatPreviewCards.mjs
// The result is committed (apps/web/public/og/*.jpg): nothing runs at build time.
/* global document, window, FontFace, Image, console */
import { Buffer } from 'node:buffer';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'apps/web/public/og');
const WEB = path.join(ROOT, 'apps/web');

/** The built-in specialties with their names in both languages (kept equal to the web app's SPECIALTY_NAMES by scripts/chatPreview.test.mjs). */
export const SPECIALTIES = {
  ortho: { en: 'Orthodontics', ar: 'تقويم الأسنان' },
  aligner: { en: 'Clear Aligners', ar: 'المصففات الشفافة' },
  endo: { en: 'Endodontics', ar: 'علاج الجذور' },
  perio: { en: 'Periodontics', ar: 'أمراض اللثة' },
  prostho: { en: 'Prosthodontics', ar: 'التركيبات' },
  fullrehab: { en: 'Full-mouth Rehabilitation', ar: 'إعادة تأهيل الفم الكامل' },
  implant: { en: 'Implantology', ar: 'زراعة الأسنان' },
  surgery: { en: 'Oral Surgery', ar: 'جراحة الفم' },
  pedo: { en: 'Pedodontics', ar: 'طب أسنان الأطفال' },
  cosmetic: { en: 'Cosmetic / Smile', ar: 'التجميل وتصميم الابتسامة' },
  resto: { en: 'Restorative', ar: 'العلاج التحفظي' },
  oralmed: { en: 'Oral Medicine', ar: 'طب الفم والتشخيص' },
  tmd: { en: 'TMD / Occlusion', ar: 'المفصل الفكي والإطباق' },
  sleep: { en: 'Sleep Dentistry', ar: 'طب أسنان النوم' },
  general: { en: 'General / Other', ar: 'عام / أخرى' },
};

const WORDS = {
  en: { sub: 'A dental case shared with you', bottom: 'Shared on CaseCapture', patientBig: 'Your treatment journey', patientSub: "Your dentist's clinic", patientBottom: 'A private link made for you', defaultBig: 'Dental case presentations', defaultSub: 'PowerPoint, PDF and a page for your patient', defaultBottom: 'Free to start · English and Arabic' },
  ar: {
    sub: 'حالة أسنان مشاركة معك',
    bottom: 'مشاركة عبر CaseCapture',
    patientBig: 'رحلة علاجك',
    patientSub: 'عيادة طبيبك',
    patientBottom: 'رابط خاص أُعدّ لك',
    defaultBig: 'عروض حالات الأسنان',
    defaultSub: 'باوربوينت وPDF وصفحة لمريضك',
    defaultBottom: 'البداية مجانية · بالإنجليزية والعربية',
  },
};

/** The list of cards to draw: [file name, spec]. */
export function cardList() {
  const out = [];
  for (const lang of ['en', 'ar']) {
    const w = WORDS[lang];
    for (const [card, names] of Object.entries(SPECIALTIES)) {
      out.push([`${card}-${lang}.jpg`, { mode: 'branded', kind: 'share', lang, ribbon: '', big: names[lang], sub: w.sub, bottom: w.bottom, card }]);
    }
    out.push([`patient-${lang}.jpg`, { mode: 'branded', kind: 'patient', lang, ribbon: '', big: w.patientBig, sub: w.patientSub, bottom: w.patientBottom, card: 'general' }]);
    out.push([`default-${lang}.jpg`, { mode: 'branded', kind: 'share', lang, ribbon: '', big: w.defaultBig, sub: w.defaultSub, bottom: w.defaultBottom, card: 'general' }]);
  }
  return out;
}

const dataUrl = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`;

export async function drawAll(outDir = OUT) {
  mkdirSync(outDir, { recursive: true });
  const bundle = await build({
    stdin: { contents: "import { drawCard } from './apps/web/src/features/chatPreview/drawCard.ts'; window.__drawCard = drawCard;", resolveDir: ROOT, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    alias: { '@casecapture/shared': path.join(ROOT, 'packages/shared/src/chatPreview.ts') },
    logLevel: 'error',
  });
  const script = bundle.outputFiles[0].text;
  // (found wherever npm put it: this folder's node_modules, or the main checkout's when this is a worktree)
  const interDir = path.dirname(createRequire(import.meta.url).resolve('@fontsource-variable/inter/package.json'));
  const inter = dataUrl(path.join(interDir, 'files/inter-latin-wght-normal.woff2'), 'font/woff2');
  const plex400 = dataUrl(path.join(WEB, 'public/fonts/plexar-400.ttf'), 'font/ttf');
  const plex700 = dataUrl(path.join(WEB, 'public/fonts/plexar-700.ttf'), 'font/ttf');
  const logo = dataUrl(path.join(WEB, 'public/brand/wordmark-color-dark.png'), 'image/png');

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    await page.setContent('<!doctype html><meta charset="utf-8"><canvas id="c" width="1200" height="630"></canvas>');
    await page.addScriptTag({ content: script });
    await page.evaluate(
      async ({ inter, plex400, plex700, logo }) => {
        const faces = [
          new FontFace('Inter Variable', `url(${inter})`, { weight: '100 900' }),
          new FontFace('IBM Plex Sans Arabic', `url(${plex400})`, { weight: '400 600' }),
          new FontFace('IBM Plex Sans Arabic', `url(${plex700})`, { weight: '700 900' }),
        ];
        for (const f of faces) document.fonts.add(await f.load());
        const img = new Image();
        img.src = logo;
        await img.decode();
        window.__logo = img;
      },
      { inter, plex400, plex700, logo },
    );
    const written = [];
    for (const [name, spec] of cardList()) {
      const data = await page.evaluate(async (spec) => {
        await Promise.all([document.fonts.load('800 40px "Inter Variable"'), document.fonts.load('700 40px "IBM Plex Sans Arabic"'), document.fonts.load('500 40px "IBM Plex Sans Arabic"')]);
        const canvas = document.getElementById('c');
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, 1200, 630);
        window.__drawCard(ctx, spec, { logo: window.__logo, photo: null });
        return canvas.toDataURL('image/jpeg', 0.84);
      }, spec);
      const bytes = Buffer.from(data.split(',')[1], 'base64');
      writeFileSync(path.join(outDir, name), bytes);
      written.push([name, bytes.length]);
    }
    return written;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const written = await drawAll();
  const total = written.reduce((n, [, b]) => n + b, 0);
  console.log(`${written.length} cards written to ${OUT} (${Math.round(total / 1024)} KB in all, largest ${Math.round(Math.max(...written.map(([, b]) => b)) / 1024)} KB)`);
}
