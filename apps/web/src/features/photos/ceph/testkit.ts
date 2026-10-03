/** Builders of synthetic word boxes for the table tests (a report page as the reader would hand it over). Never imported by app code. */
import type { Word } from '@/features/reader/types';

export const TEXT_H = 20;
export const ROW_STEP = 40;
const CHAR_W = 11;

export const w = (text: string, x: number, y: number, conf = 92, width = text.length * CHAR_W): Word => ({ text, conf, x0: x, y0: y, x1: x + width, y1: y + TEXT_H });

/** The words of a phrase starting at x, one box per word. */
export function phrase(text: string, x: number, y: number, conf = 92): Word[] {
  const out: Word[] = [];
  let cx = x;
  for (const part of text.split(' ')) {
    out.push(w(part, cx, y, conf));
    cx += part.length * CHAR_W + 12;
  }
  return out;
}

export interface TableSpec {
  /** Header cells: [text, x]. */
  header?: [string, number][];
  /** Data rows: a label and the cells in column order (null = nothing printed / read). Group heading rows have `group`. */
  rows: ({ label: string; cells: (string | null)[]; confs?: number[] } | { group: string })[];
  /** Left edge of each numeric column. */
  colX: number[];
  labelX?: number;
  top?: number;
}

/** Words of a table laid out on a grid: header row, then one row per entry. */
export function tableWords(spec: TableSpec): Word[] {
  const words: Word[] = [];
  let y = spec.top ?? 100;
  const labelX = spec.labelX ?? 40;
  if (spec.header) {
    for (const [text, x] of spec.header) words.push(...phrase(text, x, y));
    y += ROW_STEP;
  }
  for (const row of spec.rows) {
    if ('group' in row) {
      words.push(...phrase(row.group, labelX, y));
    } else {
      words.push(...phrase(row.label, labelX, y));
      row.cells.forEach((c, i) => {
        if (c !== null) words.push(w(c, spec.colX[i], y, row.confs?.[i] ?? 92));
      });
    }
    y += ROW_STEP;
  }
  return words;
}
