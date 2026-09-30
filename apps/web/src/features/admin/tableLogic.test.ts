// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { activeFilterCount, matchesText, mergePage, nextSort, pruneSelection, sortRows, toggleAll, toggleId } from './tableLogic';

interface Row {
  id: string;
  name: string;
  n: number | null;
}
const rows: Row[] = [
  { id: 'a', name: 'Mona', n: 5 },
  { id: 'b', name: 'ahmed', n: 12 },
  { id: 'c', name: 'Zaki', n: null },
  { id: 'd', name: 'Bassem', n: 5 },
];
const val = (r: Row, id: string) => (id === 'name' ? r.name : r.n);

describe('sorting', () => {
  it('clicking a new column starts in its first direction; the same column flips', () => {
    expect(nextSort(null, 'name')).toEqual({ id: 'name', dir: 'asc' });
    expect(nextSort(null, 'n', 'desc')).toEqual({ id: 'n', dir: 'desc' });
    expect(nextSort({ id: 'name', dir: 'asc' }, 'name')).toEqual({ id: 'name', dir: 'desc' });
    expect(nextSort({ id: 'name', dir: 'desc' }, 'name')).toEqual({ id: 'name', dir: 'asc' });
    expect(nextSort({ id: 'name', dir: 'desc' }, 'n')).toEqual({ id: 'n', dir: 'asc' });
  });
  it('sorts text ignoring case, and numbers numerically', () => {
    expect(sortRows(rows, { id: 'name', dir: 'asc' }, val).map((r) => r.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(sortRows(rows, { id: 'n', dir: 'asc' }, val).map((r) => r.id)).toEqual(['a', 'd', 'b', 'c']);
  });
  it('keeps missing values last in both directions and is stable for ties', () => {
    expect(sortRows(rows, { id: 'n', dir: 'desc' }, val).map((r) => r.id)).toEqual(['b', 'a', 'd', 'c']);
  });
  it('does not change the original list', () => {
    const copy = [...rows];
    sortRows(rows, { id: 'name', dir: 'desc' }, val);
    expect(rows).toEqual(copy);
    expect(sortRows(rows, null, val)).toEqual(rows);
  });
  it('sorts Arabic text by locale', () => {
    const ar = [
      { id: '1', name: 'يوسف', n: 1 },
      { id: '2', name: 'أحمد', n: 2 },
    ];
    expect(sortRows(ar, { id: 'name', dir: 'asc' }, val, 'ar').map((r) => r.id)).toEqual(['2', '1']);
  });
});

describe('filters and selection', () => {
  it('matches text in any field, case-insensitively', () => {
    expect(matchesText('MON', 'Mona', 'x@y.z')).toBe(true);
    expect(matchesText('y.z', 'Mona', 'x@y.z')).toBe(true);
    expect(matchesText('nope', 'Mona', null)).toBe(false);
    expect(matchesText('  ', 'anything')).toBe(true);
  });
  it('counts only filters that are switched on', () => {
    expect(activeFilterCount({ q: '', plan: 'pro', status: undefined, x: null, y: false, z: 'a' })).toBe(2);
    expect(activeFilterCount({ sort: 'name', plan: 'pro' }, ['sort'])).toBe(1);
  });
  it('appends a page without repeating rows that are already shown', () => {
    const merged = mergePage([rows[0], rows[1]], [rows[1], rows[2]], (r) => r.id);
    expect(merged.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
  it('selects, unselects and selects all', () => {
    const one = toggleId(new Set(), 'a');
    expect([...one]).toEqual(['a']);
    expect([...toggleId(one, 'a')]).toEqual([]);
    expect([...toggleAll(new Set(), ['a', 'b'])].sort()).toEqual(['a', 'b']);
    expect([...toggleAll(new Set(['a', 'b']), ['a', 'b'])]).toEqual([]);
    expect([...toggleAll(new Set(['a']), ['a', 'b'])].sort()).toEqual(['a', 'b']);
    expect([...toggleAll(new Set(), [])]).toEqual([]);
  });
  it('drops selected rows that no longer exist', () => {
    expect([...pruneSelection(new Set(['a', 'zz']), ['a', 'b'])]).toEqual(['a']);
  });
});
