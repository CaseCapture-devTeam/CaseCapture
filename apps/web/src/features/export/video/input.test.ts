import { describe, expect, it } from 'vitest';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { addStepPhoto, deriveJourney, putMark, writeJourney } from '@/features/cases/journey';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import { fixtureCase, type Fixture } from '@/features/export/preview/fixtures';
import { loadPageWording } from '@/features/patientPage/build';
import { madeWith } from '@/features/export/madeWith';
import { slotKey } from '@/features/templates/identity';
import { dayMonth, storyInputOf, type StoryInputOptions } from './input';
import { buildStoryboard, storyboardTexts } from './storyboard';
import { videoReadiness } from './readiness';

/** A cosmetic case with a before and an after photo, every step done on a different day, and a patient with every identifying field filled in. */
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

const metas = (f: Fixture) => f.photos.map((p) => ({ id: p.id, category: p.category, cover: p.cover, order: p.order, w: p.w, h: p.h }));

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
const doneSteps = (f: Fixture) => deriveJourney(f.c, f.sp).stages.flatMap((s) => s.steps.filter((x) => x.status === 'done'));

describe('what the film takes from a case', () => {
  it('is the clinic, the case type, the plain-words lines, ALL the dated steps by stage, and the before and after photos', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    expect(input.clinic).toMatchObject({ name: 'Nile Smile Studio', speciality: 'Cosmetic dentistry', whatsapp: '+201005550142', hasLogo: false, colors: null });
    expect(input.specialtyId).toBe('cosmetic');
    expect(input.caseType).toBe('Smile makeover');
    expect(input.before).toEqual([f.photos[0]!.id]);
    expect(input.after).toEqual([f.photos[1]!.id]);
    expect(input.madeWith).toBe('Made with CaseCapture');
    // every done step of every stage is there, with its day and month (never a year)
    const steps = input.chapters.flatMap((c) => c.steps);
    expect(steps.length).toBe(doneSteps(f).length);
    expect(steps.length).toBeGreaterThan(3);
    for (const s of steps) {
      expect(s.name.length).toBeGreaterThan(0);
      expect(s.date).toMatch(/^\d{1,2} \p{L}+\.?$/u);
    }
    expect(input.chapters.length).toBeGreaterThan(0);
    expect(input.plan.length).toBeGreaterThan(0);
    expect(input.findings.length).toBeGreaterThan(0);
  });

  it('the stages keep their order, and each carries the plain name of its stage', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const stages = deriveJourney(f.c, f.sp).stages.filter((s) => s.steps.some((x) => x.status === 'done'));
    expect(input.chapters.map((c) => c.id)).toEqual(stages.map((s) => s.id));
    for (const c of input.chapters) expect(c.title.length).toBeGreaterThan(0);
  });

  it('puts the dates of the steps in the film as a range', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    expect(input.range).toMatch(/^\d{1,2} \p{L}+\.? to \d{1,2} \p{L}+\.?$/u);
    const ar = storyInputOf(f.c, f.sp, await opts(f, 'ar'));
    expect(ar.range).toContain('إلى');
  });

  it('a step has up to its own photos, the ones taken during it first', async () => {
    const f = finished();
    const stage = deriveJourney(f.c, f.sp).stages.find((s) => s.steps.some((x) => x.status === 'done'))!;
    const step = stage.steps.find((x) => x.status === 'done')!;
    let j = f.c.journey;
    j = addStepPhoto(j, stage.id, step.text, f.photos[2]!.id, 'after');
    j = addStepPhoto(j, stage.id, step.text, f.photos[3]!.id, 'before');
    j = addStepPhoto(j, stage.id, step.text, f.photos[4]!.id, 'during');
    writeJourney(f.c, j);
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const mine = input.chapters.find((c) => c.id === stage.id)!.steps[0]!;
    expect(mine.photoIds).toEqual([f.photos[4]!.id, f.photos[2]!.id, f.photos[3]!.id]);
    // a photo that is on a step is not also one of the first pictures
    expect(input.records).not.toContain(f.photos[4]!.id);
  });

  it('knows how big every picture is and what it shows (face, inside the mouth, X-ray)', async () => {
    const f = finished();
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const before = input.pics[f.photos[0]!.id]!;
    expect(before).toEqual({ kind: 'face', w: f.photos[0]!.w, h: f.photos[0]!.h });
    for (const id of [...input.before, ...input.after]) expect(input.pics[id]).toBeDefined();
  });

  it('a photo linked to a finding is on that finding’s row', async () => {
    const f = finished();
    const chip = f.c.problem['0']![0]!.text;
    f.c.pointPhotos = { v: 1, points: { [pointKeyOfChip(chip)]: [{ id: f.photos[3]!.id }] } };
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const linked = input.findings.filter((x) => x.photoIds.length);
    expect(linked.length).toBeGreaterThan(0);
    expect(linked[0]!.photoIds).toEqual([f.photos[3]!.id]);
    expect(input.records).not.toContain(f.photos[3]!.id);
  });

  it('leads with the pictures the specialty leads with, and keeps the X-rays of an endo case for the X-ray part', async () => {
    const e = fixtureCase('endo', { photoCount: 6 });
    const cats = photoCategoriesFor(e.sp);
    const set = (i: number, cat: string) => (e.photos[i]!.category = cat);
    set(0, cats.find((x) => x.kind === 'intra')!.id);
    set(1, cats.find((x) => x.kind === 'final')!.id);
    set(2, 'preop');
    set(3, 'postop');
    set(4, cats.find((x) => x.kind === 'intra')!.id);
    set(5, 'unused');
    e.c.beforeIds = [e.photos[0]!.id];
    e.c.afterIds = [e.photos[1]!.id];
    e.c.journey = undefined;
    const input = storyInputOf(e.c, e.sp, await opts(e, 'en'));
    expect(input.specialtyId).toBe('endo');
    expect(input.xrays.before).toEqual([e.photos[2]!.id]);
    expect(input.xrays.after).toEqual([e.photos[3]!.id]);
    // the X-rays are in their own part, not in the first pictures
    expect(input.records).toEqual([e.photos[4]!.id]);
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

  it('a clinic of a plan without branding has no name, no doctor and no number of its own', async () => {
    const f = finished();
    f.c.doctor = '';
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en', { brand: { clinic: '', doctor: '', whatsapp: '', hasLogo: false, palette: null } }));
    expect(input.clinic).toMatchObject({ name: '', doctor: '', whatsapp: '' });
    expect(() => buildStoryboard(input, 'story')).not.toThrow();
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

describe('the dentist’s own typed words are in the film, behind the identity guard', () => {
  /** A typed step in the first phase: no plain-words twin exists for it. */
  function withTypedStep(f: Fixture, text: string, at = Date.UTC(2026, 8, 20)) {
    const col = f.sp.steps[0]!;
    const slot = slotKey(col, 0);
    f.c.steps[slot] = [...(f.c.steps[slot] ?? []), { text, hl: false }];
    const stage = deriveJourney(f.c, f.sp).stages.find((s) => s.id === `p:${slot}`)!;
    const step = stage.steps.find((x) => x.text === text)!;
    writeJourney(f.c, putMark(f.c.journey, `${stage.id}|${step.key}`, { s: 'done', at }, at));
  }

  it('a typed step is in its chapter as typed, marked as the dentist’s own, with its date', async () => {
    const f = finished();
    withTypedStep(f, 'Try-in of the pink wax mock-up');
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const mine = input.chapters.flatMap((c) => c.steps).find((s) => s.name === 'Try-in of the pink wax mock-up');
    expect(mine).toMatchObject({ typed: true, date: dayMonth(Date.UTC(2026, 8, 20), 'en') });
    // and the plain-words steps next to it are not marked
    expect(input.chapters.flatMap((c) => c.steps).some((s) => !s.typed)).toBe(true);
    expect(storyboardTexts(buildStoryboard(input, { format: 'story', length: 'full' }))).toContain('Try-in of the pink wax mock-up');
  });

  it('a typed step that says the patient’s name is dropped, the others stay', async () => {
    const f = finished();
    const total = doneSteps(f).length;
    withTypedStep(f, 'Show Mona the wax mock-up');
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const names = input.chapters.flatMap((c) => c.steps.map((s) => s.name));
    expect(names.some((n) => n.includes('Mona'))).toBe(false);
    expect(names.length).toBe(total);
    expect(JSON.stringify(input)).not.toContain('Mona');
  });

  it('a typed step with the patient’s phone number or file number in it is dropped too', async () => {
    const f = finished();
    withTypedStep(f, 'Call 01001234567 to book');
    withTypedStep(f, 'Bring FILE-84217 along');
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const names = input.chapters.flatMap((c) => c.steps.map((s) => s.name)).join(' ');
    expect(names).not.toContain('01001234567');
    expect(names).not.toContain('84217');
  });

  it('a typed key finding is used, and a typed one that says the patient is not', async () => {
    const f = finished();
    f.c.findings = [
      { text: 'Cracked cusp on the upper left', flag: true },
      { text: 'Mona grinds her teeth', flag: true },
    ];
    f.c.problem = {};
    const input = storyInputOf(f.c, f.sp, await opts(f, 'en'));
    const texts = input.findings.map((x) => x.text);
    expect(texts.join(' ')).not.toContain('Mona');
  });

  it('a stage the dentist named himself is used as the chapter title, unless it says the patient', async () => {
    const f = finished();
    const stage = deriveJourney(f.c, f.sp).stages.find((s) => s.steps.some((x) => x.status === 'done'))!;
    f.c.journey = { ...f.c.journey!, v: 1, stages: { ...(f.c.journey?.stages ?? {}), [stage.id]: { title: 'Getting ready for the day' } } };
    expect((storyInputOf(f.c, f.sp, await opts(f, 'en'))).chapters.find((c) => c.id === stage.id)!.title).toBe('Getting ready for the day');
    f.c.journey = { ...f.c.journey!, v: 1, stages: { [stage.id]: { title: "Mona's prep" } } };
    expect((storyInputOf(f.c, f.sp, await opts(f, 'en'))).chapters.find((c) => c.id === stage.id)!.title).toBe('');
  });
});

describe('the patient never reaches a frame', () => {
  it('a case with a name, age, date of birth, file number, phone, complaint and notes puts none of them in the film, in either language', async () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = finished();
      (f.c.notes as unknown as Record<string, unknown>).text = 'Ask Mona about the 84217 invoice';
      const input = storyInputOf(f.c, f.sp, await opts(f, lang));
      const sb = buildStoryboard(input, { format: 'story', length: 'full' });
      const everything = JSON.stringify(input) + storyboardTexts(sb).join(' ');
      for (const secret of PATIENT_TEXT) expect(everything, `${lang}: ${secret}`).not.toContain(secret);
      // the input has exactly the fields of the allow-list
      expect(Object.keys(input).sort()).toEqual(['after', 'before', 'caseType', 'chapters', 'chart', 'clinic', 'findings', 'lang', 'madeWith', 'photoDates', 'pics', 'plan', 'problem', 'range', 'records', 'sample', 'sampleMark', 'specialtyId', 'teeth', 'xrays']);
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
  it('takes ALL the photos the dentist chose for before and after (up to six), else the first face and the first result photo', () => {
    const f = finished();
    const r = videoReadiness(f.c, f.sp, metas(f));
    expect(r).toMatchObject({ before: [f.photos[0]!.id], after: [f.photos[1]!.id], missing: null });
    f.c.beforeIds = [f.photos[2]!.id, f.photos[3]!.id, f.photos[4]!.id];
    expect(videoReadiness(f.c, f.sp, metas(f)).before).toEqual([f.photos[2]!.id, f.photos[3]!.id, f.photos[4]!.id]);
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
    g.photos.forEach((p) => (p.category = intra));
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
