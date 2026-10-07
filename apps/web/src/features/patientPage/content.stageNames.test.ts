import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStage, setAddedSteps, setStageTitle } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { patientPageContent, type ContentOptions } from './content';

/** A name the dentist typed for a stage of THIS case is their own wording: printed as typed on every page, no twin, no "المرحلة n". */

const names = (id: string) => {
  const x = getSpecialty(id);
  return { en: x.name, ar: x.nameAr };
};
const opts = (over: Partial<ContentOptions> = {}): ContentOptions => ({
  lang: 'ar',
  photoIds: [],
  showName: false,
  say: {},
  photos: [],
  clinic: 'Smile Clinic',
  doctor: 'Hassan',
  logo: null,
  whatsapp: null,
  madeWith: true,
  today: '2026-10-06',
  specialtyName: names,
  ...over,
});

function perioCase(): CaseRecord {
  const { c } = fixtureCase('perio');
  c.problem = {};
  c.plan = [{ id: 'b', label: 'Prognosis', values: ['Good'] }];
  c.steps = { '0': [{ text: 'Scaling & root planing', hl: false }], '1': [{ text: 'Re-probing', hl: false }], '2': [{ text: 'Crown lengthening', hl: false }] };
  let j = addStage(undefined, getSpecialty('endo'), { newId: () => 'e1', title: 'Endodontics' });
  j = setAddedSteps(j, 'x:e1', [{ text: 'Access cavity', hl: false }]);
  c.journey = j;
  return c;
}
const perio = () => getSpecialty('perio');
async function page(c: CaseRecord, lang: 'ar' | 'en', over: Partial<ContentOptions> = {}) {
  const wording = await loadWordingOf('perio', ['perio', 'endo']);
  return patientPageContent(c, perio(), wording, opts({ lang, ...over }));
}
const stage = (p: Awaited<ReturnType<typeof page>>, id: string) => p.stages.find((x) => x.id === id)!;

describe('a stage the dentist renamed, on the patient page', () => {
  it('is printed as typed on an Arabic page: no plain twin of the template label, no "المرحلة n" stand-in', async () => {
    const plain = await page(perioCase(), 'ar');
    // what it was before the rename: the Arabic twin of the template label
    expect(stage(plain, 'p:0').title.source).toBe('plain');
    const c = perioCase();
    c.journey = setStageTitle(c.journey, 'p:0', 'Preparation');
    const ar = await page(c, 'ar');
    expect(stage(ar, 'p:0').title).toMatchObject({ text: 'Preparation', source: 'typed', auto: 'Preparation' });
    // the other phases keep their twins
    expect(stage(ar, 'p:1').title).toEqual(stage(plain, 'p:1').title);
    expect(stage(ar, 'p:2').title).toEqual(stage(plain, 'p:2').title);
  });

  it('the plain-wording twin lookup is not applied to the typed name, even when it is exactly a template label that has a twin', async () => {
    const [first] = perio().steps;
    const label = first!.label;
    const c = perioCase();
    // an unrenamed stage with that label has a twin on an Arabic page (the reason this test means something)
    expect(stage(await page(c, 'ar'), 'p:0').title.source).toBe('plain');
    c.journey = setStageTitle(c.journey, 'p:1', label);
    const ar = await page(c, 'ar');
    expect(stage(ar, 'p:1').title).toMatchObject({ text: label, source: 'typed' });
    const en = await page(c, 'en');
    expect(stage(en, 'p:1').title).toMatchObject({ text: label, source: 'typed' });
  });

  it('is printed as typed on an English page and kept when it is typed in Arabic', async () => {
    const c = perioCase();
    c.journey = setStageTitle(setStageTitle(c.journey, 'p:0', 'Preparation'), 'p:1', 'مرحلة التحضير');
    for (const lang of ['en', 'ar'] as const) {
      const p = await page(c, lang);
      expect(stage(p, 'p:0').title).toMatchObject({ text: 'Preparation', source: 'typed' });
      expect(stage(p, 'p:1').title).toMatchObject({ text: 'مرحلة التحضير', source: 'typed' });
    }
  });

  it('a name equal to a known Arabic-translated label is still printed as typed (no translation of the dentist\'s words)', async () => {
    const c = perioCase();
    c.journey = setStageTitle(c.journey, 'p:2', 'Retention');
    expect(stage(await page(c, 'ar'), 'p:2').title).toMatchObject({ text: 'Retention', source: 'typed' });
  });

  it('an added stage renamed to the name of its own specialty is the dentist\'s word, not the specialty\'s translated name', async () => {
    const c = perioCase();
    expect(stage(await page(c, 'ar'), 'x:e1').title).toMatchObject({ text: 'علاج الجذور', source: 'plain' });
    c.journey = setStageTitle(c.journey, 'x:e1', 'Endodontics');
    expect(stage(await page(c, 'ar'), 'x:e1').title).toMatchObject({ text: 'Endodontics', source: 'typed' });
    c.journey = setStageTitle(c.journey, 'x:e1', 'Root canal visit');
    expect(stage(await page(c, 'ar'), 'x:e1').title).toMatchObject({ text: 'Root canal visit', source: 'typed' });
  });

  it('the words the dentist writes for this very page still win over it', async () => {
    const c = perioCase();
    c.journey = setStageTitle(c.journey, 'p:0', 'Preparation');
    const said = await page(c, 'ar', { say: { 't:p:0': 'البداية' } });
    expect(stage(said, 'p:0').title).toMatchObject({ text: 'البداية', source: 'edited', auto: 'Preparation' });
  });

  it('clearing the name brings the plain twin back', async () => {
    const c = perioCase();
    const before = stage(await page(c, 'ar'), 'p:0').title;
    c.journey = setStageTitle(setStageTitle(c.journey, 'p:0', 'Preparation'), 'p:0', '');
    expect(stage(await page(c, 'ar'), 'p:0').title).toEqual(before);
  });

  it('a stage the dentist wrote themself (typed title, no rename) is still kept as typed on an Arabic page', async () => {
    const c = perioCase();
    c.journey = addStage(c.journey, { id: 'general', name: 'General dentistry' }, { title: 'Bone graft healing', suggest: false, newId: () => 'o1' });
    c.journey = setAddedSteps(c.journey, 'x:o1', [{ text: 'Healing check', hl: false }]);
    expect(stage(await page(c, 'ar'), 'x:o1').title).toMatchObject({ text: 'Bone graft healing', source: 'typed' });
  });
});
