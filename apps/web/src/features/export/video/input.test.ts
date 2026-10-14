import { describe, expect, it } from 'vitest';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { deriveJourney, putMark, writeJourney } from '@/features/cases/journey';
import { fixtureCase, type Fixture } from '@/features/export/preview/fixtures';
import { loadPageWording } from '@/features/patientPage/build';
import { madeWith } from '@/features/export/madeWith';
import { dayMonth, storyInputOf, type StoryInputOptions } from './input';
import { buildStoryboard, storyboardTexts } from './storyboard';
import { videoReadiness } from './readiness';

/** A cosmetic case with a before and an after photo, every step done on three different days, and a patient with every identifying field filled in. */
function finished(): Fixture {
  const f = fixtureCase('cosmetic', { photoCount: 6 });
  const cats = photoCategoriesFor(f.sp);
  const face = cats.find((x) => x.kind === 'face')!.id;
  const final = cats.find((x) => x.kind === 'final')!.id;
  f.photos[0]!.category = face;
  f.photos[1]!.category = final;
  f.c.beforeIds = [f.photos[0]!.id];
  f.c.afterIds = [f.photos[1]!.id];
  f.c.widgets = {};
  f.c.casetype = 'Smile makeover';
  f.c.patient = { name: 'Mona Hassan Ali', age: '31', dob: '1994-03-17', gender: 'Female', cc: 'My front tooth hurts when I smile', fileNo: 'FILE-84217', phone: '+201001234567' };
  let j = f.c.journey;
  let n = 0;
  for (const s of deriveJourney(f.c, f.sp).stages) for (const x of s.steps) j = putMark(j, `${s.id}|${x.key}`, { s: 'done', at: Date.UTC(2026, 7, 29 + n++ * 5) }, Date.UTC(2026, 9, 12));
  writeJourney(f.c, j);
  return f;
}

const metas = (f: Fixture) => f.photos.map((p) => ({ id: p.id, category: p.category, cover: p.cover, order: p.order }));

async function opts(f: Fixture, lang: 'en' | 'ar', over: Partial<StoryInputOptions> = {}): Promise<StoryInputOptions> {
  return {
    lang,
    brand: { clinic: 'Nile Smile Studio', doctor: 'Dr. Salma Farouk', whatsapp: '+20 100 555 0142', hasLogo: false, palette: null },
    wording: await loadPageWording(f.c),
    madeWith: madeWith(lang, 'https://casecapture.pro'),
    sample: false,
    sampleMark: 'SAMPLE',
    specialtyName: () => ({ en: 'Cosmetic dentistry', ar: 'طب الأسنان التجميلي' }),
    photos: metas(f),
    ...over,
  };
}

const PATIENT_TEXT = ['Mona', 'Hassan Ali', '1994', '03-17', 'FILE-84217', '84217', '01001234567', '1001234567', 'front tooth hurts', 'Female'];

describe('what the film takes from a case', () => {
  it('is the clinic, the case type, the plain-words lines, the dated steps, and the before and after photos', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    expect(input.clinic).toMatchObject({ name: 'Nile Smile Studio', speciality: 'Cosmetic dentistry', whatsapp: '+201005550142', hasLogo: false, colors: null });
    expect(input.caseType).toBe('Smile makeover');
    expect(input.before).toEqual([f.photos[0]!.id]);
    expect(input.after).toEqual([f.photos[1]!.id]);
    expect(input.madeWith).toBe('Made with CaseCapture');
    expect(input.steps.length).toBeGreaterThan(0);
    expect(input.steps.length).toBeLessThanOrEqual(3);
    for (const s of input.steps) {
      expect(s.name.length).toBeGreaterThan(0);
      // day and month only: "29 Aug", never a year
      expect(s.date).toMatch(/^\d{1,2} \p{L}+\.?$/u);
    }
    expect(input.plan.length).toBeGreaterThan(0);
    expect(input.plan.length).toBeLessThanOrEqual(3);
    expect(input.findings.length).toBeLessThanOrEqual(3);
  });

  it('puts the dates of the steps in the film as a range', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    expect(input.range).toMatch(/^\d{1,2} \p{L}+\.? to \d{1,2} \p{L}+\.?$/u);
    const ar = storyInputOf(f.c, f.sp, await opts(f, 'ar'));
    expect(ar.range).toContain('إلى');
  });

  it('a clinic of a plan without branding has no name, no doctor and no number of its own', async () => {
    const f = finished();
    f.c.doctor = '';
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en', { brand: { clinic: '', doctor: '', whatsapp: '', hasLogo: false, palette: null } }));
    expect(input.clinic).toMatchObject({ name: '', doctor: '', whatsapp: '' });
    expect(() => buildStoryboard(input, 'story')).not.toThrow();
  });

  it('turns a clinic logo palette into two readable colours', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en', { brand: { clinic: 'X', doctor: '', whatsapp: '', hasLogo: true, palette: { primary: '#f2c94c', accent: '#ff0000', accentFromLogo: true } } }));
    expect(input.clinic.hasLogo).toBe(true);
    expect(input.clinic.colors?.accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(input.clinic.colors?.deep).toMatch(/^#[0-9A-Fa-f]{6}$/);
    // a pale yellow is darkened until white text is readable on it
    expect(input.clinic.colors!.accent.toLowerCase()).not.toBe('#f2c94c');
  });

  it('leaves the Made-with line out when the plan switched it off', async () => {
    const f = finished();
    expect(storyInputOf(f.c, f.sp, await opts(f, 'en', { madeWith: null })).madeWith).toBeNull();
  });

  it('marks the sample', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en', { sample: true }));
    expect(input.sample).toBe(true);
    expect(storyboardTexts(buildStoryboard(input, 'story'))).toContain('SAMPLE');
  });
});

