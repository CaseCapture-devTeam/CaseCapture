/**
 * Numbers of a report cell, as the text reader hands them over: the tokeniser that repairs what the reader tends to get wrong.
 * Pure functions on strings and word boxes (no DOM, no engine). What it fixes:
 *  - a minus detached from its number ("Wits - 2.5"), told apart from a range ("0.0 - 3.1") by the gaps around it;
 *  - the degree sign read as the letter "o" ("82o": the value is 82, or 820 when the sign was really a zero: callers choose by the sane range);
 *  - split decimals ("84" ".5", "84 .5", "84." "5", "8" "4.5");
 *  - letters read instead of digits (O.5, l5, S4.3) - only ever applied inside numeric columns, by the caller;
 *  - the unit written next to the number (84.5 ° / 3.2mm / 57%) or in a word of its own.
 * A lost decimal point ("845" for 84.5) cannot be seen in a single cell; `numberCandidates` offers the repair and the table model
 * decides with the sane range, the arithmetic of the row and the second reading.
 */
import type { Word } from '@/features/reader/types';

export type Unit = '°' | 'mm' | '%';

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** Unify the characters of a number: Arabic digits, decimal comma and Arabic decimal mark, unicode minus signs, degree look-alikes. */
export function cleanNumberText(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/[−–—‒‐‑]/g, '-')
    .replace(/[º˚]/g, '°')
    .replace(/[\u00a0\u2007\u202f]/g, ' ');
}

const LETTER_DIGIT: Record<string, string> = { O: '0', o: '0', Q: '0', l: '1', I: '1', i: '1', '|': '1', S: '5', s: '5', B: '8', Z: '2', z: '2', G: '6', g: '9' };
const DIGITISH = '0-9OoQlIi|SsBZzGg';

export interface ParsedNumber {
  raw: string;
  sign: '-' | '+' | '';
  /** Digits with a '.' decimal point (letters already turned into digits). */
  text: string;
  hasDecimal: boolean;
  unit?: Unit;
  /** The token ended with a letter o/O that may be a degree sign (or the last digit 0). */
  trailingO: boolean;
  /** Letters were turned into digits. */
  repaired: boolean;
  /** As read: sign, digits, decimal point (trailing 'o' counted as a degree sign). */
  value: number;
}

const BODY = new RegExp(`^([${DIGITISH}]*)(?:[.,]([${DIGITISH}]*))?$`);

/**
 * A single token as a number, or null. Tolerant on purpose (it is only used where numbers are expected): letters that look like
 * digits are repaired and reported (`repaired`). A token with no real digit at all is never a number.
 */
export function parseNumberToken(raw: string): ParsedNumber | null {
  let t = cleanNumberText(raw.trim());
  if (!t) return null;
  let sign: ParsedNumber['sign'] = '';
  if (/^[+-]/.test(t)) {
    sign = t[0] as '-' | '+';
    t = t.slice(1);
  }
  let unit: Unit | undefined;
  let trailingO = false;
  const mm = /^(.*?)(mm|°|%)$/i.exec(t);
  if (mm && mm[1]) {
    unit = mm[2].toLowerCase() === 'mm' ? 'mm' : (mm[2] as Unit);
    t = mm[1];
  } else if (/^[0-9.,]+[oO©]$/.test(t)) {
    trailingO = true;
    unit = '°';
    t = t.slice(0, -1);
  }
  const m = BODY.exec(t);
  if (!m) return null;
  const intRaw = m[1];
  const fracRaw = m[2];
  if (!intRaw && !fracRaw) return null;
  const map = (s: string) => s.replace(/[^0-9]/g, (ch) => LETTER_DIGIT[ch] ?? ch);
  const intPart = map(intRaw);
  const frac = fracRaw === undefined ? undefined : map(fracRaw);
  const digitsRead = (intRaw + (fracRaw ?? '')).replace(/[^0-9]/g, '');
  if (!digitsRead && !/^[Oo]?[.,][0-9]+$/.test(t)) return null;
  const repaired = /[^0-9]/.test(intRaw + (fracRaw ?? ''));
  // a number that is mostly letters is a word ("SS", "lol")
  if (repaired && digitsRead.length < Math.ceil((intRaw + (fracRaw ?? '')).length / 2)) return null;
  const text = (intPart || '0') + (frac !== undefined && frac !== '' ? '.' + frac : '');
  if (frac === '' && fracRaw !== undefined && !intPart) return null;
  const value = Number((sign === '-' ? '-' : '') + text);
  if (!Number.isFinite(value)) return null;
  return { raw, sign, text, hasDecimal: frac !== undefined && frac !== '', unit, trailingO, repaired, value };
}

