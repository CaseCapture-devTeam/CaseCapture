/**
 * Clinical widget schema engine. A widget (cephalometric table, bite analysis, risk screen…) is DECLARED as data:
 * sections of fields. This file turns such a declaration into
 *   - a tolerant parser for what is stored on the case          ({@link parseWidgetData}),
 *   - a reading of the values: status, wording, findings       ({@link interpret}),
 *   - a table for slides and the web page                      ({@link toTable}),
 *   - chips to add to the problem list / plan / findings       ({@link suggestions}).
 * Pure and fully typed: no React, no DOM, no storage. All clinical numbers live in `norms.ts`, not here.
 */
import { z } from 'zod';
import { compareFdi, isValidFdi } from './teeth/numbering';

export type Lang = 'en' | 'ar';
/** Wording in both languages. Clinical terms may stay English inside the Arabic text (owner decision). */
export interface L10n {
  en: string;
  ar: string;
}
export const pick = (l: L10n | undefined, lang: Lang): string => (l ? l[lang] || l.en : '');
export const both = (en: string, ar: string = en): L10n => ({ en, ar });

/** A cell of a widget table: plain text, or text that is flagged (drawn red on pink). */
export type WidgetCell = string | { text: string; flag?: boolean };

/* ---------------------------------------------------------------- declaration */

/** How a reading compares with its norm. `flag` = important on its own (e.g. a Class II molar). `none` = nothing to compare. */
export type FieldStatus = 'low' | 'normal' | 'high' | 'flag' | 'none';
export type Tone = 'low' | 'normal' | 'high' | 'flag';
export type Severity = 'mild' | 'marked';

/** A numeric condition; every given bound must hold. */
export interface Cond {
  lt?: number;
  lte?: number;
  gt?: number;
  gte?: number;
}

/** Where a suggested chip would go, using the specialty's own wording as the hint (column or row label). */
export interface Sug {
  target: 'problem' | 'plan' | 'findings';
  /** Problem column label(s) or plan row label (matched ignoring case); unused for findings. */
  hint?: string | readonly string[];
  /** The chip text, spelled like the specialty's own presets. */
  text: string;
  /** Findings only: add as an important (flagged) finding. */
  flag?: boolean;
  /** Offer it only for these specialty ids (default: every specialty that has the widget). */
  specialties?: readonly string[];
}

/** One interpretation of a number. The first band that fits wins. */
export interface Band {
  /** Numeric condition on the (rounded) value. */
  when?: Cond;
  /** Or: when the value is below / above / inside its norm. */
  at?: 'low' | 'high' | 'normal';
  label: L10n;
  /** Overrides the status the norm would give. */
  tone?: Tone;
  suggest?: readonly Sug[];
}

export type Norm = { mean: number; sd: number } | { low: number; high: number };

interface FieldBase {
  key: string;
  label: L10n;
  /** Extra rules this field applies in code, written for the owner's review (docs/clinical-norms.md only). */
  docRules?: readonly string[];
  /** Short name for tight places (a table cell, a pill), e.g. "SNA". */
  abbr?: string;
  help?: L10n;
  /** Where the norm / threshold comes from (shown to the owner in docs/clinical-norms.md). */
  source?: string;
  /** Count this reading in the widget's one-line headline. */
  headline?: boolean;
}

export interface NumberField extends FieldBase {
  kind: 'number';
  unit?: string;
  min: number;
  max: number;
  step?: number;
  /** Digits shown after the point (default 1). */
  decimals?: number;
  norm?: Norm;
  bands?: readonly Band[];
}

/** Derived from other fields; used only while the dentist has not typed a value of their own. */
export interface ComputedField extends Omit<NumberField, 'kind'> {
  kind: 'computed';
  from: readonly string[];
  compute: (v: Record<string, number | undefined>) => number | undefined;
}

export interface SelectOption {
  value: string;
  label: L10n;
  /** `flag` marks a finding worth a red cell; `normal` marks the expected answer. */
  tone?: 'normal' | 'flag';
  suggest?: readonly Sug[];
}
export interface SelectField extends FieldBase {
  kind: 'select';
  multi?: boolean;
  options: readonly SelectOption[];
}

/** Yes/no items that add up (STOP-BANG, caries risk…) and a band for the total. */
export interface ScoreField extends FieldBase {
  kind: 'score';
  items: readonly { key: string; label: L10n; weight?: number }[];
  bands: readonly Band[];
}

export interface ToothPickerField extends FieldBase {
  kind: 'toothPicker';
  many?: boolean;
  /** Reads the chosen teeth (FDI numbers, chart order) into a wording, a tone and suggestions. */
  interpret?: (teeth: string[]) => { label?: L10n; tone?: Tone; suggest?: readonly Sug[] } | undefined;
}

