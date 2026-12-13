import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';
import { deckLabels } from '../labels';
import { buildPreviewContext, type DeckContext } from '../context';
import { fixtureCase, journeyCase } from '../preview/fixtures';
import { caseHtmlData } from './index';

function ctxFor(mut: (c: CaseRecord) => void, lang: 'en' | 'ar' = 'en'): DeckContext {
  const sp = getSpecialty('ortho');
  const c = blankCase(sp);
  mut(c);
  return {
    c,
    sp,
    cats: [],
    photos: [],
    L: deckLabels(lang),
    doctor: '',
    ageStr: '',
    assets: { cap: '', capCard: '' },
    problemCols: [],
    phases: [],
    stepBucket: [],
  } as unknown as DeckContext;
}

describe('web page plan data', () => {
  it('lists the case type right after the diagnosis row, with no rationale', async () => {
    const data = await caseHtmlData(
      ctxFor((c) => {
        c.casetype = 'Class II div 1';
        c.plan = [
          { id: 'a', label: 'Diagnosis', values: ['Crowding'] },
          { id: 'b', label: 'Appliance', values: ['Braces'] },
        ];
      }),
    );
    expect(data.plan.map((r) => r.label)).toEqual(['Diagnosis', 'Case type', 'Appliance']);
    expect(data.plan[1]).toEqual({ label: 'Case type', values: ['Class II div 1'], why: '' });
  });

  it('uses the Arabic label for an Arabic page', async () => {
    const data = await caseHtmlData(
      ctxFor((c) => {
        c.casetype = 'X';
        c.plan = [{ id: 'a', label: 'Appliance', values: ['Braces'] }];
      }, 'ar'),
    );
    expect(data.plan[0].label).toBe('نوع الحالة');
  });

  it('keeps hiding the plan section when the plan itself is empty', async () => {
    const data = await caseHtmlData(ctxFor((c) => (c.casetype = 'Class II')));
    expect(data.plan).toEqual([]);
  });
});

describe('web page journey data', () => {
  const real = (o: { hidden?: string[]; style?: string; journey?: boolean; started?: boolean } = {}) => {
    const f = o.started === false ? fixtureCase('ortho') : journeyCase('ortho', { stages: 4 });
    f.c.slides.hidden = o.hidden ?? [];
    if (o.style) f.c.output = { ...f.c.output, style: o.style };
    return buildPreviewContext(f.c, f.sp, f.photos, { journey: o.journey });
  };

  it('has no journey for a case that has not started, with the journey off, or with the journey slide hidden (the steps stay as they were)', async () => {
    for (const ctx of [real({ started: false }), real({ journey: false }), real({ hidden: ['journey'] })]) {
      const data = await caseHtmlData(ctx);
      expect(data.journey).toEqual([]);
      expect(data.steps.length).toBeGreaterThan(0);
    }
  });

  it('hands the stages, with the steps whole, to the page and takes the plain steps out', async () => {
    const data = await caseHtmlData(real());
    expect(data.journeyTitle).toBe('Treatment journey');
    expect(data.journey.map((r) => [r.mark, r.word, r.progress])).toEqual([['done', 'Done', '3/3'], ['now', 'Now', '2/3'], ['next', 'Next', '0/3'], ['next', 'Next', '1/3']]);
    expect(data.journey[3]!.owner).toBe('with Dr. Sara');
    expect(data.steps).toEqual([]);
    expect(data.stepsList).toEqual([]);
  });

  it('keeps the short list on the highlights page, and shows the journey in the full page whether or not the patient is hidden', async () => {
    const ctx = real();
    expect((await caseHtmlData(ctx, { highlights: true })).journey).toEqual([]);
    expect((await caseHtmlData(ctx, { highlights: true })).stepsList.length).toBeGreaterThan(0);
    expect((await caseHtmlData(ctx, { hidePatient: true })).journey).toHaveLength(4);
    expect((await caseHtmlData(ctx, { hidePatient: false })).journey).toHaveLength(4);
  });

  it('calls it "Your journey" in the patient-friendly page, without the skipped steps, and uses a title the dentist typed', async () => {
    const data = await caseHtmlData(real({ style: 'patient' }));
    expect(data.journeyTitle).toBe('Your journey');
    expect(data.journey.flatMap((r) => r.chips.map((c) => c.status))).not.toContain('skipped');
    const f = journeyCase('ortho');
    f.c.slides.titles = { journey: 'Where we are' };
    expect((await caseHtmlData(buildPreviewContext(f.c, f.sp, f.photos))).journeyTitle).toBe('Where we are');
  });
});
