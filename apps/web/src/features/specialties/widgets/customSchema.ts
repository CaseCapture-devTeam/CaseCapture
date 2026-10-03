/**
 * The effective schema of a tool for one template: the tool's standard schema with the dentist's settings applied (default sets, edited
 * norms and band limits, fields hidden for new input, own fields). Pure: it builds a NEW schema and never touches the shared one, and the
 * result is cached per template revision by `effective.ts`.
 *
 * Rules that keep saved cases safe:
 *  - No field is ever removed, renamed or narrowed: hiding is display-only (`softHidden`: a case that already holds a value still shows it).
 *  - The allowed entry range (min / max) is never edited; only norms and the limits of bands that have fixed limits.
 *  - Own fields live in a section of their own, under the reserved key prefix {@link OWN_KEY_PREFIX}, after the tool's own fields.
 *  - Words never contradict the number in force. A band's label that states its limit ("more than 6 mm") is written again from the
 *    EFFECTIVE limit; a label that states a number that is not one of its limits cannot be made honest, so that band (or that norm) is not
 *    editable. A field that a rule of the tool's own code reads (a proposal, a review prompt) keeps its standard limits for the same reason.
 */
import {
  CUSTOM_NORM_SET,
  OWN_ID,
  OWN_TEXT_MAX,
  type FieldEdit,
  type LimitEdit,
  type NormEdit,
  type OwnField,
  type ToolSetting,
} from './clinicalConfig';
import {
  both,
  round,
  STANDARD_NORM_SET,
  type Band,
  type ComputedField,
  type Cond,
  type Field,
  type L10n,
  type NormValue,
  type NumberField,
  type SelectField,
  type TextField,
  type WidgetData,
  type WidgetSchema,
} from './schema';
import { isNormTable } from './context';

export const OWN_SECTION_ID = 'cf_own';
export const OWN_SECTION_TITLE: L10n = both('My fields', 'حقولي');
/** The line every export of a tool read with the dentist's own norms carries. */
export const CUSTOM_NORMS_NOTE: L10n = both('Norms: customised by the dentist', 'المعدلات: عدّلها الطبيب');
export const CUSTOM_NORMS_LABEL: L10n = both('Note', 'ملاحظة');
const RETIRED: L10n = both('retired', 'محذوف');

type NumericField = NumberField | ComputedField;
const isNumeric = (f: Field): f is NumericField => f.kind === 'number' || f.kind === 'computed';
const topFields = (schema: WidgetSchema): Field[] => schema.sections.flatMap((s) => [...s.fields]);

/* ---------------------------------------------------------------- numbers inside wording */

/**
 * A number written in a label: digits not glued to a Latin letter (so `U1`, `L1` and `IMPA` are names, not numbers), with an optional
 * minus. Digits of another script are a number too (they are never replaced: see {@link template}).
 */
const NUMBER = /(?<![A-Za-z])[-−]?\d+(?:\.\d+)?/g;
const OTHER_DIGITS = /[٠-٩۰-۹]/;
const TOKEN = /\uE000([a-z]+)\uE000/g;

const numeralOf = (s: string): number => Number(s.replace('−', '-'));
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

/** The numbers a wording states: every one of them, in order. */
export const numbersIn = (text: string): number[] => (text.match(NUMBER) ?? []).map(numeralOf);

/**
 * The wording as a template: every number it states is replaced by the name of the limit it equals (`{gt}`, `{hi}` …). `undefined` when
 * the wording states a number that is not one of the limits (or writes a number in other digits): then it cannot be kept true when the
 * limit moves. A wording with no number at all is its own template.
 */
function template(label: L10n, values: Readonly<Record<string, number>>): L10n | undefined {
  const one = (text: string): string | undefined => {
    if (OTHER_DIGITS.test(text)) return undefined;
    let ok = true;
    const out = text.replace(NUMBER, (m) => {
      const n = numeralOf(m);
      const key = Object.keys(values).find((k) => near(values[k]!, n));
      if (key === undefined) {
        ok = false;
        return m;
      }
      return `\uE000${key}\uE000`;
    });
    return ok ? out : undefined;
  };
  const en = one(label.en);
  const ar = one(label.ar);
  return en === undefined || ar === undefined ? undefined : { en, ar };
}

const fill = (tpl: L10n, values: Readonly<Record<string, number>>): L10n => {
  const one = (s: string) => s.replace(TOKEN, (_m, k: string) => String(round(values[k] ?? 0, 4)));
  return { en: one(tpl.en), ar: one(tpl.ar) };
};

