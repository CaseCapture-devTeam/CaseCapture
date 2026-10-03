/**
 * How tall a clinical table is on a slide, and where to cut it into pages when it is too tall.
 *
 * A slide table is drawn at a fixed place (under the header, above the footer bar) and every row grows with its wrapped text, so a long
 * record (a sleep titration log, a prosthodontic diagnosis with every field, a full periodontal summary) used to run off the slide in
 * PowerPoint, the PDF and the live preview. The estimate here follows the same rules the three renderers use for a table row
 * (`pdf/render.ts` drawTable, `preview/renderSvg.tsx` renderTable, PowerPoint's own row growth):
 *   row height = max(minimum row height, wrapped lines × font size × 1.2 / 72 + 2 × cell margin)
 * Text is measured with the deterministic estimate (`approxMeasure`, a little wider than Calibri) plus a safety margin, so the page
 * count never depends on which renderer or which fonts are in use. Pure functions: no DOM, no fonts.
 */
import { wrapParagraphs } from '@/features/export/layout/wrap';
import { approxMeasure } from '@/features/export/preview/measure';
import type { Lang } from './schema';
import type { WidgetCell, WidgetPage, WidgetTable } from './tool';

const PT = 72;

/** The table area of a widget slide, in inches (the slide is 13.333 × 7.5; the footer bar starts at 6.78). */
export const TABLE_AREA = {
  top: 1.25,
  bottom: 7.5 - 0.72,
  width: 11.95,
  /** Cell margin on every side: the PDF fixes 6 pt (PowerPoint and the preview use 5), and the larger one is what the page is cut for. */
  margin: 6 / PT,
  /** The tallest a row is drawn when it has room (the minimum row height is lower when the table is long). */
  maxRow: 0.5,
  headFont: 13,
  /** Body text sizes, largest first: a table is set in the largest one that makes it fit the slide. */
  fonts: [12.5, 11.5, 10.5],
  lineHeight: 1.2,
  /** Wider than the estimate says, so a real font that is wider than Calibri still fits. */
  safety: 1.03,
  /** The line of facts under a table: its box and the gap between it and the table. */
  noteH: 0.62,
  noteGap: 0.18,
  noteFont: 12,
};

/** Rows of the picture slide's summary: up to three (finding | teeth) pairs side by side, five rows each. */
export const PICTURE_SUMMARY_ROWS = 15;

export const cellText = (cell: unknown): string => (typeof cell === 'object' && cell !== null ? String((cell as { text?: string }).text ?? '') : String(cell ?? ''));
export const cellHead = (cell: unknown): boolean => typeof cell === 'object' && cell !== null && !!(cell as { head?: boolean }).head;
/** A group heading band (a tooth, a site, a visit): every cell of the row is a heading cell. */
export const isHeadRow = (row: readonly WidgetCell[]): boolean => row.length > 0 && row.every(cellHead);

/** The column widths in inches, scaled to the table width (equal columns when the table names none). */
export function columnWidths(t: Pick<WidgetTable, 'head' | 'colW'>, total = TABLE_AREA.width): number[] {
  const w = t.colW?.length === t.head.length ? t.colW : Array(t.head.length).fill(1);
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((x) => (x * total) / sum);
}

/** Wrapped lines of a text in a column, set at `size` points. At least one. */
export function linesOf(text: string, widthIn: number, size: number, bold: boolean): number {
  const avail = (widthIn - 2 * TABLE_AREA.margin) * PT;
  if (avail <= 0) return 1;
  return wrapParagraphs(text, avail, (s) => approxMeasure(s, size, bold, false) * TABLE_AREA.safety).length;
}

/** Height of one row (without the minimum row height): its tallest cell. */
export function rowTextHeight(row: readonly WidgetCell[], widths: readonly number[], size: number, allBold = false): number {
  let lines = 1;
  row.forEach((cell, ci) => {
    lines = Math.max(lines, linesOf(cellText(cell), widths[ci] ?? widths[widths.length - 1] ?? TABLE_AREA.width, size, allBold || ci === 0 || cellHead(cell)));
  });
  return (lines * size * TABLE_AREA.lineHeight) / PT + 2 * TABLE_AREA.margin;
}