export interface TextField extends FieldBase {
  kind: 'text';
  maxLength?: number;
}

export type Field = NumberField | ComputedField | SelectField | ScoreField | ToothPickerField | TextField;

export interface Section {
  id: string;
  title: L10n;
  fields: readonly Field[];
}

export interface WidgetSchema {
  id: string;
  /** `formatVersion` written into the stored object. */
  version: number;
  title: L10n;
  slideTitle: L10n;
  /** Named analysis the norms come from, for the footnote under the form. */
  standard?: L10n;
  sections: readonly Section[];
}

/* ---------------------------------------------------------------- numbers */

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXT_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';

/** "82", "82.5", "82,5", "٨٢٫٥", " −3 " → number; anything else (garbage, NaN, empty) → undefined. */
export function parseNumber(x: unknown): number | undefined {
  if (typeof x === 'number') return Number.isFinite(x) ? x : undefined;
  if (typeof x !== 'string') return undefined;
  const s = x
    .trim()
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EXT_ARABIC_INDIC.indexOf(d)))
    .replace(/[٫,]/g, '.')
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

export const round = (n: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
};

/** Value text with its unit: "84°", "3.5 mm", "55%". */
export function formatNumber(n: number, decimals: number, unit?: string): string {
  const s = String(round(n, decimals));
  if (!unit) return s;
  return unit === '°' || unit === '%' ? s + unit : `${s} ${unit}`;
}

export function condMatches(c: Cond, v: number): boolean {
  return (c.lt === undefined || v < c.lt) && (c.lte === undefined || v <= c.lte) && (c.gt === undefined || v > c.gt) && (c.gte === undefined || v >= c.gte);
}

/* ---------------------------------------------------------------- stored data */

/** What is stored on the case for one widget: a version, the field values, and any keys this app does not know. */
export type WidgetData = { formatVersion: number; _dismissed?: string[] } & Record<string, unknown>;

function coerceField(f: Field, raw: unknown): unknown {
  switch (f.kind) {
    case 'number':
    case 'computed': {
      const n = parseNumber(raw);
      if (n === undefined || n < f.min || n > f.max) return undefined;
      return round(n, 3);
    }
    case 'select': {
      const valid = new Set(f.options.map((o) => o.value));
      const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
      const kept = [...new Set(list.map(String).filter((v) => valid.has(v)))];
      if (!kept.length) return undefined;
      return f.multi ? kept : kept[0];
    }
    case 'score': {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
      const on: Record<string, boolean> = {};
      for (const it of f.items) {
        const v = (raw as Record<string, unknown>)[it.key];
        if (v === true || v === 'true' || v === 1 || v === '1') on[it.key] = true;
      }
      return Object.keys(on).length ? on : undefined;
    }
    case 'toothPicker': {
      const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,;]+/) : raw === undefined || raw === null ? [] : [raw];
      const teeth = [...new Set(list.map((t) => String(t).trim()).filter(isValidFdi))].sort(compareFdi);
      if (!teeth.length) return undefined;
      return f.many ? teeth : teeth.slice(0, 1);
    }
    case 'text': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
      const s = String(raw).trim().slice(0, f.maxLength ?? 80);
      return s || undefined;
    }
  }
}

const parsers = new WeakMap<WidgetSchema, z.ZodType<Record<string, unknown>>>();

/** The zod parser of one widget: keeps unknown keys, coerces what it can and silently drops what it cannot. */
export function widgetParser(def: WidgetSchema): z.ZodType<Record<string, unknown>> {
  const hit = parsers.get(def);
  if (hit) return hit;
  const shape: Record<string, z.ZodType> = {
    formatVersion: z.unknown().transform((v) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : def.version)).optional(),
    _dismissed: z.unknown().transform((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : undefined)).optional(),
  };
  for (const s of def.sections) for (const f of s.fields) shape[f.key] = z.unknown().transform((v) => coerceField(f, v)).optional();
  const parser = z.looseObject(shape) as unknown as z.ZodType<Record<string, unknown>>;
  parsers.set(def, parser);
  return parser;
}

/** Whatever is stored (undefined, an old shape, garbage) → a clean {@link WidgetData}. Never throws. */
export function parseWidgetData(def: WidgetSchema, raw: unknown): WidgetData {
  const empty: WidgetData = { formatVersion: def.version };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  try {
    const parsed = widgetParser(def).parse(raw);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(parsed)) if (v !== undefined) out[k] = v;
    out.formatVersion = typeof out.formatVersion === 'number' ? out.formatVersion : def.version;
    return out as WidgetData;
  } catch {
    return empty;
  }
}

