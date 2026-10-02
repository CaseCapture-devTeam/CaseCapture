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

/** A cell of a widget table: plain text, text that is flagged (drawn red on pink), or a heading cell of a group block. */
export type WidgetCell = string | { text: string; flag?: boolean; head?: boolean };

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
  /** Never typed by the dentist and never stored: always worked out (a BMI, a bone margin). Shown as a read-only line. */
  readOnly?: boolean;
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
  /** Usual entries offered while typing (the dentist may still write anything). */
  suggestions?: readonly string[];
  /** Chips this text suggests (a recognised shade, a file system). */
  suggest?: (text: string) => readonly Sug[];
}

/** A gentle prompt (or a pure suggestion) about a whole group, e.g. "MB2 not recorded for an upper first molar: confirm". */
export interface GroupNote {
  key: string;
  /** What the dentist reads; leave out for a note that only carries suggestions. */
  text?: L10n;
  /** `flag` is drawn like an abnormal reading; `info` is a quiet reminder. */
  tone: 'info' | 'flag';
  /** How the note is named in a table (default "Check"): "Impression" for a summary line. */
  label?: L10n;
  suggest?: readonly Sug[];
}

/** One quick choice for a new group (preset canal names for the tooth, …). */
export interface QuickAdd {
  label: string;
  values: Record<string, unknown>;
}

/**
 * A list of groups of fields: the sites of an implant plan, the teeth of an endodontic record, the canals of a tooth.
 * Stored as an array of objects, each with a stable `id` (so reordering and removing never confuses the form) plus its field values.
 * A group may itself hold more repeats (tooth → canals).
 */
export interface RepeatField extends FieldBase {
  kind: 'repeat';
  /** "Site", "Tooth", "Canal": names the group on its add button and its heading. */
  itemLabel: L10n;
  fields: readonly Field[];
  max?: number;
  /** The heading of one group from its own values; the default is "Site 2". */
  heading?: (values: Record<string, unknown>, index: number) => L10n;
  /** Quick-add choices that depend on the PARENT group's values (for a top-level repeat: the widget's own values). */
  quickAdd?: (parent: Record<string, unknown>) => readonly QuickAdd[];
  /** Whole-group reviews; they get this group's values and its siblings'. */
  review?: (values: Record<string, unknown>, siblings: readonly Record<string, unknown>[]) => readonly GroupNote[];
}

export type Field = NumberField | ComputedField | SelectField | ScoreField | ToothPickerField | TextField | RepeatField;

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
  /** Whole-widget reviews that need several fields at once (a risk band, "consistent with myalgia", missing items). */
  review?: (data: Record<string, unknown>) => readonly GroupNote[];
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

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const GROUP_ID = /^[\w-]{1,40}$/;
/** Largest number of groups kept in one list when a field gives no `max`. */
const DEFAULT_GROUPS = 40;

/** Groups of a repeat: each keeps its `id` (made up from its place when it has none), its field values and any simple unknown keys. */
function coerceGroups(f: RepeatField, raw: unknown): unknown {
  const list = Array.isArray(raw) ? raw : [];
  const groups: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  const known = new Set(['id', ...f.fields.map((x) => x.key)]);
  for (const item of list) {
    if (groups.length >= (f.max ?? DEFAULT_GROUPS)) break;
    if (!isRecord(item)) continue;
    let id = typeof item.id === 'string' && GROUP_ID.test(item.id) ? item.id : `g${groups.length + 1}`;
    while (seen.has(id)) id += 'x';
    seen.add(id);
    const g: Record<string, unknown> = { id };
    for (const [k, v] of Object.entries(item)) if (!known.has(k) && (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 200))) g[k] = v;
    for (const sub of f.fields) {
      const v = coerceField(sub, item[sub.key]);
      if (v !== undefined) g[sub.key] = v;
    }
    groups.push(g);
  }
  return groups.length ? groups : undefined;
}