/** Does this token read as a number (letters that look like digits allowed)? */
export const looksNumeric = (raw: string): boolean => parseNumberToken(raw) !== null;

// ---- candidates -------------------------------------------------------------------------------------------------------------

export interface NumberCand {
  value: number;
  /** 0 = as read; larger = a repair that needs support (range, arithmetic, second reading). */
  cost: number;
  why: 'read' | 'degree-o' | 'zero-o' | 'decimal' | 'sign';
}

export interface CandidateContext {
  /** Most of the cells of this column carry a decimal point (so a cell with none lost it). */
  decimalColumn?: boolean;
  /** A sign may have been lost (columns that carry negative numbers). Default true. */
  signRepair?: boolean;
  /** The column prints a plus sign on positive numbers: an unsigned number there lost its minus. */
  signedColumn?: boolean;
}

/** Every value a cell may really hold, as read first, then the repairs (each with a cost). */
export function numberCandidates(n: ParsedNumber, ctx: CandidateContext = {}): NumberCand[] {
  const out: NumberCand[] = [];
  const neg = n.sign === '-' ? -1 : 1;
  const push = (value: number, cost: number, why: NumberCand['why']) => {
    if (!Number.isFinite(value)) return;
    if (!out.some((c) => Math.abs(c.value - value) < 1e-9)) out.push({ value, cost, why });
  };
  push(n.value, n.repaired ? 0.15 : 0, n.trailingO ? 'degree-o' : 'read');
  if (n.trailingO && !n.hasDecimal) push(neg * Number(n.text + '0'), 0.45, 'zero-o');
  if (!n.hasDecimal && n.text.length >= 2) {
    const withDot = Number(n.text.slice(0, -1) + '.' + n.text.slice(-1));
    push(neg * withDot, ctx.decimalColumn ? 0.3 : 0.45, 'decimal');
    // "1246" for 124.6 where the reader also took the degree sign for a zero: handled by the zero-o candidate above
    if (n.trailingO) push(neg * Number(n.text + '.0'), 0.5, 'decimal');
  }
  if (ctx.signRepair !== false && n.value !== 0) {
    const base = out.slice();
    const lost = ctx.signedColumn && n.sign === '';
    if (lost) for (const c of base) c.cost += 1.5; // positive numbers carry a '+' here: this one is a negative that lost its minus
    for (const c of base) push(-c.value, lost ? c.cost - 1.4 : c.cost + 0.6, 'sign');
  }
  return out;
}

// ---- cells ------------------------------------------------------------------------------------------------------------------

const MINUS_WORD = /^[-−–—~]$/;
const PLUS_WORD = /^\+$/;
const UNIT_WORD = /^(?:[°º˚©]|o|O|%|mm|MM|Mm)$/;
const PM_WORD = /^(?:±|\+\/-|\+-|\+\/−|[tT+£=][-/]?)$/;

export interface Cell {
  /** Union box of the words it was built from. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** The words it was built from (left to right). */
  words: Word[];
  text: string;
  num: ParsedNumber;
  /** Lowest confidence of its words (0-100). */
  conf: number;
  /** A "mean ± sd" cell: the second number. */
  sd?: ParsedNumber;
  /** An "a - b" cell: a range, never a patient value. `num` is the first number. */
  range?: ParsedNumber;
}

export type RowItem = { kind: 'word'; word: Word } | { kind: 'cell'; cell: Cell };

const union = (ws: Word[]) => ({
  x0: Math.min(...ws.map((w) => w.x0)),
  y0: Math.min(...ws.map((w) => w.y0)),
  x1: Math.max(...ws.map((w) => w.x1)),
  y1: Math.max(...ws.map((w) => w.y1)),
});

function fuse(ws: Word[], num: ParsedNumber, extra: Partial<Cell> = {}): Cell {
  return { ...union(ws), words: ws, text: ws.map((w) => w.text).join(''), num, conf: Math.min(...ws.map((w) => w.conf)), ...extra };
}

/**
 * The words of ONE row (left to right) as plain words and number cells. `h` is the row's text height (px); every gap is judged
 * against it, so the same rules work at any picture size.
 */
