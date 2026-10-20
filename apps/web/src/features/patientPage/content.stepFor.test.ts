import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { setShowFor, setStepFor } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { NO_SAY, hashOfContent, patientPageContents, type BilingualContent } from './content';
import type { PageWording } from './wording';
import { renderPatientPage } from './template';
import { copyOf, textOf } from './testKit';

/** "Show what each step is for": the patient page names the problem under a step in the page's own plain words, only when the dentist switched it on. */
let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

function ortho(on: boolean): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.widgets = {}; // no records: the problems are the two typed ones
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }], '1': [{ text: 'Class II skeletal', hl: false }] };
  c.plan = [{ id: 'a', label: 'Appliance', values: ['Roth'] }];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }, { text: 'Retainers', hl: false }], '1': [], '2': [] };
  let j = setStepFor(undefined, 'p:0', 'Extractions', ['c:class ii skeletal']);
  j = setStepFor(j, 'p:0', 'Bond upper', ['c:mouth breather', 'c:class ii skeletal']);
  j = setStepFor(j, 'p:0', 'Retainers', ['*']);
  c.journey = setShowFor(j, on);
  return c;
}
const contents = (c: CaseRecord, say = NO_SAY): BilingualContent =>
  patientPageContents(c, getSpecialty('ortho'), wording, { photoIds: [], showName: false, say, photos: [], clinic: 'Smile Clinic', doctor: 'Hassan', logo: null, whatsapp: null, madeWith: true, today: '2026-10-06' });
const stepOf = (b: BilingualContent, lang: 'en' | 'ar', text: string) => b[lang].stages.flatMap((s) => s.steps).find((x) => x.key === `s:p:0|${text.toLowerCase()}`)!;

describe('the patient page says what a step is for, when it is switched on', () => {
  it('lists the problems in the page\'s plain words (the same words "What we found" uses), and "the whole treatment" for a step for all of it', () => {
    const b = contents(ortho(true));
    const extractions = stepOf(b, 'en', 'Extractions');
    expect(extractions.for).toHaveLength(1);
    const found = b.en.found.map((l) => l.text);
    expect(found).toContain(extractions.for![0]);
    expect(stepOf(b, 'en', 'Bond upper').for).toHaveLength(2);
    expect(stepOf(b, 'en', 'Retainers')).toMatchObject({ forAll: true });
    expect(stepOf(b, 'en', 'Retainers').for).toBeUndefined();
  });

  it('is worded in each page language on its own: the Arabic copy uses the Arabic words', () => {
    const b = contents(ortho(true));
    const en = stepOf(b, 'en', 'Extractions').for![0]!;
    const ar = stepOf(b, 'ar', 'Extractions').for![0]!;
    expect(ar).not.toBe(en);
    expect(b.ar.found.map((l) => l.text)).toContain(ar);
  });

  it('follows the dentist\'s own wording for the problem line', () => {
    const b = contents(ortho(true), { en: { 'f:class ii skeletal': 'My own words for the jaw' }, ar: {} });
    expect(stepOf(b, 'en', 'Extractions').for).toEqual(['My own words for the jaw']);
  });

  it('adds nothing when the switch is off: the content and its fingerprint are what they were', () => {
    const off = contents(ortho(false));
    expect(off.en.stages.flatMap((s) => s.steps).some((x) => 'for' in x || 'forAll' in x)).toBe(false);
    const on = contents(ortho(true));
    expect(hashOfContent(on)).not.toBe(hashOfContent(off));
    // a case whose steps were never linked has the very same content with the switch on
    const plain = ortho(false);
    plain.journey = undefined;
    const plainOn = ortho(true);
    plainOn.journey = setShowFor(undefined, true);
    expect(hashOfContent(contents(plainOn))).toBe(hashOfContent(contents(plain)));
  });

  it('is printed under the step in the page, in both languages, with the words of the page', () => {
    const html = renderPatientPage(contents(ortho(true)), {}, { origin: 'https://app.test' });
    const en = textOf(copyOf(html, 'en'));
    const ar = textOf(copyOf(html, 'ar'));
    expect(en).toContain('for your whole treatment');
    expect(en).toMatch(/for [^<]*/);
    expect(ar).toContain('لكامل علاجك');
    expect(ar).toContain('لعلاج');
    const off = renderPatientPage(contents(ortho(false)), {}, { origin: 'https://app.test' });
    expect(textOf(copyOf(off, 'en'))).not.toContain('for your whole treatment');
  });
});
