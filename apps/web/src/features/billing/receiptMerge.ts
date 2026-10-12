import type { EngineLine } from '../reader/engine';
import type { Word } from '../reader/types';

/**
 * Putting the two readings of one payment screenshot together (pure, no engine).
 *
 * Measured on real screenshots: the reading with English + Arabic data reads the LABELS well but corrupts DIGITS (a "10" became "1020",
 * "1200" became "0"), while the English-only reading reads every Western digit correctly and turns Arabic words into harmless Latin noise.
 * So digits come from the English reading ONLY; the mixed reading supplies the labels, the row structure, the Arabic month names and
 * the logical (right-to-left) word order.
 */

export interface PictureSize {
  width: number;
  height: number;
}

export interface MergedReading {
  /** One text per visual row, in reading order top to bottom. */
  lines: string[];
  /** The one number printed much bigger than anything else (the payment amount on these screens), exactly as read. */
  bigNumber?: string;
  /** The mixed reading saw Arabic-Indic digits below the status bar: the numbers of this screen cannot be trusted at all. */
  arabicDigits: boolean;
}

/* ------------------------------ boxes ------------------------------ */

const ANY_DIGIT = /[0-9٠-٩۰-۹]/;
const ARABIC_DIGIT = /[٠-٩۰-۹]/;
const hasDigit = (s: string) => ANY_DIGIT.test(s);

type Box = { x0: number; y0: number; x1: number; y1: number };
const hOf = (b: Box) => Math.max(1, b.y1 - b.y0);
const wOf = (b: Box) => Math.max(1, b.x1 - b.x0);
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Same visual row: the boxes share at least half of the smaller height. */
const sameRow = (a: Box, b: Box) => overlap(a.y0, a.y1, b.y0, b.y1) >= 0.5 * Math.min(hOf(a), hOf(b));
/** Over the same stretch of the row: the boxes share at least a third of the narrower width. */
const sameColumn = (a: Box, b: Box) => overlap(a.x0, a.x1, b.x0, b.x1) >= 0.3 * Math.min(wOf(a), wOf(b));

const centreY = (b: Box) => (b.y0 + b.y1) / 2;

/* ------------------------------ rows from words alone ------------------------------ */

interface Row {
  words: Word[];
  cy: number;
  minH: number;
}

/**
 * Words -> visual rows. A word joins the row whose centre line it sits on (its centre is within half of the smaller height from the row's
 * centre line), so a tall number and the small letters beside it share a row while the next printed line stays apart. Rows top to
 * bottom, the words of a row left to right.
 */
function clusterRows(words: Word[]): Word[][] {
  const sorted = [...words].sort((a, b) => centreY(a) - centreY(b) || a.x0 - b.x0);
  const rows: Row[] = [];
  for (const w of sorted) {
    const cy = centreY(w);
    const h = hOf(w);
    let best: Row | undefined;
    let bestDist = Infinity;
    for (const r of rows) {
      const dist = Math.abs(cy - r.cy);
      if (dist <= 0.5 * Math.min(h, r.minH) && dist < bestDist) {
        best = r;
        bestDist = dist;
      }
    }
    if (best) {
      best.words.push(w);
      best.cy = best.words.reduce((s, x) => s + centreY(x), 0) / best.words.length;
      best.minH = Math.min(best.minH, h);
    } else rows.push({ words: [w], cy, minH: h });
  }
  return rows.sort((a, b) => a.cy - b.cy).map((r) => r.words.sort((a, b) => a.x0 - b.x0));
}

/* ------------------------------ the big number ------------------------------ */

const CLEAN_NUMBER = /^(?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,7}|0)(?:\.\d{1,2})?$/;

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * The tallest clean number, only when it is far taller than the picture's usual text and clearly taller than the next number. A single digit is never it:
 * no payment is under 10, and a lone digit is what the reader makes of an icon or of the animated tick (measured: a stray "4" taller than the real amount).
 */
function findBigNumber(words: Word[], size: PictureSize): string | undefined {
  if (words.length === 0 || size.height <= 0) return undefined;
  const numbers = words.filter((w) => CLEAN_NUMBER.test(w.text.trim()) && /\d[\d,]*\d/.test(w.text.split('.')[0]!)).sort((a, b) => hOf(b) - hOf(a));
  const top = numbers[0];
  if (!top) return undefined;
  const h = hOf(top);
  if (h < 0.04 * size.height) return undefined;
  if (h < 2.5 * median(words.map(hOf))) return undefined;
  const next = numbers[1];
  if (next && h < 1.3 * hOf(next)) return undefined;
  return top.text.trim();
}

/* ------------------------------ the merge ------------------------------ */

const allWords = (lines: EngineLine[]): Word[] => lines.flatMap((l) => l.words);

/**
 * `eng`: the English-only reading; `mixed`: the English + Arabic reading, or null (Arabic data not available, or the second reading was
 * skipped). Boxes of both are in the same picture pixels (`size`).
 */
export function mergeReadings(eng: EngineLine[], mixed: EngineLine[] | null, size: PictureSize): MergedReading {
  const engWords = allWords(eng);
  const bigNumber = findBigNumber(engWords, size);
  if (mixed === null) {
    return { lines: clusterRows(engWords).map((r) => r.map((w) => w.text).join(' ').trim()).filter(Boolean), bigNumber, arabicDigits: false };
  }

  const arabicDigits = allWords(mixed).some((w) => ARABIC_DIGIT.test(w.text) && w.y0 >= 0.08 * size.height);

  // the English words that can speak for a digit (or address) word
  const candidates = engWords.map((w, i) => ({ w, i })).filter(({ w }) => hasDigit(w.text) || w.text.includes('@'));
  const used = new Set<number>();
  const take = (box: Box, wantDigits: boolean): { text: string; found: boolean } => {
    const hits = candidates
      .filter(({ w, i }) => !used.has(i) && sameRow(w, box) && sameColumn(w, box) && (wantDigits ? hasDigit(w.text) : w.text.includes('@')))
      .sort((a, b) => a.w.x0 - b.w.x0);
    for (const h of hits) used.add(h.i);
    return { text: hits.map((h) => h.w.text).join(' '), found: hits.length > 0 };
  };

  interface MixedRow {
    box: Box;
    texts: string[];
  }
  const rows: MixedRow[] = [];
  for (const line of mixed) {
    const texts: string[] = [];
    for (const word of line.words) {
      if (hasDigit(word.text)) {
        // a digit word of the mixed reading is only believed as the English reading wrote it; with no English word there, it is dropped
        const hit = take(word, true);
        if (hit.found) texts.push(hit.text);
      } else if (word.text.includes('@')) {
        const hit = take(word, false);
        texts.push(hit.found ? hit.text : word.text);
      } else texts.push(word.text);
    }
    if (texts.length > 0) rows.push({ box: line, texts });
  }

  // English digit / address words nobody spoke for: onto the row they sit on, else a row of their own
  for (const { w, i } of candidates) {
    if (used.has(i)) continue;
    let best: MixedRow | undefined;
    let bestShare = 0;
    for (const r of rows) {
      const share = overlap(w.y0, w.y1, r.box.y0, r.box.y1) / Math.min(hOf(w), hOf(r.box));
      if (share >= 0.5 && share > bestShare) {
        best = r;
        bestShare = share;
      }
    }
    if (best) best.texts.push(w.text);
    else rows.push({ box: { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 }, texts: [w.text] });
    used.add(i);
  }

  rows.sort((a, b) => a.box.y0 - b.box.y0);
  return { lines: rows.map((r) => r.texts.join(' ').trim()).filter(Boolean), bigNumber, arabicDigits };
}
