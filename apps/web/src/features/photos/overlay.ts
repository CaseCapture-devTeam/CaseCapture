/**
 * The unlabelled stamps of X-ray machines: text burned into a picture with no "Name:" in front of it.
 *
 *   DOE^JOHN M 035Y 19900312      a DICOM-style line: Family^Given, middle initial, age with a leading zero, a date without separators
 *   M/35Y   F 12Y                 sex and age
 *   SMITH, ROBERT ID: 77310 ...   "Surname, Given" in front of data
 *
 * and, through `unlabelledCandidates`, the shape-only finds of the text parser (a name line near the top, the oldest of several
 * dates, an age with a year unit). Everything found here is flagged 'unlabelled' and kept at a lower confidence than a value that
 * stood next to a label: the review shows it, but never ticks it for the dentist. Machine and clinic lines ("Planmeca ProMax 66 kV",
 * "Smile Dental Clinic") are left out before anything is looked for.
 *
 * Pure: it works on positioned words, so the boxes of what it found can be shown back to the dentist.
 */
import { rowsOf } from '../reader/layout';
import type { Word } from '../reader/types';
import {
  bareSexIsAnchored,
  cleanName,
  confTextOf,
  findDates,
  fixDigitsInDates,
  fmtDob,
  learnDateOrder,
  otherDateRanges,
  plausibleBirth,
  spanConfidence,
  unlabelledCandidates,
  type ConfText,
  type ParseOptions,
  type PatientCandidate,
} from './ocrParse';

export interface OverlayHit extends PatientCandidate {
  words: Word[];
  box: { x0: number; y0: number; x1: number; y1: number };
}

/** Highest confidence an unlabelled find can have (a labelled one is not capped). */
export const OVERLAY_CAP = 70;

const MACHINE_ROW =
  /(?:\b\d+(?:[.,]\d+)?\s?(?:kv|kvp|ma|mas|mgy|ugy|µgy|dap|cm2|sec|ms)\b|\bplanmeca\b|\bpromax\b|\bvatech\b|\bcarestream\b|\bsirona\b|\bdentsply\b|\borthophos\b|\bveraview\b|\bromexis\b|\bdolphin\b|\bpax-?i3d\b|\bclinic\b|\bhospital\b|\bdental\b|\bcentre\b|\bcenter\b|عيادة|مستشفى|مركز)/i;

const union = (ws: Word[]) => ({ x0: Math.min(...ws.map((w) => w.x0)), y0: Math.min(...ws.map((w) => w.y0)), x1: Math.max(...ws.map((w) => w.x1)), y1: Math.max(...ws.map((w) => w.y1)) });

interface Span {
  start: number;
  end: number;
  word: Word;
}

const NAME_CARET = /(?<![\p{L}])([\p{Lu}][\p{L}'’-]+(?:\^[\p{L}'’.-]*){1,4})(?:\s+([\p{Lu}])(?![\p{L}\p{N}]))?/u;
const SEX_AGE = /(?<![\p{L}\p{N}])([MF])\s*[/,-]\s*(\d{1,3})\s*Y(?![\p{L}])/iu;
const AGE_UNIT_TOKEN = /(?<![\d.\p{L}])\d{1,3}\s*(?:y|yr|yrs|years)(?![\p{L}])/iu;
const SIMPLE_DATE = /(?<![\d])(?:\d{1,4}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{2,4}|(?:19|20)\d{6})(?![\d])/;

/**
 * Same-length repairs of what a reader makes of a burned-in stamp: the caret of DOE^JOHN comes out as ~ or "~ (a run of such marks
 * between two capital words is a caret), and a leading zero of 035Y as @ or O.
 */
