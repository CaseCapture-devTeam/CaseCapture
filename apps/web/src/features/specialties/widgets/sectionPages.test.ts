import { describe, expect, it } from 'vitest';
import { both, type GroupNote, type NumberField, type WidgetSchema } from './schema';
import { PAGE_ROWS, joinTitles, sectionPages } from './sectionPages';

const num = (key: string): NumberField => ({ kind: 'number', key, label: both(`Field ${key}`, `حقل ${key}`), min: 0, max: 100, step: 1, decimals: 0 });
const keys = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
const values = (list: string[]) => Object.fromEntries(list.map((k, i) => [k, i + 1]));

const review = (): readonly GroupNote[] => [{ key: 'sum', tone: 'flag', label: both('Consistent with', 'يتوافق مع'), text: both('A summary line', 'سطر ملخص') }];
const schema = (sizes: number[], withReview = false): WidgetSchema => ({
  id: 'toy',
  version: 1,
  title: both('Toy', 'لعبة'),
  slideTitle: both('Toy', 'لعبة'),
  ...(withReview ? { review } : {}),
  sections: sizes.map((n, i) => ({ id: `s${i}`, title: both(`Section ${i + 1}`, `قسم ${i + 1}`), fields: keys(`s${i}f`, n).map(num) })),
});
const dataFor = (sizes: number[]) => values(sizes.flatMap((n, i) => keys(`s${i}f`, n)));

describe('sectionPages: long records are packed onto readable pages', () => {
  it('a short record is one page without a suffix', () => {
    const pages = sectionPages(schema([3, 4]), dataFor([3, 4]), 'en');
    expect(pages).toHaveLength(1);
    expect(pages[0].suffix).toBeUndefined();
    expect(pages[0].table.rows).toHaveLength(7);
  });

  it('sections stay together and are packed in order up to the row limit', () => {
    const sizes = [8, 5, 6, 12];
    const pages = sectionPages(schema(sizes), dataFor(sizes), 'en');
    expect(pages.map((p) => p.table.rows.length)).toEqual([13, 6, 12]); // 8+5, then 6 (6+12 would be over), then 12
    expect(pages.every((p) => p.table.rows.length <= PAGE_ROWS)).toBe(true);
    expect(pages.map((p) => p.suffix)).toEqual(['Section 1 · Section 2', 'Section 3', 'Section 4']);
  });

  it('a section bigger than a page is split between its fields, the parts never packed with other sections; empty sections cost nothing', () => {
    const sizes = [3, 20, 0, 2];
    const pages = sectionPages(schema(sizes), { ...dataFor([3, 20]), ...values(keys('s3f', 2)) }, 'en');
    expect(pages.map((p) => p.table.rows.length)).toEqual([3, 14, 6, 2]);
    expect(pages.map((p) => p.suffix)).toEqual(['Section 1', 'Section 2 (1 of 2)', 'Section 2 (2 of 2)', 'Section 4']);
  });

  it('the prompts of the whole record go under the last page, and are in Arabic when asked', () => {
    const sizes = [10, 10];
    const pages = sectionPages(schema(sizes, true), dataFor(sizes), 'en');
    expect(pages).toHaveLength(2);
    expect(JSON.stringify(pages[0].table.rows)).not.toContain('A summary line');
    expect(JSON.stringify(pages[1].table.rows)).toContain('A summary line');
    const ar = sectionPages(schema(sizes, true), dataFor(sizes), 'ar');
    expect(JSON.stringify(ar[1].table.rows)).toContain('سطر ملخص');
    expect(ar[0].suffix).toBe('قسم 1');
  });

  it('the prompts are counted with the last page: when they do not fit there they get a page of their own', () => {
    const sizes = [14];
    const pages = sectionPages(schema(sizes, true), dataFor(sizes), 'en');
    expect(pages.map((p) => p.table.rows.length)).toEqual([14, 1]);
    expect(pages[1].suffix).toBe('Check');
    expect(JSON.stringify(pages[1].table.rows)).toContain('A summary line');
  });

  it('many sections give a short title: the first two names and how many more', () => {
    const sizes = [2, 2, 2, 2];
    const pages = sectionPages(schema(sizes), dataFor(sizes), 'en');
    expect(pages).toHaveLength(1);
    expect(joinTitles(pages.length ? [both('A', 'أ'), both('B', 'ب'), both('C', 'ج'), both('D', 'د')] : [], 'en')).toBe('A · B +2');
    expect(joinTitles([both('A', 'أ'), both('B', 'ب')], 'ar')).toBe('أ · ب');
  });

  it('nothing to show is no page; the maximum can be changed', () => {
    expect(sectionPages(schema([3]), undefined, 'en')).toEqual([]);
    expect(sectionPages(schema([3]), {}, 'en')).toEqual([]);
    expect(sectionPages(schema([5, 5]), dataFor([5, 5]), 'en', undefined, 6)).toHaveLength(2);
  });
});
