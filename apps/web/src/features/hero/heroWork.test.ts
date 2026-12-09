// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { isUnfinished, workFromCases } from './heroWork';

type Row = Pick<CaseRecord, 'id' | 'status' | 'exportedAt' | 'patient'>;
/** `name` null = a case saved without any name (the field is not there at all). */
const row = (id: string, over: Partial<Row> = {}, name: string | null = 'Moaz'): Row => ({ id, status: 'draft', exportedAt: null, patient: (name === null ? {} : { name }) as CaseRecord['patient'], ...over });

describe('isUnfinished', () => {
  it('a case that was never exported and was not closed by hand', () => {
    expect(isUnfinished({ status: 'draft', exportedAt: null })).toBe(true);
    expect(isUnfinished({ status: 'active', exportedAt: null })).toBe(true);
  });
  it('exported, completed or archived cases are finished', () => {
    expect(isUnfinished({ status: 'draft', exportedAt: 1_700_000_000_000 })).toBe(false);
    expect(isUnfinished({ status: 'completed', exportedAt: null })).toBe(false);
    expect(isUnfinished({ status: 'archived', exportedAt: null })).toBe(false);
  });
});

describe('workFromCases (the Dashboard list: newest edit first, trash left out)', () => {
  it('no cases: count 0 and nothing to continue', () => {
    expect(workFromCases([])).toEqual({ count: 0, resume: null });
  });

  it('the newest case unfinished: that is the one to continue, with its name', () => {
    expect(workFromCases([row('a'), row('b')])).toEqual({ count: 2, resume: { id: 'a', patient: 'Moaz' } });
  });

  it('the newest case finished: nothing to continue, even when an older one is unfinished (the Dashboard card shows the newest too)', () => {
    expect(workFromCases([row('a', { exportedAt: 1 }), row('b')])).toEqual({ count: 2, resume: null });
    expect(workFromCases([row('a', { status: 'completed' }), row('b')]).resume).toBeNull();
    expect(workFromCases([row('a', { status: 'archived' }), row('b')]).resume).toBeNull();
  });

  it('a case without a name: an empty string, never "undefined"', () => {
    expect(workFromCases([row('a', {}, null)]).resume).toEqual({ id: 'a', patient: '' });
    expect(workFromCases([row('a', {}, '')]).resume).toEqual({ id: 'a', patient: '' });
  });

  it('a name of only spaces is kept as it is here (the smart line treats it as no name)', () => {
    expect(workFromCases([row('a', {}, '   ')]).resume).toEqual({ id: 'a', patient: '   ' });
  });

  it('counts every case on the list', () => {
    expect(workFromCases([row('a'), row('b'), row('c', { exportedAt: 5 })]).count).toBe(3);
  });
});
