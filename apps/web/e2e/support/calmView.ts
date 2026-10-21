import type { BrowserContext, Frame, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * A shared case opened for real in the development server (the page imports the app's own modules by their source address), for the calm-view checks and pictures
 * (share-view-calm-preview.spec.ts): the case page is built in the browser from the test fixture (drawn photos, a drawn face as the hero, no patient), locked with the app's own
 * share crypto, and handed to the viewer in place of the server's answer. The server's other public answers (visit, beacon, ask key, ask, PDF) come from inside the browser too,
 * and every call the page makes is recorded so a check can say what was sent.
 */

export type Plan = 'basic' | 'pro' | 'oldpro';
export interface CalmOpts {
  /** basic: no identity card. pro: the card with the Pro chip, specialty and city. oldpro: a Pro page made before the card feature (clinic name only, no chip / specialty / city). */
  plan: Plan;
  /** A long doctor name instead of the short one. */
  longName?: boolean;
  /** The dentist's app is Arabic: the case, the doctor's name and the notes are TYPED in Arabic (the shared page is still built in English, as the app does). */
  arabicDentist?: boolean;
  /** The "Discuss this case" flag (a Pro page the account lock can take questions for). */
  ask?: boolean;
  /** The link has a PDF to save. */
  pdf?: boolean;
}

export interface Seen {
  beacons: { cta?: string; seconds: number; scroll: number }[];
  asks: { visitor: string; box: string }[];
  pdfFetches: number;
}

let seq = 0;
/** A fresh link id per page shown (the viewer keeps a page it opened for a day, per id). */
export const nextShareId = (): string => `Calm${String(++seq).padStart(4, '0')}${Date.now().toString(36)}`.padEnd(16, 'x').slice(0, 16);

const NAMES = {
  short: { en: 'Dr. Yousef Samy Abbas', ar: 'د. يوسف سامي عباس', clinicEn: 'Yousef Samy Abbas', clinicAr: 'يوسف سامي عباس' },
  long: { en: 'Dr. Abdelrahman Mohamed Ibrahim El-Shennawy', ar: 'د. عبد الرحمن محمد إبراهيم الشناوي المنصوري', clinicEn: 'Abdelrahman Mohamed Ibrahim El-Shennawy', clinicAr: 'عبد الرحمن محمد إبراهيم الشناوي المنصوري' },
} as const;

/** Runs in the page: builds the (English only) case page the way the share dialog does, locks it, and answers {b64, keyB64, pdfB64, publicKey}. */
const buildCode = (o: CalmOpts) => `(async () => {
  const o = ${JSON.stringify(o)};
  const N = ${JSON.stringify(NAMES)}[o.longName ? 'long' : 'short'];
  const { buildLivePreviewContext } = await import('/src/features/export/context.ts');
  const { fakeThumbs, fixtureCase } = await import('/src/features/export/preview/fixtures.ts');
  const { buildInteractiveHtml } = await import('/src/features/export/html/index.ts');
  const { generateKey, encryptHtml, encryptBytes } = await import('/src/features/share/crypto.ts');
  const { doctorMeta, titleMeta, clinicMetas } = await import('/src/features/share/visit.ts');
  const cv = document.createElement('canvas'); cv.width = 96; cv.height = 96;
  const g = cv.getContext('2d'); g.fillStyle = '#0f5c6e'; g.beginPath(); g.arc(48, 48, 48, 0, 7); g.fill(); g.fillStyle = '#f2c14e'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Y', 48, 52);
  const logo = cv.toDataURL('image/png');
  async function one(lang) {
    // (the case is typed in the dentist's language; the shared page is built in English whatever it is: output.lang = 'en')
    const f = fixtureCase('ortho', { lang });
    f.c.output = { ...f.c.output, lang: 'en' };
    f.c.doctor = lang === 'ar' ? N.ar : N.en;
    f.c.beforeIds = [f.photos[0].id];
    f.c.afterIds = [f.photos[3].id];
    f.c.heroId = f.photos[0].id;
    f.photos.slice(0, 5).forEach((p) => { p.cover = true; });
    f.c.patient.name = lang === 'ar' ? 'منى حسن' : 'Mona Hassan';
    const brand = { clinic: lang === 'ar' ? N.clinicAr : N.clinicEn, doctor: lang === 'ar' ? N.ar : N.en, logoDataUrl: logo };
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), brand, watermark: null });
    let html = await buildInteractiveHtml(ctx, { hidePatient: true, compact: true, highlights: true, bilingual: true });
    const hues = [200, 28, 150, 330, 260, 60];
    html = html.replace(/blob:thumb-[A-Za-z0-9_-]+/g, (m) => {
      const h = hues[[...m].reduce((a, ch) => a + ch.charCodeAt(0), 0) % hues.length];
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="hsl(' + h + ',30%,28%)"/><ellipse cx="400" cy="300" rx="170" ry="220" fill="hsl(' + h + ',40%,70%)"/><rect x="330" y="380" width="140" height="40" rx="20" fill="#fff"/></svg>';
      return 'data:image/svg+xml,' + encodeURIComponent(svg);
    });
    return { html, doctor: brand.doctor, spec: f.sp };
  }
  const made = await one(o.arabicDentist ? 'ar' : 'en');
  let html = made.html;
  let meta = doctorMeta(made.doctor) + titleMeta('Orthodontics · Crowding');
  if (o.plan === 'pro') meta += clinicMetas({ name: o.longName ? N.clinicEn : N.clinicEn, logo, primary: '#0f5c6e', accent: '#f2c14e', specialty: 'Orthodontics', city: 'Cairo', pro: true, ask: !!o.ask });
  if (o.plan === 'oldpro') meta += clinicMetas({ name: N.clinicEn, logo, primary: '#0f5c6e', accent: '#f2c14e', ask: !!o.ask });
  html = html.replace('<meta charset="utf-8">', (m) => m + meta);
  const { key, keyB64 } = await generateKey();
  const bytes = await encryptHtml(html, key);
  const pdf = await encryptBytes(new TextEncoder().encode('%PDF-1.4 calm view test'), key);
  const pair = await crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const b64 = (u) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s); };
  const b64u = (u) => b64(u).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return { b64: b64(bytes), keyB64, pdfB64: b64(pdf), publicKey: b64u(spki), privateKey: b64(pkcs8) };
})()`;

export interface Opened {
  frame: Frame;
  id: string;
  keyB64: string;
  seen: Seen;
  privateKey: string;
}

async function route(context: BrowserContext, id: string, made: { b64: string; pdfB64: string; publicKey: string }, o: CalmOpts, seen: Seen): Promise<void> {
  const bytes = Buffer.from(made.b64, 'base64');
  const pdf = Buffer.from(made.pdfB64, 'base64');
  await context.route(`**/v1/public/share/${id}**`, async (r) => {
    const req = r.request();
    const path = new URL(req.url()).pathname;
    const tail = path.replace(`/v1/public/share/${id}`, '');
    if (tail === '' && req.method() === 'GET') return r.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'x-share-id': id, ...(o.pdf ? { 'x-share-pdf': '1' } : {}) }, body: bytes });
    if (tail === '/ask-key') return o.ask ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ publicKey: made.publicKey }) }) : r.fulfill({ status: 404, body: '' });
    if (tail === '/ask' && req.method() === 'POST') {
      seen.asks.push(JSON.parse(req.postData() ?? '{}'));
      return r.fulfill({ status: 204, body: '' });
    }
    if (tail === '/pdf') {
      seen.pdfFetches++;
      return r.fulfill({ status: 200, contentType: 'application/octet-stream', body: pdf });
    }
    if (tail === '/beacon') {
      try {
        seen.beacons.push(JSON.parse(req.postData() ?? '{}'));
      } catch {
        /* not json */
      }
      return r.fulfill({ status: 204, body: '' });
    }
    return r.fulfill({ status: 204, body: '' });
  });
}

