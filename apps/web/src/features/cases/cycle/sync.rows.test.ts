import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { closeUserDb, openUserDb } from '@/storage/db';
import { diagnosisPoints } from '../diagnosisPoints';
import { addPointPhoto } from '../pointPhotos';
import { setPointKind } from '../pointKinds';
import { setProblemItems } from '../problemPlans';
import { markKey, setStepFor } from '../journey';
import { chartOf, chartPerTooth, current, findingTexts, openCase, problemTexts, writeTool } from './cycle.testkit';
import { coverageOf } from './coverage';
import { readAuto, setKeyFinding } from './sync';
import { upgradeRows } from './upgradeRows';

vi.setConfig({ testTimeout: 20000 });

beforeAll(async () => {
  await openUserDb('cycle-sync-rows-test');
});
afterAll(() => closeUserDb());

const PULP = 'caries.deep';
const K = (id: string) => `i:teeth|${id}`;
const memory = () => readAuto(current().widgets.teeth);
const points = (c: CaseRecord = current()) => diagnosisPoints(c, getSpecialty(c.specialty), BUILTIN_TREE, 'en');

/**
 * A case as an older version left it: the option on 16 and 46 was ONE row (its chip, its key finding, its memory and its photo links under the option's own id), and the chart has no groups.
 * Made by writing the chart the old way (chosen together), then putting the chart back to the older shape without syncing.
 */
function olderCase(over: (d: CaseRecord) => void = () => undefined): CaseRecord {
  openCase('endo');
  writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP] }));
  useEditor.getState().update((d) => {
    over(d);
    // the chart as an older version saved it: no groups, the memory under the option's own id
    const auto = d.widgets.teeth as { _auto?: unknown };
    d.widgets.teeth = { ...chartPerTooth({ '16': [PULP], '46': [PULP] }), _auto: auto._auto };
  });
  return current();
}