/** Room for the table of a page: the body area, less the line of facts under it when there is one. */
export function tableRoom(note?: string): number {
  return TABLE_AREA.bottom - TABLE_AREA.top - (note ? noteBlockHeight(note) : 0);
}

/** The box of the facts line and the gap above it. Grows with the text (three lines at the normal size fit the 0.62 in box). */
export function noteBlockHeight(note: string): number {
  const lines = linesOf(note, TABLE_AREA.width, TABLE_AREA.noteFont, false);
  const h = Math.max(TABLE_AREA.noteH, (lines * TABLE_AREA.noteFont * TABLE_AREA.lineHeight) / PT + 0.08);
  return h + TABLE_AREA.noteGap;
}

/** The minimum row height the slide draws for a table with this many body rows in this room (a quarter of the room is left free, so wrapped rows have somewhere to grow). */
export const minRowHeight = (bodyRows: number, room: number): number => Math.min(TABLE_AREA.maxRow, (room * 0.75) / (bodyRows + 1));

/** The height a table is drawn at in this font: the header row and every body row, each at least the minimum row height. */
export function tableHeight(t: WidgetTable, room: number, font: number, widths: readonly number[] = columnWidths(t)): number {
  const min = minRowHeight(t.rows.length, room);
  let total = Math.max(min, rowTextHeight(t.head, widths, TABLE_AREA.headFont, true));
  for (const r of t.rows) total += Math.max(min, rowTextHeight(r, widths, font));
  return total;
}

/** The font a table is set in: the largest of the body sizes that makes it fit the room (the smallest when none does). */
export function tableFont(t: WidgetTable, room: number): number {
  return TABLE_AREA.fonts.find((f) => tableHeight(t, room, f) <= room + 1e-6) ?? TABLE_AREA.fonts[TABLE_AREA.fonts.length - 1];
}

/**
 * A table that does not fit the slide as laid out may fit with its columns shared differently (a long text in a narrow column wraps
 * onto many lines). Shifts width from one column to another, step by step, for as long as that makes the table shorter; the table is
 * returned unchanged when it already fits or nothing helps.
 */
export function balanceColumns(t: WidgetTable, note?: string): WidgetTable {
  const room = tableRoom(note);
  const smallest = TABLE_AREA.fonts[TABLE_AREA.fonts.length - 1];
  const base = columnWidths(t);
  const cost = (w: number[]) => tableHeight(t, room, smallest, w);
  let best = base.slice();
  let bestCost = cost(best);
  const startCost = bestCost;
  if (base.length < 2 || bestCost <= room) return t;
  const floor = 1.4;
  for (let iter = 0; iter < 16 && bestCost > room; iter++) {
    let next: number[] | undefined;
    let nextCost = bestCost;
    for (let i = 0; i < best.length; i++) {
      for (let j = 0; j < best.length; j++) {
        if (i === j) continue;
        for (const d of [0.3, 0.8]) {
          if (best[i] - d < floor) continue;
          const w = best.slice();
          w[i] -= d;
          w[j] += d;
          const c = cost(w);
          if (c < nextCost - 1e-6) {
            next = w;
            nextCost = c;
          }
        }
      }
    }
    if (!next) break;
    best = next;
    bestCost = nextCost;
  }
  return bestCost < startCost - 0.02 ? { ...t, colW: best } : t;
}

/* ------------------------------------------------------------------ cutting a table into pages */

/** The "(2 of 3)" a continuation page carries in its title. */
export const partWord = (i: number, n: number, lang: Lang): string => (lang === 'ar' ? `(${i} من ${n})` : `(${i} of ${n})`);

interface Chunk {
  rows: WidgetCell[][];
  note?: string;
}

/**
 * Cut a table into the fewest chunks that each fit the body area: rows are kept in order, a group heading never ends a chunk (it
 * stays with its rows) and a chunk that starts in the middle of a group repeats that group's heading, so a continuation page says
 * whose rows it shows. The line of facts goes under the last chunk, which leaves room for it.
 */
