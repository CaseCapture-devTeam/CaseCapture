import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type { PhotoRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fixtureCase, type Fixture } from '@/features/export/preview/fixtures';
import { buildContext } from '@/features/export/context';
import { buildInteractiveHtml } from '@/features/export/html';
import { deckLabels } from '@/features/export/labels';
import { formatAge } from '@/lib/text';
import { addStepPhoto } from '@/features/cases/journey';
import { packPair, pageLanguages } from '@/features/export/html/langPair';
import { buildShareHtml, SHARE_PHOTO_MAX, SHARE_PHOTO_QUALITY } from './build';
import { doctorFromHtml } from './visit';

// Many real pictures are shrunk and turned into text, and the page is built twice per test: slow on a busy machine.
vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });

/** The test environment has no canvas, so the picture shrinker is replaced by sharp, which does the same job (resize to fit, JPEG at the given quality). */
const pixels = vi.hoisted(() => ({ bytes: new WeakMap<Blob, Uint8Array>(), calls: [] as { max: number; quality: number }[] }));
vi.mock('@/features/photos/shrink', async (orig) => {
  const real = await orig<typeof import('@/features/photos/shrink')>();
  return {
    ...real,
    shrinkImage: async (blob: Blob, max: number, quality: number) => {
      pixels.calls.push({ max, quality });
      const src = pixels.bytes.get(blob);
      if (!src) return null;
      const { data, info } = await sharp(src)
        .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: Math.round(quality * 100) })
        .toBuffer({ resolveWithObject: true });
      const out = new Blob([data], { type: 'image/jpeg' });
      return { blob: out, w: info.width, h: info.height };
    },
  };
});

/** One believable photo: soft, noisy colour at export size (a 1600 px JPEG, like the copy the app keeps), different every time. */
async function aPhoto(): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 45 } } }).blur(1.2).jpeg({ quality: 86 }).toBuffer());
}

let sources: Uint8Array<ArrayBuffer>[] = [];
beforeAll(async () => {
  sources = [];
  for (let i = 0; i < 15; i++) sources.push(await aPhoto());
});

beforeEach(() => {
  pixels.calls.length = 0;
  // the two small wordmark pictures and the title font are fetched from the app's own files
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['asset']) })));
});
afterEach(() => vi.unstubAllGlobals());

const ORIGIN = 'https://casecapture.test';
const DOB = '1998-04-02';
const FILE_NO = 'FILE-77421';

/** The fixture case with `n` real JPEG photos spread over every category of the specialty (face, intra-oral, during, final...). */
function caseWith(n: number, lang: 'en' | 'ar' = 'en'): Fixture {
  const f = fixtureCase('ortho', { lang, photoCount: n });
  f.c.patient.fileNo = FILE_NO;
  f.c.casetype = 'Class II div 1';
  const cats = photoCategoriesFor(f.sp).filter((x) => !['unused', 'profile', 'steps'].includes(x.id));
  f.photos.forEach((p: PhotoRecord, i) => {
    p.category = cats[i % cats.length]!.id;
    p.cover = i === 1 || i === 2;
    const blob = new Blob([sources[i % sources.length]!], { type: 'image/jpeg' });
    pixels.bytes.set(blob, sources[i % sources.length]!);
    p.blob = blob;
  });
  f.c.heroId = f.photos[0]!.id;
  return f;
}

const mb = (n: number) => (n / 1024 / 1024).toFixed(2);

describe('buildShareHtml: the page is English only', () => {
  it('holds one page in English: no second (Arabic) copy, one <html>, no pairing block, even for a dentist whose app is Arabic', async () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = caseWith(3, lang);
      const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
      expect(html.match(/<html/g)).toHaveLength(1);
      expect(html).toContain('<html lang="en"');
      expect(html).not.toContain('dir="rtl" class="no-js"');
      expect(html).not.toContain('x-cc-lang');
      expect(pageLanguages(html)).toBeNull();
      expect(new DOMParser().parseFromString(html, 'text/html').title).toBe(`${deckLabels('en').caseLabel} — CaseCapture`);
    }
  });

  it('is smaller than the page that held both languages for the same case', async () => {
    const f = caseWith(4);
    const english = (await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN })).html;
    const common = { photoMax: SHARE_PHOTO_MAX, photoQuality: SHARE_PHOTO_QUALITY, watermark: null };
    const ctxEn = await buildContext({ ...f.c, output: { ...f.c.output, lang: 'en' } }, f.sp, f.photos, common);
    const ctxAr = await buildContext({ ...f.c, output: { ...f.c.output, lang: 'ar' } }, f.sp, f.photos, { ...common, deckPhotos: ctxEn.photos });
    const opts = { hidePatient: false, compact: true, highlights: false, bilingual: true };
    const both = packPair(await buildInteractiveHtml(ctxEn, opts), await buildInteractiveHtml(ctxAr, opts), { primary: 'en', other: 'ar' });
    expect(pageLanguages(both)).not.toBeNull();
    expect(english.length).toBeLessThan(both.length);
  });

  it('keeps the words the dentist typed exactly as typed (Arabic notes in the English page)', async () => {
    const f = caseWith(3, 'ar');
    f.c.patient.cc = 'ألم عند المضغ منذ أسبوع';
    const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
    expect(html).toContain('ألم عند المضغ منذ أسبوع');
    expect(html).toMatch(/dir="auto">&ldquo;ألم عند المضغ منذ أسبوع&rdquo;/);
  });
});