const allFields = (def: WidgetSchema): Field[] => def.sections.flatMap((s) => [...s.fields]);

/** Numbers the computed fields can read: the typed value of every number field. */
function numericInputs(def: WidgetSchema, data: WidgetData): Record<string, number | undefined> {
  const out: Record<string, number | undefined> = {};
  for (const f of allFields(def)) if (f.kind === 'number' || f.kind === 'computed') out[f.key] = typeof data[f.key] === 'number' ? (data[f.key] as number) : undefined;
  return out;
}

/** Has the dentist entered anything? (A computed value alone does not count.) */
export function isFilled(def: WidgetSchema, raw: unknown): boolean {
  const data = parseWidgetData(def, raw);
  return allFields(def).some((f) => data[f.key] !== undefined);
}

/* ---------------------------------------------------------------- interpretation */

export interface FieldResult {
  key: string;
  kind: Field['kind'];
  label: L10n;
  abbr?: string;
  filled: boolean;
  /** The reading used: a number, an option value (list), score total, tooth list or text. */
  value?: number | string | string[];
  /** The reading as text with its unit. */
  display: L10n;
  status: FieldStatus;
  severity?: Severity;
  /** Which side of its norm a number is on, even when a band's tone says "flag" (the pill then still says High or Low). */
  direction?: 'low' | 'high';
  /** Wording from the matching band or option ("Skeletal Class II"). */
  interpretation?: L10n;
  /** True when a computed value stands in for a missing one. */
  derived?: boolean;
  /** "82 ± 2°" or "1–3.5 mm". */
  normText?: string;
  suggest: readonly Sug[];
}

export interface Finding {
  key: string;
  label: L10n;
  text: L10n;
  status: Exclude<FieldStatus, 'normal' | 'none'>;
  severity?: Severity;
}

export interface Reading {
  fields: Record<string, FieldResult>;
  /** Readings outside their norm or flagged, in form order. */
  findings: Finding[];
  /** One line from the readings marked `headline` ("Skeletal Class II · High angle"), if any were entered. */
  headline?: L10n;
  filled: number;
  total: number;
  sections: { id: string; filled: number; total: number; abnormal: number }[];
}

export const STATUS_WORDS: Record<Exclude<FieldStatus, 'none'>, L10n> = {
  normal: both('Normal', 'ضمن المعدل'),
  low: both('Low', 'منخفض'),
  high: both('High', 'مرتفع'),
  flag: both('Flag', 'مهم'),
};

export function normText(norm: Norm, decimals: number, unit?: string): string {
  if ('mean' in norm) {
    const u = unit === '°' || unit === '%' ? unit : unit ? ` ${unit}` : '';
    return `${round(norm.mean, decimals)} ± ${round(norm.sd, decimals)}${u}`;
  }
  return `${round(norm.low, decimals)}–${formatNumber(norm.high, decimals, unit)}`;
}

/** Where a number sits against its norm: below, inside or above, and how far (beyond one SD / one range-width is "marked"). */
export function compareNorm(v: number, norm: Norm): { at: 'low' | 'normal' | 'high'; severity?: Severity } {
  if ('mean' in norm) {
    const lo = norm.mean - norm.sd;
    const hi = norm.mean + norm.sd;
    if (v < lo - 1e-9) return { at: 'low', severity: lo - v > norm.sd + 1e-9 ? 'marked' : 'mild' };
    if (v > hi + 1e-9) return { at: 'high', severity: v - hi > norm.sd + 1e-9 ? 'marked' : 'mild' };
    return { at: 'normal' };
  }
  const width = norm.high - norm.low;
  if (v < norm.low - 1e-9) return { at: 'low', severity: norm.low - v > width + 1e-9 ? 'marked' : 'mild' };
  if (v > norm.high + 1e-9) return { at: 'high', severity: v - norm.high > width + 1e-9 ? 'marked' : 'mild' };
  return { at: 'normal' };
}

const blank = (f: Field): FieldResult => ({ key: f.key, kind: f.kind, label: f.label, abbr: f.abbr, filled: false, display: both(''), status: 'none', suggest: [] });

