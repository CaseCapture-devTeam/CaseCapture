import { segmentLabel, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { storedSystem } from '@/features/specialties/widgets/teeth/model';
import { compareFdi, isValidFdi, parseToothText, universalToFdi, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { parseToothPlan, summarizePlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { STEP_TEETH_MAX } from './journey';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/**
 * "Which teeth is this step about?", worked out from the words of the step. Pure and careful: a suggestion is only ever a suggestion (the dentist taps
 * "Use 16, 26"), but a wrong one is noise, so nothing is guessed.
 *
 *  (a) Tooth numbers WRITTEN in the step, read in the numbering system of the case's tooth chart:
 *        FDI        "Extract 18, 28" · "Crown 16 and 26" · "(36)" · "#46".   Two digits that make a real tooth. A range ("11-13") is never expanded, and
 *                   numbers that are not teeth ("2 visits", "3 mm", "0.5%", "12 weeks", "14:30", "2026-10-14", "week 12") are left alone.
 *        Universal  "#3" · "teeth 3, 14" · "tooth A".   Needs the "#" or the word "tooth": a bare "3" is far more often "3 visits" than tooth 3.
 *        Palmer     "UR6" · "ul2" · "LRE".
 *      Arabic-Indic digits (١٦) are read like western ones.
 *  (b) The teeth of the planned-treatment chart's options that the step NAMES: the short name of an option's root ("Extraction", "Crown", "خلع") or
 *      the whole path of a branch ("Extraction · surgical"). When a branch is named, only that branch's teeth come; a root alone brings every
 *      branch under it. "Other" never matches.
 */

/* ------------------------------ (a) numbers written in the text ------------------------------ */

const toWestern = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

const UNITS = new Set(
  [
    'mm', 'cm', 'm', 'mg', 'g', 'kg', 'ml', 'l', 'mcg', 'µg', 'iu', 'hz', 'khz', 'kv', 'ma', 'ncm', 'n', 'gy', 'sv', 'ppm', 'rpm', 'psi', 'bar', 'mmhg',
    'week', 'weeks', 'wk', 'wks', 'w', 'month', 'months', 'mo', 'mos', 'day', 'days', 'd', 'hour', 'hours', 'hr', 'hrs', 'h', 'min', 'mins', 'minute', 'minutes', 'sec', 'secs', 's',
    'year', 'years', 'yr', 'yrs', 'y', 'visit', 'visits', 'session', 'sessions', 'time', 'times', 'x', 'unit', 'units', 'piece', 'pieces', 'pcs', 'pc', 'tablet', 'tablets', 'cap', 'capsule',
    'degree', 'degrees', 'step', 'steps', 'stage', 'stages', 'phase', 'phases', 'photo', 'photos', 'image', 'images', 'film', 'films', 'xray', 'xrays', 'appointment', 'appointments', 'th', 'st', 'nd', 'rd',
    '%', '٪', '°',
    'ملم', 'مم', 'سم', 'ملغ', 'جم', 'غم', 'مل', 'أسبوع', 'اسبوع', 'أسابيع', 'اسابيع', 'شهر', 'أشهر', 'اشهر', 'شهور', 'يوم', 'أيام', 'ايام', 'ساعة', 'ساعات', 'سنة', 'سنوات', 'سنين', 'عام', 'أعوام',
    'زيارة', 'زيارات', 'جلسة', 'جلسات', 'مرة', 'مرات', 'دقيقة', 'دقائق', 'ثانية', 'مرحلة', 'مراحل', 'خطوة', 'خطوات', 'صورة', 'صور', 'قطعة', 'قطع', 'حبة', 'حبوب', 'درجة', 'موعد', 'مواعيد',
  ].map((u) => u.toLowerCase()),
);

/** Words that, right before a number, say it is a count, a size, a date part or a grade: not a tooth. */
const NUMBER_PREFIXES = new Set(
  [
    'week', 'weeks', 'wk', 'month', 'months', 'day', 'days', 'visit', 'session', 'stage', 'phase', 'step', 'class', 'grade', 'type', 'size', 'cycle', 'round', 'appointment', 'level', 'score', 'total', 'page', 'fig', 'figure', 'table', 'item', 'option', 'plan', 'every', 'each', 'after', 'within', 'for', 'about', 'around', 'approx', 'every', 'x',
    'أسبوع', 'الأسبوع', 'اسبوع', 'شهر', 'الشهر', 'يوم', 'اليوم', 'زيارة', 'الزيارة', 'جلسة', 'الجلسة', 'مرحلة', 'المرحلة', 'خطوة', 'الخطوة', 'صنف', 'الصنف', 'درجة', 'الدرجة', 'نوع', 'النوع', 'حجم', 'الحجم', 'كل', 'بعد', 'خلال', 'حوالي', 'نحو', 'لمدة',
  ].map((w) => w.toLowerCase()),
);

const isDigit = (ch: string | undefined): boolean => !!ch && ch >= '0' && ch <= '9';
const isLatin = (ch: string | undefined): boolean => !!ch && /[A-Za-z]/.test(ch);
const isLetter = (ch: string | undefined): boolean => !!ch && /\p{L}/u.test(ch);

/** The letters (or % ° signs) that follow a number, skipping at most one space: "mm" in "3 mm", "weeks" in "12 weeks". */
function wordAfter(text: string, end: number): string {
  let i = end;
  if (text[i] === ' ' || text[i] === ' ') i++;
  let w = '';
  while (i < text.length && /[\p{L}%٪°µ]/u.test(text[i]!)) w += text[i++];
  return w.toLowerCase();
}
/** The word that comes right before position `start` (skipping spaces and a "#"), lower case, or ''. */
function wordBefore(text: string, start: number): string {
  let i = start - 1;
  while (i >= 0 && (text[i] === ' ' || text[i] === ' ' || text[i] === '.')) i--;
  let w = '';
  while (i >= 0 && /[\p{L}]/u.test(text[i]!)) w = text[i--] + w;
  return w.toLowerCase();
}

interface Run {
  digits: string;
  start: number;
  end: number;
}
function runsOf(text: string): Run[] {
  const out: Run[] = [];
  for (const m of text.matchAll(/\d+/g)) out.push({ digits: m[0], start: m.index!, end: m.index! + m[0].length });
  return out;
}

/** The glue between two neighbouring digit runs, when there is no space: "-", "/", ".", ":", ",", or ''. */
const GLUE = /^[.:\-‐-―−/٫٬]$|^[,،]$/;
function glueBetween(text: string, a: Run, b: Run): string {
  const mid = text.slice(a.end, b.start);
  return mid.length === 1 && GLUE.test(mid) ? mid : '';
}

/** Is the run an acceptable FDI number on its own (not part of a decimal, a date, a time, a range, a size, a count)? */
function fdiAt(text: string, runs: Run[], i: number): string | null {
  const r = runs[i]!;
  if (r.digits.length !== 2 || !isValidFdi(r.digits)) return null;
  const prev = text[r.start - 1];
  const next = text[r.end];
  // Stuck to letters ("T16", "16th", "11x", "B12") is a code or an ordinal, never a tooth. A lone Arabic "و" (and) may be stuck in front.
  if (isLatin(prev) || isDigit(prev)) return null;
  if (prev && isLetter(prev) && !(prev === 'و' && !isLetter(text[r.start - 2]))) return null;
  if (isLetter(next)) return null;
  // Decimals, dates, times, ranges, fractions: a separator stuck to this number with another number on its far side.
  const before = runs[i - 1];
  const after = runs[i + 1];
  const gb = before ? glueBetween(text, before, r) : '';
  const ga = after ? glueBetween(text, r, after) : '';
  for (const g of [gb, ga]) if (g && g !== ',' && g !== '،' && g !== '/') return null;
  // A comma that is a decimal comma ("12,5 mm"): the other side is not a two-digit number.
  if (gb === ',' || gb === '،') if (before!.digits.length !== 2) return null;
  if (ga === ',' || ga === '،') if (after!.digits.length !== 2) return null;
  // A slash chain ("16/26") is a list of teeth only when every member is one ("12/10/2026" and "11/12" with a year are dates).
  if (gb === '/' || ga === '/') {
    let a = i;
    while (a > 0 && glueBetween(text, runs[a - 1]!, runs[a]!) === '/') a--;
    let b = i;
    while (b < runs.length - 1 && glueBetween(text, runs[b]!, runs[b + 1]!) === '/') b++;
    for (let k = a; k <= b; k++) if (runs[k]!.digits.length !== 2 || !isValidFdi(runs[k]!.digits)) return null;
  }
  // "14 weeks", "12 mm", "16 %", "18 visits".
  const unit = wordAfter(text, r.end);
  if (unit && UNITS.has(unit)) return null;
  // "week 12", "phase 11", "after 12".
  if (NUMBER_PREFIXES.has(wordBefore(text, r.start))) return null;
  return r.digits;
}

/** The words that announce tooth numbers ("tooth 3", "teeth 3, 14", "سن 3"), and a "#". */
const ANCHOR = /(?:#|(?<![\p{L}])(?:tooth|teeth|number|numbers|no\.?|سن|السن|أسنان|اسنان|الأسنان|الاسنان|ضرس|الضرس|أضراس|اضراس|رقم)(?![\p{L}])[\s.:]*#?)\s*/giu;
const SEPARATOR = /^\s*(?:,|،|;|&|\+|and(?![\p{L}])|و)\s*#?\s*/iu;

/** One Universal item at `pos`: a number 1 to 32 or a letter A to T that is not glued to a date, a decimal or a unit. */
function universalItem(text: string, pos: number): { fdi: string; end: number } | null {
  const m = /(\d{1,2}|[A-T])(?![\p{L}\d])/uy;
  m.lastIndex = pos;
  const hit = m.exec(text);
  if (!hit) return null;
  const end = pos + hit[0].length;
  const next = text[end];
  if (next && '.:-/'.includes(next) && isDigit(text[end + 1])) return null;
  if (isDigit(text[pos - 1])) return null;
  const unit = wordAfter(text, end);
  if (unit && UNITS.has(unit)) return null;
  const fdi = universalToFdi(hit[1]!);
  return fdi ? { fdi, end } : null;
}

/** Universal: numbers 1 to 32 and letters A to T that sit after a "#" or the word "tooth" (a list continues over commas and "and"). */
function universalIn(text: string): string[] {
  const out: string[] = [];
  for (const a of text.matchAll(ANCHOR)) {
    let pos = a.index! + a[0].length;
    for (;;) {
      const it = universalItem(text, pos);
      if (!it) break;
      out.push(it.fdi);
      const sep = SEPARATOR.exec(text.slice(it.end));
      if (!sep) break;
      pos = it.end + sep[0].length;
    }
  }
  return out;
}

/** Palmer: a quadrant and a position, "UR6", "ul2", "LRE" (stuck together), or "UR 6" with a space before a digit. */
function palmerIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![A-Za-z0-9])(UR|UL|LL|LR)(?:([1-8A-E])|\s([1-8]))(?![A-Za-z0-9])/gi)) {
    const fdi = parseToothText(`${m[1]}${m[2] ?? m[3]}`, 'Palmer');
    if (fdi) out.push(fdi);
  }
  return out;
}