describe('buildShareHtml: the page for a link', () => {
  it('makes pictures at most 1024 px and 72 % quality', async () => {
    const f = caseWith(6);
    await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
    expect(pixels.calls.length).toBeGreaterThan(0);
    for (const call of pixels.calls) expect(call).toEqual({ max: SHARE_PHOTO_MAX, quality: SHARE_PHOTO_QUALITY });
    expect(SHARE_PHOTO_MAX).toBe(1024);
    expect(SHARE_PHOTO_QUALITY).toBe(0.72);
  });

  it('carries the sign-up line with src=share (and not src=file)', async () => {
    const f = caseWith(3);
    const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
    expect(html).toContain(`${ORIGIN}/register?src=share`);
    expect(html).not.toContain('src=file');
    const ar = caseWith(3, 'ar');
    expect((await buildShareHtml(ar.c, ar.sp, ar.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN })).html).toContain(`${ORIGIN}/register?src=share`);
  });

  it('names the doctor in one small tag for the share page (only when the page prints the doctor), as the page prints it', async () => {
    const f = caseWith(2);
    f.c.doctor = 'Sara Hassan';
    const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN });
    expect(html).toContain('<meta charset="utf-8"><meta name="cc-doctor" content="Dr. Sara Hassan">');
    expect(doctorFromHtml(html)).toBe('Dr. Sara Hassan');
    expect(html.match(/name="cc-doctor"/g)).toHaveLength(1);
    // the doctor of the clinic's branding is the same
    const g = caseWith(2);
    g.c.doctor = '';
    const viaBrand = await buildShareHtml(g.c, g.sp, g.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN, brand: { doctor: 'Dr. Omar Nabil' } });
    expect(doctorFromHtml(viaBrand.html)).toBe('Dr. Omar Nabil');
    // a page that names nobody has no tag
    const none = caseWith(2);
    none.c.doctor = '';
    const plain = await buildShareHtml(none.c, none.sp, none.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN });
    expect(plain.html).not.toContain('cc-doctor');
    expect(doctorFromHtml(plain.html)).toBe('');
    // a dentist whose app is Arabic and who typed the name in Arabic: the shared page is English, the name stays as typed, and there is no second (Arabic) form of it
    const ar = caseWith(2, 'ar');
    ar.c.doctor = 'سارة حسن';
    const arPage = (await buildShareHtml(ar.c, ar.sp, ar.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN })).html;
    expect(doctorFromHtml(arPage)).toBe('Dr. سارة حسن');
    expect(arPage).not.toContain('cc-doctor-ar');
    expect(arPage).not.toContain('cc-title-ar');
  });

  it('reports the size of the page in bytes (UTF-8, not characters)', async () => {
    const f = caseWith(2, 'ar');
    const b = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
    expect(b.bytes).toBe(new TextEncoder().encode(b.html).length);
    expect(b.bytes).toBeGreaterThan(b.html.length);
  });

  describe('hide patient', () => {
    // (the page is English whatever the case's language: the case may be an Arabic one, the words of the page are English)
    for (const lang of ['en', 'ar'] as const) {
      it(`(case in ${lang}) the name, date of birth, age and file number are nowhere in the page, not in the title or a picture's alt text`, async () => {
        const f = caseWith(4, lang);
        const name = f.c.patient.name;
        const age = formatAge(f.c.patient.age, 'en');
        const shown = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
        expect(shown.html).toContain(name);
        expect(shown.html).toContain(DOB);
        expect(shown.html).toContain(`<b>${age}</b>`);
        for (const scope of ['full', 'highlights'] as const) {
          const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope, origin: ORIGIN });
          expect(html).not.toContain(name);
          expect(html).not.toContain(DOB);
          expect(html).not.toContain(`<b>${age}</b>`);
          expect(html).not.toContain(FILE_NO);
          const doc = new DOMParser().parseFromString(html, 'text/html');
          expect(doc.title).not.toContain(name);
          expect(doc.title).toBe(`${deckLabels('en').caseLabel} — CaseCapture`);
          for (const img of doc.querySelectorAll('img')) expect(img.getAttribute('alt') ?? '').not.toContain(name);
          // the heading says the generic word instead of a name
          expect(doc.querySelector('h1.name')?.textContent).toBe('Patient');
        }
      });
    }

    it('keeps the doctor, the chief complaint, the gender and the case type', async () => {
      const f = caseWith(4);
      const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
      expect(html).toContain('Dr. Sara Hassan');
      expect(html).toContain('My front teeth stick out and I do not like my smile');
      expect(html).toContain('<b>Female</b>');
      expect(html).toContain('Class II div 1');
    });

    it('keeps the clinic name', async () => {
      const f = caseWith(2);
      const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN, brand: { clinic: 'Smile Clinic', doctor: 'Dr. Sara Hassan' } });
      expect(html).toContain('Smile Clinic');
    });
  });

  describe('scope', () => {
    it('highlights: the cover strip, before / after, the plan and "What we did" only', async () => {
      const f = caseWith(15);
      const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'highlights', origin: ORIGIN });
      const sections = [...html.matchAll(/<section class="sec ([^"]*)"/g)].map((m) => m[1]!.split(' ')[0]);
      expect(sections).toContain('hero');
      expect(sections).toContain('ba');
      expect(sections).toContain('plan');
      expect(sections).toContain('closing');
      for (const gone of ['gal', 'clinical', 'cols', 'refs']) expect(sections).not.toContain(gone);
      // "What we did" is the short bulleted list, not the phase tables
      expect(html).toContain('class="sec steps simple"');
      expect(html).not.toMatch(/class="sec steps"/);
      // the findings pills are not on the cover
      expect(html).not.toContain('Deep bite');
    });

    it('full: the gallery, the problem tables and the steps are there', async () => {
      const f = caseWith(15);
      const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
      const sections = [...html.matchAll(/<section class="sec ([^"]*)"/g)].map((m) => m[1]!.split(' ')[0]);
      expect(sections).toContain('gal');
      expect(sections).toContain('cols');
      expect(html).toMatch(/class="sec steps"/);
      expect(html).toContain('Deep bite');
    });

    it('highlights keeps the plan even under the patient-friendly look', async () => {
      const f = caseWith(4);
      f.c.output = { ...f.c.output, style: 'patient' };
      const { html } = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'highlights', origin: ORIGIN });
      expect(html).toContain('class="sec plan"');
    });
  });

  describe('compact', () => {
    it('has no embedded title font, while the same case as a normal export has one', async () => {
      const f = caseWith(2);
      const share = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
      expect(share.html).not.toContain('@font-face');
      expect(share.html).not.toMatch(/url\(data:font/);
      const ctx = await buildContext(f.c, f.sp, f.photos);
      const normal = await buildInteractiveHtml(ctx);
      expect(normal).toContain('@font-face');
    });
  });

  describe('face photos', () => {
    it('hasFacePhotos is true when a picture of a face category is on the page', async () => {
      const f = caseWith(15);
      const full = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
      expect(full.hasFacePhotos).toBe(true);
    });

    it('is false when no photo is of a face category', async () => {
      const f = caseWith(15);
      const faceCats = new Set(photoCategoriesFor(f.sp).filter((x) => x.kind === 'face').map((x) => x.id));
      const intra = photoCategoriesFor(f.sp).find((x) => x.kind === 'intra')!.id;
      f.photos.forEach((p) => {
        if (faceCats.has(p.category)) p.category = intra;
      });
      const b = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
      expect(b.hasFacePhotos).toBe(false);
    });

    it('a picture in the Cover / profile photo group counts as a face picture (the patient must have agreed)', async () => {
      const f = caseWith(15);
      const faceCats = new Set(photoCategoriesFor(f.sp).filter((x) => x.kind === 'face').map((x) => x.id));
      const intra = photoCategoriesFor(f.sp).find((x) => x.kind === 'intra')!.id;
      f.photos.forEach((p) => {
        if (faceCats.has(p.category)) p.category = intra;
      });
      f.photos[0]!.category = 'profile';
      f.photos[0]!.cover = true;
      const b = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
      expect(b.hasFacePhotos).toBe(true);
    });

    it('in the highlights, a face photo that is not on the page does not count', async () => {
      const f = caseWith(15);
      const faceCats = new Set(photoCategoriesFor(f.sp).filter((x) => x.kind === 'face').map((x) => x.id));
      const intra = photoCategoriesFor(f.sp).find((x) => x.kind === 'intra')!.id;
      // faces stay only in photos the highlights never show (not the hero, not the cover strip, not the chosen before / after)
      const shown = new Set([f.c.heroId, ...f.photos.filter((p) => p.cover).map((p) => p.id)]);
      f.c.beforeIds = [f.photos[3]!.id];
      f.c.afterIds = [f.photos[4]!.id];
      shown.add(f.photos[3]!.id).add(f.photos[4]!.id);
      f.photos.forEach((p) => {
        if (shown.has(p.id) && faceCats.has(p.category)) p.category = intra;
      });
      expect(f.photos.some((p) => faceCats.has(p.category) && !shown.has(p.id))).toBe(true);
      const hi = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN });
      expect(hi.hasFacePhotos).toBe(false);
      const full = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
      expect(full.hasFacePhotos).toBe(true);
    });
  });

  describe('photos on the steps', () => {
    /** The case with a before / after pair and a during picture on its first steps, as real (step-category) pictures. */
    function withStepPhotos(lang: 'en' | 'ar' = 'en', faceCategory = false) {
      const f = caseWith(4, lang);
      const first = f.c.steps['0']![0]!.text;
      const second = f.c.steps['0']![1]!.text;
      const face = photoCategoriesFor(f.sp).find((x) => x.kind === 'face')!.id;
      let j = f.c.journey;
      for (const [k, role, text] of [[0, 'before', first], [1, 'after', first], [2, 'during', second]] as const) {
        const blob = new Blob([sources[(5 + k) % sources.length]!], { type: 'image/jpeg' });
        pixels.bytes.set(blob, sources[(5 + k) % sources.length]!);
        f.photos.push({ id: `st${k}`, caseId: f.c.id, name: `st${k}.jpg`, category: faceCategory && k === 0 ? face : 'steps', order: 20 + k, cover: false, w: 1600, h: 1200, blob, thumb: blob, mime: 'image/jpeg', createdAt: 1 });
        j = addStepPhoto(j, 'p:0', text, `st${k}`, role);
      }
      f.c.journey = j;
      return f;
    }

    for (const lang of ['en', 'ar'] as const) {
      it(`(case in ${lang}) the highlights show only the before / after pair of a step; the full page shows all three`, async () => {
        const f = withStepPhotos(lang);
        const hi = new DOMParser().parseFromString((await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'highlights', origin: ORIGIN })).html, 'text/html');
        expect(hi.querySelectorAll('.jr-pair figure')).toHaveLength(2);
        expect(hi.querySelectorAll('.jr-grid figure')).toHaveLength(0);
        const full = new DOMParser().parseFromString((await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN })).html, 'text/html');
        expect(full.querySelectorAll('.jr-pair figure')).toHaveLength(2);
        expect(full.querySelectorAll('.jr-grid figure')).toHaveLength(1);
        const words = deckLabels('en');
        expect(full.querySelector('.jr-pair figcaption')!.textContent).toContain(words.before);
      });
    }

    it('the step pictures are made as small as every other picture of the page', async () => {
      const f = withStepPhotos();
      await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: false, scope: 'full', origin: ORIGIN });
      expect(pixels.calls.length).toBeGreaterThanOrEqual(f.photos.length - 1);
      for (const call of pixels.calls) expect(call).toEqual({ max: SHARE_PHOTO_MAX, quality: SHARE_PHOTO_QUALITY });
    });

    it('a face photo that is only in a step pair counts as on the highlights page; hidden, it does not', async () => {
      const f = withStepPhotos('en', true);
      const faceCats = new Set(photoCategoriesFor(f.sp).filter((x) => x.kind === 'face').map((x) => x.id));
      const intra = photoCategoriesFor(f.sp).find((x) => x.kind === 'intra')!.id;
      // no other face photo is on the highlights page (the pair chosen for before / after is not a face either)
      f.c.beforeIds = [f.photos[2]!.id];
      f.c.afterIds = [f.photos[3]!.id];
      const shown = new Set([f.c.heroId, ...f.photos.filter((p) => p.cover).map((p) => p.id), ...f.c.beforeIds, ...f.c.afterIds]);
      f.photos.forEach((p) => {
        if (p.id !== 'st0' && shown.has(p.id) && faceCats.has(p.category)) p.category = intra;
      });
      const on = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN });
      expect(on.hasFacePhotos).toBe(true);
      f.c.slides.hidden = ['journeyPhotos'];
      const off = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN });
      expect(off.hasFacePhotos).toBe(false);
    });
  });

  describe('size of a 15-photo case', () => {
    it('is under 1 MB in highlights and under 3 MB in full', async () => {
      const f = caseWith(15);
      const hi = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN });
      const full = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
      console.info(`15-photo case: highlights ${mb(hi.bytes)} MB, full ${mb(full.bytes)} MB`);
      expect(hi.bytes).toBeLessThan(1024 * 1024);
      expect(full.bytes).toBeLessThan(3 * 1024 * 1024);
      expect(full.bytes).toBeGreaterThan(hi.bytes);
    });
  });
});