function readNumber(f: NumberField | ComputedField, v: number, derived: boolean): FieldResult {
  const decimals = f.decimals ?? 1;
  const value = round(v, decimals);
  const cmp = f.norm ? compareNorm(value, f.norm) : undefined;
  const band = (f.bands ?? []).find((b) => (b.when ? condMatches(b.when, value) : false) || (b.at !== undefined && cmp?.at === b.at));
  const status: FieldStatus = band?.tone ?? cmp?.at ?? 'none';
  const severity: Severity | undefined = status === 'flag' ? 'marked' : status === 'low' || status === 'high' ? (cmp?.at === status ? cmp.severity : 'mild') : undefined;
  return {
    ...blank(f),
    filled: true,
    value,
    display: both(formatNumber(value, decimals, f.unit)),
    status,
    severity,
    direction: cmp && cmp.at !== 'normal' ? cmp.at : undefined,
    interpretation: band?.label,
    derived: derived || undefined,
    normText: f.norm ? normText(f.norm, decimals, f.unit) : undefined,
    suggest: band?.suggest ?? [],
  };
}

function readSelect(f: SelectField, raw: unknown): FieldResult {
  const chosen = (Array.isArray(raw) ? raw : [raw]).map((v) => f.options.find((o) => o.value === v)).filter((o): o is SelectOption => !!o);
  if (!chosen.length) return blank(f);
  const flagged = chosen.filter((o) => o.tone === 'flag');
  const status: FieldStatus = flagged.length ? 'flag' : chosen.every((o) => o.tone === 'normal') ? 'normal' : 'none';
  return {
    ...blank(f),
    filled: true,
    value: f.multi ? chosen.map((o) => o.value) : chosen[0].value,
    display: { en: chosen.map((o) => o.label.en).join(', '), ar: chosen.map((o) => o.label.ar).join('، ') },
    status,
    severity: status === 'flag' ? 'marked' : undefined,
    suggest: chosen.flatMap((o) => o.suggest ?? []),
  };
}

function readScore(f: ScoreField, raw: unknown): FieldResult {
  const on = raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {};
  const picked = f.items.filter((it) => on[it.key]);
  if (!picked.length) return blank(f);
  const total = picked.reduce((a, it) => a + (it.weight ?? 1), 0);
  const band = f.bands.find((b) => (b.when ? condMatches(b.when, total) : false));
  const status: FieldStatus = band?.tone ?? 'none';
  return {
    ...blank(f),
    filled: true,
    value: total,
    display: both(String(total)),
    status,
    severity: status === 'flag' ? 'marked' : status === 'low' || status === 'high' ? 'mild' : undefined,
    interpretation: band?.label,
    suggest: band?.suggest ?? [],
  };
}

function readTeeth(f: ToothPickerField, raw: unknown): FieldResult {
  const teeth = Array.isArray(raw) ? (raw as string[]) : [];
  if (!teeth.length) return blank(f);
  const hook = f.interpret?.(teeth);
  const status: FieldStatus = hook?.tone ?? 'none';
  return {
    ...blank(f),
    filled: true,
    value: teeth,
    display: both(teeth.join(', ')),
    status,
    severity: status === 'flag' ? 'marked' : status === 'low' || status === 'high' ? 'mild' : undefined,
    interpretation: hook?.label,
    suggest: hook?.suggest ?? [],
  };
}

/** Read the stored values: status per field, wording, overall findings. `data` may be anything stored (it is parsed first). */
export function interpret(def: WidgetSchema, raw: unknown): Reading {
  const data = parseWidgetData(def, raw);
  const numbers = numericInputs(def, data);
  const fields: Record<string, FieldResult> = {};
  for (const f of allFields(def)) {
    const v = data[f.key];
    let r: FieldResult;
    switch (f.kind) {
      case 'number':
        r = typeof v === 'number' ? readNumber(f, v, false) : blank(f);
        break;
      case 'computed': {
        const own = typeof v === 'number' ? v : undefined;
        const calc = own === undefined ? f.compute(numbers) : undefined;
        r = own !== undefined ? readNumber(f, own, false) : calc !== undefined && Number.isFinite(calc) ? readNumber(f, calc, true) : blank(f);
        // A value worked out from other fields still has to be a believable reading.
        if (r.filled && typeof r.value === 'number' && (r.value < f.min || r.value > f.max)) r = blank(f);
        break;
      }
      case 'select':
        r = readSelect(f, v);
        break;
      case 'score':
        r = readScore(f, v);
        break;
      case 'toothPicker':
        r = readTeeth(f, v);
        break;
      case 'text':
        r = typeof v === 'string' ? { ...blank(f), filled: true, value: v, display: both(v) } : blank(f);
        break;
    }
    fields[f.key] = r;
  }

  const findings: Finding[] = [];
  const headlineParts: L10n[] = [];
  for (const f of allFields(def)) {
    const r = fields[f.key];
    if (!r.filled) continue;
    if (f.headline && r.interpretation && !headlineParts.some((p) => p.en === r.interpretation!.en)) headlineParts.push(r.interpretation);
    if (r.status === 'low' || r.status === 'high' || r.status === 'flag') {
      findings.push({ key: f.key, label: f.label, text: r.interpretation ?? (r.kind === 'select' ? r.display : STATUS_WORDS[r.status === 'flag' && r.direction ? r.direction : r.status]), status: r.status, severity: r.severity });
    }
  }
  const sections = def.sections.map((s) => {
    const rs = s.fields.map((f) => fields[f.key]);
    return {
      id: s.id,
      filled: rs.filter((r) => r.filled).length,
      total: rs.length,
      abnormal: rs.filter((r) => r.status === 'low' || r.status === 'high' || r.status === 'flag').length,
    };
  });
  return {
    fields,
    findings,
    headline: headlineParts.length ? { en: headlineParts.map((l) => l.en).join(' · '), ar: headlineParts.map((l) => l.ar).join(' · ') } : undefined,
    filled: Object.values(fields).filter((r) => r.filled).length,
    total: Object.keys(fields).length,
    sections,
  };
}

