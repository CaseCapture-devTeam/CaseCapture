import { pathLabel } from '@casecapture/shared';
import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { loadWordingOf } from './build';
import { patientPageContent, patientPageContents, type ContentOptions } from './content';

/** The names the app wrote while it was in Arabic show in the page's language, and the dentist's own wording for a line is still found. */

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
  ...over,
});
const extractionAr = pathLabel(BUILTIN_TREE.plan, undefined, 'extraction', 'ar');
const caseWith = (stepText: string): CaseRecord => {
  const { c } = fixtureCase('perio');
  c.problem = { '0': [{ text: 'Plaque', hl: false }] };
  c.plan = [];
  c.steps = { '0': [{ text: stepText, hl: false }], '1': [], '2': [] };
  return c;
};
const perio = () => getSpecialty('perio');

describe('a step the app wrote in Arabic, on the patient page', () => {
  it('reads like the English step on an English page (its plain twin included), and like the Arabic step on an Arabic page', async () => {
    const wording = await loadWordingOf('perio', ['perio']);
    const ar = caseWith(`${extractionAr}: 18`);
    const en = caseWith('Extraction: 18');
    for (const lang of ['en', 'ar'] as const) {
      const a = patientPageContent(ar, perio(), wording, opts({ lang }));
      const b = patientPageContent(en, perio(), wording, opts({ lang }));
      const [stepA, stepB] = [a.stages[0]!.steps[0]!, b.stages[0]!.steps[0]!];
      expect(stepA.text).toBe(stepB.text);
      expect(stepA.source).toBe(stepB.source);
      expect(stepA.auto).toBe(stepB.auto);
    }
    expect(patientPageContent(ar, perio(), wording, opts({ lang: 'en' })).stages[0]!.steps[0]!.text).toMatch(/18$/);
  });

  it("the dentist's own wording for the line is still found: the line key is the stored text", async () => {
    const wording = await loadWordingOf('perio', ['perio']);
    const ar = caseWith(`${extractionAr}: 18`);
    const key = `s:p:0|${extractionAr}: 18`.toLowerCase();
    const page = patientPageContent(ar, perio(), wording, opts({ lang: 'en', say: { [key]: 'Taking out the wisdom tooth' } }));
    expect(page.stages[0]!.steps[0]).toMatchObject({ key, text: 'Taking out the wisdom tooth', source: 'edited' });
  });

  it('both language copies are built from one dictionary, and the saved case is not touched', async () => {
    const wording = await loadWordingOf('perio', ['perio']);
    const ar = caseWith(`${extractionAr}: الفم كامل`);
    const before = JSON.stringify(ar);
    const both = patientPageContents(ar, perio(), wording, { ...opts(), say: { en: {}, ar: {} } });
    expect(both.en.stages[0]!.steps[0]!.text.toLowerCase()).toContain('full mouth');
    expect(both.ar.stages[0]!.steps[0]!.text).toContain('الفم كامل');
    expect(JSON.stringify(ar)).toBe(before);
  });
});