describe('the patient never reaches a frame', () => {
  it('a case with a name, age, date of birth, file number, phone, complaint and notes puts none of them in the film, in either language', async () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = finished();
      (f.c.notes as unknown as Record<string, unknown>).text = 'Ask Mona about the 84217 invoice';
      const input = storyInputOf(f.c, f.sp, await opts(f, lang));
      const sb = buildStoryboard(input, 'story');
      const everything = JSON.stringify(input) + storyboardTexts(sb).join(' ');
      for (const secret of PATIENT_TEXT) expect(everything, `${lang}: ${secret}`).not.toContain(secret);
      // the input has exactly the fields of the allow-list
      expect(Object.keys(input).sort()).toEqual(['after', 'before', 'caseType', 'clinic', 'findings', 'lang', 'madeWith', 'plan', 'problem', 'range', 'sample', 'sampleMark', 'steps']);
    }
  });

  it('a case type that says the patient is dropped, and a line that says the patient is never used', async () => {
    const f = finished();
    f.c.casetype = 'Mona smile';
    f.c.findings = [{ text: 'Mona grinds her teeth', flag: false }];
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    expect(input.caseType).toBe('');
    expect(JSON.stringify(input)).not.toContain('Mona');
  });

  it('the clinic and the doctor are the dentist, not the patient: a doctor who shares a family name with the patient is still the doctor on the clinic card', async () => {
    const f = finished();
    f.c.doctor = '';
    expect(storyInputOf(f.c, f.sp, await opts(f, 'en')).clinic.doctor).toBe('Dr. Salma Farouk');
    f.c.doctor = 'Dr. Sara Hassan';
    expect(storyInputOf(f.c, f.sp, await opts(f, 'en')).clinic.doctor).toBe('Dr. Sara Hassan');
  });

  it('the file name and the numbers of the phone are not read at all (a phone number in a typed line is refused)', async () => {
    const f = finished();
    f.c.casetype = 'Call 01001234567';
    expect(storyInputOf(f.c, f.sp, await opts(f, 'en')).caseType).toBe('');
  });
});

describe('a case that cannot make a video', () => {
  it('without a before photo, or without an after photo, says what is missing', async () => {
    const f = finished();
    f.c.afterIds = [];
    f.photos[1]!.category = 'unused';
    expect(videoReadiness(f.c, f.sp, metas(f)).missing).toBe('after');
    await expect(Promise.resolve().then(async () => storyInputOf(f.c, f.sp, await opts(f, 'en')))).rejects.toThrow('video_missing_after');
    const g = finished();
    g.c.beforeIds = [];
    g.c.afterIds = [];
    g.photos.forEach((p) => (p.category = 'unused'));
    expect(videoReadiness(g.c, g.sp, metas(g)).missing).toBe('both');
  });
});

describe('the readiness of a case (no picture is read)', () => {
  it('picks the photos the dentist chose, up to two on each side, else the first face and the first result photo', () => {
    const f = finished();
    const r = videoReadiness(f.c, f.sp, metas(f));
    expect(r).toMatchObject({ before: [f.photos[0]!.id], after: [f.photos[1]!.id], missing: null });
    f.c.beforeIds = [f.photos[2]!.id, f.photos[3]!.id, f.photos[4]!.id];
    expect(videoReadiness(f.c, f.sp, metas(f)).before).toEqual([f.photos[2]!.id, f.photos[3]!.id]);
    f.c.beforeIds = [];
    f.c.afterIds = [];
    expect(videoReadiness(f.c, f.sp, metas(f))).toMatchObject({ before: [f.photos[0]!.id], after: [f.photos[1]!.id] });
  });

  it('says a face photo may be in the film (the consent reminder)', () => {
    const f = finished();
    expect(videoReadiness(f.c, f.sp, metas(f)).hasFace).toBe(true);
    const cats = photoCategoriesFor(f.sp);
    const intra = cats.find((x) => x.kind === 'intra')!.id;
    const g = finished();
    g.photos[0]!.category = intra;
    expect(videoReadiness(g.c, g.sp, metas(g)).hasFace).toBe(false);
  });
});

describe('day and month', () => {
  it('writes them without a year, with Latin digits in both languages', () => {
    const at = Date.UTC(2026, 7, 29, 12);
    expect(dayMonth(at, 'en')).toMatch(/^29 Aug$/);
    expect(dayMonth(at, 'ar')).toMatch(/^29 \p{L}+$/u);
    expect(dayMonth(at, 'ar')).not.toMatch(/[٠-٩]/);
    expect(dayMonth(at, 'en')).not.toMatch(/2026/);
  });
});
