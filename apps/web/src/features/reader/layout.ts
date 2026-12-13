/**
 * Page layout from word boxes: rows, columns, split numbers, skew, text size. Pure functions (no browser, no engine), so they are
 * tested on synthetic boxes and used the same way for text read from a picture and text taken from a PDF.
 *
 * Coordinates: origin top-left, y grows downward. A positive skew means the text runs DOWNHILL from left to right (the page is
 * turned clockwise); to straighten it, rotate the picture by minus that angle.
 */
import type { Word } from './types';

export interface Row {
  /** Words of the row, left to right. */
  words: Word[];
  /** The row's baseline-ish centre line: y = intercept + slope * x (slope in pixels per pixel). */
  slope: number;
  intercept: number;
  /** Centre of the row's box (for sorting and drawing). */
  cx: number;
  cy: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Median word height in the row. */
  h: number;
}

const cxOf = (w: Word) => (w.x0 + w.x1) / 2;
const cyOf = (w: Word) => (w.y0 + w.y1) / 2;
const hOf = (w: Word) => Math.max(0, w.y1 - w.y0);

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median text height (the box height of a typical word; words with no letter or digit, such as rules and bullets, are ignored). */
export function xHeight(words: Word[]): number {
  const hs = words.filter((w) => /[\p{L}\p{N}]/u.test(w.text) && hOf(w) > 0).map(hOf);
  return median(hs.length ? hs : words.map(hOf).filter((h) => h > 0));
}

/** Slope (pixels per pixel) of the right-hand neighbours of every word: a quick, robust estimate of how far the lines are tilted. */
function neighbourSlope(words: Word[], h: number): number {
  if (words.length < 3 || h <= 0) return 0;
  const sorted = [...words].filter((w) => /[\p{L}\p{N}]/u.test(w.text)).sort((a, b) => a.x0 - b.x0);
  const slopes: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    let best: Word | null = null;
    let bestDx = Infinity;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      const gap = b.x0 - a.x1;
      if (gap > 12 * h) break;
      if (gap < 0) continue;
      const dx = cxOf(b) - cxOf(a);
      if (dx < 3 * h) continue; // too close together to give a stable angle
      if (Math.abs(cyOf(b) - cyOf(a)) > Math.max(0.8 * h, 0.12 * dx)) continue; // a different row
      if (dx < bestDx) {
        best = b;
        bestDx = dx;
      }
    }
    if (best) slopes.push((cyOf(best) - cyOf(a)) / bestDx);
  }
  return slopes.length >= 3 ? median(slopes) : 0;
}

/** Least-squares line y = intercept + slope * x through the centres of the words (weighted by width). */
function fitLine(words: Word[]): { slope: number; intercept: number } {
  let sw = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const w of words) {
    const wt = Math.max(1, w.x1 - w.x0);
    const x = cxOf(w);
    const y = cyOf(w);
    sw += wt;
    sx += wt * x;
    sy += wt * y;
    sxx += wt * x * x;
    sxy += wt * x * y;
  }
  const den = sw * sxx - sx * sx;
  const span = Math.max(...words.map((w) => w.x1)) - Math.min(...words.map((w) => w.x0));
  // Short rows (few words or little width) do not carry a trustworthy angle: keep them level.
  if (words.length < 3 || span < 1 || Math.abs(den) < 1e-9) return { slope: 0, intercept: sy / sw };
  const slope = (sw * sxy - sx * sy) / den;
  return { slope, intercept: (sy - slope * sx) / sw };
}

function groupRows(words: Word[], slope: number, h: number): Word[][] {
  // straighten the centres with the page slope, then cut into rows wherever the (straightened) height jumps
  const flat = (w: Word) => cyOf(w) - slope * cxOf(w);
  const sorted = [...words].sort((a, b) => flat(a) - flat(b));
  const rows: { words: Word[]; mean: number; hs: number }[] = [];
  for (const w of sorted) {
    const row = rows[rows.length - 1];
    const wh = hOf(w) || h;
    if (row) {
      const rowH = row.hs / row.words.length;
      if (Math.abs(flat(w) - row.mean) <= 0.5 * Math.max(rowH, wh, h * 0.6)) {
        row.words.push(w);
        row.mean += (flat(w) - row.mean) / row.words.length;
        row.hs += wh;
        continue;
      }
    }
    rows.push({ words: [w], mean: flat(w), hs: wh });
  }
  return rows.map((r) => r.words);
}