describe('writing the diagnosis: one chip for each row', () => {
  beforeEach(() => void openCase('endo'));

  it('teeth chosen together are one chip; chosen one by one, a chip each', () => {
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP] }));
    expect(Object.values(problemTexts(current())).flat()).toEqual(['Caries · deep: 16, 46']);
    openCase('endo');
    writeTool('teeth', chartPerTooth({ '16': [PULP], '46': [PULP] }));
    const c = current();
    expect(Object.values(problemTexts(c)).flat()).toEqual(['Caries · deep: 16', 'Caries · deep: 46']);
    expect(Object.keys(memory()).sort()).toEqual([`${PULP}@16`, `${PULP}@46`]);
    // each row is a point of its own, with its own words and its own key finding
    expect(points(c).map((p) => [p.key, p.text, p.teeth, p.isKey])).toEqual([
      [K(`${PULP}@16`), 'Caries · deep: 16', ['16'], true],
      [K(`${PULP}@46`), 'Caries · deep: 46', ['46'], true],
    ]);
  });

  it('the star of one row never touches the other (each row has its own words)', () => {
    writeTool('teeth', chartPerTooth({ '16': [PULP], '46': [PULP] }));
    const slot = Object.keys(problemTexts(current()))[0]!;
    setKeyFinding(slot, 'Caries · deep: 46', false);
    expect(findingTexts(current())).toEqual(['Caries · deep: 16']);
    expect(points().map((p) => p.isKey)).toEqual([true, false]);
    expect(memory()[`${PULP}@46`]!.key).toBe('off');
    setKeyFinding(slot, 'Caries · deep: 46', true);
    expect(points().map((p) => p.isKey)).toEqual([true, true]);
  });

  it('a tooth added to a chosen group: the photos, the choice and the treatments of the row follow it', () => {
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP] }));
    useEditor.getState().update((d) => {
      d.pointPhotos = addPointPhoto(addPointPhoto(undefined, K(PULP), 'a'), K(PULP), 'b', '46');
      d.pointKinds = setPointKind(undefined, K(PULP), 'f');
      d.problemPlans = setProblemItems(undefined, K(PULP), [{ row: 'Plan', value: 'Splint' }], 5);
    });
    // 26 is chosen alone: the option now has two rows, and the old photos belong to 16 + 46
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP], '26': [PULP] }, { _groups: { [PULP]: [['16', '46']] } }));
    const c = current();
    expect(c.pointPhotos!.points).toEqual({ [K(`${PULP}@16,46`)]: [{ id: 'a' }, { id: 'b', t: '46' }] });
    expect(c.pointKinds!.k).toEqual({ [K(`${PULP}@16,46`)]: 'f' });
    expect(c.problemPlans![K(`${PULP}@16,46`)]!.items).toEqual([{ row: 'Plan', value: 'Splint' }]);
    expect(c.problemPlans![K(PULP)]!.items).toEqual([]);
    expect(Object.values(problemTexts(c)).flat().sort()).toEqual(['Caries · deep: 16, 46', 'Caries · deep: 26']);
    expect(points().map((p) => [p.key, p.photos.length])).toEqual([
      [K(`${PULP}@16,46`), 2],
      [K(`${PULP}@26`), 0],
    ]);
  });

  it('a tooth added to a chosen group: the steps that were for the row stay for it; a row that is split is for each of its rows', () => {
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP] }));
    useEditor.getState().update((d) => {
      d.steps = { '0': [{ text: 'Splint', hl: false }] };
      d.journey = setStepFor(undefined, 'p:0', 'Splint', [K(PULP), 'c:bruxism']);
    });
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP], '26': [PULP] }, { _groups: { [PULP]: [['16', '46']] } }));
    expect(current().journey!.for![markKey('p:0', 'Splint')]).toEqual([K(PULP + '@16,46'), 'c:bruxism']);
    // chosen one by one the same way: each tooth's row
    openCase('endo');
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP] }));
    useEditor.getState().update((d) => {
      d.steps = { '0': [{ text: 'Splint', hl: false }] };
      d.journey = setStepFor(undefined, 'p:0', 'Splint', [K(PULP)]);
    });
    writeTool('teeth', chartPerTooth({ '16': [PULP], '46': [PULP] }));
    expect(current().journey!.for![markKey('p:0', 'Splint')]).toEqual([K(PULP + '@16'), K(PULP + '@46')]);
  });

  it('a tooth taken off a group: the photos of the tooth that is left follow it; the other tooth\'s stay stored', () => {
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP], '26': [PULP] }));
    useEditor.getState().update((d) => {
      d.pointPhotos = addPointPhoto(addPointPhoto(undefined, K(PULP), 'a', '16'), K(PULP), 'b', '46');
    });
    writeTool('teeth', chartOf({ '16': [PULP], '26': [PULP] }));
    expect(current().pointPhotos!.points[K(PULP)]).toEqual([{ id: 'a', t: '16' }, { id: 'b', t: '46' }]);
    // nothing was lost: it is one row again, the same key
    writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP], '26': [PULP] }));
    expect(points()[0]!.photos.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('the plan answers each row for itself: a treatment on 16 does not plan 46', () => {
    writeTool('teeth', chartPerTooth({ '16': [PULP], '46': [PULP] }));
    useEditor.getState().update((d) => {
      d.widgets.teethPlan = { formatVersion: 1, teeth: { '16': { plan: ['rct'] } } };
    });
    const c = current();
    const rows = coverageOf(c, getSpecialty('endo'), BUILTIN_TREE, 'en').rows.filter((r) => r.item);
    expect(rows.map((r) => [r.key, r.status, r.unplannedTeeth])).toEqual([
      [K(`${PULP}@16`), 'planned', []],
      [K(`${PULP}@46`), 'none', ['46']],
    ]);
  });
});