/** Is this a template (does it carry a token)? Only used to tell "no number at all" from "numbers made from the limits". */
const hasToken = (tpl: L10n): boolean => /\uE000/.test(tpl.en + tpl.ar);

/* ---------------------------------------------------------------- bands */

/** A band's wording with the limits now in force (what the reading will say); the standard wording when it states no number of its own. */
export function labelWith(label: L10n, standard: Cond, now: Cond): L10n {
  const tpl = template(label, standard as Record<string, number>);
  return tpl && hasToken(tpl) ? fill(tpl, now as Record<string, number>) : label;
}

const LIMIT_KEYS = ['gt', 'gte', 'lt', 'lte'] as const;

/** A band's own id: the standard limits it was made from, e.g. `gt:6` or `gte:1|lte:3.5`. Stable when bands are added, moved or removed. */
export function bandId(when: Cond): string {
  return LIMIT_KEYS.filter((k) => when[k] !== undefined)
    .map((k) => `${k}:${when[k]}`)
    .join('|');
}

/** The numbers a norm stands for in a wording: its edges and, when it has them, its centre and spread. */
export function normValues(norm: NormValue): Record<string, number> {
  return 'mean' in norm
    ? { lo: round(norm.mean - norm.sd, 6), hi: round(norm.mean + norm.sd, 6), mean: norm.mean, sd: norm.sd }
    : { lo: norm.low, hi: norm.high, low: norm.low, high: norm.high };
}

/** The numbers of a norm as the edges the dentist edits: low end / high end. */
export const normEdges = (norm: NormValue): { lo: number; hi: number } => {
  const v = normValues(norm);
  return { lo: v.lo!, hi: v.hi! };
};

export type LockReason =
  /** A rule of the tool's own code reads this field (a proposal, a review prompt that states its limits). */
  | 'rule'
  /** The band's wording carries advice or a published claim ("Below 4: minor surgery can usually proceed"): it is tied to its number. */
  | 'advice'
  /** The wording of a band, or the field's own help, states a number that is not one of its limits. */
  | 'label'
  /** The limit is zero: a definition (negative overjet, open bite), not a threshold. */
  | 'zero';

export interface EditableBand {
  /** The band's own id (the key of its edit). */
  id: string;
  /** Position in the field's list (an older edit is keyed by it). */
  index: number;
  label: L10n;
  /** The standard limits (only the keys the standard band has). */
  limits: Cond;
  /** The limits that can be typed (the zero ones are definitions and stay). */
  editable: (keyof Cond)[];
}

export interface FixedBand {
  id: string;
  index: number;
  label: L10n;
  limits: Cond;
  reason: LockReason;
}

export interface EditableField {
  key: string;
  label: L10n;
  abbr?: string;
  unit?: string;
  decimals: number;
  min: number;
  max: number;
  /** The standard norm. Absent when the field has none. */
  norm?: NormValue;
  /** True when the standard norm depends on sex or age: it is shown but not edited. */
  tableNorm: boolean;
  /** Why the norm cannot be edited (a plain norm that is locked), if it cannot. */
  normLocked?: LockReason;
  bands: EditableBand[];
  /** Bands with fixed limits that cannot be edited, and why. */
  fixedBands: FixedBand[];
}

/** Keys that the tool's own code reads for a threshold: declared (`fixedReads`) or read by a proposal of this tool through its inputs. */
export function ruleReadKeys(schema: WidgetSchema): Set<string> {
  const out = new Set<string>(schema.fixedReads ?? []);
  for (const f of topFields(schema)) {
    if (f.kind !== 'proposal') continue;
    for (const ref of Object.values(f.inputs ?? {})) if (!ref.tool) out.add(ref.key);
  }
  return out;
}

/** A band label that is a sentence of advice or a claim, not just a name for the range: it has a colon or is long. Those stay as the standard. */
export const carriesAdvice = (label: L10n): boolean => /: /.test(label.en) || label.en.length > 60 || label.ar.length > 90;

const hasHelpNumber = (f: NumericField): boolean => !!f.help && (numbersIn(f.help.en).length > 0 || numbersIn(f.help.ar).length > 0 || OTHER_DIGITS.test(f.help.en + f.help.ar));

/** Why this field's NORM cannot be edited honestly (`undefined` = it can). */
function normLock(f: NumericField, rules: ReadonlySet<string>): LockReason | undefined {
  if (!f.norm || isNormTable(f.norm)) return undefined;
  if (rules.has(f.key)) return 'rule';
  if (hasHelpNumber(f)) return 'label';
  const values = normValues(f.norm);
  // every band that follows the norm must be able to restate its number from the norm
  for (const b of f.bands ?? []) if (b.at !== undefined && !template(b.label, values)) return 'label';
  return undefined;
}

