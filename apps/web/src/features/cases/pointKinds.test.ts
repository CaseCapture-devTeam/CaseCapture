// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseRecord, PointKinds } from '@/domain/types';
import { POINTS_MAX } from './pointPhotos';
import { carryKindRename, hasPointKinds, isEmptyPointKinds, kindChosen, mergePointKinds, parsePointKinds, pointKindsForNewSpecialty, setPointKind, writePointKinds } from './pointKinds';

const pk = (k: PointKinds['k']): PointKinds => ({ v: 1, k });

describe('parsePointKinds', () => {
  it('is undefined for anything that is not a v1 object', () => {
    for (const bad of [undefined, null, 5, 'x', [], {}, { v: 2, k: {} }, { k: {} }]) expect(parsePointKinds(bad)).toBeUndefined();
  });
  it('keeps what is usable and drops the rest', () => {
    expect(parsePointKinds({ v: 1, k: { 'c:a': 'f', 'i:teeth|missing': 'p', nokey: 'f', 'c:bad': 'x', 'c:num': 1, 'i:': 'f', 'c:': 'p' } })).toEqual({ v: 1, k: { 'c:a': 'f', 'i:teeth|missing': 'p' } });
  });
  it('an empty or damaged map is a valid, empty value', () => {
    expect(parsePointKinds({ v: 1 })).toEqual({ v: 1, k: {} });
    expect(parsePointKinds({ v: 1, k: 'x' })).toEqual({ v: 1, k: {} });
    expect(isEmptyPointKinds(parsePointKinds({ v: 1 }))).toBe(true);
  });
  it('keeps at most as many points as a case may have, and returns a fresh object', () => {
    const many = Object.fromEntries(Array.from({ length: POINTS_MAX + 20 }, (_, i) => [`c:k${i}`, 'f']));
    expect(Object.keys(parsePointKinds({ v: 1, k: many })!.k)).toHaveLength(POINTS_MAX);
    const raw = pk({ 'c:a': 'f' });
    parsePointKinds(raw)!.k['c:a'] = 'p';
    expect(raw.k['c:a']).toBe('f');
  });
});

describe('setPointKind / kindChosen', () => {
  it('writes an explicit value, also when it flips back (a flip never deletes)', () => {
    let v = setPointKind(undefined, 'c:straight profile', 'f');
    expect(kindChosen(v, 'c:straight profile')).toBe('f');
    v = setPointKind(v, 'c:straight profile', 'p');
    expect(v).toEqual(pk({ 'c:straight profile': 'p' }));
  });
  it('does not change the value it was given and ignores a key that is not a point key', () => {
    const v = pk({ 'c:a': 'f' });
    const next = setPointKind(v, 'c:b', 'p');
    expect(v).toEqual(pk({ 'c:a': 'f' }));
    expect(next).toEqual(pk({ 'c:a': 'f', 'c:b': 'p' }));
    expect(setPointKind(v, 'bogus', 'p')).toEqual(v);
  });
  it('writePointKinds puts it on a draft and removes the field when nothing is flipped', () => {
    const d: Pick<CaseRecord, 'pointKinds'> = {};
    writePointKinds(d, pk({ 'c:a': 'f' }));
    expect(hasPointKinds(d)).toBe(true);
    writePointKinds(d, pk({}));
    expect('pointKinds' in d).toBe(false);
  });
});

describe('mergePointKinds', () => {
  it('the other copy first, the winner on top', () => {
    expect(mergePointKinds(pk({ 'c:a': 'p', 'c:b': 'f' }), pk({ 'c:a': 'f', 'c:c': 'f' }))).toEqual(pk({ 'c:a': 'p', 'c:b': 'f', 'c:c': 'f' }));
  });
  it('is undefined when neither has a flip, and survives a damaged side', () => {
    expect(mergePointKinds(undefined, undefined)).toBeUndefined();
    expect(mergePointKinds('x', pk({}))).toBeUndefined();
    expect(mergePointKinds('x', pk({ 'c:a': 'f' }))).toEqual(pk({ 'c:a': 'f' }));
  });
  it('merging the same value again changes nothing', () => {
    const a = pk({ 'c:a': 'f' });
    expect(mergePointKinds(a, a)).toEqual(a);
  });
});

describe('carryKindRename', () => {
  it('the choice made for the old words follows to the new words', () => {
    expect(carryKindRename(pk({ 'c:straight profile': 'p' }), 'Straight profile', 'Straight facial profile')).toEqual(pk({ 'c:straight facial profile': 'p' }));
  });
  it('keeps the choice the new words already have, and leaves other points alone', () => {
    expect(carryKindRename(pk({ 'c:a': 'f', 'c:b': 'p', 'i:teeth|missing': 'f' }), 'A', 'B')).toEqual(pk({ 'c:b': 'p', 'i:teeth|missing': 'f' }));
  });
  it('is a no-op for words with no choice, for the same words, and for no value', () => {
    expect(carryKindRename(pk({ 'c:a': 'f' }), 'X', 'Y')).toEqual(pk({ 'c:a': 'f' }));
    expect(carryKindRename(pk({ 'c:a': 'f' }), 'A', ' a ')).toEqual(pk({ 'c:a': 'f' }));
    expect(carryKindRename(undefined, 'A', 'B')).toBeUndefined();
  });
});

describe('the other doors', () => {
  it('a new specialty keeps only the choices for typed words', () => {
    expect(pointKindsForNewSpecialty(pk({ 'c:a': 'f', 'i:teeth|missing': 'f' }))).toEqual(pk({ 'c:a': 'f' }));
    expect(pointKindsForNewSpecialty(pk({ 'i:teeth|missing': 'f' }))).toBeUndefined();
    expect(pointKindsForNewSpecialty(undefined)).toBeUndefined();
  });
});
