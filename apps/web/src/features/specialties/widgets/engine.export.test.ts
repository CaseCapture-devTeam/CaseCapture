import { afterEach, describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { WIDGET_DEFS } from './defs';
import { TOOL_BY_ID } from './registry';
import { schemaTool, type ClinicalTool } from './tool';
import { widgetPages, widgetTable } from './slides';
import { TOY_ENGINE } from './testSchema';

/** The slides and the web page read the case's patient and the other tools too (not only the form does). */
const toy = schemaTool({ schema: TOY_ENGINE });
const table = TOOL_BY_ID as Record<string, ClinicalTool>;

function ctxOf(widgets: Record<string, unknown>, patient: { gender?: string; age?: string } = {}, lang: 'en' | 'ar' = 'en'): DeckContext {
  return { c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '', ...patient }, widgets, output: { lang } } } as unknown as DeckContext;
}

afterEach(() => {
  delete table.toyEngine;
  delete WIDGET_DEFS.toyEngine;
});
const register = () => {
  table.toyEngine = toy;
  WIDGET_DEFS.toyEngine = toy.def;
};

describe('exports use the same context as the form', () => {
  it('print the norm that fits the patient, and say which one it was', () => {
    register();
    const norm = (patient: { gender?: string; age?: string }, lang: 'en' | 'ar' = 'en') => widgetTable(ctxOf({ toyEngine: { impa: 97 } }, patient, lang), 'toyEngine')!.rows[0][2];
    expect(norm({ gender: 'Male', age: '30' })).toBe('92 ± 5° (male, 18+ years)');
    expect(norm({ gender: 'Female', age: '30' })).toBe('88 ± 5° (female, 18+ years)');
    expect(norm({})).toBe('90 ± 5° (general norm)');
    expect(norm({}, 'ar')).toBe('90 ± 5° (معدل عام)');
  });

  it('show only the analysis sets in use, on every slide and web card', () => {
    register();
    const rows = (sets?: string[]) => widgetPages(ctxOf({ toyEngine: { sna: 85, impa: 97, fma: 30, ...(sets ? { _sets: sets } : {}) } }), 'toyEngine').flatMap((p) => p.table.rows.map((r) => r[0]));
    expect(rows()).toEqual(['SNA', 'IMPA']); // the default set
    expect(rows(['tweed'])).toEqual(['IMPA', 'FMA']);
    expect(rows(['steiner', 'tweed'])).toEqual(['SNA', 'IMPA', 'FMA']);
    expect(rows([])).toEqual([]);
  });

  it('print a value calculated from another tool, and the dentist’s grade only', () => {
    register();
    const c = ctxOf({
      ceph: { sna: 86, snb: 79, snmp: 40 },
      orthoAnalysis: { overjet: 5 },
      toyEngine: { boneLoss: 3, age: 5, grade: { value: 'C', decision: 'overridden', suggested: 'B' } },
    });
    const rows = widgetTable(c, 'toyEngine')!.rows;
    const cell = (label: string) => rows.find((r) => r[0] === label || (typeof r[0] === 'string' && r[0].startsWith(label)));
    expect(cell('Complexity points')![1]).toMatchObject({ text: '8', flag: true });
    expect(cell('Grade')![1]).toMatchObject({ text: 'Grade C', flag: true });
    expect(JSON.stringify(rows)).not.toContain('because');
  });
});