/** The numeric fields of a tool whose normal value or band limits a dentist may edit, and the bands that stay as they are (with the reason). */
export function editableFields(schema: WidgetSchema): EditableField[] {
  const rules = ruleReadKeys(schema);
  const out: EditableField[] = [];
  for (const f of topFields(schema)) {
    if (!isNumeric(f) || f.hidden) continue;
    const bands: EditableBand[] = [];
    const fixedBands: FixedBand[] = [];
    (f.bands ?? []).forEach((b, index) => {
      if (!b.when || b.given || !Object.keys(b.when).length) return;
      const id = bandId(b.when);
      const base = { id, index, label: b.label, limits: { ...b.when } };
      if (rules.has(f.key)) return void fixedBands.push({ ...base, reason: 'rule' });
      if (carriesAdvice(b.label)) return void fixedBands.push({ ...base, reason: 'advice' });
      if (!template(b.label, b.when as Record<string, number>)) return void fixedBands.push({ ...base, reason: 'label' });
      const editable = LIMIT_KEYS.filter((k) => b.when![k] !== undefined && b.when![k] !== 0);
      if (!editable.length) return void fixedBands.push({ ...base, reason: 'zero' });
      bands.push({ ...base, editable });
    });
    const table = isNormTable(f.norm);
    const plain = f.norm && !table ? (f.norm as NormValue) : undefined;
    if (!plain && !table && !bands.length && !fixedBands.length) continue;
    out.push({
      key: f.key,
      label: f.label,
      abbr: f.abbr,
      unit: f.unit,
      decimals: f.decimals ?? 1,
      min: f.min,
      max: f.max,
      norm: plain,
      tableNorm: table,
      normLocked: normLock(f, rules),
      bands,
      fixedBands,
    });
  }
  return out;
}

/** Fields a dentist may hide for new input: every top-level field the standard form shows. */
export const hideableFields = (schema: WidgetSchema): Field[] => topFields(schema).filter((f) => !f.hidden);

/* ---------------------------------------------------------------- applying the settings */

const sameNumbers = (a: object, b: object): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Is this norm the standard one? (An edit equal to the standard is no edit.) */
export const isStandardNorm = (std: NormValue, edit: NormEdit): boolean => {
  const a = std as Record<string, number>;
  const b = edit as Record<string, number>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => typeof b[k] === 'number' && near(a[k]!, b[k]!));
};

const normFits = (std: NormValue, edit: NormEdit): boolean => ('mean' in std ? 'mean' in edit : 'low' in edit);

function validNorm(n: NormEdit): boolean {
  if ('mean' in n) return Number.isFinite(n.mean) && Number.isFinite(n.sd) && n.sd > 0;
  return Number.isFinite(n.low) && Number.isFinite(n.high) && n.low < n.high;
}

/** The norm of a field with the dentist's edit on it: the standard norm when there is no edit, it equals the standard, does not fit, or is locked. */
export function editedNorm(f: NumericField, edit: FieldEdit | undefined, rules: ReadonlySet<string> = new Set()): NumberField['norm'] {
  if (!edit?.norm || !f.norm || isNormTable(f.norm) || normLock(f, rules)) return f.norm;
  const e = edit.norm;
  if (!normFits(f.norm, e) || !validNorm(e) || isStandardNorm(f.norm, e)) return f.norm;
  return { ...e };
}