/* ---------------------------------------------------------------- table */

const TABLE_HEAD = {
  measure: both('Measure', 'القياس'),
  value: both('Value', 'القيمة'),
  norm: both('Norm', 'المعدل الطبيعي'),
  result: both('Interpretation', 'التفسير'),
};

const abnormal = (s: FieldStatus) => s === 'low' || s === 'high' || s === 'flag';

/**
 * The widget as a table for a slide or the web page: one row per FILLED field (computed values included).
 * Abnormal readings are flagged. The Norm column is left out when none of the rows has one.
 */
export function toTable(def: WidgetSchema, raw: unknown, lang: Lang): { head: string[]; rows: WidgetCell[][]; colW?: number[] } {
  const reading = interpret(def, raw);
  const rows = allFields(def)
    .map((f) => reading.fields[f.key])
    .filter((r) => r.filled);
  const withNorm = rows.some((r) => r.normText);
  const head = [pick(TABLE_HEAD.measure, lang), pick(TABLE_HEAD.value, lang), ...(withNorm ? [pick(TABLE_HEAD.norm, lang)] : []), pick(TABLE_HEAD.result, lang)];
  const body: WidgetCell[][] = rows.map((r) => {
    const flagged = abnormal(r.status);
    const label = pick(r.label, lang) + (r.derived ? (lang === 'ar' ? ' (محسوب)' : ' (calculated)') : '');
    // A chosen option already says what it is (its cell is flagged when it is abnormal), so only numbers get a High / Low word.
    const result = r.interpretation ? pick(r.interpretation, lang) : r.status === 'none' || r.kind === 'select' || r.kind === 'toothPicker' ? '' : pick(STATUS_WORDS[r.status === 'flag' && r.direction ? r.direction : r.status], lang);
    return [label, { text: pick(r.display, lang), flag: flagged }, ...(withNorm ? [r.normText ?? ''] : []), { text: result, flag: flagged && !!result }];
  });
  return { head, rows: body, colW: withNorm ? [3.6, 2.2, 2.4, 3.75] : [4.2, 3.4, 4.35] };
}

/* ---------------------------------------------------------------- suggestions */

export interface Suggested {
  /** Stable id: target, hint and text. The same chip suggested by two readings appears once. */
  id: string;
  target: Sug['target'];
  hint: string[];
  text: string;
  flag: boolean;
  /** Keys of the fields that led to it. */
  from: string[];
}

const hintList = (h: string | readonly string[] | undefined): string[] => (h === undefined ? [] : typeof h === 'string' ? [h] : [...h]);

export const suggestionId = (s: Pick<Sug, 'target' | 'text'> & { hint?: string | readonly string[] }): string =>
  `${s.target}|${hintList(s.hint).join('/').toLowerCase()}|${s.text.toLowerCase()}`;

/** Chips this widget's readings suggest, de-duplicated, in form order. `specialty` drops chips meant for other specialties. */
export function suggestions(def: WidgetSchema, raw: unknown, specialty?: string): Suggested[] {
  const reading = interpret(def, raw);
  const out = new Map<string, Suggested>();
  for (const f of allFields(def)) {
    for (const s of reading.fields[f.key].suggest) {
      if (specialty && s.specialties && !s.specialties.includes(specialty)) continue;
      const id = suggestionId(s);
      const have = out.get(id);
      if (have) {
        if (!have.from.includes(f.key)) have.from.push(f.key);
        continue;
      }
      out.set(id, { id, target: s.target, hint: hintList(s.hint), text: s.text, flag: !!s.flag, from: [f.key] });
    }
  }
  return [...out.values()];
}
