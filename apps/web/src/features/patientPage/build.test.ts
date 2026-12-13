import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { PATIENT_PAGE_MAX_BYTES } from '@casecapture/shared';
import type { PhotoRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { addStepPhoto, cycleMark, setOwner, setStepTeeth, writeJourney } from '@/features/cases/journey';
import { fixtureCase, type Fixture } from '@/features/export/preview/fixtures';
import { ENCRYPTION_OVERHEAD, PatientPageTooLargeError, buildPatientPage, loadPageWording, specialtiesOf, type PatientPageBuildOptions } from './build';
import { NO_SAY, pagePhotoIds } from './content';
import { copyOf } from './testKit';
import { defaultPhotoIds } from './photos';

vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });

/** The test environment has no canvas, so the picture shrinker is replaced by sharp, which does the same job. A test can also force a size. */
const pixels = vi.hoisted(() => ({ bytes: new WeakMap<Blob, Uint8Array>(), calls: [] as { max: number; quality: number }[], fixed: null as number | null }));
vi.mock('@/features/photos/shrink', async (orig) => {
  const real = await orig<typeof import('@/features/photos/shrink')>();
  return {
    ...real,
    shrinkImage: async (blob: Blob, max: number, quality: number) => {
      pixels.calls.push({ max, quality });
      if (pixels.fixed !== null) return { blob: new Blob([new Uint8Array(pixels.fixed).fill(7)], { type: 'image/jpeg' }), w: 10, h: 10 };
      const src = pixels.bytes.get(blob);
      if (!src) return null;
      const { data, info } = await sharp(src).resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: Math.round(quality * 100) }).toBuffer({ resolveWithObject: true });
      return { blob: new Blob([data], { type: 'image/jpeg' }), w: info.width, h: info.height };
    },
  };
});

async function aPhoto(): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 45 } } }).blur(1.2).jpeg({ quality: 86 }).toBuffer());
}

let sources: Uint8Array<ArrayBuffer>[] = [];
beforeAll(async () => {
  sources = [];
  const one = await aPhoto();
  for (let i = 0; i < 15; i++) sources.push(one);
});
beforeEach(() => {
  pixels.calls.length = 0;
  pixels.fixed = null;
});

const BRAND = { clinic: 'Smile Clinic', doctor: 'Hassan', logo: null, whatsapp: '+201001234567', madeWith: true };

function caseWith(n: number): Fixture {
  const f = fixtureCase('ortho', { photoCount: n });
  const cats = photoCategoriesFor(f.sp).filter((x) => !['unused', 'profile', 'steps'].includes(x.id));
  f.photos.forEach((p: PhotoRecord, i) => {
    p.category = cats[i % cats.length]!.id;
    p.cover = i === 1;
    const blob = new Blob([sources[i % sources.length]!], { type: 'image/jpeg' });
    pixels.bytes.set(blob, sources[i % sources.length]!);
    p.blob = blob;
  });
  f.c.heroId = f.photos[0]!.id;
  f.c.patient.name = 'Mona Hassan Ali';
  return f;
}

const opts = (f: Fixture, over: Partial<PatientPageBuildOptions> = {}): PatientPageBuildOptions => ({
  photoIds: defaultPhotoIds(f.c, f.sp, f.photos),
  showName: false,
  say: NO_SAY,
  photos: f.photos,
  brand: BRAND,
  origin: 'https://app.test',
  today: '2026-10-06',
  ...over,
});

