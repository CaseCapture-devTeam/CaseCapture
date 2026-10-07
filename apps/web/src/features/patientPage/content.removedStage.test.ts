import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { cycleMark, removeStage, restoreStage, setNote, setOwner, setStageTitle } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { patientPageContent, type ContentOptions } from './content';

/** A stage the dentist removed from THIS case leaves no trace on the patient's page: not its name, its steps, its owner or its note. */

const names = (id: string) => {
  const x = getSpecialty(id);
  return { en: x.name, ar: x.nameAr };
};
const opts = (over: Partial<ContentOptions> = {}): ContentOptions => ({
  lang: 'en',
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
  c.steps = { '0': [{ text: 'Scaling & root planing', hl: false }], '1': [{ text: 'Re-probing visit', hl: false }], '2': [{ text: 'Crown lengthening', hl: false }] };
  let j = cycleMark(undefined, 'p:1', 'Re-probing visit', 5);
  j = setOwner(setNote(setStageTitle(j, 'p:1', 'Gum check-up'), 'p:1', 'Bring your night guard'), 'p:1', 'Dr Sara');
  c.journey = j;
  return c;
}
/** What the editor writes when the dentist removes a phase: the journey's hidden list and the stage's chips cleared. */
function without(c: CaseRecord, slot: string): CaseRecord {
  return { ...c, steps: { ...c.steps, [slot]: [] }, journey: removeStage(c.journey, `p:${slot}`) };
}
async function page(c: CaseRecord, lang: 'ar' | 'en') {
  const wording = await loadWordingOf('perio', ['perio']);
  return patientPageContent(c, getSpecialty('perio'), wording, opts({ lang }));
}

describe('a stage removed from the case, on the patient page', () => {
  it('is not a stage of the page, and nothing of it is printed (English and Arabic)', async () => {
    const before = await page(perioCase(), 'en');
    expect(before.stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2']);
    expect(JSON.stringify(before)).toContain('Re-probing visit');
    for (const lang of ['en', 'ar'] as const) {
      const p = await page(without(perioCase(), '1'), lang);
      expect(p.stages.map((s) => s.id)).toEqual(['p:0', 'p:2']);
      const all = JSON.stringify(p);
      for (const trace of ['Re-probing visit', 'Gum check-up', 'Bring your night guard', 'Dr Sara']) expect(all).not.toContain(trace);
    }
  });

  it('the other stages are printed exactly as before', async () => {
    const before = await page(perioCase(), 'en');
    const after = await page(without(perioCase(), '1'), 'en');
    expect(after.stages.find((s) => s.id === 'p:0')).toEqual(before.stages.find((s) => s.id === 'p:0'));
    expect(after.stages.find((s) => s.id === 'p:2')).toEqual(before.stages.find((s) => s.id === 'p:2'));
  });

  it('a stage that an older device still filled with steps stays off the page while it is on the removed list', async () => {
    const c = perioCase();
    const p = await page({ ...c, journey: removeStage(c.journey, 'p:1') }, 'en');
    expect(p.stages.map((s) => s.id)).toEqual(['p:0', 'p:2']);
    expect(JSON.stringify(p)).not.toContain('Re-probing visit');
  });

  it('a stage brought back (empty) is not on the page until it has steps again', async () => {
    const back = { ...without(perioCase(), '1') };
    back.journey = restoreStage(back.journey, 'p:1');
    expect((await page(back, 'en')).stages.map((s) => s.id)).toEqual(['p:0', 'p:2']);
    back.steps = { ...back.steps, '1': [{ text: 'New visit', hl: false }] };
    expect((await page(back, 'en')).stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2']);
  });
});
