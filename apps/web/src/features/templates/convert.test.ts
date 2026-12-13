import { describe, expect, it } from 'vitest';
import { CONTENT_LIMITS } from '@casecapture/shared';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { fromDraft, initialNextSlots, normalizeDraft, toDraft, validateDraft, type DraftSpecialty } from './convert';

const ortho = BUILT_IN_SPECIALTIES.ortho!;
const start = (): DraftSpecialty => normalizeDraft(toDraft(ortho), initialNextSlots(ortho)).draft;
const codes = (d: DraftSpecialty) => validateDraft(d).map((i) => `${i.path.replace('specialties.items.ortho.', '')}:${i.code}`);
const names = (n: number, p = 'x') => Array.from({ length: n }, (_, i) => `${p}${i}`);

describe('every built-in specialty is a valid starting point', () => {
  it('toDraft of each one passes the owner content rules', () => {
    for (const sp of Object.values(BUILT_IN_SPECIALTIES)) {
      const d = normalizeDraft(toDraft(sp), initialNextSlots(sp)).draft;
      expect(validateDraft(d), sp.id).toEqual([]);
    }
  });

  it('drafting and saving without an edit gives back the same content', () => {
    const back = fromDraft(start(), ortho);
    expect(back.problem.map((c) => c.label)).toEqual(ortho.problem.map((c) => c.label));
    expect(back.plan.map((r) => [r.label, r.presets, r.why])).toEqual(ortho.plan.map((r) => [r.label, r.presets, r.why]));
    expect(back.photoCats).toEqual(ortho.photoCats);
    expect(back.shots).toEqual(ortho.shots);
    expect(back.caseTypes).toEqual(ortho.caseTypes);
  });
});

describe('the same limits as the owner content', () => {
  it('lists of suggestions: a chip over 80 characters, more than 200 chips, repeats', () => {
    expect(codes({ ...start(), findings: ['a'.repeat(CONTENT_LIMITS.text + 1)] })).toContain('findings.0:too_long');
    expect(codes({ ...start(), cc: names(CONTENT_LIMITS.listItems + 1) })).toContain('cc:too_many');
    expect(codes({ ...start(), findings: ['Crown', 'crown '] })).toContain('findings.1:duplicate');
    const d = start();
    d.problem[0] = { ...d.problem[0]!, presets: ['x'.repeat(CONTENT_LIMITS.chip + 1)] };
    expect(codes(d)).toContain('problem.0.presets.0:too_long');
  });

  it('columns: at most 6 problem columns, between 1 and 6 treatment phases, no repeated names', () => {
    const col = (i: number) => ({ label: `Col ${i}`, presets: [] });
    expect(codes({ ...start(), problem: Array.from({ length: CONTENT_LIMITS.problemColumns.max + 1 }, (_, i) => col(i)) })).toContain('problem:too_many');
    expect(codes({ ...start(), steps: [] })).toContain('steps:too_few');
    expect(codes({ ...start(), steps: Array.from({ length: CONTENT_LIMITS.stepColumns.max + 1 }, (_, i) => col(i)) })).toContain('steps:too_many');
    expect(codes({ ...start(), steps: [col(1), { ...col(1), label: 'COL 1' }] })).toContain('steps.1:duplicate');
    expect(codes({ ...start(), steps: [{ label: '  ', presets: [] }] })).toContain('steps.0.label:required');
    // A problem column may have no name (a free-typing column).
    expect(codes({ ...start(), problem: [{ label: '', presets: [] }] })).toEqual([]);
  });

  it('plan rows: at most 15, a name is required, reasons are limited like options', () => {
    const rows = Array.from({ length: CONTENT_LIMITS.planRows.max + 1 }, (_, i) => ({ label: `Row ${i}`, presets: [], why: [] }));
    expect(codes({ ...start(), plan: rows })).toContain('plan:too_many');
    expect(codes({ ...start(), plan: [{ label: '', presets: [], why: [] }] })).toContain('plan.0.label:required');
    expect(codes({ ...start(), plan: [{ label: 'A', presets: [], why: ['z'.repeat(CONTENT_LIMITS.chip + 1)] }] })).toContain('plan.0.why.0:too_long');
  });

  it('case types: between 1 and 12', () => {
    expect(codes({ ...start(), caseTypes: [] })).toContain('caseTypes:too_few');
    expect(codes({ ...start(), caseTypes: names(CONTENT_LIMITS.caseTypes.max + 1) })).toContain('caseTypes:too_many');
  });

  it('photos: at least one category, at most 12; at most 40 shots; a shot needs an existing category', () => {
    expect(codes({ ...start(), photoCats: [], shots: [] })).toContain('photoCats:too_few');
    const cats = Array.from({ length: CONTENT_LIMITS.photoCats.max + 1 }, (_, i) => ({ id: `cat-${i}`, label: `Cat ${i}`, kind: 'intra' as const }));
    expect(codes({ ...start(), photoCats: cats, shots: [] })).toContain('photoCats:too_many');
    const shots = Array.from({ length: CONTENT_LIMITS.shots.max + 1 }, (_, i) => ({ label: `Shot ${i}`, cat: 'extraoral', icon: 'tooth' as const }));
    expect(codes({ ...start(), shots })).toContain('shots:too_many');
    expect(codes({ ...start(), shots: [{ label: 'Lost', cat: 'nope', icon: 'tooth' }] })).toContain('shots.0.cat:unknown_ref');
  });

  it('only the parts a dentist can edit are reported (names, icon and widgets are not theirs)', () => {
    const d = { ...start(), name: { en: '', ar: '' }, icon: 'not-an-icon' as never, widgets: ['!!'] };
    expect(validateDraft(d)).toEqual([]);
  });

  it('the hidden slot and key never count as unknown fields', () => {
    const d = start();
    expect(d.problem[0]!.slot).toBe(0);
    expect(d.plan[0]!.key).toBe('Appliance');
    expect(validateDraft(d)).toEqual([]);
  });
});