/** Open the shared case and wait until the case is drawn inside its frame. `lang` is the VISITOR's language (their app language and an old saved link-page choice): the shared case ignores it and is English. */
export async function openCalm(page: Page, o: CalmOpts, lang: 'en' | 'ar', theme: 'light' | 'dark' = 'light', viewport?: { width: number; height: number }): Promise<Opened> {
  if (viewport) await page.setViewportSize(viewport);
  await page.goto('/');
  await page.evaluate(() => sessionStorage.clear());
  const made = await page.evaluate<{ b64: string; keyB64: string; pdfB64: string; publicKey: string; privateKey: string }>(buildCode(o));
  const id = nextShareId();
  const seen: Seen = { beacons: [], asks: [], pdfFetches: 0 };
  await route(page.context(), id, made, o, seen);
  await page.addInitScript(
    ([l, th]) => {
      try {
        localStorage.setItem('cc.lang', l!);
        localStorage.setItem('cc.linkLang', l!);
        localStorage.setItem('cc.theme', th!);
      } catch {
        /* storage blocked */
      }
    },
    [lang, theme] as const,
  );
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(`/s/${id}#${made.keyB64}`);
  await expect(page.locator('iframe')).toBeVisible({ timeout: 30_000 });
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await frame.waitForSelector('.sec', { timeout: 30_000 });
  await frame.waitForFunction(() => document.documentElement.classList.contains('js'));
  await page.waitForTimeout(1800);
  return { frame, id, keyB64: made.keyB64, seen, privateKey: made.privateKey };
}

/** Scroll the case page's own scroller (or the document) to a fraction of its length. */
export function scrollCase(frame: Frame, fraction: number): Promise<void> {
  return frame.evaluate((f) => {
    const el = document.querySelector('.scroller') ?? document.scrollingElement ?? document.documentElement;
    el.scrollTo({ top: (el.scrollHeight - el.clientHeight) * f, behavior: 'instant' as ScrollBehavior });
  }, fraction);
}