/** The limits a band has with the dentist's edit: only the keys the standard band has, never a zero one, only finite numbers. */
function editedLimits(std: Cond, edit: LimitEdit | undefined): Cond {
  if (!edit) return std;
  const out: Cond = { ...std };
  for (const k of LIMIT_KEYS) {
    const v = edit[k];
    if (std[k] !== undefined && std[k] !== 0 && typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/** The edit of a band: found by its own id, or (an older edit) by its list position when that position still has the same kind of limits. */
export function bandEdit(f: NumericField, index: number, edit: FieldEdit | undefined): LimitEdit | undefined {
  const b = f.bands?.[index];
  if (!edit?.bands || !b?.when) return undefined;
  const byId = edit.bands[bandId(b.when)];
  if (byId) return byId;
  const legacy = edit.bands[String(index)];
  return legacy && Object.keys(legacy).every((k) => b.when![k as keyof Cond] !== undefined) ? legacy : undefined;
}

function editNumeric<F extends NumericField>(f: F, edit: FieldEdit | undefined, rules: ReadonlySet<string>): { field: F; edited: boolean } {
  if (!edit) return { field: f, edited: false };
  const norm = editedNorm(f, edit, rules);
  const normChanged = norm !== f.norm;
  const stdValues = f.norm && !isNormTable(f.norm) ? normValues(f.norm as NormValue) : undefined;
  const newValues = norm && !isNormTable(norm) ? normValues(norm as NormValue) : undefined;
  let bandChanged = false;
  const locked = rules.has(f.key);
  const bands: Band[] | undefined = f.bands?.map((b, i) => {
    // a band that follows the norm restates its number from the norm in force
    if (b.at !== undefined && normChanged && stdValues && newValues) {
      const tpl = template(b.label, stdValues);
      return tpl && hasToken(tpl) ? { ...b, label: fill(tpl, newValues) } : b;
    }
    const e = locked ? undefined : bandEdit(f, i, edit);
    if (!e || !b.when || b.given) return b;
    const tpl = template(b.label, b.when as Record<string, number>);
    if (!tpl) return b;
    const when = editedLimits(b.when, e);
    if (sameNumbers(when, b.when)) return b;
    bandChanged = true;
    return { ...b, when, label: hasToken(tpl) ? fill(tpl, when as Record<string, number>) : b.label };
  });
  if (!normChanged && !bandChanged) return { field: f, edited: false };
  return { field: { ...f, norm, ...(bands ? { bands } : {}) }, edited: true };
}

/** An own field's choice or label, with "(retired)" after it when it was taken away. */
const retiredText = (text: string): L10n => both(`${text} (${RETIRED.en})`, `${text} (${RETIRED.ar})`);

/** The field of an own field declaration: `cf_` key, label as typed in both languages. */
export function ownToField(o: OwnField): Field {
  const label: L10n = o.retired ? retiredText(o.label) : both(o.label, o.label);
  const hide = o.retired ? { softHidden: true } : {};
  if (o.kind === 'number') {
    const f: NumberField = { kind: 'number', key: o.id, label, min: -1_000_000, max: 1_000_000, decimals: 2, ...(o.unit ? { unit: o.unit } : {}), ...hide };
    return f;
  }
  if (o.kind === 'choice') {
    const f: SelectField = {
      kind: 'select',
      key: o.id,
      label,
      options: (o.options ?? []).map((c) => ({ value: c.id, label: c.retired ? retiredText(c.label) : both(c.label, c.label), ...(c.retired ? { retired: true } : {}) })),
      ...hide,
    };
    return f;
  }
  const f: TextField = { kind: 'text', key: o.id, label, maxLength: OWN_TEXT_MAX, ...hide };
  return f;
}

export interface Effective {
  /** The whole schema (form, readings): the tool's fields, then the own fields. */
  full: WidgetSchema;
  /** The same without the own fields: what the tool's own slide builders are given (they know nothing of own fields). */
  plain: WidgetSchema;
  own: Field[];
  /** True when at least one norm or band limit really differs from the standard. */
  normsEdited: boolean;
}

/** The own fields that may become fields: a `cf_` id that is unique and does not collide with a key of the tool. */
function usableOwn(schema: WidgetSchema, own: readonly OwnField[]): OwnField[] {
  const taken = new Set<string>(['formatVersion', 'id']);
  const scan = (fields: readonly Field[]) => {
    for (const f of fields) {
      taken.add(f.key);
      if (f.kind === 'repeat') scan(f.fields);
    }
  };
  scan(topFields(schema));
  const out: OwnField[] = [];
  for (const o of own) {
    if (typeof o?.id !== 'string' || !OWN_ID.test(o.id) || taken.has(o.id)) continue;
    taken.add(o.id);
    out.push(o);
  }
  return out;
}

/** The tool's schema with a template's settings applied. Returns the same objects when there is nothing to apply. */
export function applySettings(schema: WidgetSchema, s: ToolSetting): Effective {
  const hide = new Set(s.hide ?? []);
  const rules = ruleReadKeys(schema);
  let normsEdited = false;
  let changed = false;
  const sections = schema.sections.map((sec) => {
    let secChanged = false;
    const fields = sec.fields.map((f): Field => {
      let next: Field = f;
      if (isNumeric(f) && s.edits?.[f.key]) {
        const r = editNumeric(f, s.edits[f.key], rules);
        if (r.edited) {
          next = r.field;
          normsEdited = true;
        }
      }
      if (hide.has(f.key) && !f.hidden) next = { ...next, softHidden: true };
      if (next !== f) secChanged = true;
      return next;
    });
    if (secChanged) changed = true;
    return secChanged ? { ...sec, fields } : sec;
  });

  let plain: WidgetSchema = changed ? { ...schema, sections } : schema;

  // The sets that are on for a new case. A record that already holds values keeps reading with the standard default.
  const sets = schema.sets ?? [];
  const chosen = (s.sets ?? []).filter((id) => sets.some((x) => x.id === id));
  if (sets.length && chosen.length) {
    const std = (schema.defaultSets ?? [sets[0]!.id]).filter((id) => sets.some((x) => x.id === id));
    if (JSON.stringify([...chosen].sort()) !== JSON.stringify([...std].sort())) plain = { ...plain, defaultSets: chosen, legacyDefaultSets: std.length ? std : [sets[0]!.id] };
  }
  if (normsEdited) plain = { ...plain, normSet: CUSTOM_NORM_SET };

  const own = usableOwn(schema, s.own ?? []).map(ownToField);
  const full: WidgetSchema = own.length ? { ...plain, sections: [...plain.sections, { id: OWN_SECTION_ID, title: OWN_SECTION_TITLE, fields: own }] } : plain;
  return { full, plain, own, normsEdited };
}

/**
 * The schema with these hidden-for-new-input fields drawn after all (the form keeps a field visible for the rest of an editing session once
 * it was shown, so that clearing its value does not make it vanish while it is being typed in).
 */
export function keepShown(schema: WidgetSchema, keys: ReadonlySet<string>): WidgetSchema {
  return { ...schema, sections: schema.sections.map((s) => (s.fields.some((f) => f.softHidden && keys.has(f.key)) ? { ...s, fields: s.fields.map((f) => (f.softHidden && keys.has(f.key) ? { ...f, softHidden: false } : f)) } : s)) };
}

/* ---------------------------------------------------------------- edits that no longer match */

export interface StaleEdit {
  field: string;
  /** The band id (or the position an older edit was keyed by); absent for the norm. */
  band?: string;
}

/**
 * The edits of a setting that no longer match the tool (the field is gone, has no such band any more, or can no longer be edited): they
 * are ignored when the schema is built, and the Settings tab names them so the dentist can remove them.
 */
export function staleEdits(schema: WidgetSchema, s: ToolSetting | undefined): StaleEdit[] {
  const out: StaleEdit[] = [];
  if (!s?.edits) return out;
  const editable = new Map(editableFields(schema).map((f) => [f.key, f]));
  const fields = new Map(topFields(schema).filter(isNumeric).map((f) => [f.key, f]));
  for (const [key, e] of Object.entries(s.edits)) {
    const ed = editable.get(key);
    const f = fields.get(key);
    if (!ed || !f) {
      out.push({ field: key });
      continue;
    }
    if (e.norm && (!ed.norm || ed.normLocked)) out.push({ field: key });
    for (const id of Object.keys(e.bands ?? {})) {
      const band = ed.bands.find((b) => b.id === id) ?? ed.bands.find((b) => String(b.index) === id && Object.keys(e.bands![id]!).every((k) => b_has(b, k)));
      if (!band) out.push({ field: key, band: id });
    }
  }
  return out;
}
const b_has = (b: EditableBand, k: string): boolean => b.limits[k as keyof Cond] !== undefined;

/* ---------------------------------------------------------------- stamping */

/**
 * What to store when a dentist changes a tool's data under this schema:
 *  - the norm set (`_normSet`): `custom` while the tool is read with the dentist's norms, the stamp removed again when it is not;
 *  - the sets in use (`_sets`) for a tool with sets, the first time the record gets a value, so a later change of the template's default
 *    never re-words this case.
 * `previous` is what was stored before the change (it decides which default the record was read with).
 */
export function stampData(schema: WidgetSchema, next: WidgetData, previous: { _sets?: unknown } | undefined, activeSets: (data: { _sets?: unknown } | undefined) => string[]): WidgetData {
  let out = next;
  const wantNorm = schema.normSet ?? STANDARD_NORM_SET;
  if (wantNorm !== STANDARD_NORM_SET) {
    if (out._normSet !== wantNorm) out = { ...out, _normSet: wantNorm };
  } else if (out._normSet === CUSTOM_NORM_SET) {
    const { _normSet: _drop, ...rest } = out;
    out = rest as WidgetData;
  }
  if (schema.legacyDefaultSets && !Array.isArray(out._sets)) out = { ...out, _sets: activeSets(previous) };
  return out;
}

export const isOwnKey = (key: string): boolean => OWN_ID.test(key);