export function cutTable(t: WidgetTable, note?: string, room: (note?: string) => number = tableRoom): Chunk[] {
  const widths = columnWidths(t);
  const headH = rowTextHeight(t.head, widths, TABLE_AREA.headFont, true);
  const heights = new Map<WidgetCell[], number[]>();
  const hOf = (r: WidgetCell[], fi: number) => {
    let h = heights.get(r);
    if (!h) heights.set(r, (h = TABLE_AREA.fonts.map((f) => rowTextHeight(r, widths, f))));
    return h[fi];
  };
  /** Do these rows fit the room in some body size? */
  const fits = (rows: WidgetCell[][], avail: number): boolean => {
    const min = minRowHeight(rows.length, avail);
    return TABLE_AREA.fonts.some((_, fi) => {
      let total = Math.max(min, headH);
      for (const r of rows) total += Math.max(min, hOf(r, fi));
      return total <= avail + 1e-6;
    });
  };

  /** The greedy cut with the room scaled by f (a smaller f cuts earlier, which evens the pages out). */
  const run = (f: number): Chunk[] => {
    const out: Chunk[] = [];
    let rest = t.rows.slice();
    let carried: WidgetCell[] | undefined;
    for (let guard = 0; rest.length && guard < 1000; guard++) {
      if (carried && !isHeadRow(rest[0])) rest.unshift(carried.map((c) => (typeof c === 'object' ? { ...c } : c)));
      const R = rest.length;
      if (fits(rest, room(note) * f)) {
        out.push({ rows: rest, note });
        break;
      }
      const full = room() * f;
      let k = 1;
      for (let j = 1; j <= R; j++) if (fits(rest.slice(0, j), full)) k = j;
      // everything fits without the facts line but not with it: the last row (with the line) goes to the next page
      if (k === R && R > 1) k = R - 1;
      // a group heading is never the last row of a page; a page holds at least one row besides a heading
      if (isHeadRow(rest[k - 1]) && k > 1) k -= 1;
      if (isHeadRow(rest[0]) && k < 2 && R > 1) k = 2;
      const chunk = rest.slice(0, k);
      out.push({ rows: chunk });
      carried = [...chunk].reverse().find((r) => isHeadRow(r));
      rest = rest.slice(k);
    }
    return out.length ? out : [{ rows: t.rows, note }];
  };
  const first = run(1);
  if (first.length < 2) return first;
  // the same number of pages, as even as the rows allow (no page with a couple of leftover rows)
  let lo = 0.3;
  let hi = 1;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    if (run(mid).length <= first.length) hi = mid;
    else lo = mid;
  }
  return run(hi);
}

/**
 * The pages a page becomes when its table is too tall for the slide (one page when it fits). A picture page keeps its picture on the
 * first part only and holds at most the rows its summary can show; its other parts are plain tables.
 */
export function splitPage(p: WidgetPage, lang: Lang, hasPicture: boolean): WidgetPage[] {
  let chunks: Chunk[];
  if (hasPicture) {
    chunks = [];
    for (let i = 0; i < p.table.rows.length; i += PICTURE_SUMMARY_ROWS) chunks.push({ rows: p.table.rows.slice(i, i + PICTURE_SUMMARY_ROWS) });
    if (chunks.length > 1) {
      // the rest of a picture page is a plain table: cut it by height like any other
      const first = chunks[0];
      const tail = cutTable({ ...p.table, rows: p.table.rows.slice(first.rows.length) }, p.note);
      chunks = [first, ...tail];
    }
  } else {
    p = { ...p, table: balanceColumns(p.table, p.note) };
    chunks = cutTable(p.table, p.note);
  }
  if (chunks.length <= 1) return [p];
  return chunks.map((c, i) => {
    const part = partWord(i + 1, chunks.length, lang);
    return {
      ...p,
      suffix: p.suffix ? `${p.suffix} ${part}` : part,
      table: { ...p.table, rows: c.rows },
      note: i === chunks.length - 1 ? p.note : undefined,
      images: i === 0 ? p.images : undefined,
      needsImage: i === 0 ? p.needsImage : undefined,
    };
  });
}