describe('buildPatientPage', () => {
  it('a 15-photo case with the default selection (every photo) fits under 2 MB, each picture written once', async () => {
    const f = caseWith(15);
    const ids = defaultPhotoIds(f.c, f.sp, f.photos);
    expect(ids).toHaveLength(15);
    const built = await buildPatientPage(f.c, f.sp, opts(f));
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThan(PATIENT_PAGE_MAX_BYTES);
    expect(built.html).toContain('<html lang="en" dir="ltr">');
    expect(built.html).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    // These test pictures are noise, the worst case to compress: 15 of them need the smaller levels (real photos are a fraction of this). Nothing has to be dropped.
    expect(built.droppedPhotos).toBe(0);
    expect(pixels.calls.length).toBeGreaterThanOrEqual(15);
    // every picture is written once, whatever the number of copies and places that show it
    expect(built.html.match(/data:image\/jpeg/g)?.length).toBe(15);
    expect(built.html.match(/<symbol /g)?.length).toBe(15);
    expect(built.html.match(/<img /g)).toBeNull();
  });

  it('even with every one of the 15 photos ticked it fits, or drops to fewer and smaller pictures', async () => {
    const f = caseWith(15);
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: f.photos.map((p) => p.id) }));
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThanOrEqual(PATIENT_PAGE_MAX_BYTES);
  });

  it('makes the same fingerprint every time, and a different one after a step is marked', async () => {
    const f = caseWith(4);
    const a = await buildPatientPage(f.c, f.sp, opts(f));
    const b = await buildPatientPage(structuredClone(f.c), f.sp, opts(f));
    expect(b.hash).toBe(a.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    const marked = structuredClone(f.c);
    const stage = `p:0`;
    writeJourney(marked, cycleMark(marked.journey, stage, marked.steps['0']![0]!.text, Date.now()));
    const c = await buildPatientPage(marked, f.sp, opts(f));
    expect(c.hash).not.toBe(a.hash);
  });

  it('does not change the fingerprint when the pictures are shrunk or dropped', async () => {
    const f = caseWith(4);
    const all = f.photos.map((p) => p.id);
    const normal = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: all }));
    pixels.fixed = 900 * 1024;
    const tight = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: all }));
    expect(tight.droppedPhotos).toBeGreaterThan(0);
    expect(tight.hash).toBe(normal.hash);
  });

  it('when even the smallest pictures do not fit, leaves out the extra pictures first and keeps the before / after longest', async () => {
    const f = caseWith(6);
    f.c.beforeIds = [f.photos[2]!.id];
    f.c.afterIds = [f.photos[3]!.id];
    const ids = [f.photos[1]!.id, f.photos[2]!.id, f.photos[3]!.id];
    pixels.fixed = 900 * 1024; // each picture alone is ~1.2 MB as text
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(built.droppedPhotos).toBe(2);
    expect(built.content.en.photos).toHaveLength(1);
    expect(built.content.en.photos[0]!.role).toBe('before');
    expect(built.content.ar.photos).toEqual(built.content.en.photos);
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThanOrEqual(PATIENT_PAGE_MAX_BYTES);
  });

  it('builds the photos under steps too, and when the page is too big leaves the extras out first and the step before / after pairs last', async () => {
    const f = caseWith(6);
    f.c.beforeIds = [f.photos[2]!.id];
    f.c.afterIds = [f.photos[3]!.id];
    const step = f.c.steps['0']![0]!.text;
    f.photos[4]!.category = 'steps';
    f.photos[5]!.category = 'steps';
    f.c.journey = addStepPhoto(addStepPhoto(undefined, 'p:0', step, f.photos[4]!.id, 'before'), 'p:0', step, f.photos[5]!.id, 'after');
    const ids = f.photos.slice(1, 6).map((p) => p.id);
    // normal size: every ticked picture is on the page, once, and the step's are under the step
    const normal = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(normal.droppedPhotos).toBe(0);
    expect(pagePhotoIds(normal.content.en)).toHaveLength(5);
    expect(normal.content.en.stages[0]!.steps[0]!.photos!.map((x) => x.role)).toEqual(['before', 'after']);
    expect(normal.html.match(/data:image\/jpeg/g)?.length).toBe(5);
    // too big: three pictures go (the cover and the pair of the first block), the pair of the step stays
    pixels.fixed = 600 * 1024;
    const tight = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(tight.droppedPhotos).toBe(3);
    expect(pagePhotoIds(tight.content.en).sort()).toEqual([f.photos[4]!.id, f.photos[5]!.id].sort());
    // a step picture is under its step, not in the general group (nothing is shown twice in the section)
    expect(tight.content.en.photos).toEqual([]);
    expect(tight.content.ar.photos).toEqual(tight.content.en.photos);
    expect(tight.content.en.stages[0]!.steps[0]!.photos).toHaveLength(2);
    expect(tight.content.ar.stages[0]!.steps[0]!.photos).toHaveLength(2);
    expect(tight.bytes + ENCRYPTION_OVERHEAD).toBeLessThanOrEqual(PATIENT_PAGE_MAX_BYTES);
    // the fingerprint is the one of what was asked for, not of what fitted
    expect(tight.hash).toBe(normal.hash);
  });

  it('a step photo that is not ticked is not worked on at all', async () => {
    const f = caseWith(5);
    const step = f.c.steps['0']![0]!.text;
    f.c.journey = addStepPhoto(undefined, 'p:0', step, f.photos[4]!.id, 'before');
    await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [f.photos[1]!.id] }));
    expect(pixels.calls).toHaveLength(1);
  });

  it('with teeth: a step picture shown in a tooth panel is written once, the teeth section is on the page, and the size stays inside the limit', async () => {
    const f = caseWith(6);
    const step = f.c.steps['0']![0]!.text;
    f.photos[4]!.category = 'steps';
    f.photos[5]!.category = 'steps';
    f.c.journey = setStepTeeth(setStepTeeth(addStepPhoto(addStepPhoto(undefined, 'p:0', step, f.photos[4]!.id, 'before'), 'p:0', step, f.photos[5]!.id, 'after'), 'p:0', step, ['16', '26']), 'p:0', f.c.steps['0']![1]!.text, ['16']);
    f.c.widgets = { teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['rct'] }, '26': { plan: ['crown'] } } } };
    const ids = [...defaultPhotoIds(f.c, f.sp, f.photos), f.photos[4]!.id, f.photos[5]!.id];
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    for (const lang of ['en', 'ar']) {
      expect(built.html).toContain(`id="${lang}-h-teeth"`);
      expect(built.html).toContain(`<div id="${lang}-t16" class="tp"`);
    }
    // each picture is one symbol; each of the two step pictures is shown under the step, in the panel of 16 and in the panel of 26 (not in the general group), in each of the two copies
    const pictures = pagePhotoIds(built.content.en).length;
    expect((built.html.match(/<symbol /g) ?? []).length).toBe(pictures);
    expect(built.html.split('data:image/jpeg;base64,').length - 1).toBe(pictures);
    const uses = new Map<string, number>();
    for (const m of built.html.matchAll(/<use href="#(ph\d+)"\/>/g)) uses.set(m[1]!, (uses.get(m[1]!) ?? 0) + 1);
    expect([...uses.values()].filter((n) => n === 6)).toHaveLength(2);
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThan(PATIENT_PAGE_MAX_BYTES);
    // the fingerprint changes with the teeth, and a page with the chart switched off has no section and the older fingerprint
    const off = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids, teeth: false }));
    expect(off.html).not.toContain('h-teeth');
    expect(off.hash).not.toBe(built.hash);
    expect((off.html.match(/<symbol /g) ?? []).length).toBe(pictures);
  });

  it('with all 32 teeth listed the page, in two languages, stays small: the HTML without photos is under 135 KB (the do-not-translate marks on names and numbers added about 4 KB, the cards that bring the patient back about 20 KB), every tooth has its map link, chip and sheet in each copy', async () => {
    const f = caseWith(2);
    const fdis = ['1', '2', '3', '4'].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${q}${n}`));
    f.c.widgets = { teethPlan: { formatVersion: 1, teeth: Object.fromEntries(fdis.map((fdi, i) => [fdi, { plan: [i % 2 ? 'rct' : 'crown'] }])) } };
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [] }));
    expect(built.content.en.teeth!.items).toHaveLength(32);
    expect(built.content.ar.teeth!.items).toHaveLength(32);
    expect(built.html).not.toContain('data:image');
    expect(built.html.length).toBeLessThan(135_000);
    for (const fdi of fdis) {
      expect(built.html).toContain(`<a tabindex="0" href="#en-t${fdi}" aria-label="Tooth ${fdi}, `);
      expect(built.html).toContain(`<a tabindex="0" href="#ar-t${fdi}" aria-label="السن ${fdi}، `);
      expect(built.html).toContain(`<div id="en-t${fdi}" class="tp"`);
      expect(built.html).toContain(`<div id="ar-t${fdi}" class="tp"`);
    }
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThan(PATIENT_PAGE_MAX_BYTES);
    expect(built.bytes).toBe(new TextEncoder().encode(built.html).length);
  });

  it('writes the logo and every photo exactly once: the data addresses in the page are the pictures plus the logo', async () => {
    const f = caseWith(4);
    const logo = `data:image/png;base64,${Buffer.from(await sharp({ create: { width: 64, height: 32, channels: 3, background: '#2a8fb0' } }).png().toBuffer()).toString('base64')}`;
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: f.photos.map((p) => p.id), brand: { ...BRAND, logo } }));
    const pictures = pagePhotoIds(built.content.en).length;
    expect(pictures).toBeGreaterThan(2);
    expect(built.html.match(/data:image/g)).toHaveLength(pictures + 1);
    expect(built.html.match(/<symbol /g)).toHaveLength(pictures + 1);
    // the logo and the photos are shown in each copy, through <use>
    for (const lang of ['en', 'ar'] as const) {
      expect(copyOf(built.html, lang).match(/<use /g)).toHaveLength(pictures + 1);
      expect(copyOf(built.html, lang)).toContain('<use href="#ph-logo"/>');
    }
  });

  it('gives the same fingerprint for a case whatever the device, and it is stable: asking again changes nothing', async () => {
    const f = caseWith(3);
    const a = await buildPatientPage(f.c, f.sp, opts(f, { say: { en: { 'f:mouth breather': 'x' }, ar: { 'f:mouth breather': 'س' } } }));
    const b = await buildPatientPage(structuredClone(f.c), f.sp, opts(f, { say: { en: { 'f:mouth breather': 'x' }, ar: { 'f:mouth breather': 'س' } } }));
    expect(b.hash).toBe(a.hash);
    const c = await buildPatientPage(f.c, f.sp, opts(f, { say: { en: { 'f:mouth breather': 'x' }, ar: {} } }));
    expect(c.hash).not.toBe(a.hash);
  });

  it('names the specialists on the page only when asked, and the fingerprint tells the two apart', async () => {
    const f = caseWith(3);
    f.c.journey = setOwner(cycleMark(undefined, 'p:0', f.c.steps['0']![0]!.text, 1), 'p:1', 'Dr. Khaled');
    f.c.steps = { ...f.c.steps, '1': [{ text: 'Space closure', hl: false }] };
    const off = await buildPatientPage(f.c, f.sp, opts(f));
    const on = await buildPatientPage(f.c, f.sp, opts(f, { showSpecialists: true }));
    expect(off.html).not.toContain('Khaled');
    expect(copyOf(on.html, 'en')).toContain('with <bdi translate="no">Dr. Khaled</bdi>');
    expect(copyOf(on.html, 'ar')).toContain('مع <bdi translate="no">Dr. Khaled</bdi>');
    expect(on.hash).not.toBe(off.hash);
    expect((await buildPatientPage(f.c, f.sp, opts(f, { showSpecialists: false }))).hash).toBe(off.hash);
  });

  it('with teeth, trimming a picture to fit leaves it out of the panels as well', async () => {
    const f = caseWith(6);
    const step = f.c.steps['0']![0]!.text;
    f.photos[4]!.category = 'steps';
    f.photos[5]!.category = 'steps';
    f.c.journey = setStepTeeth(addStepPhoto(addStepPhoto(undefined, 'p:0', step, f.photos[4]!.id, 'before'), 'p:0', step, f.photos[5]!.id, 'after'), 'p:0', step, ['16']);
    const ids = [f.photos[1]!.id, f.photos[4]!.id, f.photos[5]!.id];
    pixels.fixed = Math.floor(PATIENT_PAGE_MAX_BYTES / 3.2); // two pictures fit, three do not (each is used twice and still counts once)
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(built.droppedPhotos).toBe(1);
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThanOrEqual(PATIENT_PAGE_MAX_BYTES);
    expect(pagePhotoIds(built.content.en)).toHaveLength(2);
    for (const lang of ['en', 'ar'] as const) for (const t of built.content[lang].teeth!.items) for (const p of t.photos) expect(pagePhotoIds(built.content.en)).toContain(p.id);
  });

  it('tells the dentist when nothing can make it small enough', async () => {
    const f = caseWith(2);
    f.c.plan = [{ id: 'x', label: 'Appliance', values: ['x'.repeat(350)] }];
    f.c.problem = { '0': Array.from({ length: 2500 }, (_, i) => ({ text: `typed finding ${i} ${'y'.repeat(900)}`, hl: false })) };
    await expect(buildPatientPage(f.c, f.sp, opts(f, { photoIds: [] }))).rejects.toBeInstanceOf(PatientPageTooLargeError);
  });

  it('knows when a face photo is on the page', async () => {
    const f = caseWith(6);
    const faceCat = photoCategoriesFor(f.sp).find((x) => x.kind === 'face')!;
    f.photos[4]!.category = faceCat.id;
    expect((await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [f.photos[4]!.id] }))).hasFacePhotos).toBe(true);
    const mouth = f.photos.find((p) => p.category !== faceCat.id)!;
    expect((await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [mouth.id] }))).hasFacePhotos).toBe(false);
  });

  it('puts no patient name on the page unless it is switched on', async () => {
    const f = caseWith(2);
    expect((await buildPatientPage(f.c, f.sp, opts(f))).html).not.toContain('Mona');
    expect((await buildPatientPage(f.c, f.sp, opts(f, { showName: true }))).html).toContain('Mona');
  });
});