function makeRow(words: Word[]): Row {
  const ws = [...words].sort((a, b) => a.x0 - b.x0);
  const { slope, intercept } = fitLine(ws);
  const x0 = Math.min(...ws.map((w) => w.x0));
  const x1 = Math.max(...ws.map((w) => w.x1));
  const y0 = Math.min(...ws.map((w) => w.y0));
  const y1 = Math.max(...ws.map((w) => w.y1));
  const cx = (x0 + x1) / 2;
  return { words: ws, slope, intercept, cx, cy: intercept + slope * cx, x0, y0, x1, y1, h: median(ws.map(hOf)) };
}

/**
 * Group words into text rows, top to bottom, words left to right. Tolerates a tilted page: the page's tilt is estimated first
 * from neighbouring words, the rows are cut on the straightened heights, and each row then gets a line of its own (so a row can
 * run uphill or downhill and rows never need a fixed y band).
 */
export function rowsOf(words: Word[]): Row[] {
  const usable = words.filter((w) => w.text.trim() && isFinite(w.x0 + w.y0 + w.x1 + w.y1));
  if (!usable.length) return [];
  const h = xHeight(usable) || 1;
  let slope = neighbourSlope(usable, h);
  let groups = groupRows(usable, slope, h);
  // one refinement: the median slope of the rows we found is a better page tilt than the neighbour guess
  const long = groups.map(makeRow).filter((r) => r.words.length >= 3 && r.x1 - r.x0 >= 8 * h);
  if (long.length >= 2) {
    const refined = median(long.map((r) => r.slope));
    if (Math.abs(refined - slope) > 0.002) {
      slope = refined;
      groups = groupRows(usable, slope, h);
    }
  }
  return groups.map(makeRow).sort((a, b) => a.cy - b.cy);
}

/** How far the text lines are tilted, in degrees (positive: downhill to the right). 0 when there is too little text to tell. */
export function estimateSkew(words: Word[]): number {
  const usable = words.filter((w) => /[\p{L}\p{N}]/u.test(w.text));
  const rows = rowsOf(usable).filter((r) => r.words.length >= 3 && r.x1 - r.x0 >= 8 * (r.h || 1));
  if (rows.length < 2) return 0;
  // weight each row by how long it is: a long row shows the angle much more clearly than a short one
  const weighted = rows.flatMap((r) => {
    const n = Math.max(1, Math.round((r.x1 - r.x0) / (4 * (r.h || 1))));
    return Array.from({ length: Math.min(n, 60) }, () => r.slope);
  });
  return (Math.atan(median(weighted)) * 180) / Math.PI;
}

// ---- numbers ------------------------------------------------------------------------------------------------------------

const MINUS = /^[-−–—]$/;
const SIGN = /^[+\-−–]/;
/** A number as the reports print it: optional sign, digits, optional decimal part, optional unit mark. */
const NUMBER = /^[+\-−–]?\d+(?:[.,]\d+)?[°º˚%]?$/;
const PARTIAL_NUMBER = /^[+\-−–]?\d+(?:[.,]\d+)?$/;

export const isNumeric = (text: string): boolean => NUMBER.test(text.trim());

/**
 * Join a number the reader cut in pieces: "84" ".5" -> "84.5", "84." "5", "-" "3.2", and digits split by a hairline gap. Only
 * neighbours in the same row, with a gap smaller than about a third of a character height, are joined. Returns all words in
 * reading order (row by row).
 */
