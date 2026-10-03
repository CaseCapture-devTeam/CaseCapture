/**
 * Pure parser for the printed values of a cephalometric tracing / analysis report (Dolphin, OnyxCeph, Romexis, Vatech EzCeph,
 * Carestream, NemoCeph style). It receives the text the on-device reader found and returns the 13 measurements the Cephalometric
 * widget stores: the 13 it always had (sna, snb, anb, wits, fma, snmp, lafh, u1sn, impa, interincisal, nla, eUpper, eLower) and the
 * measurements of the Steiner, Tweed, McNamara, Ricketts, Downs and Jarabak analyses (see CEPH_KEYS).
 *
 * Reports print a table row such as "SNA  82.0 °  84.5  +2.5" (norm, measured value, difference) in a layout that differs per
 * program, so the parser:
 *  - finds each measurement by its many names ("SN-MP", "SN/GoGn", "MP-SN" ...), several per line allowed;
 *  - works out which number is the MEASURED value: from the table header words when there are any, from explicit cues
 *    ("Norm 82", "± 2", "+2.5"), from arithmetic (value - norm = difference), by dropping numbers equal to the standard norm,
 *    and by rejecting numbers outside a sane range for that measurement;
 *  - reads decimal commas, unicode minus signs, Arabic-Indic digits and tolerates letters mistaken for digits;
 *  - gives every value a confidence and flags; when it is unsure it says so instead of guessing silently.
 */
import type { OcrLine } from './ocrSession';
import {
  CEPH_KEYS, SANE, UNITS, STANDARD_NORM,
  type CephFlag, type CephKey, type CephLevel, type CephParse, type CephReading,
} from './ceph/model';
import type { DocPage } from '@/features/reader/types';
import type { Word } from '@/features/reader/types';
import { DISTANCE_MATE, LABEL_RES, UNIT_MATES, matchLabel } from './ceph/labels';
import { isListedNorm } from './ceph/norms';
import { itemsOfRow, looksNumeric, numberCandidates, type ParsedNumber } from './ceph/numbers';
import { crossCheckAnb, parsePageWords, resolveUnitFor } from './ceph/page';

export * from './ceph/model';

/** "E-line" on a line of its own opens a block whose rows are just "Upper lip" / "Lower lip". */
const E_CONTEXT = /e[-\s]*(?:line|plane)|esthetic\s*plane|ricketts/i;
const E_ROW_UPPER = /^\W*(?:upper\s*lip|ls|ul)(?![a-z])/i;
const E_ROW_LOWER = /^\W*(?:lower\s*lip|li|ll)(?![a-z])/i;

// ---------------------------------------------------------------------------------------------------------------------
// Text preparation (same-length cleanups so reader confidences still line up)

interface Row {
  text: string;
  conf: number[];
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function cleanChars(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/[\u2212\u2013\u2014\u2012\u2010\u2011]/g, '-')
    .replace(/[º˚]/g, '°')
    .replace(/\u00b1|\+\/-/g, '±')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    // 82,5 -> 82.5 (decimal comma): same length
    .replace(/(\d),(?=\d)/g, '$1.');
}

function toRows(input: string | OcrLine[]): Row[] {
  if (typeof input === 'string') {
    return input
      .split(/\r?\n/)
      .map(cleanChars)
      .filter((t) => t.trim())
      .map((text) => ({ text, conf: new Array<number>(text.length).fill(90) }));
  }
  return input
    .map((l): Row => {
      if (l.words?.length) {
        let text = '';
        const conf: number[] = [];
        l.words.forEach((w, i) => {
          const t = cleanChars(w.text);
          if (i) {
            text += ' ';
            conf.push(l.confidence);
          }
          text += t;
          for (let k = 0; k < t.length; k++) conf.push(w.confidence);
        });
        return { text, conf };
      }
      const text = cleanChars(l.text.replace(/\n/g, ' '));
      return { text, conf: new Array<number>(text.length).fill(l.confidence) };
    })
    .filter((r) => r.text.trim());
}

