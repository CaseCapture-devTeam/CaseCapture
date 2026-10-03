/**
 * The positional model of a report table: rows, numeric columns, header words bound to columns by POSITION, and for every row
 * its label and the cell in each column. A cell the reader did not find is an EMPTY cell: it never shifts a later number into
 * the wrong column (that was the old parser's worst fault: with a header "Norm Value Diff" and one unread cell, the norm was
 * returned as the patient's value). The header holds until a new header appears. Pure: words with boxes in, a table out.
 */
import { rowsOf, xHeight, type Row } from '@/features/reader/layout';
import type { Word } from '@/features/reader/types';
import { classifyColumns, type ColumnEvidence } from './columns';
import { matchLabel, type LabelMatch } from './labels';
import { itemsOfRow, type Cell, type RowItem } from './numbers';
import { detectProfile, type ReportProfile } from './profiles';
import { roleOfHeader, type Role } from './roles';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TableColumn {
  index: number;
  x0: number;
  x1: number;
  cx: number;
  /** Number of cells in the column. */
  size: number;
  /** Most of the column's numbers carry a decimal point. */
  decimal: boolean;
  /** Positive numbers in this column are printed with a plus sign (so a number with no sign here lost its minus). */
  signed: boolean;
  role: Role | null;
  roleFrom: 'header' | 'classifier' | null;
  /** The header text that named it. */
  header?: string;
}

export interface TableRow {
  index: number;
  row: Row;
  items: RowItem[];
  /** Text of the words left of the first numeric column. */
  label: string;
  match: LabelMatch | null;
  /** The cell in each column; null = empty (the reader found nothing, or the report left it blank). */
  cells: (Cell | null)[];
  /** A word with digits sits in this column but did not read as a number (the cell is unreadable, not empty). */
  unreadable: (Word | null)[];
  isHeader: boolean;
  /** Roles governing this row: the latest header above it, else the classified roles. */
  roles: (Role | null)[];
  /** The roles of this row come from a guess (classifier margin too small). */
  rolesGuessed: boolean;
}

