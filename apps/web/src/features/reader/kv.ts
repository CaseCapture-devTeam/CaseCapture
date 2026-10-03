/**
 * Layout-agnostic key-value extractor: finds "label -> value" pairs in the positioned words of a page, by GEOMETRY, not by the order the
 * text reader happened to emit its lines. Pure (no browser, no engine): tested on synthetic word boxes, and used the same way for text
 * read from a picture, a PDF text layer and plain text laid out on a grid.
 *
 * For every label found (tolerating reading slips: "Pat1ent Narne") it looks for the value in the arrangements real documents use,
 * most reliable first:
 *   row     the same row, on the reading side of the label (right for Latin labels, LEFT for Arabic labels), up to the next label;
 *   column  a label column with a value column (three or more labels one above the other): the value on the label's own line
 *           even when the reader cut the line in two, and a missing value stays missing instead of borrowing the next line's;
 *   header  a header row of labels with the values in the row beneath, matched by horizontal position (left, centre or right aligned);
 *   below   the nearest row below the label that is not itself a row of labels, overlapping it horizontally;
 *   far     the opposite side of the row (weakest: only when nothing else gave a value).
 * A candidate's score = relation weight x how well the label matched x how much the text looks like the field (the injected
 * validator) x the reader's own confidence in those characters. The best candidate per field wins; the others stay as alternatives.
 * The label tables and the validators are injected, so this file knows nothing about patients.
 */
import { rowsOf, xHeight, type Row } from './layout';
import type { Word } from './types';

export interface LabelSpec {
  field: string;
  /** Phrases as people print them ("date of birth", "dob", "الاسم"). Case, spaces and dots do not matter. */
  phrases: readonly string[];
}

export interface KvValidated {
  value: string;
  /** 0-1: 1 for a clean value, lower for a weak one. */
  quality: number;
  flags?: string[];
  /** How many characters of the text (words joined by single spaces) the value used. */
  length: number;
  /** Other readings of the same characters. */
  alt?: string[];
}

/** Does this text (starting at its first character) begin with a value of the field? null when it does not. */
export type KvValidator = (text: string) => KvValidated | null;

export type KvRelation = 'row' | 'column' | 'header' | 'below' | 'far';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface KvCandidate {
  field: string;
  value: string;
  /** The characters as read, before the validator cleaned them. */
  raw: string;
  /** 0-100. */
  score: number;
  relation: KvRelation;
  /** The label as printed. */
  label: string;
  flags: string[];
  alt?: string[];
  /** The words the value is made of, in reading order. */
  words: Word[];
  box: Box;
  labelBox: Box;
}

export interface KvLabelHit {
  field: string;
  text: string;
  /** 0-1: 1 for an exact match. */
  match: number;
  rtl: boolean;
  row: number;
  box: Box;
}

export interface KvOptions {
  labels: readonly LabelSpec[];
  /** Fields that produce values. Labels of any other field only mark where values end and keep their value from being taken. */
  validators: Readonly<Record<string, KvValidator>>;
  /** Candidates kept per field (the best first). Default 4. */
  keep?: number;
}

export interface KvResult {
  /** Best first, one entry per distinct value. */
  byField: Record<string, KvCandidate[]>;
  /** The best candidate per field. */
  best: Record<string, KvCandidate>;
  labels: KvLabelHit[];
  rows: Row[];
}

// ---- reading slips ----------------------------------------------------------------------------------------------------------

const AR_LETTER = /\p{Script=Arabic}/u;
export const hasArabic = (s: string) => AR_LETTER.test(s);

/** Letters only, lower case, one spelling for the Arabic letters that are written several ways. */
export function normLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/\p{M}|\u0640/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** Pairs a reader mixes up: replacing one by the other costs a fraction of a letter. */
const CONFUSABLE = new Set(
  ['o0', 'l1', 'li', 'i1', 'lj', 's5', 'b6', 'g9', 'z2', 'ec', 'uv', 'يى', 'هة', 'بت', 'بث', 'تث', 'بن', 'نت', 'يب', 'يت', 'يث', 'يئ', 'فق', 'جح', 'حخ', 'جخ', 'دذ', 'رز', 'سش', 'صض', 'طظ', 'عغ'].flatMap((p) => [p, p[1] + p[0]]),
);

/** Edit distance where mixing up look-alike letters is cheap (0.4) and everything else costs 1. */
export function labelDistance(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) {
      const same = a[i - 1] === b[j - 1];
      const sub = same ? 0 : CONFUSABLE.has(a[i - 1] + b[j - 1]) ? 0.4 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + sub);
    }
    prev = cur;
  }
  return prev[m];
}

