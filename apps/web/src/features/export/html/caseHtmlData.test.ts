import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';
import { deckLabels } from '../labels';
import type { DeckContext } from '../context';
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
