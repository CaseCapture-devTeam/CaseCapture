import { describe, expect, it } from 'vitest';
import { checklistState, isPatientAndPlanFilled, shouldShowChecklist, stepPath } from './checklist';

const blank = { name: '', age: '', dob: '', gender: '', cc: '', fileNo: '' };
type C = Parameters<typeof checklistState>[0][number];
function mk(id: string, extra: Record<string, unknown> = {}): C {
  return { id, patient: { ...blank }, plan: [{ id: 'p', label: 'Plan', values: [] as string[] }], exportedAt: null, deletedAt: null, updatedAt: 1, ...extra } as C;
}
const filled = (id: string, extra: Record<string, unknown> = {}) => mk(id, { patient: { ...blank, name: 'Sara' }, plan: [{ id: 'p', label: 'Plan', values: ['Braces'] }], ...extra });

describe('checklistState', () => {
  it('a new dentist with no cases has nothing done and must create a case', () => {
    const s = checklistState([], []);
    expect(s.steps.map((x) => [x.id, x.done, x.caseId])).toEqual([['photos', false, null], ['patient', false, null], ['export', false, null], ['share', false, null]]);
    expect(s).toMatchObject({ done: 0, total: 4, allDone: false, exported: 0 });
    expect(stepPath(s.steps[0]!)).toBeNull();
  });

  it('works through the four steps from local data', () => {
    const a = mk('a', { updatedAt: 5 });
    let s = checklistState([a], []);
    expect(s.steps[0]).toMatchObject({ done: false, caseId: 'a' });
    expect(stepPath(s.steps[0]!)).toBe('/cases/a/photos');

    s = checklistState([a], [{ caseId: 'a' }, { caseId: 'a' }]);
    expect(s.steps.map((x) => x.done)).toEqual([true, false, false, false]);
    expect(stepPath(s.steps[1]!)).toBe('/cases/a/patient');

    s = checklistState([filled('a', { updatedAt: 5 })], [{ caseId: 'a' }]);
    expect(s.steps.map((x) => x.done)).toEqual([true, true, false, false]);
    expect(stepPath(s.steps[2]!)).toBe('/cases/a/export');

    s = checklistState([filled('a', { exportedAt: 9 })], [{ caseId: 'a' }]);
    expect(s.steps.map((x) => x.done)).toEqual([true, true, true, false]);
    expect(stepPath(s.steps[3]!)).toBe('/cases/a/export');

    s = checklistState([filled('a', { exportedAt: 9, sharedAt: 10 })], [{ caseId: 'a' }]);
    expect(s).toMatchObject({ done: 4, allDone: true });
  });

  it('a patient without a plan value (or a plan without a name) is not filled', () => {
    expect(isPatientAndPlanFilled(mk('x', { patient: { ...blank, name: 'Sara' } }))).toBe(false);
    expect(isPatientAndPlanFilled(mk('x', { plan: [{ id: 'p', label: 'Plan', values: ['Braces'] }] }))).toBe(false);
    expect(isPatientAndPlanFilled(mk('x', { patient: { ...blank, name: '  ' }, plan: [{ id: 'p', label: 'Plan', values: ['Braces'] }] }))).toBe(false);
    expect(isPatientAndPlanFilled(filled('x'))).toBe(true);
  });

  it('ignores cases in the trash', () => {
    const trashed = filled('t', { exportedAt: 5, sharedAt: 6, deletedAt: 7 });
    expect(checklistState([trashed], [{ caseId: 't' }])).toMatchObject({ done: 0, exported: 0 });
  });

  it('points each step at the most recently edited case that fits', () => {
    const s = checklistState([mk('old', { updatedAt: 1 }), mk('recent', { updatedAt: 9 }), filled('ready', { updatedAt: 5 })], [{ caseId: 'ready' }, { caseId: 'recent' }]);
    expect(s.steps.find((x) => x.id === 'photos')!.done).toBe(true);
    expect(s.steps.find((x) => x.id === 'patient')!.caseId).toBe('recent');
    expect(s.steps.find((x) => x.id === 'export')!.caseId).toBe('ready');
  });
});

describe('shouldShowChecklist', () => {
  it('needs the owner switch, no dismissal, unfinished steps and fewer than 3 exports', () => {
    const state = checklistState([filled('a', { exportedAt: 1 })], [{ caseId: 'a' }]);
    expect(shouldShowChecklist(state, { enabled: true, dismissed: false })).toBe(true);
    expect(shouldShowChecklist(state, { enabled: false, dismissed: false })).toBe(false);
    expect(shouldShowChecklist(state, { enabled: true, dismissed: true })).toBe(false);
    const done = checklistState([filled('a', { exportedAt: 1, sharedAt: 2 })], [{ caseId: 'a' }]);
    expect(shouldShowChecklist(done, { enabled: true, dismissed: false })).toBe(false);
    const ids = [1, 2, 3];
    const veteran = checklistState(ids.map((i) => filled(`v${i}`, { exportedAt: i })), ids.map((i) => ({ caseId: `v${i}` })));
    expect(shouldShowChecklist(veteran, { enabled: true, dismissed: false })).toBe(false);
  });
});
