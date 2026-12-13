import { describe, expect, it } from 'vitest';
import { CHANGE_ITEMS_MAX, STEP_TEXT_MAX } from '../journal';
import type { LinkPageMap } from './buildPage';
import { inversePlan, planDraft, readEditMessage, readPosMessage, tickDraft } from './editMessages';

/**
 * What the frame may ask. The page in the frame is untrusted: only four exact shapes, naming only buttons the page really has, are accepted. Everything else changes nothing.
 */

const map: LinkPageMap = {
  steps: new Set(['p:0|access cavity', 'p:1|shape the canals', 'x:abc|polish']),
  planIds: new Set(['row-1', 'row-2']),
  dx: [
    { text: 'Deep bite', point: 'c:deep bite' },
    { text: 'Crowding', point: 'c:crowding' },
  ],
};
const tick = { type: 'cc-edit', v: 1, action: 'tick', stage: 'p:0', step: 'access cavity', to: 'done' };

describe('readEditMessage: the four shapes', () => {
  it('a tick, a step photo, a plan line and a diagnosis photo, each with exactly its fields', () => {
    expect(readEditMessage(tick, map)).toEqual({ action: 'tick', stage: 'p:0', step: 'access cavity', to: 'done' });
    expect(readEditMessage({ ...tick, to: 'planned' }, map)).toEqual({ action: 'tick', stage: 'p:0', step: 'access cavity', to: 'planned' });
    expect(readEditMessage({ type: 'cc-edit', v: 1, action: 'stepPhoto', stage: 'x:abc', step: 'polish' }, map)).toEqual({ action: 'stepPhoto', stage: 'x:abc', step: 'polish' });
    expect(readEditMessage({ type: 'cc-edit', v: 1, action: 'plan', row: 'row-2' }, map)).toEqual({ action: 'plan', row: 'row-2' });
    expect(readEditMessage({ type: 'cc-edit', v: 1, action: 'dxPhoto', line: 1 }, map)).toEqual({ action: 'dxPhoto', line: 1 });
    expect(readEditMessage({ type: 'cc-edit', v: 1, action: 'dxPhoto', line: 0 }, map)).toEqual({ action: 'dxPhoto', line: 0 });
  });

  it.each([
    ['not an object', 'cc-edit'],
    ['null', null],
    ['undefined', undefined],
    ['an array', [tick]],
    ['a number', 7],
    ['another type', { ...tick, type: 'cc-edit-x' }],
    ['the share page\'s own messages', { t: 'cc-scroll', pct: 40 }],
    ['another version', { ...tick, v: 2 }],
    ['no version', (({ v: _v, ...rest }) => rest)(tick)],
    ['an unknown action', { ...tick, action: 'delete' }],
    ['a missing action', (({ action: _a, ...rest }) => rest)(tick)],
    ['an extra field', { ...tick, extra: 1 }],
    ['a field of another action', { ...tick, row: 'row-1' }],
    ['a missing field', (({ step: _s, ...rest }) => rest)(tick)],
    ['a step not on the page', { ...tick, step: 'drill the whole mouth' }],
    ['a stage not on the page', { ...tick, stage: 'p:9' }],
    ['a step of another stage', { ...tick, stage: 'p:1' }],
    ['a "to" that is not done or planned', { ...tick, to: 'skipped' }],
    ['a "to" of the wrong type', { ...tick, to: true }],
    ['a stage of the wrong type', { ...tick, stage: 7 }],
    ['an empty step', { ...tick, step: '' }],
    ['a step that is far too long', { ...tick, step: 'a'.repeat(201) }],
    ['a plan row not on the page', { type: 'cc-edit', v: 1, action: 'plan', row: 'row-9' }],
    ['a plan row of the wrong type', { type: 'cc-edit', v: 1, action: 'plan', row: 1 }],
    ['a diagnosis line past the end', { type: 'cc-edit', v: 1, action: 'dxPhoto', line: 2 }],
    ['a negative diagnosis line', { type: 'cc-edit', v: 1, action: 'dxPhoto', line: -1 }],
    ['a fractional diagnosis line', { type: 'cc-edit', v: 1, action: 'dxPhoto', line: 0.5 }],
    ['a diagnosis line as text', { type: 'cc-edit', v: 1, action: 'dxPhoto', line: '0' }],
    ['a diagnosis line that is NaN', { type: 'cc-edit', v: 1, action: 'dxPhoto', line: Number.NaN }],
    ['a step photo with a tick field', { type: 'cc-edit', v: 1, action: 'stepPhoto', stage: 'p:0', step: 'access cavity', to: 'done' }],
    ['a prototype trick', JSON.parse('{"type":"cc-edit","v":1,"action":"plan","row":"row-1","__proto__":{"row":"x"}}')],
  ])('ignores %s', (_name, data) => {
    // (a prototype trick made by JSON.parse carries an own "__proto__" key: an extra field, so it is refused too)
    expect(readEditMessage(data, map)).toBeNull();
  });

  it('an object with a strange prototype is refused', () => {
    const odd = Object.create({ inherited: 1 }) as Record<string, unknown>;
    Object.assign(odd, tick);
    expect(readEditMessage(odd, map)).toBeNull();
    class Fake {
      type = 'cc-edit';
    }
    expect(readEditMessage(new Fake(), map)).toBeNull();
  });

  it('knows nothing about a page with no buttons', () => {
    const empty: LinkPageMap = { steps: new Set(), planIds: new Set(), dx: [] };
    for (const m of [tick, { type: 'cc-edit', v: 1, action: 'plan', row: 'row-1' }, { type: 'cc-edit', v: 1, action: 'dxPhoto', line: 0 }]) expect(readEditMessage(m, empty)).toBeNull();
  });
});

