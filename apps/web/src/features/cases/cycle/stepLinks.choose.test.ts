import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { useLearning } from '@/features/learning/engine';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import { deriveJourney, markKey } from '../journey';
import { coverageOf, type CoverageRow } from './coverage';
import { current, openCase, writeTool } from './cycle.testkit';
import { chooseOtherNow, dropLineNow, removeOtherNow, targetOf } from './otherPlanActions';
import { stepProblems } from './stepLinks';

vi.setConfig({ testTimeout: 30000 });
beforeAll(async () => {
  await openUserDb('step-links-choose-test');
  await useLearning.getState().load();
});
afterAll(() => closeUserDb());

const sp = () => getSpecialty('ortho');
const rows = () => coverageOf(current(), sp(), BUILTIN_TREE, 'en').rows;
const rowOf = (text: string): CoverageRow => rows().find((r) => r.text === text)!;
const RME = { row: 'Special procedure', value: 'Rapid Maxillary Expansion' };
const GONIAL = 'Small gonial angle (closed, horizontal form)';

function records() {
  openCase('ortho');
  writeTool('ceph', { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
  writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7, boltonAnterior: 84, spee: 3.5, habits: ['mouth'], molarL: 'II-half' });
}
const stepKeyOf = () => {
  const stage = deriveJourney(current(), sp()).stages.find((s) => s.steps.some((x) => x.text.toLowerCase().includes('rapid maxillary')))!;
  return markKey(stage.id, stage.steps.find((x) => x.text.toLowerCase().includes('rapid maxillary'))!.text);
};

describe('a step made by "Choose a treatment" is for its problem straight away', () => {
  it('the step the choice made says which problem it is for, and a second problem that takes the same treatment is for both', () => {
    records();
    const a = rowOf(GONIAL);
    expect(chooseOtherNow([targetOf(a)], RME)).toBe(true);
    const key = stepKeyOf();
    expect(current().journey!.for![key]).toEqual([a.key]);
    // said, not guessed: it reads as stored, even without the plan's own link
    const view = deriveJourney(current(), sp());
    expect(stepProblems({ journey: current().journey }, view, rows()).get(key)).toEqual({ keys: [a.key], source: 'stored' });
    // the same treatment for another problem is the same step: now for both
    const b = rows().find((r) => r.kind === 'problem' && !r.status && r.key !== a.key)!;
    expect(chooseOtherNow([targetOf(b)], RME)).toBe(true);
    expect(current().journey!.for![key]!.sort()).toEqual([a.key, b.key].sort());
  });

  it('is one undo step with the choice', () => {
    records();
    chooseOtherNow([targetOf(rowOf(GONIAL))], RME);
    expect(current().journey?.for).toBeDefined();
    useEditor.getState().undo();
    expect(current().journey?.for).toBeUndefined();
  });

  it('taking the treatment away takes its step (and the link with it) when the step was only the app\'s', () => {
    records();
    const a = rowOf(GONIAL);
    chooseOtherNow([targetOf(a)], RME);
    const item = removeOtherNow([targetOf(rowOf(GONIAL))], RME)!;
    expect(current().journey?.for).toBeDefined(); // the step is still there (the dentist may keep it)
    dropLineNow(item);
    expect(current().journey?.for ?? {}).toEqual({});
  });
});
