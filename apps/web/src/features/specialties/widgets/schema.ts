/**
 * Clinical widget schema engine. A widget (cephalometric table, bite analysis, risk screen…) is DECLARED as data:
 * sections of fields. This file turns such a declaration into
 *   - a tolerant parser for what is stored on the case          ({@link parseWidgetData}),
 *   - a reading of the values: status, wording, findings       ({@link interpret}),
 *   - a table for slides and the web page                      ({@link toTable}),
 *   - chips to add to the problem list / plan / findings       ({@link suggestions}).
 * Pure and fully typed: no React, no DOM, no storage. All clinical numbers live in the tool files (`tools/<id>.tool.ts`), not here.
 */
import { compareFdi, isValidFdi } from './teeth/numbering';
import { resolveNorm, type PatientInfo, type ReadContext } from './context';
import { resolveInputs, type InputRef, type InputRefs, type Inputs } from './inputs';

export type { InputType, PatientInfo, ReadContext, Sex } from './context';
export type { InputRef, InputRefs, Inputs } from './inputs';

export type Lang = 'en' | 'ar';
/** Wording in both languages. Clinical terms may stay English inside the Arabic text (owner decision). */
export interface L10n {
  en: string;
  ar: string;
}
export const pick = (l: L10n | undefined, lang: Lang): string => (l ? l[lang] || l.en : '');
export const both = (en: string, ar: string = en): L10n => ({ en, ar });

/** How strongly a reading stands out: `normal` (inside its norm), `warn` (outside it), `danger` (a flag or a marked reading). */
export type CellTone = 'normal' | 'warn' | 'danger';

/**
 * A cell of a widget table: plain text, text that is flagged (drawn red on pink), or a heading cell of a group block.
 * The reading cells of `readingTable` also carry what the reading IS (`tone`, `status`, `direction`) so a screen can draw it like the form does;
 * `flag` stays as it was for the exports. A cell with only `flag` reads exactly as before.
 */
export type WidgetCell = string | { text: string; flag?: boolean; head?: boolean; tone?: CellTone; status?: Exclude<FieldStatus, 'none'>; direction?: 'low' | 'high' };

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
  /** Set by the reader, never written in a tool: the suggestion comes from a NORMAL reading (a `tone: 'normal'` option, a band `at: 'normal'`), so it names a finding, not a problem. */
  neutral?: boolean;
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
  /**
   * An extra condition on the field's declared `inputs` (a choice of this tool, a value of another tool). Used with `when` / `at`
   * (both must hold); when an input is missing the band is skipped and the result says which input is missing.
   */
  given?: (x: Inputs) => boolean;
}

/** One norm: `mean ± sd` or a `low` to `high` range. */
export type NormValue = { mean: number; sd: number } | { low: number; high: number };

/** One line of a norm lookup: this norm applies to patients of this sex and/or in this age band (`ageFrom` ≤ age < `ageTo`, in years). */
export interface NormRule {
  sex?: 'male' | 'female';
  ageFrom?: number;
  ageTo?: number;
  norm: NormValue;
  /** Says who the norm is for ("male, 12–15 years"); made up from the rule when left out. */
  label?: L10n;
}

/**
 * A norm that depends on the patient: the first rule that fits the case's patient details wins; when none fits (or the sex / age is
 * not on the case) the `general` norm is used and the form says "general norm".
 */
export interface NormTable {
  general: NormValue;
  rules: readonly NormRule[];
  /**
   * The norms are adult values: from this age (years) they apply; under it, or when the patient's age is not on the case, the number is
   * recorded WITHOUT a norm (no band, no flag, no chip) and the form's quiet note says why. The `general` norm then only stands in for a
   * adult whose sex is not on the case.
   */
  adultFrom?: number;
}

export type Norm = NormValue | NormTable;

/**
 * How a field sits in the form. LAYOUT ONLY: nothing here is stored, read by the norms or the exports, or part of a case; it never
 * changes a key, a norm or a word. Everything is optional: a field with no hint is laid out by its kind.
 */
export interface FieldLayout {
  /** Neighbours with the same id (right / left, upper / lower) sit side by side as one unit that never splits across rows. */
  pair?: string;
  /** Belongs to the field with this key and sits beside it in the same unit: a value and its side ("midline shift" + "shifted to"). */
  with?: string;
  /** Takes the whole row even when its kind would not (a number that needs room for a long reading). */
  full?: boolean;
  /** The short head of this field inside its pair ("Right", "Upper", "Systolic"): over its column of the matrix or over its box. Needed for a pair to be drawn as one grid / one row. */
  caption?: L10n;
  /** The name of the whole pair when its labels do not share one ("Crowding (+) / spacing (−)"); set on the first field of the pair. */
  title?: L10n;
  /** The pair is the patient's right / left: its order never flips in a right-to-left page (as on the tooth chart). */
  side?: boolean;
}

interface FieldBase {
  key: string;
  label: L10n;
  /** Layout hints (see {@link FieldLayout}). */
  layout?: FieldLayout;
  /** Extra rules this field applies in code, written for the owner's review (docs/clinical-norms.md only). */
  docRules?: readonly string[];
  /** Short name for tight places (a table cell, a pill), e.g. "SNA". */
  abbr?: string;
  help?: L10n;
  /** Where the norm / threshold comes from (shown to the owner in docs/clinical-norms.md). */
  source?: string;
  /** Count this reading in the widget's one-line headline. */
  headline?: boolean;
  /**
   * "Hidden but kept": the key stays in the schema (so it parses, round-trips and is never lost, and other fields may still read it),
   * but it is not drawn in the form, the slides, the web page or the findings. For a key that a later version replaced with a better
   * control (see `ProposalField.legacyKey`).
   */
  hidden?: boolean;
  /**
   * "Hidden for new input" (a dentist's template hides the field): it is not drawn in the form, the slides or the web page while the case
   * holds no value for it. A case that already holds a value still shows and exports it, so nothing a dentist entered ever disappears.
   * Set only by the effective schema of a template (`customSchema.ts`); a tool file never sets it.
   */
  softHidden?: boolean;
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
  /** Typed inputs the bands (`Band.given`) or a calculation read: this tool's own choices and numbers, or values of another tool. */
  inputs?: InputRefs;
  /**
   * A DERIVED DEFAULT for a number: while the dentist has not typed one, the number is COPIED from another tool of the case (the overjet the
   * cephalometric report gave). Nothing is stored for it; his typed value always wins (bands, flags and chips are then read on that value). The
   * reading says where the value came from (`FieldResult.derivedFrom`) and, when his own number differs from what the source says now, what the
   * source says (`sourceNow`).
   */
  derive?: NumberDerive;
  /**
   * The sign names two opposite conditions (crowding / spacing, overjet / reverse overjet): the form shows two chips above the box, and the box
   * takes the size only (no minus key needed). What is STORED is the same signed number as ever (positive = `pos`, negative = `neg`), so bands,
   * exports, other tools and old cases are unchanged. For a measurement copied as printed (a cephalometric angle) this is never used.
   */
  sign?: { pos: L10n; neg: L10n };
}

/** A number copied from a number of another tool (see {@link NumberField.derive}). The input is optional: without the tool the field is an ordinary empty number. */
export interface NumberDerive {
  from: { tool: string; label: L10n };
  input: InputRef;
}

