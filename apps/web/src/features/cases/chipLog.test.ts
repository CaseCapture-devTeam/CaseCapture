import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from './repo';
import { CHIP_LOG_MAX, chipKeysOf, noteChipChanges, parseChipLog } from './chipLog';

const chips = (...names: string[]) => names.map((text) => ({ text, hl: false }));
const make = (over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(BUILT_IN_SPECIALTIES.endo!), plan: [], id: 'c1', createdAt: 1, updatedAt: 1, ...over });

describe('chipKeysOf', () => {
  it('names every kind of chip the way the memory keys them', () => {
    const c = make({
      steps: { '0': chips('Scaling', 'Polish') },
      findings: [{ text: 'Caries 16', flag: false }],
      problem: { '1': chips('Pain') },
      plan: [{ id: 'r1', label: 'Treatment', values: ['Root canal'] }],
      journey: { v: 1, added: [{ id: 'x:abc', specialty: 'ortho', title: 'T', steps: chips('Aligner 1') }] },
    });
    expect([...chipKeysOf(c)].sort()).toEqual(['f|caries 16', 'g:x:abc', 'p:1|pain', 'r:r1', 's:0|polish', 's:0|scaling', 'v:r1|root canal', 'x:abc|aligner 1']);
  });

  it('compares chips the way the rest of the app does (case and spaces do not matter) and ignores empty or damaged ones', () => {
    const c = make({ steps: { '0': [...chips('  A  '), { text: '   ', hl: false }, { nope: 1 } as never], '1': 'x' as never }, plan: [{ id: 'r', label: 'L', values: ['', 'V'] }] });
    expect([...chipKeysOf(c)].sort()).toEqual(['r:r', 's:0|a', 'v:r|v']);
  });

  it('a hidden stage still has its steps (hiding is not removing)', () => {
    expect(chipKeysOf(make({ steps: { '0': chips('a') }, journey: { v: 1, hidden: ['p:0'] } })).has('s:0|a')).toBe(true);
  });
});

describe('noteChipChanges', () => {
  it('a chip that appears is born now; one that goes is gone now', () => {
    const a = make({ steps: { '0': chips('a', 'b') } });
    const b = make({ steps: { '0': chips('a', 'c') } });
    expect(noteChipChanges(a, b, 500)).toEqual({ v: 1, born: { 's:0|c': 500 }, gone: { 's:0|b': 500 } });
  });

  it('adding again clears "gone"; removing clears "born"', () => {
    const empty = make();
    const withA = make({ steps: { '0': chips('a') } });
    const removed = make({ chipLog: noteChipChanges(withA, empty, 100) });
    expect(removed.chipLog).toEqual({ v: 1, gone: { 's:0|a': 100 } });
    const back = noteChipChanges(removed, withA, 200);
    expect(back).toEqual({ v: 1, born: { 's:0|a': 200 } });
    const again = noteChipChanges({ ...withA, chipLog: back }, empty, 300);
    expect(again).toEqual({ v: 1, gone: { 's:0|a': 300 } });
  });

  it('a rename is a removal of the old key and a birth of the new one', () => {
    const log = noteChipChanges(make({ findings: [{ text: 'Caries', flag: false }] }), make({ findings: [{ text: 'Caries 16', flag: false }] }), 7);
    expect(log).toEqual({ v: 1, born: { 'f|caries 16': 7 }, gone: { 'f|caries': 7 } });
  });

  it('a change that touches no chip returns the log as it was (and undefined when there is none)', () => {
    const c = make({ steps: { '0': chips('a') } });
    expect(noteChipChanges(c, make({ steps: c.steps, doctor: 'Dr X' }), 9)).toBeUndefined();
    const withLog = { ...c, chipLog: { v: 1 as const, gone: { 'f|x': 3 } } };
    expect(noteChipChanges(withLog, make({ steps: c.steps, doctor: 'Dr Y' }), 9)).toEqual({ v: 1, gone: { 'f|x': 3 } });
    // a change of the highlight or the order of chips is not a chip appearing or going
    expect(noteChipChanges(c, make({ steps: { '0': [{ text: 'A', hl: true }] } }), 9)).toBeUndefined();
  });

  it('keeps only the newest 300 entries of each map', () => {
    const many = Array.from({ length: CHIP_LOG_MAX + 40 }, (_, i) => `s${i}`);
    const log = noteChipChanges(make(), make({ steps: { '0': chips(...many) } }), 1000)!;
    expect(Object.keys(log.born!)).toHaveLength(CHIP_LOG_MAX);
    // removing 335 of them: the newest 300 removals are kept
    const first = make({ steps: { '0': chips(...many) } });
    const next = noteChipChanges({ ...first, chipLog: log }, make({ steps: { '0': chips(...many.slice(0, 5)) } }), 2000)!;
    expect(Object.keys(next.gone!)).toHaveLength(CHIP_LOG_MAX);
    for (const k of Object.keys(next.gone!)) expect(next.gone![k]).toBe(2000);
  });
});

describe('parseChipLog', () => {
  it('reads a good log and gives a fresh object', () => {
    const raw = { v: 1, born: { 'f|a': 5 }, gone: { 's:0|b': 6 } };
    const log = parseChipLog(raw);
    expect(log).toEqual(raw);
    expect(log).not.toBe(raw);
  });

  it('drops what is damaged and keeps what is usable', () => {
    expect(parseChipLog({ v: 1, born: { good: 5, '': 3, neg: -1, nan: Number.NaN, str: '7', inf: Infinity }, gone: 'x' })).toEqual({ v: 1, born: { good: 5 } });
    expect(parseChipLog({ v: 1, born: { ['k'.repeat(401)]: 4 } })).toBeUndefined();
  });

  it('an unknown version, a non-object or an empty log is no log', () => {
    for (const raw of [undefined, null, 'x', 5, [], { v: 2, born: { a: 1 } }, { born: { a: 1 } }, { v: 1 }, { v: 1, born: {}, gone: {} }]) expect(parseChipLog(raw)).toBeUndefined();
  });

  it('cuts a too-long map to the newest entries', () => {
    const born = Object.fromEntries(Array.from({ length: CHIP_LOG_MAX + 10 }, (_, i) => [`k${i}`, i + 1]));
    const log = parseChipLog({ v: 1, born })!;
    expect(Object.keys(log.born!)).toHaveLength(CHIP_LOG_MAX);
    expect(log.born![`k${CHIP_LOG_MAX + 9}`]).toBe(CHIP_LOG_MAX + 10);
    expect(log.born!.k0).toBeUndefined();
  });
});