describe('diagnosis photos on the built page', () => {
  /** Tooth 16 has a deep cavity and a planned root canal (so it has a panel); the first block holds the cover (photos[1]) and a before / after pair (photos[2], photos[3]). */
  function withFinding(n: number, linked: number[]): Fixture {
    const f = caseWith(n);
    f.c.beforeIds = [f.photos[2]!.id];
    f.c.afterIds = [f.photos[3]!.id];
    f.c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] }, '26': { status: ['caries.deep'] } } }, teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['rct'] }, '26': { plan: ['crown'] } } } };
    f.c.pointPhotos = { v: 1, points: { 'i:teeth|caries.deep': linked.map((i) => ({ id: f.photos[i]!.id, t: '16' })) } };
    return f;
  }
  const FIRST_BLOCK = (f: Fixture) => [f.photos[1]!.id, f.photos[2]!.id, f.photos[3]!.id];

  it('writes a ticked diagnosis photo once, under its finding and in the panel of its tooth in both languages, and not in the general group', async () => {
    const f = withFinding(10, [6, 7]);
    const ids = [...FIRST_BLOCK(f), f.photos[6]!.id, f.photos[7]!.id];
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(built.droppedPhotos).toBe(0);
    // the two linked photos are under their finding, not at the top
    expect(built.content.en.photos.map((p) => p.id)).toEqual(FIRST_BLOCK(f));
    expect(built.content.en.found.flatMap((l) => (l.photos ?? []).map((p) => p.id))).toEqual([f.photos[6]!.id, f.photos[7]!.id]);
    expect(pagePhotoIds(built.content.en)).toHaveLength(5);
    expect((built.html.match(/<symbol /g) ?? []).length).toBe(5);
    expect(built.html.split('data:image/jpeg;base64,').length - 1).toBe(5);
    expect(built.html).not.toContain('<script');
    for (const lang of ['en', 'ar'] as const) {
      const sheet = copyOf(built.html, lang).split(`<div id="${lang}-t16" class="tp"`)[1]!.split('<div id="')[0]!;
      expect(sheet.match(/<use /g)).toHaveLength(2);
    }
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThan(PATIENT_PAGE_MAX_BYTES);
  });

  it('a diagnosis photo that is not ticked is not worked on and not on the page; the fingerprint is the one without it', async () => {
    const f = withFinding(10, [6, 7]);
    const bare = withFinding(10, [6, 7]);
    bare.c.pointPhotos = undefined;
    const a = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: FIRST_BLOCK(f) }));
    const b = await buildPatientPage(bare.c, bare.sp, opts(bare, { photoIds: FIRST_BLOCK(bare) }));
    expect(a.hash).toBe(b.hash);
    expect(pagePhotoIds(a.content.en)).toHaveLength(3);
    expect(pixels.calls).toHaveLength(6);
    const ticked = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [...FIRST_BLOCK(f), f.photos[6]!.id] }));
    expect(ticked.hash).not.toBe(a.hash);
  });

  it('when the page is too big the diagnosis photos are the first to go (last ticked first), before the first block and the steps', async () => {
    const f = withFinding(10, [6, 7]);
    const ids = [f.photos[2]!.id, f.photos[3]!.id, f.photos[6]!.id, f.photos[7]!.id];
    pixels.fixed = 600 * 1024; // two pictures fit, three do not
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(built.droppedPhotos).toBe(2);
    expect(pagePhotoIds(built.content.en).sort()).toEqual([f.photos[2]!.id, f.photos[3]!.id].sort());
    expect(built.content.en.teeth!.items.every((t) => !t.foundPhotos)).toBe(true);
    expect(built.content.ar.found.every((l) => !l.photos)).toBe(true);
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThanOrEqual(PATIENT_PAGE_MAX_BYTES);
    // dropping one is enough when only one has to go: the one ticked last
    const three = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [f.photos[2]!.id, f.photos[6]!.id, f.photos[7]!.id] }));
    expect(three.droppedPhotos).toBe(1);
    expect(pagePhotoIds(three.content.en).sort()).toEqual([f.photos[2]!.id, f.photos[6]!.id].sort());
    // the fingerprint is the one of what was asked for
    pixels.fixed = null;
    const normal = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(built.hash).toBe(normal.hash);
  });

  it('a diagnosis photo that is also a step picture is only another window on it: trimming leaves it where it is a step picture', async () => {
    const f = withFinding(10, [6]);
    const step = f.c.steps['0']![0]!.text;
    f.photos[4]!.category = 'steps';
    f.photos[5]!.category = 'steps';
    // the step is about tooth 26 and its before photo is also a photo of the cavity on 16
    f.c.journey = setStepTeeth(addStepPhoto(addStepPhoto(undefined, 'p:0', step, f.photos[4]!.id, 'before'), 'p:0', step, f.photos[5]!.id, 'after'), 'p:0', step, ['26']);
    f.c.pointPhotos = { v: 1, points: { 'i:teeth|caries.deep': [{ id: f.photos[4]!.id, t: '16' }, { id: f.photos[6]!.id, t: '16' }] } };
    const ids = [f.photos[4]!.id, f.photos[5]!.id, f.photos[6]!.id];
    const normal = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(normal.droppedPhotos).toBe(0);
    expect(normal.content.en.teeth!.items.find((t) => t.fdi === '16')!.foundPhotos!.map((p) => p.id)).toEqual([f.photos[4]!.id, f.photos[6]!.id]);
    pixels.fixed = 600 * 1024;
    const tight = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(tight.droppedPhotos).toBe(1);
    expect(pagePhotoIds(tight.content.en).sort()).toEqual([f.photos[4]!.id, f.photos[5]!.id].sort());
    expect(tight.content.en.teeth!.items.find((t) => t.fdi === '16')!.foundPhotos!.map((p) => p.id)).toEqual([f.photos[4]!.id]);
    expect(tight.content.en.stages[0]!.steps[0]!.photos).toHaveLength(2);
  });

  it('with many diagnosis photos ticked the page still fits the budget and every picture is written once', async () => {
    const f = withFinding(15, [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    const ids = f.photos.map((p) => p.id);
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThanOrEqual(PATIENT_PAGE_MAX_BYTES);
    const shown = pagePhotoIds(built.content.en).length;
    expect((built.html.match(/<symbol /g) ?? []).length).toBe(shown);
    expect(shown + built.droppedPhotos).toBe(15);
  });

  it('the same photos are under their finding in "What we found", written once, and a photo left out for size leaves its place under the finding too', async () => {
    const f = withFinding(10, [6, 7]);
    const ids = [f.photos[2]!.id, f.photos[3]!.id, f.photos[6]!.id, f.photos[7]!.id];
    const normal = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(normal.droppedPhotos).toBe(0);
    for (const lang of ['en', 'ar'] as const) {
      const copy = copyOf(normal.html, lang);
      const block = copy.slice(copy.indexOf('<li class="fb">'), copy.indexOf('</li>', copy.indexOf('<li class="fb">')));
      expect(block).toContain(`href="#${lang}-t16"`);
      expect(block.match(/<figure>/g)).toHaveLength(2);
      expect(block.match(/<use /g)).toHaveLength(2);
    }
    // 4 pictures, each once: the windows under the finding are more windows on the same symbols
    expect(normal.html.match(/<symbol /g)).toHaveLength(4);
    expect(normal.html.split('data:image/jpeg;base64,').length - 1).toBe(4);
    expect(normal.html).not.toContain('<svg class="th"');
    // only one fits: the two diagnosis photos go first, and their place under the finding with them (the finding's words stay)
    pixels.fixed = 1000 * 1024;
    const tight = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(tight.droppedPhotos).toBe(3);
    expect(tight.html).not.toContain('class="fl"');
    expect(tight.html).not.toContain('class="fb"');
    expect(tight.hash).toBe(normal.hash);
    // two fit: both diagnosis photos are dropped (the pair of the case stays)
    pixels.fixed = 700 * 1024;
    const two = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(two.droppedPhotos).toBe(2);
    expect(two.html).not.toContain('class="fb"');
    // three fit: one diagnosis photo is dropped (the one ticked last) and the finding shows the other alone
    pixels.fixed = 450 * 1024;
    const three = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(three.droppedPhotos).toBe(1);
    const en = copyOf(three.html, 'en');
    expect(en).toContain('aria-label="Tooth 16, 1 photo"');
    expect(en.match(/<li class="fb">/g)).toHaveLength(1);
    expect(en.slice(en.indexOf('<li class="fb">'), en.indexOf('</li>', en.indexOf('<li class="fb">'))).match(/<figure>/g)).toHaveLength(1);
  });

  it('picture B (the build option) keeps every ticked photo in the general group as well, and still writes each picture once', async () => {
    const f = withFinding(10, [6, 7]);
    const ids = [f.photos[2]!.id, f.photos[3]!.id, f.photos[6]!.id, f.photos[7]!.id];
    const a = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    const b = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids, everyPhotoAtTop: true }));
    expect(a.content.en.photos.map((p) => p.id)).toEqual([f.photos[2]!.id, f.photos[3]!.id]);
    expect(b.content.en.photos.map((p) => p.id)).toEqual(ids);
    expect(b.html.match(/<symbol /g)).toHaveLength(4);
    expect(b.html.split('data:image/jpeg;base64,').length - 1).toBe(4);
    expect(b.html.match(/<use /g)!.length).toBe(a.html.match(/<use /g)!.length + 4);
  });

  it('the photos of a finished (folded) stage are a count and a strip on its closed line, and trimming a picture for size updates both together', async () => {
    const f = caseWith(10);
    const first = f.c.steps['0']![0]!.text;
    f.photos[4]!.category = 'steps';
    f.photos[5]!.category = 'steps';
    f.photos[6]!.category = 'steps';
    let j = addStepPhoto(addStepPhoto(undefined, 'p:0', first, f.photos[4]!.id, 'before'), 'p:0', first, f.photos[5]!.id, 'after');
    j = addStepPhoto(j, 'p:0', first, f.photos[6]!.id, 'after');
    for (const st of f.c.steps['0']!) j = cycleMark(j, 'p:0', st.text, 1);
    f.c.journey = j;
    const ids = [f.photos[4]!.id, f.photos[5]!.id, f.photos[6]!.id];
    const normal = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(normal.droppedPhotos).toBe(0);
    expect(normal.content.en.stages[0]!.state).toBe('done');
    const summary = (html: string) => [...copyOf(html, 'en').matchAll(/<summary>([\s\S]*?)<\/summary>/g)].map((m) => m[1]!)[0]!;
    expect(summary(normal.html)).toContain('photos</span>');
    expect(summary(normal.html).match(/<svg class="th"/g)).toHaveLength(2);
    expect(normal.html.match(/<symbol /g)).toHaveLength(3);
    // one picture fits only: the page keeps a single step picture, the closed line says "1 photo" with one thumbnail
    pixels.fixed = 1000 * 1024;
    const tight = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(tight.droppedPhotos).toBe(2);
    expect(summary(tight.html)).toContain('1 photo</span>');
    expect(summary(tight.html).match(/<svg class="th"/g)).toHaveLength(1);
    expect(tight.html).not.toContain('<script');
    expect(tight.hash).toBe(normal.hash);
  });

  it('a page with neither finding photos nor folded step photos is written exactly as before: no thumbnail, no strip, no new rule used', async () => {
    const f = caseWith(10);
    const built = await buildPatientPage(f.c, f.sp, opts(f));
    expect(built.html).not.toContain('<svg class="th"');
    expect(built.html).not.toContain('class="ths"');
    expect(built.html).not.toContain('class="fsa"');
    // …and the rules for them are not in the page either
    expect(built.html).not.toContain('svg.th{');
    expect(JSON.stringify(built.content)).not.toContain('"line"');
  });

  it('knows when a ticked diagnosis photo is a face photo', async () => {
    const f = withFinding(10, [6]);
    const faceCat = photoCategoriesFor(f.sp).find((x) => x.kind === 'face')!;
    f.photos[6]!.category = faceCat.id;
    expect((await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [f.photos[6]!.id] }))).hasFacePhotos).toBe(true);
    expect((await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [f.photos[7]!.id] }))).hasFacePhotos).toBe(false);
  });
});

