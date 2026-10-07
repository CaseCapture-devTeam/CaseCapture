import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { PATIENT_PAGE_MAX_BYTES } from '@casecapture/shared';
import type { PhotoRecord } from '@/domain/types';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { addStepPhoto, cycleMark, setOwner, setStepTeeth, writeJourney } from '@/features/cases/journey';
import { fixtureCase, type Fixture } from '@/features/export/preview/fixtures';
import { ENCRYPTION_OVERHEAD, PatientPageTooLargeError, buildPatientPage, loadPageWording, specialtiesOf, type PatientPageBuildOptions } from './build';
import { pagePhotoIds } from './content';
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
  for (let i = 0; i < 15; i++) sources.push(await aPhoto());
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
  lang: 'ar',
  photoIds: defaultPhotoIds(f.c, f.sp, f.photos),
  showName: false,
  say: {},
  photos: f.photos,
  brand: BRAND,
  origin: 'https://app.test',
  today: '2026-10-06',
  ...over,
});

describe('buildPatientPage', () => {
  it('stays far under 2 MB for a 15-photo case with the default selection', async () => {
    const f = caseWith(15);
    const ids = defaultPhotoIds(f.c, f.sp, f.photos);
    expect(ids.length).toBeLessThanOrEqual(3);
    const built = await buildPatientPage(f.c, f.sp, opts(f));
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThan(PATIENT_PAGE_MAX_BYTES);
    expect(built.droppedPhotos).toBe(0);
    expect(built.html).toContain('<html lang="ar" dir="rtl">');
    // only the chosen photos were worked on, at 1024 px and 72 %
    expect(pixels.calls.length).toBe(pagePhotoIds(built.content).length);
    expect(pixels.calls.every((x) => x.max === 1024 && x.quality === 0.72)).toBe(true);
    expect(built.html.match(/<img src="data:image\/jpeg/g)?.length).toBe(pagePhotoIds(built.content).length);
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
    expect(built.content.photos).toHaveLength(1);
    expect(built.content.photos[0]!.role).toBe('before');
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
    expect(pagePhotoIds(normal.content)).toHaveLength(5);
    expect(normal.content.stages[0]!.steps[0]!.photos!.map((x) => x.role)).toEqual(['before', 'after']);
    expect(normal.html.match(/<img src="data:image\/jpeg/g)?.length).toBe(5);
    // too big: three pictures go (the cover and the pair of the first block), the pair of the step stays
    pixels.fixed = 600 * 1024;
    const tight = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids }));
    expect(tight.droppedPhotos).toBe(3);
    expect(pagePhotoIds(tight.content).sort()).toEqual([f.photos[4]!.id, f.photos[5]!.id].sort());
    expect(tight.content.photos).toEqual([]);
    expect(tight.content.stages[0]!.steps[0]!.photos).toHaveLength(2);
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
    expect(built.html).toContain('id="teeth"');
    expect(built.html).toContain('<div id="t16" class="tp"');
    // each of the two step pictures: one symbol, shown under the step, in the panel of 16 and in the panel of 26
    expect((built.html.match(/<symbol /g) ?? []).length).toBe(2);
    expect(built.html.split('data:image/jpeg;base64,').length - 1).toBe(pagePhotoIds(built.content).length);
    expect(built.html.split('<use href="#ph1"/>').length - 1).toBe(3);
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThan(PATIENT_PAGE_MAX_BYTES);
    // the fingerprint changes with the teeth, and a page with the chart switched off has no section and the older fingerprint
    const off = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: ids, teeth: false }));
    expect(off.html).not.toContain('id="teeth"');
    expect(off.hash).not.toBe(built.hash);
    expect((off.html.match(/<symbol /g) ?? []).length).toBe(0);
  });

  it('with all 32 teeth listed the page stays small: the HTML without photos is under 60 KB, every tooth has its map link, chip and sheet', async () => {
    const f = caseWith(2);
    const fdis = ['1', '2', '3', '4'].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${q}${n}`));
    f.c.widgets = { teethPlan: { formatVersion: 1, teeth: Object.fromEntries(fdis.map((fdi, i) => [fdi, { plan: [i % 2 ? 'rct' : 'crown'] }])) } };
    const built = await buildPatientPage(f.c, f.sp, opts(f, { photoIds: [], lang: 'en' }));
    expect(built.content.teeth!.items).toHaveLength(32);
    expect(built.html).not.toContain('data:image');
    expect(built.html.length).toBeLessThan(60_000);
    for (const fdi of fdis) {
      expect(built.html).toContain(`<a href="#t${fdi}" aria-label="Tooth ${fdi}, `);
      expect(built.html).toContain(`<div id="t${fdi}" class="tp"`);
    }
    expect(built.bytes + ENCRYPTION_OVERHEAD).toBeLessThan(PATIENT_PAGE_MAX_BYTES);
  });

  it('names the specialists on the page only when asked, and the fingerprint tells the two apart', async () => {
    const f = caseWith(3);
    f.c.journey = setOwner(cycleMark(undefined, 'p:0', f.c.steps['0']![0]!.text, 1), 'p:1', 'Dr. Khaled');
    f.c.steps = { ...f.c.steps, '1': [{ text: 'Space closure', hl: false }] };
    const off = await buildPatientPage(f.c, f.sp, opts(f, { lang: 'en' }));
    const on = await buildPatientPage(f.c, f.sp, opts(f, { lang: 'en', showSpecialists: true }));
    expect(off.html).not.toContain('Khaled');
    expect(on.html).toContain('with Dr. Khaled');
    expect(on.hash).not.toBe(off.hash);
    expect((await buildPatientPage(f.c, f.sp, opts(f, { lang: 'en', showSpecialists: false }))).hash).toBe(off.hash);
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
    expect(pagePhotoIds(built.content)).toHaveLength(2);
    for (const t of built.content.teeth!.items) for (const p of t.photos) expect(pagePhotoIds(built.content)).toContain(p.id);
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
