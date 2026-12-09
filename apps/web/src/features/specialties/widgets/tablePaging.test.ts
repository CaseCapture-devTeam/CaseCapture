import { describe, expect, it } from 'vitest';
import { TABLE_AREA, cutTable, isHeadRow, partWord, splitPage, tableFont, tableHeight, tableRoom } from './tablePaging';
import type { WidgetCell, WidgetPage, WidgetTable } from './tool';

const head = ['Measure', 'Value', 'Result'];
const row = (n: number, text = 'Short'): WidgetCell[] => [`Row ${n}`, text, ''];
const band = (text: string): WidgetCell[] => [{ text, head: true }, { text: '', head: true }, { text: '', head: true }];
const table = (rows: WidgetCell[][]): WidgetTable => ({ head, rows, colW: [4.2, 3.4, 4.35] });
const LONG = 'A long sentence that needs several lines inside a narrow column of a clinical table, so the row grows and takes more of the slide';

describe('what fits a slide', () => {
  it('a short table is one page and keeps its table as it is', () => {
    const page: WidgetPage = { table: table([row(1), row(2), row(3)]) };
    expect(splitPage(page, 'en', false)).toEqual([page]);
  });

  it('a table that fits at a smaller size is set smaller, not cut', () => {
    const t = table(Array.from({ length: 14 }, (_, i) => row(i, i % 2 ? LONG.slice(0, 50) : 'Short')));
    expect(tableHeight(t, tableRoom(), TABLE_AREA.fonts[0])).toBeGreaterThan(tableRoom());
    expect(TABLE_AREA.fonts).toContain(tableFont(t, tableRoom()));
  });

  it('many wrapped rows are cut into pages that each fit, in order, with nothing lost', () => {
    const rows = Array.from({ length: 24 }, (_, i) => row(i + 1, LONG));
    const pages = splitPage({ suffix: 'Part', table: table(rows) }, 'en', false);
    expect(pages.length).toBeGreaterThan(2);
    expect(pages.flatMap((p) => p.table.rows)).toEqual(rows);
    pages.forEach((p, i) => {
      expect(p.suffix).toBe(`Part ${partWord(i + 1, pages.length, 'en')}`);
      expect(tableHeight(p.table, tableRoom(p.note), TABLE_AREA.fonts[TABLE_AREA.fonts.length - 1], undefined)).toBeLessThanOrEqual(tableRoom(p.note) + 1e-6);
    });
  });

  it('the pages are even: no page with a couple of leftover rows', () => {
    const rows = Array.from({ length: 18 }, (_, i) => row(i + 1, LONG.slice(0, 60)));
    const pages = splitPage({ table: table(rows) }, 'en', false);
    if (pages.length > 1) {
      const counts = pages.map((p) => p.table.rows.length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(Math.ceil(rows.length / pages.length));
    }
  });

  it('a group heading stays with its rows, and a group cut in two repeats its heading', () => {
    const rows: WidgetCell[][] = [];
    for (let g = 1; g <= 2; g++) {
      rows.push(band(`Visit ${g}`));
      for (let i = 0; i < 9; i++) rows.push(row(i, LONG));
    }
    const chunks = cutTable(table(rows));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(isHeadRow(c.rows[c.rows.length - 1]), 'a heading ends a page').toBe(false);
      expect(isHeadRow(c.rows[0]), 'a page starts with a heading').toBe(true);
    }
    // only the real rows, once each, in order
    expect(chunks.flatMap((c) => c.rows).filter((r) => !isHeadRow(r))).toEqual(rows.filter((r) => !isHeadRow(r)));
  });

  it('the line of facts goes under the last page and the room for it is kept', () => {
    const rows = Array.from({ length: 14 }, (_, i) => row(i + 1, 'Short'));
    const note = 'Pulpal: Pulp necrosis  ·  Rubber dam: Used';
    const pages = splitPage({ table: table(rows), note }, 'en', false);
    expect(pages[pages.length - 1].note).toBe(note);
    for (const p of pages.slice(0, -1)) expect(p.note).toBeUndefined();
    const last = pages[pages.length - 1];
    expect(tableHeight(last.table, tableRoom(note), TABLE_AREA.fonts[TABLE_AREA.fonts.length - 1])).toBeLessThanOrEqual(tableRoom(note) + 1e-6);
  });

  it('a picture page keeps its picture on the first part and holds the rows its summary can show', () => {
    const rows = Array.from({ length: 20 }, (_, i) => [`Finding ${i}`, '11, 12'] as WidgetCell[]);
    const pages = splitPage({ images: ['teeth'], needsImage: true, table: { head: ['Finding', 'Teeth'], rows } }, 'ar', true);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0].table.rows).toHaveLength(15);
    expect(pages[0].images).toEqual(['teeth']);
    expect(pages[1].images).toBeUndefined();
    expect(pages[0].suffix).toBe('(1 من ' + pages.length + ')');
    expect(pages.flatMap((p) => p.table.rows)).toEqual(rows);
  });
});