/** How many reading slips a label of this length may have: none for the very short ones. */
function allowance(len: number): number {
  if (len <= 2) return 0.45;
  if (len === 3) return 0.45;
  if (len === 4) return 0.5;
  if (len <= 6) return 1.0;
  if (len <= 9) return 1.5;
  return 2.2;
}

interface Phrase {
  field: string;
  text: string;
  norm: string;
}

export interface LabelMatch {
  field: string;
  /** The phrase that matched. */
  phrase: string;
  /** 0-1, 1 = exact. */
  match: number;
}

/** A matcher over the label tables: "which label, if any, is this run of letters?" */
export function createLabelMatcher(specs: readonly LabelSpec[]): (text: string) => LabelMatch | null {
  const phrases: Phrase[] = [];
  const exact = new Map<string, Phrase>();
  for (const s of specs) {
    for (const p of s.phrases) {
      const norm = normLabel(p);
      if (norm.length < 2) continue;
      const ph = { field: s.field, text: p, norm };
      phrases.push(ph);
      if (!exact.has(norm)) exact.set(norm, ph);
    }
  }
  const byLen = new Map<number, Phrase[]>();
  for (const p of phrases) byLen.set(p.norm.length, [...(byLen.get(p.norm.length) ?? []), p]);
  const cache = new Map<string, LabelMatch | null>();
  const lookup = (t: string): LabelMatch | null => {
    const e = exact.get(t);
    if (e) return { field: e.field, phrase: e.text, match: 1 };
    let bestD = Infinity;
    let best: Phrase | null = null;
    for (let len = Math.max(2, t.length - 3); len <= t.length + 3; len++) {
      for (const p of byLen.get(len) ?? []) {
        const limit = allowance(Math.min(p.norm.length, t.length));
        if (Math.abs(p.norm.length - t.length) > Math.ceil(limit)) continue;
        // a slip never changes the first letter of a short word
        if (t.length <= 6 && p.norm[0] !== t[0] && !CONFUSABLE.has(p.norm[0] + t[0])) continue;
        const d = labelDistance(t, p.norm);
        if (d <= limit && (d < bestD || (d === bestD && best && p.norm.length > best.norm.length))) {
          bestD = d;
          best = p;
        }
      }
    }
    return best ? { field: best.field, phrase: best.text, match: Math.max(0.5, 1 - bestD / Math.max(best.norm.length, 3)) } : null;
  };
  return (text) => {
    const t = normLabel(text);
    if (t.length < 2 || t.length > 30) return null;
    const hit = cache.get(t);
    if (hit !== undefined) return hit;
    // letters a reader splits or merges: rn <-> m, vv <-> w, cl <-> d
    const variants = [...new Set([t, t.replace(/rn/g, 'm'), t.replace(/vv/g, 'w'), t.replace(/cl/g, 'd')])];
    let out: LabelMatch | null = null;
    for (const v of variants) {
      const m = lookup(v);
      if (m && (!out || m.match > out.match)) out = v === t ? m : { ...m, match: m.match * 0.9 };
    }
    cache.set(t, out);
    return out;
  };
}

// ---- geometry helpers -------------------------------------------------------------------------------------------------------

const hOf = (w: Box) => Math.max(0, w.y1 - w.y0);
const cx = (b: Box) => (b.x0 + b.x1) / 2;
const union = (ws: Box[]): Box => ({ x0: Math.min(...ws.map((w) => w.x0)), y0: Math.min(...ws.map((w) => w.y0)), x1: Math.max(...ws.map((w) => w.x1)), y1: Math.max(...ws.map((w) => w.y1)) });
const overlapX = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
const overlapY = (a: Box, b: Box) => Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const sameBox = (a: Box, b: Box) => a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
const isMark = (t: string) => !/[\p{L}\p{N}]/u.test(t);

