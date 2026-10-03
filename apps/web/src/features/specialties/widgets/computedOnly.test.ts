import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { fullestWidgets } from '@/features/export/preview/fixtures';
import { TOOL_IDS, TOOLS } from './registry';
import { widgetPages, widgetSlides } from './slides';

const ctx = (widgets: Record<string, unknown>, ids: string[]): DeckContext =>
  ({ c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '' }, widgets, output: { lang: 'en' } }, sp: { widgets: ids } }) as unknown as DeckContext;

describe('a tool with nothing the dentist entered makes no slide and no card', () => {
  it('an old case whose only clinical data is a tooth chart gets no caries risk slide (D, M, F and DMFT are computed from the chart)', () => {
    const widgets = { teeth: fullestWidgets(['teeth']).teeth };
    expect(widgetPages(ctx(widgets, ['teeth', 'cariesRisk']), 'cariesRisk')).toEqual([]);
    expect(widgetSlides(ctx(widgets, ['teeth', 'cariesRisk'])).map((s) => s.id)).toEqual(['teeth']);
    // …and the moment the dentist records something, the record (with the computed counts) is there
    const entered = { ...widgets, cariesRisk: { formatVersion: 1, riskFactors: { sugar: true } } };
    const rows = widgetPages(ctx(entered, ['teeth', 'cariesRisk']), 'cariesRisk').flatMap((p) => p.table.rows.map((r) => r[0]));
    expect(rows).toEqual(expect.arrayContaining(['Decayed teeth (D)', 'DMFT (permanent teeth)']));
  });

  it('holds for every schema tool: the other records alone (and an empty record of its own) never make one', () => {
    const everything = fullestWidgets(TOOL_IDS);
    for (const t of TOOLS) {
      if (!t.schema) continue;
      const others = Object.fromEntries(Object.entries(everything).filter(([id]) => id !== t.id));
      for (const own of [undefined, { formatVersion: 1 }, {}]) {
        const widgets = own === undefined ? others : { ...others, [t.id]: own };
        expect(widgetPages(ctx(widgets, [t.id]), t.id), `${t.id} with ${JSON.stringify(own)}`).toEqual([]);
      }
    }
  });

  it('the case complexity record keeps its rule through the same code: nothing entered, no slide', () => {
    const widgets = { orthoAnalysis: { overjet: 6, overbite: 4, molarR: 'II' }, ceph: { sna: 86, snb: 78, snmp: 40, impa: 102 } };
    expect(widgetPages(ctx(widgets, ['caseComplexity']), 'caseComplexity')).toEqual([]);
    expect(widgetPages(ctx({ ...widgets, caseComplexity: { formatVersion: 1, otherPts: 2 } }, ['caseComplexity']), 'caseComplexity').length).toBeGreaterThan(0);
  });
});