describe('saving', () => {
  it('trims names, gives a named plan row its key, and never touches what a dentist cannot edit', () => {
    const d = { ...start(), plan: [{ label: '  Retention  plan ', presets: ['Hawley'], why: [] }], problem: [{ label: ' Soft ', presets: [], slot: 9 }] };
    const sp = fromDraft(d, ortho);
    expect(sp.plan).toEqual([{ label: 'Retention plan', presets: ['Hawley'], why: [], key: 'Retention plan' }]);
    expect(sp.problem).toEqual([{ label: 'Soft', presets: [], slot: 9 }]);
    expect(sp.name).toBe(ortho.name);
    expect(sp.widgets).toBe(ortho.widgets);
  });
});

describe('the marks of a problem column ("a finding, not a problem")', () => {
  it('travel through the draft and back, and a draft with a mark that is no chip of its column is refused by the owner\'s rules', () => {
    const d = start();
    expect(d.problem[3]!.neutral).toEqual(['Straight profile', 'Competent lips']);
    expect(fromDraft(d, ortho).problem[3]!.neutral).toEqual(['Straight profile', 'Competent lips']);
    expect(fromDraft(d, ortho).problem[0]!.neutral).toBeUndefined();
    const own = { ...d, problem: d.problem.map((c, i) => (i === 3 ? { ...c, neutral: ['Not a chip'] } : c)) };
    expect(codes(own)).toEqual(['problem.3.neutral.0:unknown_ref']);
  });

  it('an explicit empty list is kept (the dentist\'s own choice), not turned back into the built-in marks', () => {
    const d = start();
    const none = { ...d, problem: d.problem.map((c, i) => (i === 3 ? { ...c, neutral: [] } : c)) };
    expect(fromDraft(none, ortho).problem[3]!.neutral).toEqual([]);
  });
});