/** Derived from other fields; used only while the dentist has not typed a value of their own. */
export interface ComputedField extends Omit<NumberField, 'kind'> {
  kind: 'computed';
  from: readonly string[];
  /**
   * `v` holds the numbers typed in this tool (for the keys in `from`); `x` holds the declared `inputs`. When any required input is
   * missing `compute` is not called and the result names what is missing: nothing is ever guessed.
   */
  compute: (v: Record<string, number | undefined>, x: Inputs) => number | undefined;
  /** Never typed by the dentist and never stored: always worked out (a BMI, a bone margin). Shown as a read-only line. */
  readOnly?: boolean;
}

export interface SelectOption {
  value: string;
  label: L10n;
  /** Taken away by a dentist's template: not offered for new input, but still drawn (and exported) when the case holds it. */
  retired?: boolean;
  /** `flag` marks a finding worth a red cell; `normal` marks the expected answer. */
  tone?: 'normal' | 'flag';
  suggest?: readonly Sug[];
}
export interface SelectField extends FieldBase {
  kind: 'select';
  multi?: boolean;
  options: readonly SelectOption[];
  /**
   * A DERIVED DEFAULT: while the dentist has not chosen, the value is worked out from another tool of the case (the skeletal class from the
   * cephalometric analysis). Stored exactly like a plain choice: not chosen = no key; his pick stores the value; "use the other tool's value"
   * deletes the key. The reading says where the value came from (`FieldResult.derivedFrom`) and, when his pick differs from what the source
   * says now, what the source says (`sourceNow`). The options of such a field carry no `suggest` chips (the source tool keeps them). Single choice only.
   */
  derive?: Derive;
}

