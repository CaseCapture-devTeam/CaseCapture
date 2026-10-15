import { describe, expect, it } from 'vitest';
import { justifyKey } from '@/domain/types';
import { addStepPhoto, deriveJourney, putMark, writeJourney } from '@/features/cases/journey';
import { ensureSteps } from '@/features/cases/planDecide';
import { fixtureCase, type Fixture } from '@/features/export/preview/fixtures';
import { madeWith } from '@/features/export/madeWith';
import { loadPageWording } from '@/features/patientPage/build';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyPlanItem, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { storyInputOf, type StoryInputOptions } from './input';
import { toothLabel } from './toothStories';
import type { StoryInput } from './types';

/**
 * The tooth chapters of the "whole story": a case with a molar that has a root canal and a crown (two steps, pictures before, during and after, and a diagnosis picture), two teeth
 * crowned together as one group, and a tooth that is only watched but has a picture. A patient with every identifying field is filled in to prove none of it gets in.
 */
const tree = BUILTIN_TREE;
const SEP = ' · ';

function toothCase(): { f: Fixture; ids: Record<string, string> } {
  const f = fixtureCase('cosmetic', { photoCount: 12 });
  const cats = photoCategoriesFor(f.sp);
  const face = cats.find((x) => x.kind === 'face')!.id;
  const final = cats.find((x) => x.kind === 'final')!.id;
  const intra = cats.find((x) => x.kind === 'intra')!.id;
  f.photos[0]!.category = face;
  f.photos[1]!.category = final;
  for (const p of f.photos.slice(2)) p.category = intra;
  // the photos were added on different days
  f.photos.forEach((p, i) => (p.createdAt = Date.UTC(2026, 7, 20 + i)));
  f.c.beforeIds = [f.photos[0]!.id];
  f.c.afterIds = [f.photos[1]!.id];
  f.c.patient = { name: 'Mona Hassan Ali', age: '31', dob: '1994-03-17', gender: 'Female', cc: 'My front tooth hurts', fileNo: 'FILE-84217', phone: '+201001234567' };
  f.c.problem = {};
  f.c.findings = [];
  let plan: ToothPlanData = { formatVersion: 1, teeth: {} };
  for (const [item, teeth] of [
    ['rct', ['16']],
    ['crown.zirconia', ['16']],
    ['crown.zirconia', ['14', '15']],
  ] as const) plan = applyPlanItem(plan, teeth, item, true, tree);
  f.c.widgets = {
    teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] }, '36': { status: ['restoration'] } } },
    teethPlan: plan,
  };
  f.c.plan = [{ id: 'r1', label: 'Treatment', values: ['Root canal: 16', 'Crown · zirconia: 16', 'Crown · zirconia: 14, 15'] }];
  f.c.justify[justifyKey('Treatment', 'Crown · zirconia: 16')] = 'The tooth is cracked; It hurts when chewing; A third reason that is dropped';
  f.c.justify[justifyKey('Treatment', 'Root canal: 16')] = 'Mona asked for it';
  const opt = { lang: 'en' as const, system: 'FDI' as const };
  f.c = ensureSteps(f.c, f.sp, tree, [{ item: 'rct', teeth: ['16'] }, { item: 'crown.zirconia', teeth: ['16'] }, { item: 'crown.zirconia', teeth: ['14', '15'] }], opt);
  // every step is done on its own day
  let j = f.c.journey;
  let n = 0;
  const view = deriveJourney(f.c, f.sp);
  for (const s of view.stages) for (const x of s.steps) j = putMark(j, `${s.id}|${x.key}`, { s: 'done', at: Date.UTC(2026, 7, 29 + n++ * 7) }, Date.UTC(2026, 9, 12));
  writeJourney(f.c, j);
  const ids = Object.fromEntries(f.photos.map((p, i) => [`p${i}`, p.id]));
  return { f, ids };
}

const stepOf = (f: Fixture, teeth: string[], text: RegExp) => {
  for (const s of deriveJourney(f.c, f.sp).stages) for (const x of s.steps) if (text.test(x.text) && x.teeth.join() === teeth.join()) return { stage: s, step: x };
  throw new Error(`no step ${text} on ${teeth.join()}`);
};

async function inputOf(f: Fixture, lang: 'en' | 'ar' = 'en'): Promise<StoryInput> {
  const o: StoryInputOptions = {
    lang,
    brand: { clinic: 'Nile Smile Studio', doctor: 'Dr. Salma Farouk', whatsapp: '+20 100 555 0142', hasLogo: false, palette: null },
    wording: await loadPageWording(f.c),
    madeWith: madeWith(lang, 'https://casecapture.pro'),
    sample: false,
    sampleMark: 'SAMPLE',
    specialtyName: () => ({ en: 'Cosmetic dentistry', ar: 'طب الأسنان التجميلي' }),
    photos: f.photos.map((p) => ({ id: p.id, category: p.category, cover: p.cover, order: p.order, w: p.w, h: p.h, createdAt: p.createdAt })),
  };
  return storyInputOf(f.c, f.sp, o);
}

