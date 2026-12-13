import { describe, expect, it } from 'vitest';
import { staleConfirmations } from './registry';
import { staleProposals } from './schema';
import { PROSTHO_SCHEMA } from './tools/prosthoDiagnosis.tool';

const chartOf = (missing: string[]) => ({ teeth: Object.fromEntries(missing.map((t) => [t, { status: ['missing'] }])) });
const caseOf = (widgets: Record<string, unknown>) => ({ patient: { name: '', cc: '', fileNo: '', dob: '', gender: 'male', age: '60' }, widgets });
const accepted = (value: string) => ({ value, decision: 'accepted' as const, suggested: value });

describe('accepted suggestions that went out of date', () => {
  // lower arch: 36, 37, 46, 47 missing is Kennedy Class I (free-end areas on both sides); one back tooth less changes the class
  const classI = ['36', '37', '46', '47'];

  it('a Kennedy class accepted, then the tooth chart changed: listed, with what was accepted and what is suggested now', () => {
    const c = caseOf({ teeth: chartOf(['36', '46']), prosthoDiagnosis: { formatVersion: 1, kennedyLower: accepted('I') } });
    const list = staleConfirmations(c, ['teeth', 'prosthoDiagnosis']);
    expect(list).toHaveLength(1);
    expect(list[0].tool).toBe('prosthoDiagnosis');
    expect(list[0].field.en).toMatch(/Kennedy/);
    expect(list[0].accepted.en).toMatch(/Class I:/);
    expect(list[0].suggested.en).not.toBe(list[0].accepted.en);
    expect(list[0].suggested.ar).toBeTruthy();
  });

  it('still matching, chosen on purpose against the suggestion, or typed with no suggestion: never stale', () => {
    const chart = chartOf(classI);
    expect(staleConfirmations(caseOf({ teeth: chart, prosthoDiagnosis: { formatVersion: 1, kennedyLower: accepted('I') } }), ['prosthoDiagnosis'])).toEqual([]);
    expect(staleConfirmations(caseOf({ teeth: chartOf(['36', '46']), prosthoDiagnosis: { formatVersion: 1, kennedyLower: { value: 'I', decision: 'overridden', suggested: 'III' } } }), ['prosthoDiagnosis'])).toEqual([]);
    expect(staleConfirmations(caseOf({ prosthoDiagnosis: { formatVersion: 1, kennedyLower: { value: 'I', decision: 'chosen' } } }), ['prosthoDiagnosis'])).toEqual([]);
  });

  it('without a tooth chart there is no suggestion to compare with, so nothing is stale (the engine function on one record)', () => {
    expect(staleProposals(PROSTHO_SCHEMA, { kennedyLower: accepted('II') })).toEqual([]); // no chart: no suggestion to compare with
  });

  it('a skeletal class accepted before the SNA was corrected is listed; an unknown or empty tool never throws', () => {
    const c = caseOf({ ceph: { formatVersion: 1, sna: 80, snb: 79, skeletalClass: accepted('II') } });
    expect(staleConfirmations(c, ['ceph']).map((s) => s.field.en)).toEqual(['Skeletal class (confirmed by the dentist)']);
    expect(staleConfirmations(c, ['nonsense', 'shade'])).toEqual([]);
    expect(staleConfirmations({ patient: c.patient }, ['ceph'])).toEqual([]);
  });

  it('the gum chart: a grade accepted before the bone loss changed is listed', () => {
    const pockets = { '16': { pd: [3, 5, 3, 3, 3, 3] }, '26': { pd: [3, 2, 3, 3, 3, 3] } };
    const stale = staleConfirmations(caseOf({ perioChart: { formatVersion: 1, teeth: pockets, boneLossPct: 90, grade: accepted('B') } }), ['perioChart']);
    expect(stale.map((s) => [s.tool, s.accepted.en, s.suggested.en])).toEqual([['perioChart', 'Grade B: moderate progression', 'Grade C: rapid progression']]);
    expect(staleConfirmations(caseOf({ perioChart: { formatVersion: 1, teeth: pockets, boneLossPct: 30, grade: accepted('B') } }), ['perioChart'])).toEqual([]);
  });
});
