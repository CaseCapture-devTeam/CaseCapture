import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { caseTypeHint } from './caseTypeHint';

const ortho = getSpecialty('ortho'); // Extraction Case / Non-Extraction Case / Therapeutic Diagnosis
const plan = (teeth: Record<string, string[]>) => ({ teethPlan: { formatVersion: 1, teeth: Object.fromEntries(Object.entries(teeth).map(([k, v]) => [k, { plan: v }])) } });
const caseWith = (widgets: Record<string, unknown>, casetype = '') => ({ casetype, widgets });

describe('caseTypeHint', () => {
  it('suggests the extraction type, naming the planned teeth, when the chart plans extractions', () => {
    const h = caseTypeHint(ortho, caseWith(plan({ '24': ['extraction'], '14': ['extraction'], '16': ['crown'] })));
    expect(h).toEqual({ type: 'Extraction Case', kind: 'extraction', teeth: ['14', '24'] });
  });

  it('counts every extraction kind ("extraction.surgical" too), each tooth once, in chart order', () => {
    const h = caseTypeHint(ortho, caseWith(plan({ '24': ['extraction.surgical.cyst'], '14': ['extraction.simple', 'extraction.rootTip'], '16': ['crown'] })));
    expect(h).toEqual({ type: 'Extraction Case', kind: 'extraction', teeth: ['14', '24'] });
    expect(caseTypeHint(ortho, caseWith(plan({ '16': ['crown.zirconia'] })))?.kind).toBe('none');
  });

  it('numbers the teeth the way the chart shows them', () => {
    expect(caseTypeHint(ortho, caseWith(plan({ '14': ['extraction'], '24': ['extraction'] })), 'Universal')!.teeth).toEqual(['5', '12']);
  });

  it('suggests the non-extraction type when the chart plans treatment and no extraction', () => {
    expect(caseTypeHint(ortho, caseWith(plan({ '16': ['crown'], '26': ['restoration'] })))).toEqual({ type: 'Non-Extraction Case', kind: 'none', teeth: [] });
  });

  it('is quiet once the case type is the suggestion, and speaks again if it is anything else', () => {
    const w = plan({ '14': ['extraction'] });
    expect(caseTypeHint(ortho, caseWith(w, 'Extraction Case'))).toBeNull();
    expect(caseTypeHint(ortho, caseWith(w, 'Non-Extraction Case'))?.type).toBe('Extraction Case');
    expect(caseTypeHint(ortho, caseWith(plan({ '16': ['crown'] }), 'Non-Extraction Case'))).toBeNull();
    expect(caseTypeHint(ortho, caseWith(plan({ '16': ['crown'] }), 'Extraction Case'))?.type).toBe('Non-Extraction Case');
  });

  it('says nothing without a chart, with an empty chart, or with garbage in it', () => {
    expect(caseTypeHint(ortho, caseWith({}))).toBeNull();
    expect(caseTypeHint(ortho, caseWith(plan({})))).toBeNull();
    expect(caseTypeHint(ortho, caseWith({ teethPlan: 'nonsense' }))).toBeNull();
    expect(caseTypeHint(ortho, caseWith({ teethPlan: { teeth: { '99': { plan: ['extraction'] } } } }))).toBeNull();
  });

  it('says nothing when the specialty has no matching case type (never a wrong one)', () => {
    const endo = getSpecialty('endo'); // Root Canal Treatment / Retreatment / Surgical Endodontics
    expect(caseTypeHint(endo, caseWith(plan({ '14': ['extraction'] })))).toBeNull();
    expect(caseTypeHint(endo, caseWith(plan({ '14': ['crown'] })))).toBeNull();
    // extractions planned, only a non-extraction type exists: it is NOT offered
    expect(caseTypeHint({ caseTypes: ['Non-Extraction Case', 'Other'] }, caseWith(plan({ '14': ['extraction'] })))).toBeNull();
  });

  it('matches the wording loosely: "Extraction", "Non extraction", "Nonextraction"', () => {
    expect(caseTypeHint({ caseTypes: ['Non extraction', 'Premolar extraction'] }, caseWith(plan({ '14': ['extraction'] })))?.type).toBe('Premolar extraction');
    expect(caseTypeHint({ caseTypes: ['Nonextraction', 'Extraction'] }, caseWith(plan({ '14': ['crown'] })))?.type).toBe('Nonextraction');
  });
});