function coerceField(f: Field, raw: unknown): unknown {
  switch (f.kind) {
    case 'repeat':
      return coerceGroups(f, raw);
    case 'number':
    case 'computed': {
      if (f.kind === 'computed' && f.readOnly) return undefined;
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

/** Numbers the computed fields can read: the typed value of every number field of this scope (the widget, or one group). */
function numericInputs(fields: readonly Field[], data: Record<string, unknown>): Record<string, number | undefined> {
  const out: Record<string, number | undefined> = {};
  for (const f of fields) if (f.kind === 'number' || f.kind === 'computed') out[f.key] = typeof data[f.key] === 'number' ? (data[f.key] as number) : undefined;
  return out;
}

/** Does this (already parsed) scope hold anything the dentist entered? A group that only has its id does not. */
function hasEntered(fields: readonly Field[], data: Record<string, unknown>): boolean {
  return fields.some((f) => {
    const v = data[f.key];
    if (v === undefined) return false;
    return f.kind === 'repeat' ? Array.isArray(v) && v.some((g) => isRecord(g) && hasEntered(f.fields, g)) : true;
  });
}

/** Has the dentist entered anything? (A computed value alone does not count; neither does an empty group.) */
export function isFilled(def: WidgetSchema, raw: unknown): boolean {
  return hasEntered(allFields(def), parseWidgetData(def, raw));
}

/* ---------------------------------------------------------------- groups (repeat) */

export type Group = Record<string, unknown> & { id: string };

/** A short random id for a new group (stable for as long as the group lives; reordering never changes it). */
export function newGroupId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const raw = typeof c?.randomUUID === 'function' ? c.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return raw.replace(/[^\w]/g, '').slice(0, 10);
}

/** The list with a new group at the end (nothing happens at `max`). Returns a new list; the input is not changed. */
export function addGroup(list: readonly Group[], values: Record<string, unknown> = {}, max = DEFAULT_GROUPS): Group[] {
  if (list.length >= max) return [...list];
  const taken = new Set(list.map((g) => g.id));
  let id = newGroupId();
  while (taken.has(id)) id = newGroupId();
  return [...list, { ...values, id }];
}

export const removeGroup = (list: readonly Group[], id: string): Group[] => list.filter((g) => g.id !== id);

/** Move one group a step up (-1) or down (+1); the ids of all groups stay as they are. */
export function moveGroup(list: readonly Group[], id: string, delta: -1 | 1): Group[] {
  const i = list.findIndex((g) => g.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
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

/** A group note after the schema's `review` has been run on a group. */
export type ResolvedNote = GroupNote;

/** What one group of a repeat reads like. Groups hold their own field results and, for a nested repeat, their own groups. */
export interface GroupReading {
  id: string;
  index: number;
  heading: L10n;
  /** The group's stored values (parsed). */
  values: Record<string, unknown>;
  fields: Record<string, FieldResult>;
  groups: Record<string, GroupReading[]>;
  findings: Finding[];
  notes: ResolvedNote[];
  /** Number of fields the dentist (or a calculation) filled in this group. */
  filled: number;
}

export interface Reading {
  fields: Record<string, FieldResult>;
  /** Whole-widget prompts and impressions from the schema's `review`. */
  notes: ResolvedNote[];
  /** Groups per repeat field (a repeat's key). Empty for a widget without repeats. */
  groups: Record<string, GroupReading[]>;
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


/** The readings of one scope (the widget, or one group): a result per field, and the groups of every repeat in it. */
export interface Scope {
  fields: Record<string, FieldResult>;
  groups: Record<string, GroupReading[]>;
}

const abnormal = (s: FieldStatus) => s === 'low' || s === 'high' || s === 'flag';

function findingsOf(fields: readonly Field[], results: Record<string, FieldResult>): Finding[] {
  const out: Finding[] = [];
  for (const f of fields) {
    const r = results[f.key];
    if (!r?.filled) continue;
    if (r.status === 'low' || r.status === 'high' || r.status === 'flag') {
      out.push({ key: f.key, label: f.label, text: r.interpretation ?? (r.kind === 'select' ? r.display : STATUS_WORDS[r.status === 'flag' && r.direction ? r.direction : r.status]), status: r.status, severity: r.severity });
    }
  }
  return out;
}

function readGroups(f: RepeatField, raw: unknown): GroupReading[] {
  const list = (Array.isArray(raw) ? raw : []).filter(isRecord);
  return list.map((values, index) => {
    const scope = readScope(f.fields, values);
    return {
      id: String(values.id ?? `g${index + 1}`),
      index,
      heading: f.heading?.(values, index) ?? both(`${f.itemLabel.en} ${index + 1}`, `${f.itemLabel.ar} ${index + 1}`),
      values,
      fields: scope.fields,
      groups: scope.groups,
      findings: findingsOf(f.fields, scope.fields),
      notes: [...(f.review?.(values, list) ?? [])],
      filled: Object.values(scope.fields).filter((r) => r.filled).length,
    };
  });
}

/** Does a group show anything on a slide: a filled field, a FLAGGED (or labelled) prompt, or a filled group inside it? (Quiet prompts are for the form only.) */
export const groupHasContent = (g: GroupReading): boolean => g.filled > 0 || g.notes.some((n) => n.text && (n.tone === 'flag' || n.label)) || Object.values(g.groups).some((gs) => gs.some(groupHasContent));

function readScope(fields: readonly Field[], data: Record<string, unknown>): Scope {
  const numbers = numericInputs(fields, data);
  const results: Record<string, FieldResult> = {};
  const groups: Record<string, GroupReading[]> = {};
  for (const f of fields) {
    const v = data[f.key];
    let r: FieldResult;
    switch (f.kind) {
      case 'number':
        r = typeof v === 'number' ? readNumber(f, v, false) : blank(f);
        break;
      case 'computed': {
        const own = typeof v === 'number' && !f.readOnly ? v : undefined;
        const calc = own === undefined ? f.compute(numbers) : undefined;
        r = own !== undefined ? readNumber(f, own, false) : calc !== undefined && Number.isFinite(calc) ? readNumber(f, calc, !f.readOnly) : blank(f);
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
        r = typeof v === 'string' ? { ...blank(f), filled: true, value: v, display: both(v), suggest: f.suggest?.(v) ?? [] } : blank(f);
        break;
      case 'repeat': {
        const gs = readGroups(f, v);
        groups[f.key] = gs;
        const used = gs.filter(groupHasContent).length;
        r = { ...blank(f), filled: used > 0, value: used, display: both(String(used)) };
        break;
      }
    }
    results[f.key] = r;
  }
  return { fields: results, groups };
}

/** Readings outside their norm, flagged answers and flagged prompts inside this scope's groups (all levels). */
function abnormalInGroups(groups: Record<string, GroupReading[]>): number {
  let n = 0;
  for (const gs of Object.values(groups)) {
    for (const g of gs) n += Object.values(g.fields).filter((r) => abnormal(r.status)).length + g.notes.filter((x) => x.tone === 'flag').length + abnormalInGroups(g.groups);
  }
  return n;
}

/** Read the stored values: status per field, wording, overall findings. `data` may be anything stored (it is parsed first). */
export function interpret(def: WidgetSchema, raw: unknown): Reading {
  const data = parseWidgetData(def, raw);
  const top = allFields(def);
  const { fields, groups } = readScope(top, data);

  const findings = findingsOf(top, fields);
  const headlineParts: L10n[] = [];
  for (const f of top) {
    const r = fields[f.key];
    if (r.filled && f.headline && r.interpretation && !headlineParts.some((p) => p.en === r.interpretation!.en)) headlineParts.push(r.interpretation);
  }
  const sections = def.sections.map((s) => {
    const rs = s.fields.map((f) => fields[f.key]);
    return {
      id: s.id,
      filled: rs.filter((r) => r.filled).length,
      total: rs.length,
      abnormal: rs.filter((r) => abnormal(r.status)).length + s.fields.filter((f) => f.kind === 'repeat').reduce((a, f) => a + abnormalInGroups({ [f.key]: groups[f.key] ?? [] }), 0),
    };
  });
  return {
    fields,
    groups,
    notes: [...(def.review?.(data) ?? [])],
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
  check: both('Check', 'للتأكد'),
};

type TableRow = { r: FieldResult } | { head: L10n } | { note: ResolvedNote };

function collectRows(fields: readonly Field[], scope: Scope): TableRow[] {
  const rows: TableRow[] = [];
  for (const f of fields) {
    if (f.kind === 'repeat') {
      for (const g of scope.groups[f.key] ?? []) {
        if (!groupHasContent(g)) continue;
        rows.push({ head: g.heading }, ...collectRows(f.fields, g));
        for (const n of g.notes) if (n.text && (n.tone === 'flag' || n.label)) rows.push({ note: n });
      }
    } else if (scope.fields[f.key]?.filled) rows.push({ r: scope.fields[f.key] });
  }
  return rows;
}

export interface TableOut {
  head: string[];
  rows: WidgetCell[][];
  colW?: number[];
}

/**
 * Tabulate a list of fields with their readings: one row per FILLED field (computed values included); a repeat becomes one block
 * per group (a heading row, then the group's rows, then its prompts). Abnormal readings are flagged. The Norm column is left out
 * when none of the rows has one.
 */
export function readingTable(fields: readonly Field[], scope: Scope, lang: Lang, notes: readonly ResolvedNote[] = []): TableOut {
  const items: TableRow[] = [...collectRows(fields, scope), ...notes.filter((n) => n.text && (n.tone === 'flag' || n.label)).map((note) => ({ note }))];
  const withNorm = items.some((it) => 'r' in it && it.r.normText);
  const head = [pick(TABLE_HEAD.measure, lang), pick(TABLE_HEAD.value, lang), ...(withNorm ? [pick(TABLE_HEAD.norm, lang)] : []), pick(TABLE_HEAD.result, lang)];
  const cols = head.length;
  const body: WidgetCell[][] = items.map((it) => {
    if ('head' in it) return Array.from({ length: cols }, (_, i): WidgetCell => ({ text: i === 0 ? pick(it.head, lang) : '', head: true }));
    if ('note' in it) {
      const flag = it.note.tone === 'flag';
      return [pick(it.note.label ?? TABLE_HEAD.check, lang), '', ...(withNorm ? [''] : []), { text: pick(it.note.text, lang), flag }];
    }
    const r = it.r;
    const flagged = abnormal(r.status);
    const label = pick(r.label, lang) + (r.derived ? (lang === 'ar' ? ' (محسوب)' : ' (calculated)') : '');
    // A chosen option already says what it is (its cell is flagged when it is abnormal), so only numbers get a High / Low word.
    const result = r.interpretation ? pick(r.interpretation, lang) : r.status === 'none' || r.kind === 'select' || r.kind === 'toothPicker' ? '' : pick(STATUS_WORDS[r.status === 'flag' && r.direction ? r.direction : r.status], lang);
    return [label, { text: pick(r.display, lang), flag: flagged }, ...(withNorm ? [r.normText ?? ''] : []), { text: result, flag: flagged && !!result }];
  });
  return { head, rows: body, colW: withNorm ? [3.6, 2.2, 2.4, 3.75] : [4.2, 3.4, 4.35] };
}

/** The widget as a table for a slide or the web page (see {@link readingTable}). */
export function toTable(def: WidgetSchema, raw: unknown, lang: Lang): TableOut {
  const reading = interpret(def, raw);
  return readingTable(allFields(def), reading, lang, reading.notes);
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
  const offer = (list: readonly Sug[], from: string) => {
    for (const s of list) {
      if (specialty && s.specialties && !s.specialties.includes(specialty)) continue;
      const id = suggestionId(s);
      const have = out.get(id);
      if (have) {
        if (!have.from.includes(from)) have.from.push(from);
        continue;
      }
      out.set(id, { id, target: s.target, hint: hintList(s.hint), text: s.text, flag: !!s.flag, from: [from] });
    }
  };
  const walk = (fields: readonly Field[], scope: Scope) => {
    for (const f of fields) {
      if (f.kind === 'repeat') {
        for (const g of scope.groups[f.key] ?? []) {
          walk(f.fields, g);
          for (const n of g.notes) offer(n.suggest ?? [], `${f.key}.${n.key}`);
        }
      } else offer(scope.fields[f.key]?.suggest ?? [], f.key);
    }
  };
  walk(allFields(def), reading);
  for (const n of reading.notes) offer(n.suggest ?? [], `review.${n.key}`);
  return [...out.values()];
}