describe('readPosMessage', () => {
  it('reads where the frame is scrolled, exactly', () => {
    expect(readPosMessage({ type: 'cc-pos', top: 120, left: 0 })).toEqual({ top: 120, left: 0 });
    for (const bad of [null, 'x', { type: 'cc-pos', top: -1, left: 0 }, { type: 'cc-pos', top: 1, left: Number.NaN }, { type: 'cc-pos', top: 1 }, { type: 'cc-pos', top: 1, left: 0, extra: 1 }, { type: 'cc-pos', top: '1', left: 0 }, { type: 'cc-pos', top: 99_999_999, left: 0 }, { type: 'cc-edit', top: 1, left: 0 }]) {
      expect(readPosMessage(bad)).toBeNull();
    }
  });
});

describe('the entries a request becomes', () => {
  it('a tick is a step status with the time when it is done, and none when it goes back to planned', () => {
    expect(tickDraft('p:0', 'access cavity', 'done', 1234)).toEqual({ type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'done', doneAt: 1234 });
    expect(tickDraft('p:0', 'access cavity', 'planned', 1234)).toEqual({ type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'planned' });
  });

  it('a plan change names the row, cleans its values (trimmed, no blanks, no repeats, cut to size, not too many) and says why', () => {
    const d = planDraft('pid', 'row-1', { add: ['  Braces ', 'braces'.padEnd(200, 'x'), '', 'Braces'], remove: ['Old'] }, 'Changed from the clinic system');
    expect(d).toMatchObject({ type: 'proposal', proposalId: 'pid', target: { kind: 'plan_row', rowId: 'row-1' }, reason: 'Changed from the clinic system' });
    const change = (d as unknown as { change: { add?: string[]; remove?: string[] } }).change;
    expect(change.add).toHaveLength(2);
    expect(change.add![0]).toBe('Braces');
    expect(change.add![1]!.length).toBe(STEP_TEXT_MAX);
    expect(change.remove).toEqual(['Old']);
    const many = planDraft('pid', 'row-1', { add: Array.from({ length: 50 }, (_, i) => `v${i}`), remove: [] }, 'r');
    expect((many as unknown as { change: { add: string[] } }).change.add).toHaveLength(CHANGE_ITEMS_MAX);
    expect((many as unknown as { change: Record<string, unknown> }).change).not.toHaveProperty('remove');
  });

  it('the inverse of a plan change swaps what was added and what was taken out', () => {
    expect(inversePlan({ add: ['A', 'B'], remove: ['C'] })).toEqual({ add: ['C'], remove: ['A', 'B'] });
    expect(inversePlan({ add: ['A'] })).toEqual({ add: [], remove: ['A'] });
    expect(inversePlan({})).toEqual({ add: [], remove: [] });
  });
});