describe('the tooth chapters', () => {
  it('one chapter for a treated tooth and one for the teeth treated together, in chart order, each with its label, treatment and reasons', async () => {
    const { f } = toothCase();
    const input = await inputOf(f);
    // the chart's order: the patient's right, the back teeth first
    expect(input.teeth.map((t) => [t.label, t.fdis])).toEqual([
      ['Tooth 16', ['16']],
      ['Teeth 14, 15', ['15', '14']],
    ]);
    const molar = input.teeth.find((t) => t.fdis.join() === '16')!;
    expect(molar.treatment).toContain('Root canal');
    expect(molar.treatment).toContain('Crown');
    expect(molar.problems.map((p) => p.id)).toEqual(['caries.deep']);
    expect(molar.problems[0]!.tag).toBe(`Caries${SEP.replace(' · ', ', ')}deep`);
    expect(molar.problems[0]!.color).toMatch(/^#[0-9a-f]{6}$/i);
    // the reasons the dentist gave: at most two, and one that says the patient is never used
    expect(molar.reasons).toEqual(['The tooth is cracked', 'It hurts when chewing']);
    expect(JSON.stringify(input)).not.toContain('Mona');
    expect(molar.watched).toBe(false);
  });

  it('the chart carries the marks of the findings, for every tooth that has one', async () => {
    const { f } = toothCase();
    const input = await inputOf(f);
    expect(input.chart).toMatchObject({ system: 'FDI', dentition: 'permanent' });
    expect(Object.keys(input.chart!.marks).sort()).toEqual(['16', '36']);
    expect(input.chart!.marks['16']!.length).toBeGreaterThan(0);
  });

  it('every picture of a tooth is in its chapter: found, then before, during and after the steps, each with the day of its step', async () => {
    const { f, ids } = toothCase();
    const rct = stepOf(f, ['16'], /root canal/i);
    const crown = stepOf(f, ['16'], /crown/i);
    let j = f.c.journey;
    j = addStepPhoto(j, rct.stage.id, rct.step.text, ids.p4!, 'during');
    j = addStepPhoto(j, rct.stage.id, rct.step.text, ids.p3!, 'before');
    j = addStepPhoto(j, rct.stage.id, rct.step.text, ids.p5!, 'during');
    j = addStepPhoto(j, crown.stage.id, crown.step.text, ids.p6!, 'after');
    j = addStepPhoto(j, crown.stage.id, crown.step.text, ids.p7!, 'after');
    writeJourney(f.c, j);
    // a diagnosis picture of the molar
    f.c.pointPhotos = { v: 1, points: { 'i:teeth|caries.deep': [{ id: ids.p2!, t: '16' }] } };
    const input = await inputOf(f);
    const molar = input.teeth.find((t) => t.fdis.join() === '16')!;
    expect(molar.photos.map((p) => [p.id, p.role])).toEqual([
      [ids.p2, 'before'],
      [ids.p3, 'before'],
      [ids.p4, 'during'],
      [ids.p5, 'during'],
      [ids.p6, 'after'],
      [ids.p7, 'after'],
    ]);
    // the diagnosis picture is told by the finding, the others by their step; each has a day
    expect(molar.photos[0]!.caption).toMatch(/caries/i);
    expect(molar.photos[1]!.caption).toBe(molar.photos[2]!.caption);
    for (const p of molar.photos) expect(p.date).toMatch(/^\d{1,2} \p{L}+\.?$/u);
    // the steps about a tooth are told in its chapter, so the flat treatment pages leave them out
    const steps = input.chapters.flatMap((c) => c.steps);
    expect(steps.filter((s) => s.unit === molar.id).length).toBe(2);
    // the crown on 14 and 15 is told in its own chapter too; the steps about no tooth stay with the treatment
    expect(steps.filter((s) => s.unit).length).toBe(3);
    expect(steps.some((s) => !s.unit)).toBe(true);
    // no picture of a chapter is also one of the first pictures
    for (const p of molar.photos) expect(input.records).not.toContain(p.id);
  });

  it('there is no cap on the pictures of a step in the input (the storyboard decides how many a page shows)', async () => {
    const { f, ids } = toothCase();
    const rct = stepOf(f, ['16'], /root canal/i);
    let j = f.c.journey;
    for (const k of [2, 3, 4, 5, 6, 7, 8]) j = addStepPhoto(j, rct.stage.id, rct.step.text, ids[`p${k}`]!, 'during');
    writeJourney(f.c, j);
    const input = await inputOf(f);
    expect(input.teeth.find((t) => t.fdis.join() === '16')!.photos).toHaveLength(7);
    expect(input.chapters.flatMap((c) => c.steps).find((s) => s.name && s.unit && s.photoIds.length === 7)).toBeDefined();
  });

  it('a picture linked to two teeth is shown once, in the first chapter that has it', async () => {
    const { f, ids } = toothCase();
    f.c.widgets = { ...f.c.widgets!, teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] }, '15': { status: ['caries.deep'] } } } };
    f.c.pointPhotos = { v: 1, points: { 'i:teeth|caries.deep': [{ id: ids.p2!, t: '16' }, { id: ids.p2!, t: '15' }] } };
    const input = await inputOf(f);
    const all = input.teeth.flatMap((t) => t.photos.map((p) => p.id));
    expect(all.filter((id) => id === ids.p2)).toHaveLength(1);
    expect(new Set(all).size).toBe(all.length);
  });

  it('a tooth that has only a finding becomes a chapter only when it has a picture, and says it was only watched', async () => {
    const { f, ids } = toothCase();
    expect((await inputOf(f)).teeth.some((t) => t.fdis.join() === '36')).toBe(false);
    f.c.pointPhotos = { v: 1, points: { 'i:teeth|restoration': [{ id: ids.p9!, t: '36' }] } };
    const input = await inputOf(f);
    const watched = input.teeth.find((t) => t.fdis.join() === '36')!;
    expect(watched).toMatchObject({ label: 'Tooth 36', treatment: '', watched: true });
    expect(watched.photos.map((p) => p.id)).toEqual([ids.p9]);
    expect(watched.problems[0]!.tag).toMatch(/restoration|filling/i);
  });

  it('the day of a picture is added to the case on the day it was taken, with the year only when the story spans years', async () => {
    const { f, ids } = toothCase();
    const input = await inputOf(f);
    expect(input.photoDates[ids.p3!]).toBe('23 Aug');
    f.photos[3]!.createdAt = Date.UTC(2025, 11, 30);
    expect((await inputOf(f)).photoDates[ids.p3!]).toBe('30 Dec 2025');
  });

  it('in Arabic the labels and the problems are in Arabic, with Latin digits', async () => {
    const { f } = toothCase();
    const input = await inputOf(f, 'ar');
    const molar = input.teeth.find((t) => t.fdis.join() === '16')!;
    expect(molar.label).toBe('السن 16');
    expect(molar.problems[0]!.tag).toMatch(/\p{Script=Arabic}/u);
    expect(input.teeth.find((t) => t.fdis.length === 2)!.label).toBe('الأسنان 14, 15');
  });

  it('the patient never reaches a chapter, whatever the reasons, steps and findings say', async () => {
    const { f } = toothCase();
    f.c.justify[justifyKey('Treatment', 'Crown · zirconia: 14, 15')] = 'Call 01001234567; Mona is nervous';
    for (const lang of ['en', 'ar'] as const) {
      const text = JSON.stringify((await inputOf(f, lang)).teeth);
      for (const secret of ['Mona', 'Hassan', '84217', '01001234567', '1994']) expect(text).not.toContain(secret);
    }
  });
});

