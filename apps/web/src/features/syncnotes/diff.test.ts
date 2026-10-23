// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EXCLUDED_FIELDS, diffCase, excludedChanged, isAtomicPath } from './diff';

const ops = (before: unknown, after: unknown) => diffCase(before, after).map((o) => ({ p: o.p.join(''), ...(o.x ? { x: 1 } : { v: o.v }) }));

describe('what one point is (diff.ts)', () => {
  it('a tick is one note about that tick', () => {
    const before = { journey: { v: 1, marks: {} } };
    const after = { journey: { v: 1, marks: { 'p:0|scaling': { s: 'done', at: 5 } } } };
    expect(ops(before, after)).toEqual([{ p: '.journey.marks.p:0|scaling', v: { s: 'done', at: 5 } }]);
  });

  it('typing is one note about the field', () => {
    expect(ops({ patient: { cc: 'a', name: 'n' } }, { patient: { cc: 'ab', name: 'n' } })).toEqual([{ p: '.patient.cc', v: 'ab' }]);
  });

  it('nothing changed, nothing noted; a key order change is not a change', () => {
    expect(ops({ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 })).toEqual([]);
  });

  it('a new plain object is written field by field, never as one note (rule 1)', () => {
    expect(ops({ journey: { v: 1 } }, { journey: { v: 1, cleared: { k1: 5, k2: 6 } } })).toEqual([
      { p: '.journey.cleared.k1', v: 5 },
      { p: '.journey.cleared.k2', v: 6 },
    ]);
  });

  it('a removed plain object is removed point by point (rule 1)', () => {
    expect(ops({ journey: { v: 1, cleared: { k1: 5, k2: 6 } } }, { journey: { v: 1 } })).toEqual([
      { p: '.journey.cleared.k1', x: 1 },
      { p: '.journey.cleared.k2', x: 1 },
    ]);
  });

  it('a list with keys is a set of members, and its order is a note of its own (rule 2)', () => {
    const chip = (text: string) => ({ text, hl: false });
    const added = ops({ findings: [chip('A')] }, { findings: [chip('A'), chip('B')] });
    expect(added.map((o) => o.p)).toEqual(['.findings[b]', '.findings#']);
    expect((added[1] as { v?: unknown }).v).toEqual(['a', 'b']);
    const removed = ops({ findings: [chip('A'), chip('B')] }, { findings: [chip('A')] });
    expect(removed).toEqual([
      { p: '.findings[b]', x: 1 },
      { p: '.findings#', v: ['a'] },
    ]);
    const moved = ops({ findings: [chip('A'), chip('B')] }, { findings: [chip('B'), chip('A')] });
    expect(moved).toEqual([{ p: '.findings#', v: ['b', 'a'] }]);
  });

  it('a member that is changed in place is written, and named in the order again, so it keeps its place', () => {
    const r = ops({ findings: [{ text: 'A', flag: false }, { text: 'B', flag: false }] }, { findings: [{ text: 'A', flag: true }, { text: 'B', flag: false }] });
    expect(r.map((o) => o.p)).toEqual(['.findings[a]', '.findings#']);
  });

  it('a member with an id (a plan row) is opened up: a change inside it is a note about the point inside it (rule 3)', () => {
    const before = { plan: [{ id: 'r1', label: 'Appliance', values: ['MBT'] }] };
    const after = { plan: [{ id: 'r1', label: 'Appliance', values: ['MBT', 'Damon'] }] };
    expect(ops(before, after).map((o) => o.p)).toEqual(['.plan[r1].values[Damon]', '.plan[r1].values#']);
    expect(ops({ plan: [{ id: 'r1', label: 'A', values: [] }] }, { plan: [{ id: 'r1', label: 'B', values: [] }] })).toEqual([{ p: '.plan[r1].label', v: 'B' }]);
  });

  it('a list of numbers is a position list: written whole; so is a list with a repeat', () => {
    expect(ops({ pd: [5, 3, 4] }, { pd: [5, 3, 6] })).toEqual([{ p: '.pd', v: [5, 3, 6] }]);
    expect(ops({ s: ['a', 'a'] }, { s: ['a', 'a', 'b'] })).toEqual([{ p: '.s', v: ['a', 'a', 'b'] }]);
  });

  it('a type change is one whole note', () => {
    expect(ops({ x: { a: 1 } }, { x: 'text' })).toEqual([{ p: '.x', v: 'text' }]);
  });

  it('fields that notes never carry are left out, and a change to them is reported', () => {
    for (const field of EXCLUDED_FIELDS) {
      if (['updatedAt', 'editedAt', 'autoAt', 'chipLog', 'driveFolderId', 'driveSyncedAt', 'dirty'].includes(field)) continue;
      expect(diffCase({ [field]: 1 }, { [field]: 2 }), field).toEqual([]);
      expect(excludedChanged({ [field]: 1 }, { [field]: 2 }), field).toBe(true);
    }
    // the clock and the bookkeeping are not edits
    expect(excludedChanged({ updatedAt: 1, chipLog: { v: 1 }, dirty: 0 }, { updatedAt: 2, chipLog: undefined, dirty: 1 })).toBe(false);
    expect(excludedChanged({ updatedAt: 1 }, { updatedAt: 2, editedAt: 1, autoAt: 2 })).toBe(false);
    expect(excludedChanged({ patient: { cc: 'a' } }, { patient: { cc: 'b' } })).toBe(false);
  });
});

describe('the records that always travel whole', () => {
  it.each([
    [['.journey', '.marks', '.p:0|x'], true],
    [['.journey', '.cleared', '.p:0|x'], false],
    [['.widgets', '.teeth', '.system'], false],
    [['.patient', '.cc'], false],
  ] as const)('%j atomic: %s', (p, want) => {
    expect(isAtomicPath(p)).toBe(want);
  });

  it('the tooth charts, the links of the rows and the problem choices never become notes (the whole-case merge has rules of its own for them), and a change to them is reported', () => {
    const chart = (extra: object) => ({ widgets: { teeth: { formatVersion: 1, teeth: { '11': { status: ['a'] } }, ...extra }, teethPlan: { teeth: {} }, ceph: { sna: 1 } } });
    expect(ops(chart({}), chart({ _groups: { a: [['11', '12']] } }))).toEqual([]);
    expect(excludedChanged(chart({}), chart({ _groups: { a: [['11', '12']] } }))).toBe(true);
    for (const field of ['pointPhotos', 'pointKinds', 'problemPlans', 'orthoGrowth']) {
      expect(ops({ [field]: { v: 1 } }, { [field]: { v: 1, points: { k: [{ id: 'p' }] } } }), field).toEqual([]);
      expect(excludedChanged({ [field]: { v: 1 } }, { [field]: { v: 2 } }), field).toBe(true);
    }
    // the other widgets stay notes
    const after = chart({});
    (after.widgets.ceph as { sna: number }).sna = 2;
    expect(ops(chart({}), after)).toEqual([{ p: '.widgets.ceph.sna', v: 2 }]);
    expect(excludedChanged(chart({}), after)).toBe(false);
  });
});