export function repairStamp(text: string): string {
  return text
    .replace(/(?<=\p{Lu}{2})[“”"~ˆ˜´`¨]{1,3}(?=\p{Lu}{2})/gu, (m) => '^'.repeat(m.length))
    .replace(/(?<![\p{L}\p{N}])[@Oo](?=\d{2}\s?Y(?![\p{L}]))/gu, '0');
}

export function readOverlay(words: readonly Word[], options: ParseOptions = {}): OverlayHit[] {
  const now = options.now ?? new Date();
  const allRows = rowsOf(words.filter((w) => w.text.trim()));
  const rows = allRows.filter((r) => !MACHINE_ROW.test(r.words.map((w) => w.text).join(' ')));
  if (!rows.length) return [];

  // one text for the whole page (rows on lines), with the position of every word in it
  let text = '';
  const conf: number[] = [];
  const spans: Span[] = [];
  const rowStart: number[] = [];
  rows.forEach((r, i) => {
    if (i) {
      text += '\n';
      conf.push(100);
    }
    rowStart.push(text.length);
    r.words.forEach((w, k) => {
      if (k) {
        text += ' ';
        conf.push(w.conf);
      }
      spans.push({ start: text.length, end: text.length + w.text.length, word: w });
      text += w.text;
      for (let c = 0; c < w.text.length; c++) conf.push(w.conf);
    });
  });
  const base = confTextOf(text, conf);
  // normalisation keeps the length; keep the same spans
  let ct: ConfText = { text: repairStamp(fixDigitsInDates(base.text)), conf: base.conf };
  const wordsOf = (start: number, end: number) => spans.filter((s) => s.start < end && s.end > start).map((s) => s.word);
  const hit = (c: PatientCandidate, start: number, end: number): OverlayHit | null => {
    const ws = wordsOf(start, end);
    if (!ws.length) return null;
    return { ...c, confidence: Math.min(OVERLAY_CAP, c.confidence), flags: [...new Set([...c.flags, 'unlabelled' as const])], span: { start, end }, words: ws, box: union(ws) };
  };
  const blank = (start: number, end: number) => {
    ct = { text: ct.text.slice(0, start) + ct.text.slice(start, end).replace(/[^\n]/g, ' ') + ct.text.slice(end), conf: ct.conf };
  };
  const out: OverlayHit[] = [];
  const claimed = new Set<string>();

  // ---- DICOM style: Family^Given[^Middle] [initial] [age] [date] ----
  const rowEnds = rowStart.map((_, i) => (i + 1 < rowStart.length ? rowStart[i + 1] - 1 : text.length));
  rows.forEach((_, ri) => {
    const line = ct.text.slice(rowStart[ri], rowEnds[ri]);
    const m = NAME_CARET.exec(line);
    if (!m) return;
    let name = cleanName(m[1], { labelled: false });
    if (!name) return;
    const afterInitial = line.slice(m.index + m[0].length);
    const initial = m[2] && /^\s*(?:\d|$|[MF](?![\p{L}])|\(?[MF]\)?)/u.test(afterInitial) ? m[2] : '';
    const end = m.index + (initial ? m[0].length : m[1].length);
    if (initial && name.split(' ').length === 2) {
      const [given, family] = name.split(' ');
      name = `${given} ${initial} ${family}`;
    }
    const start = rowStart[ri] + m.index;
    const c = hit({ field: 'name', value: name, confidence: spanConfidence(ct, start, rowStart[ri] + end), flags: [] }, start, rowStart[ri] + end);
    if (c) {
      out.push(c);
      claimed.add('name');
      blank(start, rowStart[ri] + end);
    }
  });

  // ---- M/35Y, F 12Y ----
  rows.forEach((_, ri) => {
    const line = ct.text.slice(rowStart[ri], rowEnds[ri]);
    const m = SEX_AGE.exec(line);
    if (!m) return;
    const start = rowStart[ri] + m.index;
    const end = start + m[0].length;
    const ageNum = +m[2];
    if (ageNum > 120) return;
    const base = spanConfidence(ct, start, end);
    const g = hit({ field: 'gender', value: m[1].toUpperCase() === 'M' ? 'Male' : 'Female', confidence: base * 0.85, flags: [] }, start, end);
    const a = hit({ field: 'age', value: `${ageNum} Y`, confidence: base * 0.85, flags: [] }, start, end);
    if (g) out.push(g);
    if (a) {
      out.push(a);
      claimed.add('age');
    }
    blank(start, end);
  });

  // ---- 19900312 inside a line that also carries a name or an age ----
  const dateOrder = options.dateOrder === undefined ? learnDateOrder(ct.text) : options.dateOrder;
  const rules = { dayFirst: dateOrder ? dateOrder === 'dmy' : (options.dayFirst ?? true), known: !!dateOrder, now };
  rows.forEach((_, ri) => {
    const line = ct.text.slice(rowStart[ri], rowEnds[ri]);
    const rowHasContext = AGE_UNIT_TOKEN.test(line) || out.some((o) => o.span && o.span.start >= rowStart[ri] && o.span.end <= rowEnds[ri] + 1) || /\^/.test(line);
    if (!rowHasContext) return;
    const compact = findDates(line, rules).filter((d) => d.compact && plausibleBirth(d, now));
    // the oldest of them is the birth date (the others are exposure dates)
    compact.sort((a, b) => a.y - b.y || a.m - b.m || a.d - b.d);
    const d = compact[0];
    if (!d) return;
    // a label right before it ("Study 20240131", "ID 20231105") says it is something else
    if (/(?:study|exam|date|time|scan|id|no\.?|number|acq\w*|exposure)\s*[:#]?\s*$/i.test(line.slice(0, d.start))) return;
    const start = rowStart[ri] + d.start;
    const end = rowStart[ri] + d.end;
    const c = hit({ field: 'dob', value: fmtDob(d), confidence: spanConfidence(ct, start, end) * 0.85, flags: [] }, start, end);
    if (c) {
      out.push(c);
      claimed.add('dob');
      blank(start, end);
    }
  });

  // ---- a lone M / F under a line that carries a date or an age (a stacked stamp) ----
  rows.forEach((r, ri) => {
    if (ri === 0 || !/^[MF]$/.test(r.words[0].text.trim()) || r.words.slice(1).some((x) => x.conf >= 50 || x.text.length > 3)) return;
    const prev = rows[ri - 1];
    const prevText = prev.words.map((w) => w.text).join(' ');
    if (!SIMPLE_DATE.test(prevText) && !AGE_UNIT_TOKEN.test(prevText)) return;
    const near = Math.abs(r.x0 - prev.x0) <= 2.5 * (prev.h || 1) && r.y0 - prev.y1 <= 2 * (prev.h || 1);
    if (!near) return;
    const w = r.words[0];
    out.push({
      field: 'gender',
      value: w.text.trim() === 'M' ? 'Male' : 'Female',
      confidence: Math.min(55, w.conf * 0.6),
      flags: ['unlabelled'],
      words: [w],
      box: union([w]),
    });
    claimed.add('gender');
  });

  // ---- the shape-only finds of the text parser, on what is left of the page ----
  const have = new Set(out.map((o) => o.field));
  for (const c of unlabelledCandidates(ct, have, options, otherDateRanges(ct.text))) {
    if (c.field === 'gender' && c.span && !bareSexIsAnchored(ct.text, c.span.start) && c.span.end - c.span.start === 1) continue;
    const h = c.span ? hit(c, c.span.start, c.span.end) : null;
    if (h) out.push(h);
  }
  return out;
}
