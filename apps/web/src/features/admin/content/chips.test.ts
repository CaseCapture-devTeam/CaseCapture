// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addChips, chipKeys, duplicateIndexes, insertAt, isDuplicate, keyMoveDelta, moveItem, removeAt, renameAt, splitInput } from './chips';

describe('splitInput', () => {
  it('splits on commas (English and Arabic), semicolons and new lines, trimming each value', () => {
    expect(splitInput('a, b،c;d\n e  \r\n\n f')).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
  it('a paste of lines keeps commas inside a line', () => {
    expect(splitInput('Class II, div 1\nClass III', true)).toEqual(['Class II, div 1', 'Class III']);
  });
  it('drops empty values and collapses inner spaces', () => {
    expect(splitInput(' , ,  two   words ,')).toEqual(['two words']);
    expect(splitInput('')).toEqual([]);
  });
});

describe('addChips', () => {
  const opts = { maxLen: 10, maxItems: 4 };
  it('adds new values to the end, in order', () => {
    const r = addChips(['a'], ['b', 'c'], opts);
    expect(r.next).toEqual(['a', 'b', 'c']);
    expect(r.added).toBe(2);
  });
  it('skips duplicates of the list and inside the input, ignoring case', () => {
    const r = addChips(['Crown'], ['crown', 'Bridge', 'BRIDGE'], opts);
    expect(r.next).toEqual(['Crown', 'Bridge']);
    expect(r).toMatchObject({ added: 1, duplicates: 2 });
  });
  it('skips values that are too long and values past the item limit, and reports both', () => {
    const r = addChips(['a', 'b'], ['x'.repeat(11), 'c', 'd', 'e'], opts);
    expect(r.next).toEqual(['a', 'b', 'c', 'd']);
    expect(r).toMatchObject({ added: 2, tooLong: 1, overflow: 1 });
  });
  it('does not change the list it was given', () => {
    const list = ['a'];
    addChips(list, ['b'], opts);
    expect(list).toEqual(['a']);
  });
});

describe('renameAt', () => {
  it('renames, tidying the text', () => {
    expect(renameAt(['a', 'b'], 1, '  bee ', 10)).toEqual({ ok: true, next: ['a', 'bee'] });
  });
  it('allows only changing the letter case of itself', () => {
    expect(renameAt(['Crown'], 0, 'CROWN', 10)).toEqual({ ok: true, next: ['CROWN'] });
  });
  it('refuses empty, too long and duplicate values', () => {
    expect(renameAt(['a', 'b'], 0, '  ', 10)).toEqual({ ok: false, reason: 'empty' });
    expect(renameAt(['a', 'b'], 0, 'x'.repeat(11), 10)).toEqual({ ok: false, reason: 'too_long' });
    expect(renameAt(['a', 'b'], 0, 'B', 10)).toEqual({ ok: false, reason: 'duplicate' });
  });
});

describe('duplicates', () => {
  it('flags the second and later copies only', () => {
    expect([...duplicateIndexes(['a', 'B', 'b', 'A', 'c'])]).toEqual([2, 3]);
  });
  it('isDuplicate can ignore the item being edited', () => {
    expect(isDuplicate(['a', 'b'], 'B')).toBe(true);
    expect(isDuplicate(['a', 'b'], 'b', 1)).toBe(false);
    expect(isDuplicate(['a'], ' ')).toBe(false);
  });
  it('chip keys stay unique even for duplicates', () => {
    const keys = chipKeys(['a', 'A', 'b']);
    expect(new Set(keys).size).toBe(3);
  });
});

describe('moving and removing', () => {
  it('moves one step earlier or later and stops at the ends', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });
  it('removes by position', () => {
    expect(removeAt(['a', 'b', 'c'], 1)).toEqual(['a', 'c']);
  });
  it('puts a removed value back where it was, unless it is there again', () => {
    expect(insertAt(['a', 'c'], 1, 'b')).toEqual(['a', 'b', 'c']);
    expect(insertAt(['a'], 9, 'b')).toEqual(['a', 'b']);
    expect(insertAt(['a', 'B'], 0, 'b')).toEqual(['a', 'B']);
  });
  it('Alt+Arrow follows the reading direction', () => {
    expect(keyMoveDelta('ArrowLeft', false)).toBe(-1);
    expect(keyMoveDelta('ArrowRight', false)).toBe(1);
    expect(keyMoveDelta('ArrowLeft', true)).toBe(1);
    expect(keyMoveDelta('ArrowRight', true)).toBe(-1);
    expect(keyMoveDelta('Enter', false)).toBe(0);
  });
});