const avgConf = (row: Row, s: number, e: number): number => {
  let sum = 0;
  let n = 0;
  for (let i = s; i < e && i < row.text.length; i++) {
    if (row.text[i] === ' ') continue;
    sum += row.conf[i];
    n++;
  }
  return n ? sum / n : 70;
};

// ---------------------------------------------------------------------------------------------------------------------
// Table header: which role does each numeric column have?

type Role = 'value' | 'norm' | 'sd' | 'dev' | 'range';
const ROLE_WORDS: [Role, RegExp][] = [
  ['sd', /std\.?\s*dev\.?|standard\s*deviation|(?<![a-z])s\.?d\.?(?![a-z])|الانحراف/gi],
  ['dev', /(?<![a-z])dev(?:iation)?(?![a-z])|(?<![a-z])diff(?:erence)?(?![a-z])|delta|Δ|z[-\s]?score|الفرق/gi],
  ['norm', /(?<![a-z])(?:norm|normal|mean|standard|std|reference|ref|average|avg|population)(?![a-z])|الطبيعي|المعدل|المعياري/gi],
  ['value', /(?<![a-z])(?:value|measured|patient|pt|actual|result|current|reading|case)(?![a-z])|القيمة|المريض|المقاس/gi],
  ['range', /(?<![a-z])(?:min|max|range)(?![a-z])/gi],
];

/** Ordered numeric-column roles of a header row, or null when the row is not a header. */
function headerRoles(text: string): Role[] | null {
  if ((text.match(/\d/g) ?? []).length > 2) return null;
  const hits: { role: Role; at: number; end: number }[] = [];
  for (const [role, re] of ROLE_WORDS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) hits.push({ role, at: m.index, end: m.index + m[0].length });
  }
  hits.sort((a, b) => a.at - b.at || b.end - a.end);
  const kept: typeof hits = [];
  let last = -1;
  for (const h of hits) {
    if (h.at < last) continue;
    kept.push(h);
    last = h.end;
  }
  const roles = kept.map((h) => h.role);
  return new Set(roles).size >= 2 || (roles.length >= 2 && roles.includes('value')) ? roles : null;
}

/** Roles whose column may be missing from a row (no SD printed, no difference...). */
const DROPPABLE: Role[] = ['sd', 'dev', 'range', 'norm'];