/** The tooth numbers written in `text`, read in `system`, as FDI numbers in the order they are written. */
export function teethWrittenIn(text: string, system: NumberingSystem): string[] {
  const t = toWestern(text);
  if (system === 'Palmer') return palmerIn(t);
  if (system === 'Universal') return universalIn(t);
  const runs = runsOf(t);
  const out: string[] = [];
  for (let i = 0; i < runs.length; i++) {
    const fdi = fdiAt(t, runs, i);
    if (fdi) out.push(fdi);
  }
  return out;
}

/* ------------------------------ (b) options of the planned-treatment chart the step names ------------------------------ */

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The whole-word pattern of a phrase, made once per phrase (the plan's labels are few; issue #17: building them for every step of every tap was the cost). */
const phraseRe = new Map<string, RegExp | null>();
function phrasePattern(phrase: string): RegExp | null {
  let re = phraseRe.get(phrase);
  if (re !== undefined) return re;
  const p = phrase.trim().toLowerCase();
  if (!p) re = null;
  else {
    const body = p.split(/\s+/).map(escapeRe).join('\\s+');
    const arabic = /\p{Script=Arabic}/u.test(p);
    re = arabic ? new RegExp(`(?<![\\p{L}\\p{N}])(?:بال|وال|لل|ال|ب|ل|و)?${body}(?![\\p{L}\\p{N}])`, 'u') : new RegExp(`(?<![\\p{L}\\p{N}])${body}(?:s|es)?(?![\\p{L}\\p{N}])`, 'u');
  }
  if (phraseRe.size > 2000) phraseRe.clear();
  phraseRe.set(phrase, re);
  return re;
}

/** Does `lower` (text already lower-cased) contain `phrase` as whole words (Latin: an optional plural; Arabic: an optional "ال" / "لل" / "ب" / "و" in front)? */
function hasPhrase(lower: string, phrase: string): boolean {
  const re = phrasePattern(phrase);
  return !!re && re.test(lower);
}

/**
 * The plan-chart options (their full ids) a step text names, as a function made ONCE per plan: the plan's options and their names (English and Arabic) are
 * read once, then each step text is only matched against them. `namedSteps` asks it for every step of the case on every edit (issue #17).
 */
export function planNamer(plan: ToothPlanData, tree: ToothOptionTree): (text: string) => string[] {
  const items = summarizePlan(plan, tree).filter((s) => s.root !== 'other');
  if (!items.length) return () => [];
  const segCache = new Map<string, string[][]>();
  const segs = (id: string): string[][] => {
    let v = segCache.get(id);
    if (!v) {
      const parts = id.split('.');
      v = parts.map((_, i) => {
        const at = parts.slice(0, i + 1).join('.');
        return [segmentLabel(tree.plan, plan.labels, at, 'en'), segmentLabel(tree.plan, plan.labels, at, 'ar')];
      });
      segCache.set(id, v);
    }
    return v;
  };
  const byRoot = new Map<string, typeof items>();
  for (const s of items) byRoot.set(s.root, [...(byRoot.get(s.root) ?? []), s]);
  const groups = [...byRoot].map(([root, list]) => ({ rootPair: segs(root)[0]!, list: list.map((s) => ({ item: s.item, path: s.item !== root ? segs(s.item) : null })) }));
  return (text: string) => {
    const lower = toWestern(text).toLowerCase();
    const named = (pair: string[]): boolean => pair.some((w) => hasPhrase(lower, w));
    const out: string[] = [];
    for (const g of groups) {
      // A branch is named when the text names every word of its path ("Surgical extraction" names "Extraction · surgical").
      const exact = g.list.filter((s) => !!s.path && s.path.every(named));
      const chosen = exact.length ? exact : named(g.rootPair) ? g.list : [];
      for (const s of chosen) out.push(s.item);
    }
    return out;
  };
}

/**
 * The plan-chart options (their full ids) the step text names (see the top of this file): the whole path of a branch, or a root alone for every
 * branch under it. "Other" never matches. The "From your plan" strip asks it to see whether a step already covers a planned option.
 */
export function planOptionsNamed(text: string, plan: ToothPlanData, tree: ToothOptionTree): string[] {
  return planNamer(plan, tree)(text);
}

/** The teeth of the plan-chart options the step text names. */
function planTeethNamed(text: string, c: Pick<CaseRecord, 'widgets'>, tree: ToothOptionTree): string[] {
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const ids = new Set(planOptionsNamed(text, plan, tree));
  return summarizePlan(plan, tree)
    .filter((s) => ids.has(s.item))
    .flatMap((s) => s.teeth);
}

/* ------------------------------ both together ------------------------------ */

/**
 * The teeth a step seems to be about: those written in its text (in the case's numbering system) and those of the plan-chart options its words name.
 * FDI numbers, valid ones only, each once, in chart order. Empty when there is nothing sure to say.
 */
export function suggestStepTeeth(stepText: string, c: Pick<CaseRecord, 'widgets' | 'specialty'>, tree: ToothOptionTree = treeFor(c)): string[] {
  if (!stepText.trim()) return [];
  const system: NumberingSystem = storedSystem(c.widgets?.teeth) ?? defaultSystem();
  const found = new Set<string>([...teethWrittenIn(stepText, system), ...planTeethNamed(toWestern(stepText), c, tree)]);
  return [...found].filter(isValidFdi).sort(compareFdi).slice(0, STEP_TEETH_MAX);
}