describe('a case an older version left (the option on its teeth was ONE row)', () => {
  it('opens with what is linked to the old row carried to the rows of today: photos by tooth, the question for a photo of none, the choice, the treatments', () => {
    const old = olderCase((d) => {
      d.pointPhotos = addPointPhoto(addPointPhoto(addPointPhoto(undefined, K(PULP), 'a', '46'), K(PULP), 'b', '16'), K(PULP), 'c');
      d.pointKinds = setPointKind(undefined, K(PULP), 'f');
      d.problemPlans = setProblemItems(undefined, K(PULP), [{ row: 'Plan', value: 'Splint' }], 5);
    });
    const next = upgradeRows(old)!;
    expect(next).not.toBeNull();
    expect(next).not.toBe(old);
    expect(next.pointPhotos!.points).toEqual({
      [K(`${PULP}@16`)]: [{ id: 'b', t: '16' }, { id: 'c', q: true }],
      [K(`${PULP}@46`)]: [{ id: 'a', t: '46' }],
    });
    expect(next.pointKinds!.k).toEqual({ [K(`${PULP}@16`)]: 'f', [K(`${PULP}@46`)]: 'f' });
    expect(next.problemPlans![K(`${PULP}@46`)]!.items).toEqual([{ row: 'Plan', value: 'Splint' }]);
    // the case on disk is never changed by looking at it
    expect(old.pointPhotos!.points[K(PULP)]).toHaveLength(3);
    // upgrading again changes nothing
    expect(upgradeRows(next)).toBeNull();
  });

  it('the chip and the key finding the app wrote become the rows\' own, in the same place, with what the dentist decided (highlight, red flag, his star)', () => {
    const old = olderCase((d) => {
      const slot = Object.keys(d.problem).find((s) => d.problem[s]!.length)!;
      d.problem[slot]![0]!.hl = true;
      d.findings[0]!.flag = true;
      (d.widgets.teeth as { _auto: Record<string, { key?: string }> })._auto[PULP]!.key = 'on';
    });
    const next = upgradeRows(old)!;
    expect(Object.values(problemTexts(next)).flat()).toEqual(['Caries · deep: 16', 'Caries · deep: 46']);
    expect(Object.values(next.problem).flat().map((t) => t.hl)).toEqual([true, true]);
    expect(next.findings).toEqual([
      { text: 'Caries · deep: 16', flag: true },
      { text: 'Caries · deep: 46', flag: true },
    ]);
    const auto = readAuto(next.widgets.teeth);
    expect(Object.keys(auto).sort()).toEqual([`${PULP}@16`, `${PULP}@46`]);
    expect(auto[`${PULP}@16`]!.key).toBe('on');
    expect(auto[`${PULP}@46`]).toMatchObject({ problem: { text: 'Caries · deep: 46' }, finding: { text: 'Caries · deep: 46' } });
  });

  it('a chip the dentist had taken out stays out for both rows, and a key finding he had taken out stays out', () => {
    const old = olderCase((d) => {
      d.problem = Object.fromEntries(Object.keys(d.problem).map((s) => [s, []]));
      d.findings = [];
      const memo = (d.widgets.teeth as { _auto: Record<string, { key?: string; off?: boolean; problem?: unknown; finding?: unknown }> })._auto;
      memo[PULP] = { off: true, key: 'off' };
    });
    const next = upgradeRows(old)!;
    expect(Object.values(problemTexts(next)).flat()).toEqual([]);
    expect(next.findings).toEqual([]);
    expect(readAuto(next.widgets.teeth)[`${PULP}@46`]).toMatchObject({ off: true, key: 'off' });
  });

  it('a case that has nothing under an old row opens untouched (null: nothing to save)', () => {
    openCase('endo');
    writeTool('teeth', chartPerTooth({ '16': [PULP], '46': [PULP] }));
    expect(upgradeRows(current())).toBeNull();
  });

  it('read before it is upgraded (a file made from the case on disk), the rows already show their photos and their star', () => {
    const old = olderCase((d) => {
      d.pointPhotos = addPointPhoto(addPointPhoto(undefined, K(PULP), 'a', '46'), K(PULP), 'c');
    });
    const read = points(old);
    expect(read.map((p) => [p.key, p.text, p.isKey, p.column !== undefined, p.photos])).toEqual([
      [K(`${PULP}@16`), 'Caries · deep: 16', true, true, [{ id: 'c', q: true }]],
      [K(`${PULP}@46`), 'Caries · deep: 46', true, true, [{ id: 'a', t: '46' }]],
    ]);
    // the one old chip is not listed a second time as a typed point
    expect(read).toHaveLength(2);
  });
});