export function itemsOfRow(words: Word[], h: number): RowItem[] {
  const ws = [...words].sort((a, b) => a.x0 - b.x0);
  const gap = (a: Word, b: Word) => b.x0 - a.x1;
  const items: RowItem[] = [];
  let i = 0;
  while (i < ws.length) {
    const w = ws[i];
    const t = w.text.trim();
    let parts: Word[] = [w];
    let cur = parseNumberToken(t);

    // a minus or plus word on its own, before a number: a sign ("Wits - 2.5") or the dash of a range ("0.0 - 3.1")
    if (!cur && (MINUS_WORD.test(t) || PLUS_WORD.test(t)) && ws[i + 1]) {
      const next = ws[i + 1];
      const nn = parseNumberToken(next.text);
      const gr = gap(w, next);
      if (nn && nn.sign === '' && gr <= 1.2 * h && gr >= -0.3 * h) {
        const prev = items[items.length - 1];
        const prevCell = prev?.kind === 'cell' ? prev.cell : null;
        const gl = prevCell ? w.x0 - prevCell.x1 : Infinity;
        if (MINUS_WORD.test(t) && prevCell && !prevCell.range && gl <= 1.4 * h && gl <= gr * 1.2 + 0.1 * h) {
          items.pop();
          items.push({ kind: 'cell', cell: fuse([...prevCell.words, w, next], prevCell.num, { range: nn }) });
          i += 2;
          continue;
        }
        const signed = parseNumberToken((MINUS_WORD.test(t) ? '-' : '+') + next.text);
        if (signed) {
          parts = [w, next];
          cur = signed;
        }
      }
    }

    if (!cur) {
      items.push({ kind: 'word', word: w });
      i++;
      continue;
    }

    // merge the pieces of one number
    for (;;) {
      const next = ws[i + parts.length];
      if (!next) break;
      const last = parts[parts.length - 1];
      const g = gap(last, next);
      const nt = next.text.trim();
      const so = parts.map((p) => p.text).join('');
      let merged: ParsedNumber | null = null;
      if (!cur.hasDecimal && !cur.unit && /^[.,]\d+$/.test(nt) && g < 0.9 * h) merged = parseNumberToken(so + nt); // 84 + .5
      else if (/^[+-]?\d+[.,]$/.test(so) && /^\d+$/.test(nt) && g < 0.6 * h) merged = parseNumberToken(so + nt); // 84. + 5
      else if (!cur.hasDecimal && !cur.unit && /^[+-]?\d+$/.test(so) && /^\d+(?:[.,]\d+)?$/.test(nt) && g < 0.2 * h && g > -0.5 * h) merged = parseNumberToken(so + nt); // 8 + 4.5
      if (merged) {
        parts.push(next);
        cur = merged;
        continue;
      }
      // a unit word of its own ("98.7" "°", "2.5" "mm")
      if (!cur.unit && UNIT_WORD.test(nt) && g < 1.1 * h && g > -0.3 * h) {
        const unit: Unit = /^mm$/i.test(nt) ? 'mm' : nt === '%' ? '%' : '°';
        parts.push(next);
        cur = { ...cur, unit, trailingO: false, raw: cur.raw + nt };
        continue;
      }
      break;
    }
    i += parts.length;

    // "mean ± sd"
    const pm = ws[i];
    const after = ws[i + 1];
    if (pm && after && PM_WORD.test(pm.text.trim()) && gap(parts[parts.length - 1], pm) < 1.4 * h) {
      const sdTok = parseNumberToken(after.text);
      if (sdTok && sdTok.sign === '' && gap(pm, after) < 1.4 * h) {
        items.push({ kind: 'cell', cell: fuse([...parts, pm, after], cur, { sd: sdTok }) });
        i += 2;
        continue;
      }
    }
    items.push({ kind: 'cell', cell: fuse(parts, cur) });
  }
  return items;
}

/** The number a cell stands for, for display and for the plain parsers (as read). */
export const cellValue = (c: Cell): number => c.num.value;

/** The part of a cell's box that holds the digits: leaves out an attached unit ("84.3°", "3.2mm") so a close-up reads digits only. */
export function digitBox(c: Cell): { x0: number; y0: number; x1: number; y1: number } {
  const first = c.words[0];
  if (c.words.length > 1 || !c.num.unit) {
    // the unit is a word of its own (or there is none): the digits are the words that are not the unit
    const digits = c.words.filter((w) => !UNIT_WORD.test(w.text.trim()) || c.words.length === 1);
    return union(digits.length ? digits : [first]);
  }
  const chars = c.text.length || 1;
  const unitChars = c.num.unit === 'mm' ? 2 : 1;
  const cw = (c.x1 - c.x0) / chars;
  return { x0: c.x0, y0: c.y0, x1: Math.max(c.x0 + cw, c.x1 - cw * unitChars), y1: c.y1 };
}