/** How a choice is filled in from another tool. Every input from another tool is optional: without the tool the field is an ordinary empty choice. */
export interface Derive {
  /** The tool the value comes from, and how the form names it ("ceph"). */
  from: { tool: string; label: L10n };
  inputs: InputRefs;
  /** The value (one of the options) and why, from the inputs. `undefined` = nothing to say (a missing or ungraded source). */
  rule: (x: Inputs, ctx?: ReadContext) => { value: string; reason?: L10n; /** The measure and its value alone ("FMA 33°"): the short line of the compact row. `reason` is the long sentence. */ basis?: L10n } | undefined;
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

/**
 * A calendar date (`kind: 'date'`, stored `YYYY-MM-DD`) or a time of day (`kind: 'time'`, stored `HH:MM`, 24 hours). The form uses the browser's
 * own date / time input. A stored text that was typed before the field existed still reads when it is a real date or time written
 * this way (also with Arabic digits, a `T` between date and time, or a slash); anything else is kept aside as "kept but not used".
 */
export interface DateField extends FieldBase {
  kind: 'date' | 'time';
  /** Earliest / latest accepted value, in the same format (an entry check, not a norm). */
  min?: string;
  max?: string;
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

/** How the dentist settled a proposed value. `chosen`: there was no suggestion at the time. */
export type ProposalDecision = 'accepted' | 'overridden' | 'chosen';

/** What is stored for a proposal field: ALWAYS the dentist's choice, plus how it came about. */
export interface StoredProposal {
  value: string;
  decision: ProposalDecision;
  /** What the app suggested when the dentist decided (absent when it had nothing to suggest). */
  suggested?: string;
}

/**
 * A classification the app PROPOSES and the dentist CONFIRMS ("Suggested: Grade B, because bone loss / age = 0.6").
 * `propose` runs on the declared `inputs` only when all required ones are there. The suggestion is shown, never stored by itself:
 * the stored value is the dentist's choice (accepted with one tap, or another option) and exports print that choice only.
 */
export interface ProposalField extends FieldBase {
  kind: 'proposal';
  options: readonly SelectOption[];
  inputs: InputRefs;
  propose: (x: Inputs, ctx: ReadContext | undefined) => { value: string; reason: L10n } | undefined;
  /**
   * The key of an older `select` field of the same group that asked the same question with the same option values (give it
   * `hidden: true`). While this field has no value of its own, that older value is read as the dentist's own choice
   * (`decision: 'chosen'`), so an old case shows, exports and suggests exactly what it did before. Nothing is rewritten in storage.
   */
  legacyKey?: string;
}

export type Field = NumberField | ComputedField | SelectField | ScoreField | ToothPickerField | TextField | DateField | RepeatField | ProposalField;

export interface Section {
  id: string;
  title: L10n;
  fields: readonly Field[];
  /** Layout only: the section is a run of points ("pts" rows of an index): its header carries their running total. (A section of yes / no scores always does.) */
  scoreSum?: boolean;
}

/**
 * A named group of measurements of one tool (a cephalometric analysis: Steiner, Tweed…). A measurement in several sets keeps ONE key and
 * one stored value. A field of the tool that is in no set is always shown. Values of sets the dentist did not choose are kept, never
 * deleted; they only stay out of the form, the readings and the exports.
 */
export interface AnalysisSet {
  id: string;
  label: L10n;
  /** Keys of the tool's top-level fields that belong to this set. */
  fields: readonly string[];
  /** Where the set comes from (for docs/clinical-norms.md). */
  source?: string;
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
  /** Several named analyses over the same fields; the dentist ticks which ones to use (see {@link AnalysisSet}). */
  sets?: readonly AnalysisSet[];
  /** The sets that are on until the dentist chooses. Default: the first set. */
  defaultSets?: readonly string[];
  /**
   * Set by a dentist's template that changed the default sets: the sets a record that already holds values (and never stored its own
   * `_sets`) is read with. So changing the default for NEW cases never re-words a case that was entered under the standard default.
   */
  legacyDefaultSets?: readonly string[];
  /**
   * Keys of top-level fields whose standard thresholds are used by this tool's own code (a review prompt that says "BMI over 35", a
   * proposal that says "Class I is 0° to 4°"). A dentist's template cannot edit the norms or band limits of these fields: the wording
   * of the rule would contradict the number in force; the same goes for a field whose bands carry published advice (INR 4, HbA1c 7). (Fields
   * that a proposal reads through its `inputs` count automatically.)
   */
  fixedReads?: readonly string[];
  /** Set by a dentist's template that edited norms or band limits: the name readings are stamped with (`custom`). */
  normSet?: string;
  /** Whole-widget reviews that need several fields at once (a risk band, "consistent with myalgia", missing items). */
  review?: (data: Record<string, unknown>, ctx?: ReadContext) => readonly GroupNote[];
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

const westernDigits = (s: string): string =>
  s
    .trim()
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EXT_ARABIC_INDIC.indexOf(d)));

/** "2024-03-05", "2024/3/5", "2024-03-05T14:30" (the time part is ignored), Arabic digits → "2024-03-05" if it is a real calendar date; else undefined. */
export function parseDate(x: unknown): string | undefined {
  if (typeof x !== 'string') return undefined;
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]\d{1,2}:\d{2}.*)?$/.exec(westernDigits(x));
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1000 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return undefined;
  return `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** "14:30", "9:05", "٠٩:٠٥", "2024-03-05T14:30" → "14:30" (24 hours) if it is a real time of day; else undefined. */
export function parseTime(x: unknown): string | undefined {
  if (typeof x !== 'string') return undefined;
  const m = /^(?:\d{4}-\d{1,2}-\d{1,2}[T\s])?(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(westernDigits(x));
  if (!m) return undefined;
  const [h, mi] = [Number(m[1]), Number(m[2])];
  if (h > 23 || mi > 59) return undefined;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

export const round = (n: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
};

/** The units the tools use, in Arabic. A unit that is not here (a symbol such as ° or %) is written as it is. */
export const UNITS_AR: Readonly<Record<string, string>> = {
  mm: 'مم',
  cm: 'سم',
  kg: 'كغ',
  'kg/m²': 'كغ/م²',
  mmHg: 'mmHg', // kept as it is: the clinical abbreviation Arabic texts use
  Ncm: 'Ncm', // kept as it is: the clinical abbreviation Arabic texts use
  min: 'دقيقة',
  h: 'ساعة',
  days: 'يوم',
  weeks: 'أسبوع',
  months: 'شهر',
  years: 'سنة',
  pts: 'نقطة',
};

/** A unit in the language of the reading ("mm" becomes "مم" in Arabic). */
export const localUnit = (unit: string, lang: Lang = 'en'): string => (lang === 'ar' ? UNITS_AR[unit] ?? unit : unit);

/** Value text with its unit: "84°", "3.5 mm", "55%"; the unit is written in Arabic when `lang` is 'ar'. */
export function formatNumber(n: number, decimals: number, unit?: string, lang: Lang = 'en'): string {
  const s = String(round(n, decimals));
  if (!unit) return s;
  return unit === '°' || unit === '%' ? s + unit : `${s} ${localUnit(unit, lang)}`;
}

export function condMatches(c: Cond, v: number): boolean {
  return (c.lt === undefined || v < c.lt) && (c.lte === undefined || v <= c.lte) && (c.gt === undefined || v > c.gt) && (c.gte === undefined || v >= c.gte);
}

/* ---------------------------------------------------------------- stored data */

/**
 * What is stored on the case for one tool: a version, the field values, the dentist's choices about the tool and any keys this app does
 * not know (kept untouched, so data written by a newer version or a customised template survives a load and save).
 */
export type WidgetData = {
  formatVersion: number;
  _dismissed?: string[];
  /** The analysis sets the dentist ticked. Missing = the tool's default sets. Values of unticked sets stay in the data. */
  _sets?: string[];
  /** The set of norms the readings were interpreted with. Missing = {@link STANDARD_NORM_SET}. */
  _normSet?: string;
  /** Values that could not be used (outside the allowed range, a choice that does not exist…), kept exactly as they were. */
  _flagged?: Record<string, unknown>;
} & Record<string, unknown>;

/** The norms of docs/clinical-norms.md. A dentist's own norms get another name (a later Settings tab). */
export const STANDARD_NORM_SET = 'standard';

const META_KEYS = new Set(['formatVersion', '_dismissed', '_sets', '_normSet', '_flagged']);
const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const GROUP_ID = /^[\w-]{1,40}$/;
/** Largest number of groups kept in one list when a field gives no `max`. */
const DEFAULT_GROUPS = 40;

/** A copy of any stored value that is plain JSON (what unknown keys are made of); undefined for anything else. */
function jsonSafe(v: unknown, depth = 0): unknown {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (depth > 12) return undefined;
  if (Array.isArray(v)) return v.map((x) => jsonSafe(x, depth + 1) ?? null);
  if (isRecord(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '__proto__') continue;
      const y = jsonSafe(x, depth + 1);
      if (y !== undefined) out[k] = y;
    }
    return out;
  }
  return undefined;
}

const safeRecord = (v: unknown): Record<string, unknown> => (isRecord(v) ? (jsonSafe(v) as Record<string, unknown>) : {});

/** One field read from what was stored: the clean value (if any), and whatever part of the stored value could not be used. */
interface Coerced {
  value?: unknown;
  rejected?: unknown;
}

const isEmptyRaw = (raw: unknown): boolean => raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim());

/** Groups of a repeat: each keeps its `id` (made up from its place when it has none), its field values and EVERY other key it holds. */
function coerceGroups(f: RepeatField, raw: unknown): Coerced {
  if (raw === undefined || raw === null) return {};
  if (!Array.isArray(raw)) return { rejected: [jsonSafe(raw) ?? null] };
  const groups: Record<string, unknown>[] = [];
  const rejected: unknown[] = [];
  const seen = new Set<string>();
  const known = new Set(['id', '_flagged', ...f.fields.map((x) => x.key)]);
  for (const item of raw) {
    if (!isRecord(item) || groups.length >= (f.max ?? DEFAULT_GROUPS)) {
      // not a group, or beyond the maximum: kept aside, never thrown away
      const safe = jsonSafe(item);
      if (safe !== undefined) rejected.push(safe);
      continue;
    }
    let id = typeof item.id === 'string' && GROUP_ID.test(item.id) ? item.id : `g${groups.length + 1}`;
    while (seen.has(id)) id += 'x';
    seen.add(id);
    const g: Record<string, unknown> = { id };
    for (const [k, v] of Object.entries(item)) {
      if (known.has(k) || k === '__proto__') continue;
      const y = jsonSafe(v);
      if (y !== undefined) g[k] = y;
    }
    const { values, flagged } = coerceKnown(f.fields, item, safeRecord(item._flagged));
    Object.assign(g, values);
    if (Object.keys(flagged).length) g._flagged = flagged;
    groups.push(g);
  }
  return { value: groups.length ? groups : undefined, rejected: rejected.length ? rejected : undefined };
}

function coerceField(f: Field, raw: unknown): Coerced {
  switch (f.kind) {
    case 'repeat':
      return coerceGroups(f, raw);
    case 'number':
    case 'computed': {
      if (f.kind === 'computed' && f.readOnly) return {};
      if (isEmptyRaw(raw)) return {};
      const n = parseNumber(raw);
      if (n === undefined || n < f.min || n > f.max) return { rejected: jsonSafe(raw) };
      return { value: round(n, 3) };
    }
    case 'select': {
      if (isEmptyRaw(raw)) return {};
      const valid = new Set(f.options.map((o) => o.value));
      const list = Array.isArray(raw) ? raw : [raw];
      const kept: string[] = [];
      const bad: unknown[] = [];
      for (const v of list) {
        const s = String(v);
        if (valid.has(s)) {
          if (!kept.includes(s)) kept.push(s);
        } else if (!(typeof v === 'string' && !v.trim())) bad.push(jsonSafe(v) ?? null);
      }
      if (!f.multi && kept.length > 1) bad.push(...kept.slice(1));
      const rejected = bad.length ? (f.multi || Array.isArray(raw) ? bad : bad[0]) : undefined;
      return { value: kept.length ? (f.multi ? kept : kept[0]) : undefined, rejected };
    }
    case 'score': {
      if (raw === undefined || raw === null) return {};
      if (!isRecord(raw)) return { rejected: jsonSafe(raw) };
      const on: Record<string, boolean> = {};
      const bad: Record<string, unknown> = {};
      const items = new Set(f.items.map((it) => it.key));
      for (const [k, v] of Object.entries(raw)) {
        if (k === '__proto__') continue;
        if (items.has(k)) {
          if (v === true || v === 'true' || v === 1 || v === '1') on[k] = true;
          else if (!(v === false || v === 'false' || v === 0 || v === '0' || v === null || v === '')) bad[k] = jsonSafe(v) ?? null;
        } else bad[k] = jsonSafe(v) ?? null;
      }
      return { value: Object.keys(on).length ? on : undefined, rejected: Object.keys(bad).length ? bad : undefined };
    }
    case 'toothPicker': {
      if (isEmptyRaw(raw)) return {};
      const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,;]+/) : [raw];
      const bad: unknown[] = [];
      const good: string[] = [];
      for (const t of list) {
        const s = String(t).trim();
        if (!s) continue;
        if (isValidFdi(s)) good.push(s);
        else bad.push(jsonSafe(t) ?? null);
      }
      let teeth = [...new Set(good)].sort(compareFdi);
      if (!f.many && teeth.length > 1) {
        bad.push(...teeth.slice(1));
        teeth = teeth.slice(0, 1);
      }
      return { value: teeth.length ? teeth : undefined, rejected: bad.length ? bad : undefined };
    }
    case 'text': {
      if (raw === undefined || raw === null) return {};
      if (typeof raw !== 'string' && typeof raw !== 'number') return { rejected: jsonSafe(raw) };
      const full = String(raw).trim();
      if (!full) return {};
      const cut = full.slice(0, f.maxLength ?? 80);
      return { value: cut, rejected: cut.length < full.length ? full : undefined };
    }
    case 'date':
    case 'time': {
      if (isEmptyRaw(raw)) return {};
      const v = f.kind === 'date' ? parseDate(raw) : parseTime(raw);
      if (v === undefined || (f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) return { rejected: jsonSafe(raw) };
      return { value: v };
    }
    case 'proposal': {
      if (isEmptyRaw(raw)) return {};
      const valid = new Set(f.options.map((o) => o.value));
      const rec = isRecord(raw) ? raw : { value: raw };
      const value = typeof rec.value === 'string' ? rec.value : undefined;
      if (value === undefined || !valid.has(value)) return { rejected: jsonSafe(raw) };
      const decision: ProposalDecision = rec.decision === 'accepted' || rec.decision === 'overridden' ? rec.decision : 'chosen';
      const out: StoredProposal = { value, decision };
      if (typeof rec.suggested === 'string' && valid.has(rec.suggested) && decision !== 'chosen') out.suggested = rec.suggested;
      return { value: out };
    }
  }
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The known fields of one scope (the tool, or one group), read from what was stored. Anything a field cannot use is not lost: it is
 * returned in `flagged` (kept as it was) and shown to the dentist as "kept but not used". A value kept earlier (`previous`) is carried on,
 * and taken back into the field when the field accepts it now (a widened range, a new option).
 */
function coerceKnown(fields: readonly Field[], raw: Record<string, unknown>, previous: Record<string, unknown>): { values: Record<string, unknown>; flagged: Record<string, unknown> } {
  const values: Record<string, unknown> = {};
  const flagged: Record<string, unknown> = {};
  const keys = new Set<string>();
  for (const f of fields) {
    keys.add(f.key);
    const c = coerceField(f, raw[f.key]);
    const had = previous[f.key];
    if (c.value !== undefined) values[f.key] = c.value;
    let rejected = c.rejected;
    if (had !== undefined) {
      if (f.kind === 'repeat') {
        const list = [...(Array.isArray(had) ? had : [had]), ...(Array.isArray(rejected) ? rejected : rejected === undefined ? [] : [rejected])];
        rejected = list.filter((x, i) => list.findIndex((y) => sameJson(x, y)) === i);
      } else if (c.value === undefined) {
        // nothing usable now: try again with what was kept (the schema may accept it by now)
        const again = coerceField(f, had);
        if (again.value !== undefined) {
          values[f.key] = again.value;
          rejected = rejected ?? again.rejected;
        } else rejected = rejected ?? had;
      } else if (Array.isArray(c.value) && Array.isArray(had)) {
        // a list (several choices, several teeth): add back the kept entries that are accepted now
        const again = coerceField(f, had);
        if (Array.isArray(again.value)) values[f.key] = [...new Set([...(c.value as string[]), ...(again.value as string[])])];
        rejected = rejected ?? again.rejected;
      } else rejected = rejected ?? had;
    }
    if (rejected !== undefined) flagged[f.key] = rejected;
  }
  // kept values of keys this scope no longer has a field for
  for (const [k, v] of Object.entries(previous)) if (!keys.has(k)) flagged[k] = v;
  return { values, flagged };
}

const allFields = (def: WidgetSchema): Field[] => def.sections.flatMap((s) => [...s.fields]);

/** Whatever is stored (undefined, an old shape, garbage) → a clean {@link WidgetData}. Never throws, never loses a value (see `_flagged`). */
export function parseWidgetData(def: WidgetSchema, raw: unknown): WidgetData {
  const empty: WidgetData = { formatVersion: def.version };
  if (!isRecord(raw)) return empty;
  try {
    const fields = allFields(def);
    const known = new Set(fields.map((f) => f.key));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k === '__proto__' || known.has(k) || META_KEYS.has(k)) continue;
      const y = jsonSafe(v);
      if (y !== undefined) out[k] = y;
    }
    const { values, flagged } = coerceKnown(fields, raw, safeRecord(raw._flagged));
    Object.assign(out, values);
    out.formatVersion = typeof raw.formatVersion === 'number' && Number.isFinite(raw.formatVersion) && raw.formatVersion >= 1 ? Math.floor(raw.formatVersion) : def.version;
    if (Array.isArray(raw._dismissed)) out._dismissed = raw._dismissed.filter((x): x is string => typeof x === 'string').slice(0, 200);
    if (Array.isArray(raw._sets)) out._sets = [...new Set(raw._sets.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 40))].slice(0, 40);
    if (typeof raw._normSet === 'string' && raw._normSet.trim() && raw._normSet.length <= 40) out._normSet = raw._normSet.trim();
    if (Object.keys(flagged).length) out._flagged = flagged;
    return out as WidgetData;
  } catch {
    return empty;
  }
}

/** The norm set a tool's data was interpreted with. */
export const normSetOf = (data: Pick<WidgetData, '_normSet'> | undefined): string => data?._normSet ?? STANDARD_NORM_SET;

/* ---------------------------------------------------------------- analysis sets */

/** The ids of the sets in use: what the dentist ticked (unknown ids ignored), else the tool's default sets. [] when the tool has no sets. */
export function activeSetIds(def: WidgetSchema, data: { _sets?: unknown } | undefined): string[] {
  const sets = def.sets ?? [];
  if (!sets.length) return [];
  const ids = new Set(sets.map((s) => s.id));
  if (Array.isArray(data?._sets)) return (data._sets as unknown[]).filter((x): x is string => typeof x === 'string' && ids.has(x));
  const base = def.legacyDefaultSets && holdsValues(data) ? def.legacyDefaultSets : def.defaultSets;
  const wanted = (base ?? [sets[0].id]).filter((id) => ids.has(id));
  return wanted.length ? wanted : [sets[0].id];
}

/** Does this stored object hold any value of the dentist (not just its own bookkeeping keys)? */
export const holdsValues = (data: object | undefined): boolean => !!data && Object.entries(data).some(([k, v]) => !META_KEYS.has(k) && v !== undefined);

/** The keys of the top-level fields to show: those in no set, and those of the sets in use. `undefined` when the tool has no sets (all fields). */
export function activeKeys(def: WidgetSchema, data: { _sets?: unknown } | undefined): ReadonlySet<string> | undefined {
  if (!def.sets?.length) return undefined;
  const inSets = new Set(def.sets.flatMap((s) => s.fields));
  const on = new Set(allFields(def).filter((f) => !inSets.has(f.key)).map((f) => f.key));
  const chosen = new Set(activeSetIds(def, data));
  for (const s of def.sets) if (chosen.has(s.id)) for (const k of s.fields) on.add(k);
  return on;
}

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
  /** A choice whose value comes from another tool because the dentist has not chosen (see {@link Derive}): where it came from and why. */
  derivedFrom?: { tool: string; label: L10n; reason?: L10n; basis?: L10n };
  /** A choice the dentist made that differs from what its source tool says now. */
  sourceNow?: { value: string; label: L10n; reason?: L10n };
  /** "82 ± 2°" or "1–3.5 mm". */
  normText?: string;
  /** The same norm with its unit written in Arabic. */
  normTextAr?: string;
  /** Only for a norm that depends on sex / age: `matched` = a rule fitted this patient, `general` = none did, so the general norm was used. */
  normBasis?: 'matched' | 'general';
  /** Who a matched sex / age norm is for ("male, 12–15 years"). */
  normLabel?: L10n;
  /** The field is in an analysis set the dentist did not choose, or is declared `hidden`: its value is kept but it stays out of the form, readings and exports. */
  hidden?: boolean;
  /** Required inputs (of this tool or of another) that are not there, so a calculation, band or proposal could not run. */
  missing?: L10n[];
  /** Proposal fields: what the app suggests and what the dentist did with it. */
  proposal?: ProposalReading;
  suggest: readonly Sug[];
}

/** The suggestion of a proposal field and how it stands against the dentist's stored choice. */
export interface ProposalReading {
  suggested?: { value: string; label: L10n; reason: L10n };
  /** How the stored value came about; absent while the dentist has not chosen. */
  decision?: ProposalDecision;
  /** The dentist's value is not the current suggestion (they chose another, or the inputs changed after they accepted). */
  differs: boolean;
}

/** A stored value that could not be used, shown as "kept but not used". */
export interface FlaggedItem {
  key: string;
  label: L10n;
  /** What was stored, exactly. */
  raw: unknown;
  /** The same as short text for the screen. */
  text: string;
  reason: 'range' | 'choice' | 'format' | 'items';
  min?: number;
  max?: number;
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
  /** Stored values of this group that could not be used (kept as they were). */
  flagged: FlaggedItem[];
}

export interface Reading {
  fields: Record<string, FieldResult>;
  /** Stored values that could not be used (kept as they were). */
  flagged: FlaggedItem[];
  /** The analysis sets of the tool, when it has any, and which are in use. */
  sets?: { available: readonly AnalysisSet[]; selected: string[]; isDefault: boolean };
  /** The norms the readings were made with ("standard"). */
  normSet: string;
  /** Whole-widget prompts and impressions from the schema's `review`. */
  notes: ResolvedNote[];
  /** Groups per repeat field (a repeat's key). Empty for a widget without repeats. */
  groups: Record<string, GroupReading[]>;
  /** Readings outside their norm or flagged, in form order. */
  findings: Finding[];
  /** One line from the readings marked `headline` ("Skeletal Class II · High angle"), if any were entered. */
  headline?: L10n;
  /** Fields the dentist (or a calculation) filled in: a value taken from another tool by default is not counted here. */
  filled: number;
  /** Fields whose value is taken from another tool because the dentist has not chosen (see {@link Derive}). */
  derived: number;
  total: number;
  sections: { id: string; filled: number; derived: number; total: number; abnormal: number }[];
}

export const STATUS_WORDS: Record<Exclude<FieldStatus, 'none'>, L10n> = {
  normal: both('Normal', 'ضمن المعدل'),
  low: both('Low', 'منخفض'),
  high: both('High', 'مرتفع'),
  flag: both('Flag', 'مهم'),
};

export function normText(norm: NormValue, decimals: number, unit?: string, lang: Lang = 'en'): string {
  if ('mean' in norm) {
    const u = unit === '°' || unit === '%' ? unit : unit ? ` ${localUnit(unit, lang)}` : '';
    return `${round(norm.mean, decimals)} ± ${round(norm.sd, decimals)}${u}`;
  }
  return `${round(norm.low, decimals)}–${formatNumber(norm.high, decimals, unit, lang)}`;
}

/** Where a number sits against its norm: below, inside or above, and how far (beyond one SD / one range-width is "marked"). */
export function compareNorm(v: number, norm: NormValue): { at: 'low' | 'normal' | 'high'; severity?: Severity } {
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

/** The norm of a number field for this patient, without a value: its text, and whether a sex / age rule fitted or the general norm stands in. */
export function fieldNorm(f: Pick<NumberField, 'norm' | 'decimals' | 'unit'>, patient?: PatientInfo): { norm?: NormValue; text?: string; textAr?: string; basis?: 'matched' | 'general'; label?: L10n } {
  const rn = resolveNorm(f.norm, patient);
  if (!rn.norm) return {};
  return { norm: rn.norm, text: normText(rn.norm, f.decimals ?? 1, f.unit), textAr: normText(rn.norm, f.decimals ?? 1, f.unit, 'ar'), basis: rn.basis === 'fixed' ? undefined : rn.basis, label: rn.label };
}

function readNumber(f: NumberField | ComputedField, v: number, derived: boolean, ctx: ReadContext | undefined, inp: ReturnType<typeof resolveInputs>): FieldResult {
  const decimals = f.decimals ?? 1;
  const value = round(v, decimals);
  const fn = fieldNorm(f, ctx?.patient);
  const cmp = fn.norm ? compareNorm(value, fn.norm) : undefined;
  const ready = !inp.missing.length;
  const band = (f.bands ?? []).find((b) => {
    const base = b.when || b.at !== undefined ? (b.when ? condMatches(b.when, value) : false) || (b.at !== undefined && cmp?.at === b.at) : b.given !== undefined;
    return base && (!b.given || (ready && b.given(inp.values)));
  });
  const status: FieldStatus = band?.tone ?? cmp?.at ?? 'none';
  const severity: Severity | undefined = status === 'flag' ? 'marked' : status === 'low' || status === 'high' ? (cmp?.at === status ? cmp.severity : 'mild') : undefined;
  return {
    ...blank(f),
    filled: true,
    value,
    display: both(formatNumber(value, decimals, f.unit), formatNumber(value, decimals, f.unit, 'ar')),
    status,
    severity,
    direction: cmp && cmp.at !== 'normal' ? cmp.at : undefined,
    interpretation: band?.label,
    derived: derived || undefined,
    normText: fn.text,
    normTextAr: fn.textAr,
    normBasis: fn.basis,
    normLabel: fn.basis === 'matched' ? fn.label : undefined,
    missing: inp.missing.length && f.bands?.some((b) => b.given) ? inp.missing : undefined,
    suggest: asNeutral(band?.suggest, (band?.tone ?? (band?.at === 'normal' ? 'normal' : undefined)) === 'normal'),
  };
}

/**
 * A choice with a derived default: the dentist's own pick reads as always (and says what the source tool would give, when that differs); with no
 * pick the source's value is read, marked as such. It counts as a value for tables, exports and other tools, but never as data of the tool itself.
 */
function withDerived(f: SelectField, d: Derive, own: FieldResult, inp: ReturnType<typeof resolveInputs>, ctx: ReadContext | undefined): FieldResult {
  const got = d.rule(inp.values, ctx);
  const option = got && f.options.find((o) => o.value === got.value);
  if (!got || !option) return own;
  if (own.filled) return own.value === got.value ? own : { ...own, sourceNow: { value: got.value, label: option.label, reason: got.reason } };
  return { ...readSelect(f, got.value), suggest: [], derivedFrom: { tool: d.from.tool, label: d.from.label, reason: got.reason, ...(got.basis ? { basis: got.basis } : {}) } };
}

/**
 * A number with a derived default: his typed number reads as always (and says what the source tool gives when that differs); with none typed the
 * source's number is read in its place, marked as such, graded on its own value. Like a derived choice it counts as a value for tables, exports and
 * other tools, but never as data of the tool itself.
 */
function withDerivedNumber(f: NumberField, d: NumberDerive, own: FieldResult, raw: unknown, ctx: ReadContext | undefined, inp: ReturnType<typeof resolveInputs>): FieldResult {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < f.min || raw > f.max) return own;
  const decimals = f.decimals ?? 1;
  const got = round(raw, decimals);
  if (own.filled) {
    if (typeof own.value !== 'number' || own.value === got) return own;
    const shown = both(formatNumber(got, decimals, f.unit), formatNumber(got, decimals, f.unit, 'ar'));
    return { ...own, sourceNow: { value: String(got), label: shown } };
  }
  return { ...readNumber(f, got, false, ctx, inp), derivedFrom: { tool: d.from.tool, label: d.from.label } };
}

/** The suggestions of a reading, marked as naming a finding when the reading was normal (see `Sug.neutral`). */
const asNeutral = (list: readonly Sug[] | undefined, normal: boolean): readonly Sug[] => (!list ? [] : normal ? list.map((s) => ({ ...s, neutral: true })) : list);

function readSelect(f: SelectField | ProposalField, raw: unknown): FieldResult {
  const chosen = (Array.isArray(raw) ? raw : [raw]).map((v) => f.options.find((o) => o.value === v)).filter((o): o is SelectOption => !!o);
  if (!chosen.length) return blank(f);
  const flagged = chosen.filter((o) => o.tone === 'flag');
  const status: FieldStatus = flagged.length ? 'flag' : chosen.every((o) => o.tone === 'normal') ? 'normal' : 'none';
  return {
    ...blank(f),
    filled: true,
    value: f.kind === 'select' && f.multi ? chosen.map((o) => o.value) : chosen[0].value,
    display: { en: chosen.map((o) => o.label.en).join(', '), ar: chosen.map((o) => o.label.ar).join('، ') },
    status,
    severity: status === 'flag' ? 'marked' : undefined,
    suggest: chosen.flatMap((o) => asNeutral(o.suggest, o.tone === 'normal')),
  };
}

/**
 * A proposal: the dentist's stored choice reads like any chosen option (and only that choice gives chips, tone and export text); the
 * suggestion rides along in `proposal` for the form. Nothing here ever turns the suggestion into a value.
 */
/** What is stored for a proposal field in this scope, with the older `legacyKey` value standing in (as the dentist's own choice) while it has none. */
function proposalStored(f: ProposalField, raw: unknown, data: Record<string, unknown>): StoredProposal | undefined {
  if (isRecord(raw) && typeof raw.value === 'string') return raw as unknown as StoredProposal;
  const old = f.legacyKey ? data[f.legacyKey] : undefined;
  return typeof old === 'string' && f.options.some((o) => o.value === old) ? { value: old, decision: 'chosen' } : undefined;
}

function readProposal(f: ProposalField, stored: StoredProposal | undefined, ctx: ReadContext | undefined, inp: ReturnType<typeof resolveInputs>): FieldResult {
  let suggested: ProposalReading['suggested'];
  if (!inp.missing.length) {
    const p = f.propose(inp.values, ctx);
    const o = p && f.options.find((x) => x.value === p.value);
    if (p && o) suggested = { value: p.value, label: o.label, reason: p.reason };
  }
  const base = stored ? readSelect(f, stored.value) : blank(f);
  return {
    ...base,
    proposal: { suggested, decision: stored?.decision, differs: !!(stored && suggested && stored.value !== suggested.value) },
    missing: inp.missing.length ? inp.missing : undefined,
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

/** The tint of a reading that is outside its norm: red for a flag or a marked reading, amber for the rest. `undefined` when it is not outside its norm. */
export const rowTone = (r: Pick<FieldResult, 'status' | 'severity'>): 'warn' | 'danger' | undefined => (abnormal(r.status) ? (r.status === 'flag' || r.severity === 'marked' ? 'danger' : 'warn') : undefined);

/** What a reading cell says about its reading (nothing for a reading with no norm to compare with). */
const readingMeta = (r: FieldResult): Pick<Extract<WidgetCell, object>, 'tone' | 'status' | 'direction'> =>
  r.status === 'none' ? {} : { status: r.status, tone: rowTone(r) ?? 'normal', ...(r.direction ? { direction: r.direction } : {}) };
const isChoice = (r: FieldResult) => r.kind === 'select' || r.kind === 'proposal';

function findingsOf(fields: readonly Field[], results: Record<string, FieldResult>): Finding[] {
  const out: Finding[] = [];
  for (const f of fields) {
    const r = results[f.key];
    if (!r?.filled || r.hidden) continue;
    if (r.status === 'low' || r.status === 'high' || r.status === 'flag') {
      out.push({ key: f.key, label: f.label, text: r.interpretation ?? (isChoice(r) ? r.display : STATUS_WORDS[r.status === 'flag' && r.direction ? r.direction : r.status]), status: r.status, severity: r.severity });
    }
  }
  return out;
}

const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The values of one scope that could not be used (`_flagged`), as items for the screen. */
function flaggedItems(fields: readonly Field[], stored: unknown): FlaggedItem[] {
  if (!isRecord(stored)) return [];
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const out: FlaggedItem[] = [];
  for (const [key, raw] of Object.entries(stored)) {
    const f = byKey.get(key);
    const text = clip(typeof raw === 'string' ? raw : JSON.stringify(raw) ?? '');
    let reason: FlaggedItem['reason'] = 'format';
    let min: number | undefined;
    let max: number | undefined;
    if (f?.kind === 'repeat') reason = 'items';
    else if (f?.kind === 'select' || f?.kind === 'proposal' || f?.kind === 'score' || f?.kind === 'toothPicker') reason = 'choice';
    else if ((f?.kind === 'number' || f?.kind === 'computed') && parseNumber(raw) !== undefined) {
      reason = 'range';
      min = f.min;
      max = f.max;
    }
    out.push({ key, label: f?.label ?? both(key, key), raw, text, reason, min, max });
  }
  return out;
}

function readGroups(f: RepeatField, raw: unknown, ctx: ReadContext | undefined): GroupReading[] {
  const list = (Array.isArray(raw) ? raw : []).filter(isRecord);
  return list.map((values, index) => {
    const scope = readScope(f.fields, values, ctx);
    return {
      id: String(values.id ?? `g${index + 1}`),
      index,
      heading: f.heading?.(values, index) ?? both(`${f.itemLabel.en} ${index + 1}`, `${f.itemLabel.ar} ${index + 1}`),
      values,
      fields: scope.fields,
      groups: scope.groups,
      findings: findingsOf(f.fields, scope.fields),
      notes: [...(f.review?.(values, list) ?? [])],
      filled: Object.values(scope.fields).filter((r) => r.filled && !r.hidden).length,
      flagged: flaggedItems(f.fields, values._flagged),
    };
  });
}

/** Does a group show anything on a slide: a filled field, a FLAGGED (or labelled) prompt, or a filled group inside it? (Quiet prompts are for the form only.) */
export const groupHasContent = (g: GroupReading): boolean => g.filled > 0 || g.notes.some((n) => n.text && (n.tone === 'flag' || n.label)) || Object.values(g.groups).some((gs) => gs.some(groupHasContent));

/**
 * The readings of one scope. `visible` (top level only) lists the keys that are in use; every other field is still read (its value is
 * real and other fields may calculate from it) but marked `hidden`, so it stays out of the form, the findings and the exports.
 */
function readScope(fields: readonly Field[], data: Record<string, unknown>, ctx?: ReadContext, visible?: ReadonlySet<string>): Scope {
  const numbers = numericInputs(fields, data);
  const results: Record<string, FieldResult> = {};
  const groups: Record<string, GroupReading[]> = {};
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const labelOf = (key: string) => byKey.get(key)?.label;

  // Calculated values are worked out on demand, so one calculation may read another (in any order) without looping.
  const computed = new Map<string, { value?: number; missing: L10n[] }>();
  const working = new Set<string>();
  const selfValue = (key: string): unknown => {
    const f = byKey.get(key);
    if (!f) return undefined;
    const v = data[key];
    switch (f.kind) {
      case 'number':
      case 'select':
      case 'text':
      case 'date':
      case 'time':
      case 'toothPicker':
        return v;
      case 'computed':
        return typeof v === 'number' && !f.readOnly ? v : calc(f).value;
      case 'proposal':
        return proposalStored(f, v, data)?.value;
      case 'score': {
        const on = isRecord(v) ? v : {};
        const picked = f.items.filter((it) => on[it.key]);
        return picked.length ? picked.reduce((a, it) => a + (it.weight ?? 1), 0) : undefined;
      }
      default:
        return undefined;
    }
  };
  const inputsOf = (f: NumberField | ComputedField | ProposalField) => resolveInputs(f.inputs, selfValue, labelOf, ctx);
  function calc(f: ComputedField): { value?: number; missing: L10n[] } {
    const hit = computed.get(f.key);
    if (hit) return hit;
    if (working.has(f.key)) return { missing: [] };
    working.add(f.key);
    const inp = inputsOf(f);
    let value: number | undefined;
    if (!inp.missing.length) {
      const c = f.compute(numbers, inp.values);
      value = c !== undefined && Number.isFinite(c) ? c : undefined;
    }
    working.delete(f.key);
    const out = { value, missing: inp.missing };
    computed.set(f.key, out);
    return out;
  }

  for (const f of fields) {
    const v = data[f.key];
    let r: FieldResult;
    switch (f.kind) {
      case 'number':
        r = typeof v === 'number' ? readNumber(f, v, false, ctx, inputsOf(f)) : blank(f);
        if (f.derive) r = withDerivedNumber(f, f.derive, r, resolveInputs({ v: f.derive.input }, selfValue, labelOf, ctx).values.v, ctx, inputsOf(f));
        break;
      case 'computed': {
        const own = typeof v === 'number' && !f.readOnly ? v : undefined;
        const c = own === undefined ? calc(f) : undefined;
        r = own !== undefined ? readNumber(f, own, false, ctx, inputsOf(f)) : c?.value !== undefined ? readNumber(f, c.value, !f.readOnly, ctx, inputsOf(f)) : blank(f);
        if (!r.filled && c?.missing.length) r = { ...r, missing: c.missing };
        // A value worked out from other fields still has to be a believable reading.
        if (r.filled && typeof r.value === 'number' && (r.value < f.min || r.value > f.max)) r = blank(f);
        break;
      }
      case 'select':
        r = readSelect(f, v);
        if (f.derive && !f.multi) r = withDerived(f, f.derive, r, resolveInputs(f.derive.inputs, selfValue, labelOf, ctx), ctx);
        break;
      case 'proposal':
        r = readProposal(f, proposalStored(f, v, data), ctx, inputsOf(f));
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
      case 'date':
      case 'time':
        r = typeof v === 'string' ? { ...blank(f), filled: true, value: v, display: both(v) } : blank(f);
        break;
      case 'repeat': {
        const gs = readGroups(f, v, ctx);
        groups[f.key] = gs;
        const used = gs.filter(groupHasContent).length;
        r = { ...blank(f), filled: used > 0, value: used, display: both(String(used)) };
        break;
      }
    }
    if ((visible && !visible.has(f.key)) || f.hidden || (f.softHidden && v === undefined)) r = { ...r, hidden: true };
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

/**
 * Read the stored values: status per field, wording, overall findings. `raw` may be anything stored (it is parsed first). `ctx` brings the
 * patient's sex and age (for norms) and the other tools of the case (for typed inputs); without it a reading is made from this tool alone.
 */
export function interpret(def: WidgetSchema, raw: unknown, ctx?: ReadContext): Reading {
  const data = parseWidgetData(def, raw);
  const top = allFields(def);
  const visible = activeKeys(def, data);
  const { fields, groups } = readScope(top, data, ctx, visible);

  const findings = findingsOf(top, fields);
  const headlineParts: L10n[] = [];
  for (const f of top) {
    const r = fields[f.key];
    if (r.filled && !r.hidden && f.headline && r.interpretation && !headlineParts.some((p) => p.en === r.interpretation!.en)) headlineParts.push(r.interpretation);
  }
  const sections = def.sections.map((s) => {
    const rs = s.fields.map((f) => fields[f.key]).filter((r) => !r.hidden);
    return {
      id: s.id,
      filled: rs.filter((r) => r.filled && !r.derivedFrom).length,
      derived: rs.filter((r) => !!r.derivedFrom).length,
      total: rs.length,
      abnormal: rs.filter((r) => abnormal(r.status)).length + s.fields.filter((f) => f.kind === 'repeat' && !fields[f.key].hidden).reduce((a, f) => a + abnormalInGroups({ [f.key]: groups[f.key] ?? [] }), 0),
    };
  });
  const shown = Object.values(fields).filter((r) => !r.hidden);
  const selected = activeSetIds(def, data);
  return {
    fields,
    groups,
    flagged: flaggedItems(top, data._flagged),
    sets: def.sets?.length ? { available: def.sets, selected, isDefault: !Array.isArray(data._sets) } : undefined,
    // the norms THIS reading used: the template's own when it edited them; a stamp of `custom` left on a case by an earlier template is not one
    normSet: def.normSet ?? (data._normSet === 'custom' ? STANDARD_NORM_SET : normSetOf(data)),
    notes: [...(def.review?.(data, ctx) ?? [])],
    findings,
    headline: headlineParts.length ? { en: headlineParts.map((l) => l.en).join(' · '), ar: headlineParts.map((l) => l.ar).join(' · ') } : undefined,
    filled: shown.filter((r) => r.filled && !r.derivedFrom).length,
    derived: shown.filter((r) => !!r.derivedFrom).length,
    total: shown.length,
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

const GENERAL_NORM = both('general norm', 'معدل عام');

/** The Norm cell: the norm text, and for a sex / age norm who it was taken for ("male, 12–15 years") or that the general norm stood in. */
function normCell(r: FieldResult, lang: Lang): string {
  if (!r.normText) return '';
  const text = normTextOf(r, lang);
  if (r.normBasis === 'general') return `${text} (${pick(GENERAL_NORM, lang)})`;
  if (r.normBasis === 'matched' && r.normLabel) return `${text} (${pick(r.normLabel, lang)})`;
  return text;
}

/** The norm of a reading with its unit in the language asked for. */
export const normTextOf = (r: Pick<FieldResult, 'normText' | 'normTextAr'>, lang: Lang): string => (lang === 'ar' && r.normTextAr ? r.normTextAr : (r.normText ?? ''));

function collectRows(fields: readonly Field[], scope: Scope): TableRow[] {
  const rows: TableRow[] = [];
  for (const f of fields) {
    if (f.kind === 'repeat') {
      if (scope.fields[f.key]?.hidden) continue;
      for (const g of scope.groups[f.key] ?? []) {
        if (!groupHasContent(g)) continue;
        rows.push({ head: g.heading }, ...collectRows(f.fields, g));
        for (const n of g.notes) if (n.text && (n.tone === 'flag' || n.label)) rows.push({ note: n });
      }
    } else if (scope.fields[f.key]?.filled && !scope.fields[f.key].hidden) rows.push({ r: scope.fields[f.key] });
  }
  return rows;
}

export interface TableOut {
  /** A table of readings (name, value, norm, interpretation) made by {@link readingTable}: a screen may draw it as measurement rows. Absent on any other table. */
  readings?: true;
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
    const result = r.interpretation ? pick(r.interpretation, lang) : r.status === 'none' || isChoice(r) || r.kind === 'toothPicker' ? '' : pick(STATUS_WORDS[r.status === 'flag' && r.direction ? r.direction : r.status], lang);
    const meta = readingMeta(r);
    return [label, { text: pick(r.display, lang), flag: flagged, ...meta }, ...(withNorm ? [normCell(r, lang)] : []), { text: result, flag: flagged && !!result, ...meta }];
  });
  return { readings: true, head, rows: body, colW: withNorm ? [3.6, 2.2, 2.4, 3.75] : [4.2, 3.4, 4.35] };
}

/** The widget as a table for a slide or the web page (see {@link readingTable}). */
export function toTable(def: WidgetSchema, raw: unknown, lang: Lang, ctx?: ReadContext): TableOut {
  const reading = interpret(def, raw, ctx);
  return readingTable(allFields(def), reading, lang, reading.notes);
}

/* ---------------------------------------------------------------- stale confirmations */

/** A proposal the dentist accepted that no longer matches what the app suggests (the records behind it changed since). */
export interface StaleProposal {
  field: L10n;
  /** The group it sits in ("Tooth 36"), when it is inside a list. */
  where?: L10n;
  accepted: L10n;
  suggested: L10n;
}

/**
 * The proposals of this record that were ACCEPTED and whose suggestion has since moved to another value. A value the dentist chose
 * against the suggestion (or typed without one) is never stale: only a confirmation of a suggestion that is no longer the suggestion.
 * Nothing is changed; the exports still print the stored value, so this is what the export step warns about.
 */
export function staleProposals(def: WidgetSchema, raw: unknown, ctx?: ReadContext): StaleProposal[] {
  const out: StaleProposal[] = [];
  const walk = (fields: readonly Field[], scope: { fields: Record<string, FieldResult>; groups: Record<string, GroupReading[]> }, where?: L10n) => {
    for (const f of fields) {
      if (f.kind === 'repeat') {
        for (const g of scope.groups[f.key] ?? []) walk(f.fields, g, g.heading);
        continue;
      }
      const r = scope.fields[f.key];
      const p = r?.proposal;
      if (f.kind === 'proposal' && r && !r.hidden && r.filled && p?.differs && p.decision === 'accepted' && p.suggested) out.push({ field: f.label, where, accepted: r.display, suggested: p.suggested.label });
    }
  };
  walk(allFields(def), interpret(def, raw, ctx));
  return out;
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
  /** Every reading that offers it is a NORMAL one (a finding, not a problem). When a normal and an abnormal reading offer the same id, it is not neutral: the problem wins. */
  neutral?: boolean;
}

const hintList = (h: string | readonly string[] | undefined): string[] => (h === undefined ? [] : typeof h === 'string' ? [h] : [...h]);

export const suggestionId = (s: Pick<Sug, 'target' | 'text'> & { hint?: string | readonly string[] }): string =>
  `${s.target}|${hintList(s.hint).join('/').toLowerCase()}|${s.text.toLowerCase()}`;

/** One reading of a tool that is outside its norm (or flagged, or a chosen answer that is flagged), as a point the dentist can plan a treatment for. */
export interface OutsideReading {
  /** Stable within the tool: the field's key, and for a field inside a repeat `<repeat>.<group id>.<field>`. */
  key: string;
  label: L10n;
  /** The reading itself with its unit ("4.4 mm", "Class II"): with `label` it tells where a point came from. */
  display: L10n;
  /** What the reading says ("Small gonial angle (closed, horizontal form)", "Class II, half unit"); without an interpretation "<measure>: <value>". Inside a repeat it starts with the group's heading. */
  text: L10n;
  /** Flagged, or marked far outside the norm (the tint is red). */
  marked: boolean;
  /** The chips the reading itself suggests (problem and key-finding targets): when the case has them as points, the reading is not offered a second time. */
  suggested: string[];
}

/**
 * Every reading of the tool outside its norm, in form order (a repeat's groups in place): numbers that are low / high / flagged and chosen answers whose option is flagged. A reading
 * with no norm to compare with, a normal one and a hidden one are not listed. Never throws for stored data (it is parsed first).
 */
export function outsideNorm(def: WidgetSchema, raw: unknown, ctx?: ReadContext): OutsideReading[] {
  const reading = interpret(def, raw, ctx);
  const out: OutsideReading[] = [];
  const walk = (fields: readonly Field[], scope: Scope, path: string, heading?: L10n) => {
    for (const f of fields) {
      if (scope.fields[f.key]?.hidden) continue;
      if (f.kind === 'repeat') {
        for (const g of scope.groups[f.key] ?? []) walk(f.fields, g, `${path}${f.key}.${g.id}.`, g.heading);
        continue;
      }
      const r = scope.fields[f.key];
      if (!r?.filled || r.hidden || !abnormal(r.status)) continue;
      const own = r.interpretation ?? (isChoice(r) ? r.display : both(`${r.label.en}: ${r.display.en}`, `${r.label.ar}: ${r.display.ar}`));
      const text = heading ? both(`${heading.en}: ${own.en}`, `${heading.ar}: ${own.ar}`) : own;
      out.push({ key: `${path}${f.key}`, label: r.label, display: r.display, text, marked: rowTone(r) === 'danger', suggested: r.suggest.map((x) => x.text) });
    }
  };
  walk(allFields(def), reading, '');
  return out;
}

/** Chips this widget's readings suggest, de-duplicated, in form order. `specialty` drops chips meant for other specialties. */
export function suggestions(def: WidgetSchema, raw: unknown, specialty?: string, ctx?: ReadContext): Suggested[] {
  const reading = interpret(def, raw, ctx);
  const out = new Map<string, Suggested>();
  const offer = (list: readonly Sug[], from: string) => {
    for (const s of list) {
      if (specialty && s.specialties && !s.specialties.includes(specialty)) continue;
      const id = suggestionId(s);
      const have = out.get(id);
      if (have) {
        if (!have.from.includes(from)) have.from.push(from);
        if (!s.neutral) delete have.neutral;
        continue;
      }
      out.set(id, { id, target: s.target, hint: hintList(s.hint), text: s.text, flag: !!s.flag, from: [from], ...(s.neutral ? { neutral: true } : {}) });
    }
  };
  const walk = (fields: readonly Field[], scope: Scope) => {
    for (const f of fields) {
      if (scope.fields[f.key]?.hidden) continue;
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