export interface Table {
  rows: TableRow[];
  columns: TableColumn[];
  profile: ReportProfile | null;
  /** Typical text height (px). */
  h: number;
  /** Box around the data rows and their header (page pixels), or null when there is no table. */
  box: Box | null;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const cellCx = (c: Cell) => (c.x0 + c.x1) / 2;

interface RawCol {
  x0: number;
  x1: number;
  cells: Cell[];
}

/** Single-link clustering of cell spans that overlap horizontally. */
function clusterCells(all: Cell[], tol: number): RawCol[] {
  const sorted = [...all].sort((a, b) => a.x0 - b.x0);
  const clusters: RawCol[] = [];
  for (const c of sorted) {
    const hit = clusters.filter((k) => c.x0 <= k.x1 + tol && c.x1 >= k.x0 - tol);
    if (!hit.length) {
      clusters.push({ x0: c.x0, x1: c.x1, cells: [c] });
      continue;
    }
    const first = hit[0];
    first.cells.push(c);
    first.x0 = Math.min(first.x0, c.x0);
    first.x1 = Math.max(first.x1, c.x1);
    for (const extra of hit.slice(1)) {
      first.cells.push(...extra.cells);
      first.x0 = Math.min(first.x0, extra.x0);
      first.x1 = Math.max(first.x1, extra.x1);
      clusters.splice(clusters.indexOf(extra), 1);
    }
  }
  return clusters;
}

const wordsOfItem = (it: RowItem): Word[] => (it.kind === 'word' ? [it.word] : it.cell.words);
const itemText = (it: RowItem): string => (it.kind === 'word' ? it.word.text : it.cell.words.map((w) => w.text).join(' '));

/** Phrases of a row: neighbouring words closer than 1.5 text heights. */
function phrasesOf(items: RowItem[], h: number): { text: string; x0: number; x1: number }[] {
  const ws = items.flatMap(wordsOfItem).sort((a, b) => a.x0 - b.x0);
  const out: { text: string; x0: number; x1: number }[] = [];
  for (const w of ws) {
    const last = out[out.length - 1];
    if (last && w.x0 - last.x1 < 1.5 * h) {
      last.text += ' ' + w.text;
      last.x1 = Math.max(last.x1, w.x1);
    } else out.push({ text: w.text, x0: w.x0, x1: w.x1 });
  }
  return out;
}

export interface BuildOptions {
  /** Force a profile (otherwise it is detected from the text). */
  profile?: ReportProfile | null;
}

export function buildTable(words: Word[], options: BuildOptions = {}): Table {
  const usable = words.filter((w) => w.text.trim());
  const h0 = xHeight(usable) || 12;
  const rows = rowsOf(usable);
  const itemRows = rows.map((r) => itemsOfRow(r.words, r.h || h0));
  const pageText = rows.map((r) => r.words.map((w) => w.text).join(' ')).join('\n');
  const profile = options.profile === undefined ? detectProfile(pageText) : options.profile;

  // ---- numeric columns --------------------------------------------------------------------------------------------------
  const allCells = itemRows.flatMap((items) => items.flatMap((it) => (it.kind === 'cell' ? [it.cell] : [])));
  const raw = clusterCells(allCells, 0.3 * h0);
  const biggest = Math.max(0, ...raw.map((c) => c.cells.length));
  const minCells = Math.max(3, Math.ceil(0.25 * biggest));
  const kept = raw.filter((c) => c.cells.length >= minCells).sort((a, b) => a.x0 + a.x1 - (b.x0 + b.x1));
  const columns: TableColumn[] = kept.map((c, index) => ({
    index,
    x0: c.x0,
    x1: c.x1,
    cx: (c.x0 + c.x1) / 2,
    size: c.cells.length,
    decimal: c.cells.filter((x) => x.num.hasDecimal).length >= 0.6 * c.cells.length,
    signed: c.cells.filter((x) => x.num.sign === '+').length >= 3 && c.cells.filter((x) => x.num.sign !== '').length >= 0.5 * c.cells.length,
    role: null,
    roleFrom: null,
  }));
  if (!columns.length) return { rows: rows.map((row, index) => emptyRow(row, index, itemRows[index])), columns, profile, h: h0, box: null };

  const tol = 0.8 * h0;
  const colOf = (x: number): number => {
    let best = -1;
    let bestD = Infinity;
    for (const c of columns) {
      if (x >= c.x0 - tol && x <= c.x1 + tol) {
        const d = Math.abs(x - c.cx);
        if (d < bestD) {
          best = c.index;
          bestD = d;
        }
      }
    }
    return best;
  };
  const labelRight = columns[0].x0 - 0.4 * h0;

  // ---- rows: label, cells by column, header words -------------------------------------------------------------------------
  const out: TableRow[] = rows.map((row, index) => {
    const items = itemRows[index];
    const labelItems: RowItem[] = [];
    const cells: (Cell | null)[] = columns.map(() => null);
    const unreadable: (Word | null)[] = columns.map(() => null);
    for (const it of items) {
      const left = it.kind === 'cell' ? it.cell.x0 : it.word.x0;
      const right = it.kind === 'cell' ? it.cell.x1 : it.word.x1;
      const cx = (left + right) / 2;
      if (cx < labelRight && left < labelRight) {
        labelItems.push(it);
        continue;
      }
      const ci = colOf(cx);
      if (it.kind === 'cell') {
        if (ci < 0) continue;
        const cur = cells[ci];
        if (!cur || Math.abs(cellCx(it.cell) - columns[ci].cx) < Math.abs(cellCx(cur) - columns[ci].cx)) cells[ci] = it.cell;
      } else if (ci >= 0 && /\d/.test(it.word.text) && /^[\dOolI|.,+\-−–SBZG°%mm]+$/.test(it.word.text.trim())) {
        unreadable[ci] = it.word; // digits that did not parse as one number ("82.03.5", "8 4,5 3")
      }
    }
    const label = labelItems.map(itemText).join(' ').replace(/\s+/g, ' ').trim();
    const match = label ? matchLabel(label) : null;
    return { index, row, items, label, match, cells, unreadable, isHeader: false, roles: columns.map(() => null), rolesGuessed: false };
  });

  // ---- header rows: words that name roles, bound to the column they sit over -------------------------------------------------
  const extra = (profile?.headerWords ?? {}) as Partial<Record<Role, string[]>>;
  let current: { roles: (Role | null)[]; header: (string | undefined)[] } | null = null;
  for (const tr of out) {
    if (tr.match) {
      if (current) tr.roles = current.roles.slice();
      continue;
    }
    const phrases = phrasesOf(tr.items, tr.row.h || h0)
      .map((p) => ({ ...p, role: roleOfHeader(p.text, extra) }))
      .filter((p) => p.role);
    const distinct = new Set(phrases.map((p) => p.role));
    const dataCells = tr.cells.filter(Boolean).length;
    // a header names at least two roles (or one, with no numbers on the row); the stray numbers of a ruler ("-2 ... +2") do not matter
    const isHeader = (distinct.size >= 2 || (distinct.size === 1 && dataCells === 0 && tr.index < out.length - 1)) && dataCells <= 3;
    if (!isHeader) {
      if (current) tr.roles = current.roles.slice();
      continue;
    }
    tr.isHeader = true;
    const roles: (Role | null)[] = columns.map(() => null);
    const header: (string | undefined)[] = columns.map(() => undefined);
    const pairs: { p: (typeof phrases)[number]; c: TableColumn; d: number }[] = [];
    for (const p of phrases) {
      const pcx = (p.x0 + p.x1) / 2;
      for (const c of columns) {
        const overlap = p.x0 <= c.x1 + 1.6 * h0 && p.x1 >= c.x0 - 1.6 * h0;
        const d = Math.abs(pcx - c.cx);
        if (overlap || d <= 3 * h0) pairs.push({ p, c, d });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const usedP = new Set<unknown>();
    for (const { p, c } of pairs) {
      if (usedP.has(p) || roles[c.index]) continue;
      roles[c.index] = p.role;
      header[c.index] = p.text;
      usedP.add(p);
    }
    current = { roles, header };
    tr.roles = roles.slice();
  }
  // roles named by a header: kept on the columns for reporting
  columns.forEach((c) => {
    const named = out.find((r) => r.isHeader && r.roles[c.index]);
    if (named) {
      c.role = named.roles[c.index];
      c.roleFrom = 'header';
    }
  });

  // ---- columns the header did not name: classified from the numbers --------------------------------------------------------
  const dataRows = out.filter((r) => r.match && r.cells.some(Boolean));
  const lacking = columns.filter((c) => !c.role);
  let guessed = false;
  if (lacking.length && dataRows.length) {
    const evidence: ColumnEvidence[] = columns.map((c) => ({
      index: c.index,
      samples: dataRows.map((r) => {
        const cell = r.cells[c.index];
        if (!cell || !r.match) return null;
        return { key: r.match.key, value: cell.num.value, plus: cell.num.sign === '+', meanSd: !!cell.sd, range: !!cell.range };
      }),
    }));
    const fixed = columns.map((c) => (c.roleFrom === 'header' ? c.role : null));
    const cls = classifyColumns(evidence, fixed, profile);
    guessed = cls.guess;
    columns.forEach((c) => {
      if (!c.role) {
        c.role = cls.roles[c.index];
        c.roleFrom = 'classifier';
      }
    });
  }
  // rows with no header above them (or a header that left a column unnamed) use the classified role of the column
  for (const tr of out) {
    tr.roles = columns.map((c) => tr.roles[c.index] ?? c.role);
    tr.rolesGuessed = guessed && columns.some((c) => c.roleFrom === 'classifier' && !out.some((r) => r.isHeader && r.roles[c.index]));
  }

  // ---- bounding box of the table -----------------------------------------------------------------------------------------
  const inTable = out.filter((r) => r.isHeader || (r.match && r.cells.some(Boolean)));
  const box: Box | null = inTable.length
    ? {
        x0: Math.min(...inTable.map((r) => r.row.x0)),
        y0: Math.min(...inTable.map((r) => r.row.y0)),
        x1: Math.max(...inTable.map((r) => r.row.x1)),
        y1: Math.max(...inTable.map((r) => r.row.y1)),
      }
    : null;

  // columns: decimal flag is by column; header text for the report
  columns.forEach((c) => {
    const named = out.find((r) => r.isHeader && r.roles[c.index]);
    void named;
  });
  void median;
  return { rows: out, columns, profile, h: h0, box };
}

function emptyRow(row: Row, index: number, items: RowItem[]): TableRow {
  return { index, row, items, label: '', match: null, cells: [], unreadable: [], isHeader: false, roles: [], rolesGuessed: false };
}