/** "Name:John" and "Sex:M" are one word to the reader: cut them at the colon so the label and the value can be told apart. */
export function splitGlued(words: Word[]): Word[] {
  const out: Word[] = [];
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const m = /^(\p{L}[\p{L}.'’]{1,30}?)([:：=])(.+)$/u.exec(text);
    if (m && m[3].replace(/[:：=]/g, '').length > 0) {
      const cut = m[1].length + 1;
      const xm = w.x0 + ((w.x1 - w.x0) * cut) / text.length;
      out.push({ ...w, text: text.slice(0, cut), x1: xm });
      out.push({ ...w, text: text.slice(cut), x0: xm });
    } else out.push({ ...w, text });
  }
  return out;
}

interface Hit extends KvLabelHit {
  i0: number;
  i1: number;
  /** Matching characters (longer labels win over shorter ones starting at the same word). */
  size: number;
}

const MAX_LABEL_WORDS = 4;

function labelsOfRow(row: Row, rowIndex: number, match: ReturnType<typeof createLabelMatcher>): Hit[] {
  const ws = row.words;
  const spans: Hit[] = [];
  for (let i = 0; i < ws.length; i++) {
    for (let len = 1; len <= MAX_LABEL_WORDS && i + len <= ws.length; len++) {
      const slice = ws.slice(i, i + len);
      const h = row.h || 1;
      // words of one label sit close together (a wide gap means two cells)
      if (slice.some((w, k) => k > 0 && w.x0 - slice[k - 1].x1 > 3 * h)) break;
      // a label is made of letters (one stray digit is a reading slip: D0B)
      if (slice.some((w) => (w.text.match(/\d/g) ?? []).length > 1 || (w.text.match(/\p{L}/gu) ?? []).length < 2)) continue;
      const text = slice.map((w) => w.text).join(' ');
      // Arabic words come in right-to-left order, which is the reverse of their order on the row
      const m = match(text) ?? (hasArabic(text) ? match(slice.map((w) => w.text).reverse().join(' ')) : null);
      if (!m) continue;
      spans.push({
        field: m.field,
        text,
        match: m.match,
        rtl: hasArabic(text),
        row: rowIndex,
        box: union(slice),
        i0: i,
        i1: i + len - 1,
        size: normLabel(m.phrase).length * m.match,
      });
    }
  }
  // longest, best matches first; none may share a word
  spans.sort((a, b) => b.size - a.size || b.match - a.match || a.i0 - b.i0);
  const used = new Set<number>();
  const kept: Hit[] = [];
  for (const s of spans) {
    let free = true;
    for (let k = s.i0; k <= s.i1; k++) if (used.has(k)) free = false;
    if (!free) continue;
    for (let k = s.i0; k <= s.i1; k++) used.add(k);
    kept.push(s);
  }
  return kept.sort((a, b) => a.i0 - b.i0);
}

const readerConf = (ws: Word[]) => {
  let sum = 0;
  let n = 0;
  for (const w of ws) {
    const c = w.text.replace(/[^\p{L}\p{N}]/gu, '').length || 1;
    sum += Math.max(0, Math.min(100, w.conf)) * c;
    n += c;
  }
  return n ? sum / n / 100 : 0;
};

/** Words in reading order: right-to-left for Arabic runs, left-to-right otherwise. */
function inReadingOrder(ws: Word[], rtlLabel = false): Word[] {
  const ar = ws.filter((w) => hasArabic(w.text)).length;
  // an Arabic label means an Arabic value: any Arabic word in the run makes it a right-to-left run (a stray Latin mark from a
  // reading slip must not turn the whole name around)
  const rtl = rtlLabel ? ar > 0 : ar > ws.length / 2;
  return [...ws].sort((a, b) => (rtl ? b.x1 - a.x1 : a.x0 - b.x0));
}

const WEIGHT: Record<KvRelation, number> = { row: 1, column: 1, header: 0.95, below: 0.9, far: 0.4 };

export function extractKeyValues(input: readonly Word[], opts: KvOptions): KvResult {
  const keep = opts.keep ?? 4;
  const match = createLabelMatcher(opts.labels);
  const words = splitGlued(input.filter((w) => w.text.trim() && isFinite(w.x0 + w.y0 + w.x1 + w.y1)));
  const rows = rowsOf(words);
  const h = xHeight(words) || 1;
  const hits: Hit[][] = rows.map((r, i) => labelsOfRow(r, i, match));
  const allHits = hits.flat();
  const labelWordSet = new Set<Word>();
  hits.forEach((hs, ri) => hs.forEach((hit) => rows[ri].words.slice(hit.i0, hit.i1 + 1).forEach((w) => labelWordSet.add(w))));

  const candidates: KvCandidate[] = [];

  /** Build candidates of one label from a run of words (already in reading order). */
  const emit = (hit: Hit, run: Word[], relation: KvRelation, extra = 1) => {
    const validator = opts.validators[hit.field];
    if (!validator || !run.length) return false;
    let ordered = inReadingOrder(run, hit.rtl);
    while (ordered.length > 1 && isMark(ordered[0].text)) ordered = ordered.slice(1);
    if (!ordered.length) return false;
    const text = ordered.map((w) => w.text).join(' ');
    const v = validator(text);
    if (!v || !v.value) return false;
    // which words did the value use
    let at = 0;
    const used: Word[] = [];
    for (const w of ordered) {
      if (at >= v.length) break;
      used.push(w);
      at += w.text.length + 1;
    }
    if (!used.length) return false;
    const conf = readerConf(used);
    const score = 100 * WEIGHT[relation] * extra * Math.max(0.5, hit.match) * v.quality * conf;
    candidates.push({
      field: hit.field,
      value: v.value,
      raw: used.map((w) => w.text).join(' '),
      score: Math.round(score * 10) / 10,
      relation,
      label: hit.text,
      flags: v.flags ?? [],
      ...(v.alt ? { alt: v.alt } : {}),
      words: used,
      box: union(used),
      labelBox: hit.box,
    });
    return true;
  };

  /** Words right after (or, for Arabic, before) a label on its row, up to the next label. */
  const runOnRow = (hit: Hit, dir: 'right' | 'left'): Word[] => {
    const row = rows[hit.row];
    const ws = row.words;
    const out: Word[] = [];
    let last: Word | null = null;
    const seq = dir === 'right' ? ws.slice(hit.i1 + 1) : ws.slice(0, hit.i0).reverse();
    for (const w of seq) {
      if (labelWordSet.has(w)) break;
      const gap = last ? (dir === 'right' ? w.x0 - last.x1 : last.x0 - w.x1) : dir === 'right' ? w.x0 - hit.box.x1 : hit.box.x0 - w.x1;
      if (last ? gap > 4 * (row.h || h) : gap > 60 * (row.h || h)) break;
      if (gap < -2 * (row.h || h)) continue;
      out.push(w);
      last = w;
    }
    return out;
  };

  // ---- label columns: three or more labels one above the other, aligned on their left or right edge ----
  const inColumn = new Set<Hit>();
  const tol = 0.8 * h;
  for (const key of ['x0', 'x1'] as const) {
    for (const a of allHits) {
      const group = allHits.filter((b) => Math.abs(b.box[key] - a.box[key]) <= tol);
      if (new Set(group.map((g) => g.row)).size >= 3) group.forEach((g) => inColumn.add(g));
    }
  }

  const relations = (hit: Hit) => {
    const validator = opts.validators[hit.field];
    if (!validator) return;
    const row = rows[hit.row];
    const dir: 'right' | 'left' = hit.rtl ? 'left' : 'right';
    const rh = row.h || h;

    // row: the same line, on the reading side
    if (emit(hit, runOnRow(hit, dir), 'row')) return;

    // column: the value is on the label's own line even when the reader cut the line in two rows
    if (inColumn.has(hit)) {
      const band = words.filter((w) => !labelWordSet.has(w) && overlapY(w, hit.box) >= 0.5 * Math.min(hOf(w), hOf(hit.box)) && (dir === 'right' ? w.x0 >= hit.box.x1 - 0.2 * rh : w.x1 <= hit.box.x0 + 0.2 * rh));
      const sorted = band.sort((a, b) => (dir === 'right' ? a.x0 - b.x0 : b.x1 - a.x1));
      const run: Word[] = [];
      for (const w of sorted) {
        const prev = run[run.length - 1];
        const gap = prev ? (dir === 'right' ? w.x0 - prev.x1 : prev.x0 - w.x1) : 0;
        if (prev && gap > 4 * rh) break;
        run.push(w);
      }
      if (emit(hit, run, 'column')) return;
    }

    // header row: labels along a row, the values in the row beneath them
    const rowHits = hits[hit.row];
    const labelShare = rowHits.reduce((n, o) => n + (o.i1 - o.i0 + 1), 0) / Math.max(1, row.words.length);
    const below = rows
      .slice(hit.row + 1)
      .find((r) => r.y0 > hit.box.y1 - 0.3 * rh && r.y0 - hit.box.y1 <= 2.6 * Math.max(rh, r.h));
    if (rowHits.length >= 2 && labelShare >= 0.5 && below) {
      const heads = rowHits;
      const variants = (['left', 'overlap', 'right'] as const).map((mode) => {
        const assigned = new Map<Word, Hit>();
        for (const w of below.words) {
          if (labelWordSet.has(w)) continue;
          let best: Hit | null = null;
          if (mode === 'left') for (const o of heads) if (o.box.x0 <= w.x0 + 0.6 * rh && (!best || o.box.x0 > best.box.x0)) best = o;
          if (mode === 'right') for (const o of heads) if (o.box.x1 >= w.x1 - 0.6 * rh && (!best || o.box.x1 < best.box.x1)) best = o;
          if (mode === 'overlap') {
            let bo = 0;
            for (const o of heads) {
              const ov = overlapX(o.box, w);
              if (ov > bo) {
                bo = ov;
                best = o;
              }
            }
            if (!best) best = [...heads].sort((a, b) => Math.abs(cx(a.box) - cx(w)) - Math.abs(cx(b.box) - cx(w)))[0];
          }
          if (best) assigned.set(w, best);
        }
        return [...assigned].filter(([, o]) => o === hit).map(([w]) => w);
      });
      const before = candidates.length;
      for (const run of variants) {
        const sorted = [...run].sort((a, b) => a.x0 - b.x0);
        const cut: Word[] = [];
        for (const w of sorted) {
          const prev = cut[cut.length - 1];
          if (prev && w.x0 - prev.x1 > 4 * rh) break;
          cut.push(w);
        }
        emit(hit, cut, 'header');
      }
      if (candidates.length > before) return;
    }

    // below: the nearest row under the label that does not start with another label
    if (!inColumn.has(hit)) {
      for (const r of rows.slice(hit.row + 1, hit.row + 3)) {
        if (r.y0 < hit.box.y1 - 0.3 * rh) continue;
        if (r.y0 - hit.box.y1 > 2.2 * Math.max(rh, r.h)) break;
        const near = r.words.filter((w) => overlapX(w, { ...hit.box, x0: hit.box.x0 - 0.6 * rh, x1: hit.box.x1 + 0.6 * rh }) > 0 || (w.x0 >= hit.box.x0 - 1.2 * rh && w.x0 <= hit.box.x1));
        const first = (dir === 'right' ? near : [...near].reverse()).find((w) => !labelWordSet.has(w));
        if (!first) break;
        // a row that starts with a label of its own is not a value
        const idx = r.words.indexOf(first);
        const lead = dir === 'right' ? r.words.slice(0, idx) : r.words.slice(idx + 1);
        if (lead.some((w) => labelWordSet.has(w))) break;
        const start = idx;
        const seq = dir === 'right' ? r.words.slice(start) : r.words.slice(0, start + 1).reverse();
        const run: Word[] = [];
        for (const w of seq) {
          if (labelWordSet.has(w)) break;
          const prev = run[run.length - 1];
          const gap = prev ? (dir === 'right' ? w.x0 - prev.x1 : prev.x0 - w.x1) : 0;
          if (prev && gap > 4 * rh) break;
          run.push(w);
        }
        if (emit(hit, run, 'below')) return;
        break;
      }
    }

    // far: the other side of the row (weakest)
    if (!inColumn.has(hit)) emit(hit, runOnRow(hit, dir === 'right' ? 'left' : 'right'), 'far');
  };

  for (const hit of allHits) relations(hit);

  // ---- one entry per distinct value, best first; a word is used by one field only ----
  candidates.sort((a, b) => b.score - a.score || a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0);
  const byField: Record<string, KvCandidate[]> = {};
  const best: Record<string, KvCandidate> = {};
  const claimed = new Map<Word, string>();
  for (const c of candidates) {
    const list = (byField[c.field] ??= []);
    const key = c.value.toLowerCase();
    const dup = list.find((o) => o.value.toLowerCase() === key);
    if (dup) continue;
    // a value another field has already taken with a higher score is not offered here either
    if (c.words.some((w) => claimed.has(w) && claimed.get(w) !== c.field)) continue;
    if (list.length >= keep) continue;
    list.push(c);
    if (!best[c.field]) {
      best[c.field] = c;
      for (const w of c.words) claimed.set(w, c.field);
    }
  }
  // two different labelled values of about the same strength: the page names two people (or one of them is wrong): say so
  for (const list of Object.values(byField)) {
    const [a, b] = list;
    if (a && b && !sameBox(a.labelBox, b.labelBox) && a.words.every((w) => !b.words.includes(w)) && b.score >= a.score - 12 && !a.flags.includes('conflict')) {
      a.flags = [...a.flags, 'conflict'];
    }
  }
  return { byField, best, labels: allHits, rows };
}