describe('the wording a page is made from', () => {
  it("draws on the case's own specialty and one for every stage added from another, each once", () => {
    expect(specialtiesOf({ specialty: 'perio', journey: undefined })).toEqual(['perio']);
    const journey = { v: 1 as const, added: [{ id: 'x:1', specialty: 'endo', title: '', steps: [] }, { id: 'x:2', specialty: 'endo', title: '', steps: [] }, { id: 'x:3', specialty: 'perio', title: '', steps: [] }, { id: 'x:4', specialty: 'implant', title: '', steps: [] }] };
    expect(specialtiesOf({ specialty: 'perio', journey })).toEqual(['perio', 'endo', 'implant']);
  });

  it("loads the chips and the labels of each of them, and says which one is the case's own", async () => {
    const journey = { v: 1 as const, added: [{ id: 'x:1', specialty: 'endo', title: '', steps: [] }] };
    const w = await loadPageWording({ specialty: 'perio', journey });
    expect(w.own).toBe('perio');
    expect(Object.keys(w.by).sort()).toEqual(['endo', 'perio']);
    expect(w.by.endo!.chips!['local anesthesia']).toBeDefined();
    expect(w.by.perio!.labels!.planRow.prognosis).toBeDefined();
  });

  it('a custom specialty has no wording, and that is not an error', async () => {
    const w = await loadPageWording({ specialty: 'my-own', journey: undefined });
    expect(w.by['my-own']).toEqual({ chips: null, labels: null });
  });
});