export function mergeSplitTokens(words: Word[]): Word[] {
  const out: Word[] = [];
  for (const row of rowsOf(words)) {
    const h = row.h || 1;
    const ws = row.words;
    let i = 0;
    while (i < ws.length) {
      let cur = ws[i++];
      for (;;) {
        const next = ws[i];
        if (!next) break;
        const gap = next.x0 - cur.x1;
        const a = cur.text.trim();
        const b = next.text.trim();
        const closeGap = gap < 0.35 * h;
        const hairline = gap < 0.18 * h;
        const joinable =
          closeGap &&
          ((PARTIAL_NUMBER.test(a) && /^[.,]\d+$/.test(b)) || // 84 + .5
            (/^[+\-−–]?\d+[.,]$/.test(a) && /^\d+$/.test(b)) || // 84. + 5
            (MINUS.test(a) && PARTIAL_NUMBER.test(b) && !SIGN.test(b)) || // - + 3.2
            (hairline && /^[+\-−–]?\d+$/.test(a) && /^\d+(?:[.,]\d+)?$/.test(b))); // 8 + 4.5
        if (!joinable) break;
        cur = {
          text: a + b,
          conf: Math.min(cur.conf, next.conf),
          x0: Math.min(cur.x0, next.x0),
          y0: Math.min(cur.y0, next.y0),
          x1: Math.max(cur.x1, next.x1),
          y1: Math.max(cur.y1, next.y1),
        };
        i++;
      }
      out.push(cur);
    }
  }
  return out;
}

export interface Column {
  /** Left to right, from 0. */
  index: number;
  x0: number;
  x1: number;
  cx: number;
  /** The numbers of the column, with the row (index into the rows passed in) each sits in. */
  cells: { row: number; word: Word }[];
}

/**
 * Find the columns of numbers in a table: numeric words whose horizontal spans overlap form one column (so left-aligned, right-
 * aligned and centred numbers all work). Clusters with fewer than `minCells` numbers are not columns and are dropped.
 */
export function columnsOf(rows: Row[], minCells = 2): Column[] {
  const items: { row: number; word: Word }[] = [];
  rows.forEach((r, row) => {
    for (const word of r.words) if (isNumeric(word.text)) items.push({ row, word });
  });
  if (!items.length) return [];
  const h = median(rows.map((r) => r.h).filter((v) => v > 0)) || 1;
  const tol = 0.3 * h;
  // single-link clustering on overlapping horizontal spans
  items.sort((a, b) => a.word.x0 - b.word.x0);
  const clusters: { x0: number; x1: number; cells: { row: number; word: Word }[] }[] = [];
  for (const it of items) {
    const hit = clusters.filter((c) => it.word.x0 <= c.x1 + tol && it.word.x1 >= c.x0 - tol);
    if (!hit.length) {
      clusters.push({ x0: it.word.x0, x1: it.word.x1, cells: [it] });
      continue;
    }
    const first = hit[0];
    first.cells.push(it);
    first.x0 = Math.min(first.x0, it.word.x0);
    first.x1 = Math.max(first.x1, it.word.x1);
    for (const extra of hit.slice(1)) {
      first.cells.push(...extra.cells);
      first.x0 = Math.min(first.x0, extra.x0);
      first.x1 = Math.max(first.x1, extra.x1);
      clusters.splice(clusters.indexOf(extra), 1);
    }
  }
  return clusters
    .filter((c) => c.cells.length >= minCells)
    .sort((a, b) => a.x0 + a.x1 - (b.x0 + b.x1))
    .map((c, index) => ({
      index,
      x0: c.x0,
      x1: c.x1,
      cx: (c.x0 + c.x1) / 2,
      cells: c.cells.sort((a, b) => a.row - b.row),
    }));
}

/** The numbers of one row, placed in the table's columns (null where the row has no number in a column: a missing value). */
export function rowCells(rowIndex: number, columns: Column[]): (Word | null)[] {
  return columns.map((c) => c.cells.find((cell) => cell.row === rowIndex)?.word ?? null);
}