function roleVariants(roles: Role[], n: number): Role[][] {
  const idx = roles.map((r, i) => (DROPPABLE.includes(r) ? i : -1)).filter((i) => i >= 0);
  const out: { v: Role[]; dropped: number; sdFirst: number }[] = [];
  for (let mask = 0; mask < 1 << idx.length; mask++) {
    const drop = new Set(idx.filter((_, b) => mask & (1 << b)));
    const v = roles.filter((_, i) => !drop.has(i));
    if (v.length === n && v.includes('value')) out.push({ v, dropped: drop.size, sdFirst: [...drop].filter((i) => roles[i] === 'sd').length });
  }
  out.sort((a, b) => a.dropped - b.dropped || b.sdFirst - a.sdFirst);
  return out.map((o) => o.v);
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers in a segment

interface Num {
  value: number;
  start: number;
  end: number;
  unit?: CephReading['unit'];
  plus: boolean;
  cue?: Role;
  parsed: ParsedNumber;
  /** "mean ± sd": a norm by its form. */
  meanSd?: boolean;
}

const CUE_WORDS: [Role, RegExp][] = [
  ['norm', /(?:norm|normal|mean|std|standard|ref|reference|avg|average|soll)[\s:=(]*$/i],
  ['dev', /(?:dev|deviation|diff|difference|delta|Δ|sd|abweichung)[\s:=(]*$/i],
  ['value', /(?:value|measured|patient|actual|pt|result|ist)[\s:=(]*$/i],
];

/**
 * Numbers of a text span, leaving out "± sd" and "a - b" ranges (those belong to the norm). A spaced "a - b" is a range unless
 * the header has room for one more number (`roleCount`): then it is a norm followed by a negative value ("0.0 - 3.1").
 */
function numbersIn(row: Row, from: number, to: number, roleCount = 0): Num[] {
  let seg = row.text.slice(from, to).replace(/[()[\],;:=]/g, ' ');
  // "80-84" / "80 - 84": an ascending pair is a range
  seg = seg.replace(/(?<![\d.])(\d+(?:\.\d+)?)(\s+-\s+|-)(\d+(?:\.\d+)?)(?![\d])/g, (m, a: string, sep: string, b: string) => {
    if (!(+b > +a)) return m;
    if (sep !== '-' && roleCount > 0) {
      const count = (seg.match(/[-+]?\d+(?:\.\d+)?/g) ?? []).length;
      if (roleCount >= count) return `${a}${' '.repeat(sep.length - 1)}-${b}`; // a norm, then a negative number (same length)
    }
    return ' '.repeat(m.length);
  });
  const words: Word[] = [];
  for (const m of seg.matchAll(/\S+/g)) words.push({ text: m[0], conf: 90, x0: (m.index ?? 0) * 10, x1: ((m.index ?? 0) + m[0].length) * 10, y0: 0, y1: 20 });
  const out: Num[] = [];
  for (const it of itemsOfRow(words, 20)) {
    if (it.kind !== 'cell' || it.cell.range) continue;
    const c = it.cell;
    const start = Math.round(c.x0 / 10);
    const before = seg.slice(Math.max(0, start - 16), start);
    const lastNumber = before.search(/\d(?!.*\d)/);
    const ctx = lastNumber >= 0 ? before.slice(lastNumber + 1) : before;
    const cue = c.sd ? 'norm' : CUE_WORDS.find(([, re]) => re.test(ctx))?.[0];
    const u = c.num.unit;
    out.push({ value: c.num.value, start: from + start, end: from + Math.round(c.x1 / 10), unit: u, plus: c.num.sign === '+', cue, parsed: c.num, meanSd: !!c.sd });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Picking the measured value of one row

interface Choice {
  value: number;
  base: number;
  flags: CephFlag[];
  start: number;
  end: number;
  unit?: CephReading['unit'];
}

const near = (a: number, b: number, tol = 0.11) => Math.abs(a - b) <= tol;

/** The range a measurement (or its same-name mate in the other unit) may have. */
function rangeOf(key: CephKey): [number, number] {
  const mate = UNIT_MATES[key];
  const [lo, hi] = SANE[key];
  if (!mate) return [lo, hi];
  return [Math.min(lo, SANE[mate][0]), Math.max(hi, SANE[mate][1])];
}

/**
 * The number as this measurement can hold it: as read when that is believable; otherwise a repair that is (a lost decimal point,
 * the degree sign read as the letter o); otherwise as read (and rejected by the range check).
 */
function fitToKey(key: CephKey, n: Num): { num: Num; ambiguousO: boolean; repaired: boolean } {
  const [lo, hi] = rangeOf(key);
  const inRange = (x: number) => x >= lo && x <= hi;
  const cands = numberCandidates(n.parsed, { decimalColumn: false, signRepair: false }).sort((a, b) => a.cost - b.cost);
  const sane = cands.filter((c) => inRange(c.value));
  if (!sane.length) return { num: n, ambiguousO: false, repaired: false };
  const first = sane[0];
  const ambiguousO = n.parsed.trailingO && sane.some((c) => c.why === 'degree-o') && sane.some((c) => c.why === 'zero-o');
  return { num: { ...n, value: first.value }, ambiguousO, repaired: first.why === 'decimal' || first.why === 'zero-o' };
}

function pickValue(key: CephKey, rawNums: Num[], roles: Role[] | null): Choice | null {
  const [lo, hi] = rangeOf(key);
  const mate = UNIT_MATES[key];
  const std = STANDARD_NORM[key] ?? Number.NaN;
  let ambiguousO = false;
  const repairedNums = new Set<Num>();
  const nums = rawNums.map((n) => {
    const f = fitToKey(key, n);
    if (f.ambiguousO) ambiguousO = true;
    if (f.repaired) repairedNums.add(f.num);
    return f.num;
  });
  const hasOwnUnit = nums.some((n) => n.unit === UNITS[key]);
  const unitOk = (n: Num) => !n.unit || n.unit === UNITS[key] || (!!mate && n.unit === UNITS[mate] && !hasOwnUnit);
  const okNum = (n: Num) => n.value >= lo && n.value <= hi && unitOk(n);
  const isNorm = (n: Num) => isListedNorm(key, n.value) || near(n.value, std, 0.05);
  const done = (n: Num, base: number, flags: CephFlag[] = []): Choice => ({
    value: n.value,
    // a number repaired to fit (a lost decimal point) is never a "clear" reading
    base: repairedNums.has(n) ? Math.min(base, 60) : base,
    flags: ambiguousO && n.parsed.trailingO ? [...flags, 'ambiguous'] : flags,
    start: n.start,
    end: n.end,
    unit: n.unit,
  });

  // 1. Table header: the column whose heading says "value / measured / patient". A cell that was not read leaves the position
  //    uncertain: then the header only counts when every way of dropping a column puts the value in the same place.
  let forceGuess = false;
  if (roles) {
    const valueAt = roles.indexOf('value');
    if (roles.length < nums.length && valueAt >= 0) {
      const n = nums[valueAt];
      if (n && okNum(n)) return done(n, 84, []);
    } else {
      const variants = roleVariants(roles, nums.length);
      const spots = new Set(variants.map((v) => v.indexOf('value')));
      if (variants.length && spots.size === 1) {
        const n = nums[[...spots][0]];
        if (n && okNum(n)) return done(n, 88);
      } else if (variants.length) forceGuess = true;
    }
  }
  const guess = (c: Choice): Choice => (forceGuess && !c.flags.includes('column-guess') ? { ...c, flags: [...c.flags, 'column-guess'], base: Math.min(c.base, 62) } : c);

  // 2. Words in the row itself ("Norm 82", "Value: 84.5").
  const cuedValue = nums.filter((n) => n.cue === 'value' && okNum(n));
  if (cuedValue.length === 1) return guess(done(cuedValue[0], 86));

  // 3. Numbers that are plausible for this measurement at all, without the ones named norm or difference.
  const named = nums.filter((n) => n.cue !== 'norm' && n.cue !== 'dev' && !n.meanSd);
  let cands = named.filter(okNum);
  if (!cands.length) return null;
  if (cands.length === 1) {
    const n = cands[0];
    const equalsNorm = isNorm(n);
    return guess(done(n, equalsNorm && nums.length > 1 ? 66 : 84, equalsNorm ? ['equals-norm'] : []));
  }

  // 4. "+2.5" is a difference column; drop signed-plus numbers when others remain.
  const unsigned = cands.filter((n) => !n.plus);
  if (unsigned.length && unsigned.length < cands.length) cands = unsigned;
  if (cands.length === 1) return guess(done(cands[0], 76));

  // 5. value - norm = difference: a triple that adds up tells which is which.
  for (const v of cands) {
    for (const nm of nums) {
      if (nm === v) continue;
      for (const d of nums) {
        if (d === v || d === nm) continue;
        if (near(v.value - nm.value, d.value) && Math.abs(d.value) <= Math.abs(v.value) && (isNorm(nm) || near(nm.value, std, 0.6) || !okNum(d))) return guess(done(v, 80));
      }
    }
  }

  // 6. Drop numbers equal to a norm the widget lists (the norm column), keep the rest.
  const notNorm = cands.filter((n) => !isNorm(n));
  if (notNorm.length > 1 && notNorm.every((n) => n.value === notNorm[0].value)) return done(notNorm[0], 66, ['column-guess']);
  if (notNorm.length === 1) return done(notNorm[0], 62, ['column-guess']);
  if (notNorm.length === 0) return done(cands[0], 55, ['equals-norm', 'column-guess']);
  return done(notNorm[0], 40, ['column-guess', 'ambiguous']);
}

// ---------------------------------------------------------------------------------------------------------------------
// Whole text

interface Hit {
  key: CephKey;
  start: number;
  end: number;
  /** Recognised by close resemblance, not by an alias. */
  fuzzy?: boolean;
}

function labelHits(text: string, eBlock: boolean): Hit[] {
  const hits: Hit[] = [];
  for (const key of CEPH_KEYS) {
    const re = LABEL_RES[key];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      hits.push({ key, start: m.index, end: m.index + m[0].length });
    }
  }
  if (eBlock && !hits.length) {
    const u = E_ROW_UPPER.exec(text);
    const l = E_ROW_LOWER.exec(text);
    if (u) hits.push({ key: 'eUpper', start: 0, end: u[0].length });
    else if (l) hits.push({ key: 'eLower', start: 0, end: l[0].length });
  }
  if (!hits.length) {
    // a garbled name ("5NA", "lMPA", "SN8"): the first one to three words, by close resemblance
    const toks = [...text.matchAll(/\S+/g)];
    for (let k = 1; k <= 3 && k <= toks.length; k++) {
      if (looksNumeric(toks[k - 1][0])) break;
      const start = toks[0].index ?? 0;
      const end = (toks[k - 1].index ?? 0) + toks[k - 1][0].length;
      const m = matchLabel(text.slice(start, end));
      if (m && !m.exact) {
        hits.push({ key: m.key, start, end, fuzzy: true });
        break;
      }
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Hit[] = [];
  let last = -1;
  for (const h of hits) {
    if (h.start < last) continue;
    kept.push(h);
    last = h.end;
  }
  return kept;
}

const levelOf = (c: number): CephLevel => (c >= 70 ? 'high' : c >= 50 ? 'medium' : 'low');

/** The readings of one reader pass, before the cross-checks of {@link finish} (collect several passes, then finish once). */
export function parseCephRaw(input: string | OcrLine[]): CephReading[] {
  const rows = toRows(input);
  const found: CephReading[] = [];
  let header: { roles: Role[]; at: number } | null = null;
  let eBlockUntil = -1;

  rows.forEach((row, i) => {
    const hr = headerRoles(row.text);
    if (hr) header = { roles: hr, at: i };
    if (E_CONTEXT.test(row.text) && !(row.text.match(/\d/g) ?? []).length) eBlockUntil = i + 4;
    const hits = labelHits(row.text, i <= eBlockUntil);
    if (!hits.length) return;
    const roles = header ? header.roles : null;

    const emit = (key0: CephKey, pick: Choice | null, hit?: Hit, nums: Num[] = []) => {
      if (!pick) return;
      const res = resolveUnitFor(key0, { unit: pick.unit, norm: (nums.find((n) => n.cue === 'norm' || n.meanSd) ?? nums.find((n) => n.start !== pick.start && (isListedNorm(key0, n.value) || (!!UNIT_MATES[key0] && isListedNorm(UNIT_MATES[key0]!, n.value)))))?.value, label: hit ? row.text.slice(hit.start, hit.end) : '', value: pick.value });
      if (res.drop) return;
      const key = res.key;
      const flags = [...pick.flags];
      if (res.unitUnsure) flags.push('unit-unsure');
      if (hit?.fuzzy) flags.push('fuzzy-label');
      const ocr = avgConf(row, pick.start, pick.end);
      let confidence = pick.base * (0.6 + 0.4 * (ocr / 100));
      if (flags.includes('equals-norm')) confidence -= 6;
      // a guess is never "clear": it stays low however well the digits were read
      if (flags.length) confidence = Math.min(confidence, 49);
      confidence = Math.max(1, Math.min(100, Math.round(confidence)));
      found.push({
        key,
        value: Math.round(pick.value * 100) / 100,
        unit: UNITS[key],
        confidence,
        level: levelOf(confidence),
        flags,
        source: row.text.trim(),
        verified: 'none',
        labelMatch: hit?.fuzzy ? 'fuzzy' : 'exact',
        ...(res.unitUnsure ? { altKey: res.unitUnsure } : {}),
      });
    };

    // "SNA / SNB / ANB   82 / 79 / 3": several names, then as many numbers in the same order.
    const segEnd = (k: number) => (k + 1 < hits.length ? hits[k + 1].start : row.text.length);
    const bare = hits.length > 1 && hits.slice(0, -1).every((h, k) => !/\d/.test(row.text.slice(h.end, segEnd(k))) && /^[\s/,|;:()°%mm.-]*$/i.test(row.text.slice(h.end, segEnd(k))));
    if (bare) {
      const nums = numbersIn(row, hits[hits.length - 1].end, row.text.length);
      if (nums.length === hits.length) {
        hits.forEach((h, k) => emit(h.key, okAlone(h.key, nums[k]) ? { value: nums[k].value, base: 82, flags: [], start: nums[k].start, end: nums[k].end, unit: nums[k].unit } : null, h, nums));
        return;
      }
    }

    hits.forEach((h, k) => {
      // A name repeated for the same measurement ("IMPA (L1-GoMe)") shares the numbers after the last of them.
      if (k + 1 < hits.length && hits[k + 1].key === h.key) return;
      const nums = numbersIn(row, h.end, segEnd(k), roles?.length ?? 0);
      emit(h.key, pickValue(h.key, nums, roles), h, nums);
      // "U1-NA 22.0 ° 4.0 mm": one name, the angle and the distance side by side. The distance is taken only when it says "mm".
      const mate = DISTANCE_MATE[h.key];
      if (mate && !hits.some((x) => x.key === mate)) emit(mate, pickValue(mate, nums.filter((n) => n.unit === 'mm'), null), h, nums);
    });
    // The numbers may be on the next row when this row holds only the name (cells read as separate lines).
    hits.forEach((h) => {
      if (found.some((r) => r.key === h.key && r.source === row.text.trim())) return;
      if (hits.length !== 1 || rows[i + 1] === undefined) return;
      const next = rows[i + 1];
      if (labelHits(next.text, false).length || headerRoles(next.text)) return;
      const nums = numbersIn(next, 0, next.text.length, roles?.length ?? 0);
      if (!nums.length) return;
      const pick = pickValue(h.key, nums, roles);
      if (pick) {
        const ocr = avgConf(next, pick.start, pick.end);
        const confidence = Math.max(1, Math.min(100, Math.round(pick.base * 0.9 * (0.6 + 0.4 * (ocr / 100)))));
        found.push({ key: h.key, value: Math.round(pick.value * 100) / 100, unit: UNITS[h.key], confidence, level: levelOf(confidence), flags: pick.flags, source: `${row.text.trim()} ${next.text.trim()}`, verified: 'none', labelMatch: 'exact' });
      }
    });
  });

  return found;
}

export const parseCeph = (input: string | OcrLine[]): CephParse => finish(parseCephRaw(input));

/** The readings of one page of positioned words (a picture read by the engine, or a PDF text layer), by the table model. */
export function parseCephPage(page: Pick<DocPage, 'words' | 'source' | 'width' | 'height'>): CephParse {
  return finish(crossCheckAnb(parsePageWords(page).readings));
}

function okAlone(key: CephKey, n: Num): boolean {
  const [lo, hi] = SANE[key];
  return n.value >= lo && n.value <= hi && (!n.unit || n.unit === UNITS[key]);
}

/** One reading per measurement: the most confident, a repeat of the same value adds trust; then ANB cross-check. */
export function finish(all: CephReading[]): CephParse {
  const best = new Map<CephKey, CephReading>();
  for (const key of CEPH_KEYS) {
    const list = all.filter((r) => r.key === key);
    if (!list.length) continue;
    const groups = new Map<number, CephReading[]>();
    for (const r of list) groups.set(r.value, [...(groups.get(r.value) ?? []), r]);
    let top: CephReading | null = null;
    for (const g of groups.values()) {
      const t = g.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      const c = Math.min(100, t.confidence + 8 * (g.length - 1));
      const cand = { ...t, confidence: c, level: levelOf(c) };
      if (!top || cand.confidence > top.confidence) top = cand;
    }
    if (top) best.set(key, top);
  }

  const sna = best.get('sna');
  const snb = best.get('snb');
  const anb = best.get('anb');
  let derivedAnb: number | undefined;
  if (sna && snb) {
    const calc = Math.round((sna.value - snb.value) * 10) / 10;
    if (anb) {
      if (Math.abs(anb.value - calc) <= 0.6) {
        const c = Math.min(100, anb.confidence + 6);
        best.set('anb', { ...anb, confidence: c, level: levelOf(c) });
      } else {
        const c = Math.round(anb.confidence * 0.7);
        best.set('anb', { ...anb, confidence: c, level: levelOf(c), flags: anb.flags.includes('inconsistent-anb') ? anb.flags : [...anb.flags, 'inconsistent-anb'] });
      }
    } else if (calc >= SANE.anb[0] && calc <= SANE.anb[1]) derivedAnb = calc;
  }

  const readings = CEPH_KEYS.map((k) => best.get(k)).filter((r): r is CephReading => !!r);
  return { readings, derivedAnb, found: readings.length + (derivedAnb !== undefined ? 1 : 0), total: CEPH_KEYS.length };
}

/**
 * Put the readings of a second picture (or a second read of the same one) together with those found before. Per measurement: a verified
 * value is never replaced by an unverified one; between two of the same standing the more confident wins; when both are verified but
 * differ, the earlier one stays and the other becomes an alternative with a 'reread-mismatch' flag.
 */
export function mergeCephParses(base: CephParse | undefined, add: CephParse): CephParse {
  if (!base) return add;
  const rank = (r: CephReading) => (r.verified !== 'none' ? 1 : 0);
  const out = new Map<CephKey, CephReading>(base.readings.map((r) => [r.key, r]));
  for (const r of add.readings) {
    const have = out.get(r.key);
    if (!have) {
      out.set(r.key, r);
      continue;
    }
    if (Math.abs(have.value - r.value) < 0.05) {
      // the same value read twice: trust grows, keep the better-verified copy
      const keep = rank(r) > rank(have) || (rank(r) === rank(have) && r.confidence > have.confidence) ? r : have;
      const c = Math.min(100, Math.max(have.confidence, r.confidence) + 4);
      out.set(r.key, { ...keep, confidence: c, level: levelOf(c) });
      continue;
    }
    if (rank(r) > rank(have) || (rank(r) === rank(have) && r.confidence > have.confidence + 10)) {
      out.set(r.key, { ...r, alternatives: uniqueAlt([have.value, ...(r.alternatives ?? [])], r.value) });
    } else if (rank(have) === 1 && rank(r) === 1) {
      out.set(r.key, { ...have, flags: have.flags.includes('reread-mismatch') ? have.flags : [...have.flags, 'reread-mismatch'], alternatives: uniqueAlt([r.value, ...(have.alternatives ?? [])], have.value) });
    } else {
      out.set(r.key, { ...have, alternatives: uniqueAlt([r.value, ...(have.alternatives ?? [])], have.value) });
    }
  }
  const readings = CEPH_KEYS.map((k) => out.get(k)).filter((r): r is CephReading => !!r);
  const derivedAnb = add.derivedAnb ?? base.derivedAnb;
  const hasAnb = readings.some((r) => r.key === 'anb');
  return {
    readings,
    derivedAnb: hasAnb ? undefined : derivedAnb,
    found: readings.length + (!hasAnb && derivedAnb !== undefined ? 1 : 0),
    total: CEPH_KEYS.length,
    stats: add.stats ?? base.stats,
  };
}

function uniqueAlt(list: number[], not: number): number[] {
  const out: number[] = [];
  for (const v of list) if (Math.abs(v - not) >= 0.05 && !out.some((o) => Math.abs(o - v) < 0.05)) out.push(v);
  return out;
}