describe('the label of a chapter', () => {
  it('says one tooth, a run of teeth, a short list, a group, and a count', () => {
    expect(toothLabel(['16'], 'FDI', 'permanent', 'en')).toBe('Tooth 16');
    expect(toothLabel(['16'], 'Universal', 'permanent', 'en')).toBe('Tooth 3');
    expect(toothLabel(['14', '15', '16'], 'FDI', 'permanent', 'en')).toBe('Teeth 14 to 16');
    expect(toothLabel(['14', '15'], 'FDI', 'permanent', 'en')).toBe('Teeth 14, 15');
    expect(toothLabel(['11', '21'], 'FDI', 'permanent', 'en')).toBe('Teeth 11, 21');
    expect(toothLabel(['11', '12', '13', '14', '15', '16', '17', '18'], 'FDI', 'permanent', 'en')).toBe('Upper right');
    expect(toothLabel(['11', '13', '15', '17', '21', '23', '25'], 'FDI', 'permanent', 'en')).toBe('7 teeth');
    expect(toothLabel(['11', '12', '13', '14', '15', '21', '22', '23', '24', '25', '31', '32'], 'FDI', 'permanent', 'ar')).toBe('12 سنًّا');
    expect(toothLabel(['11', '13', '15', '17', '21', '23', '25'], 'FDI', 'permanent', 'ar')).toBe('7 أسنان');
    expect(toothLabel(['16'], 'FDI', 'permanent', 'ar')).toBe('السن 16');
    expect(toothLabel(['14', '15', '16'], 'FDI', 'permanent', 'ar')).toBe('الأسنان 14 إلى 16');
  });
});
