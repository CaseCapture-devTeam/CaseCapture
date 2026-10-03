/**
 * The effective schema of a tool for one template: the tool's standard schema with the dentist's settings applied (default sets, edited
 * norms and band limits, fields hidden for new input, own fields). Pure: it builds a NEW schema and never touches the shared one, and the
 * result is cached per template revision by `effective.ts`.
 *
 * Rules that keep saved cases safe:
 *  - No field is ever removed, renamed or narrowed: hiding is display-only (`softHidden`: a case that already holds a value still shows it).
 *  - The allowed entry range (min / max) is never edited; only norms and the limits of bands that have fixed limits.
 *  - Own fields live in a section of their own, under the reserved key prefix {@link OWN_KEY_PREFIX}, after the tool's own fields.
 */
import {
  CUSTOM_NORM_SET,
  OWN_KEY_PREFIX,
  OWN_TEXT_MAX,
  type FieldEdit,
  type LimitEdit,
  type NormEdit,
  type OwnField,
  type ToolSetting,
} from './clinicalConfig';
import { both, STANDARD_NORM_SET, type Band, type ComputedField, type Cond, type Field, type L10n, type NormValue, type NumberField, type SelectField, type TextField, type WidgetData, type WidgetSchema } from './schema';
import { isNormTable } from './context';

export const OWN_SECTION_ID = 'cf_own';
export const OWN_SECTION_TITLE: L10n = both('My fields', 'حقولي');
/** The line every export of a tool read with the dentist's own norms carries. */
export const CUSTOM_NORMS_NOTE: L10n = both('Norms: customised by the dentist', 'المعدلات: عدّلها الطبيب');
export const CUSTOM_NORMS_LABEL: L10n = both('Note', 'ملاحظة');

type NumericField = NumberField | ComputedField;
const isNumeric = (f: Field): f is NumericField => f.kind === 'number' || f.kind === 'computed';
const topFields = (schema: WidgetSchema): Field[] => schema.sections.flatMap((s) => [...s.fields]);

/* ---------------------------------------------------------------- what the Settings tab can offer */

export interface EditableBand {
  /** Position in the field's band list (the key of the edit). */
  index: number;
  label: L10n;
  /** The standard limits (only the keys the standard band has). */
  limits: Cond;
}

export interface EditableField {
  key: string;
  label: L10n;
  abbr?: string;
  unit?: string;
  decimals: number;
  /** The standard norm. Absent when the field has none. */
  norm?: NormValue;
  /** True when the standard norm depends on sex or age: it is shown but not edited. */
  tableNorm: boolean;
  bands: EditableBand[];
}

/** The numeric fields of a tool whose normal value or band limits a dentist may edit. Computed values (an ANB) count: their norm is a norm. */
export function editableFields(schema: WidgetSchema): EditableField[] {
  const out: EditableField[] = [];
  for (const f of topFields(schema)) {
    if (!isNumeric(f) || f.hidden) continue;
    const bands: EditableBand[] = [];
    (f.bands ?? []).forEach((b, index) => {
      if (b.when && !b.given && Object.keys(b.when).length) bands.push({ index, label: b.label, limits: { ...b.when } });
    });
    const table = isNormTable(f.norm);
    const plain = f.norm && !table ? (f.norm as NormValue) : undefined;
    if (!plain && !table && !bands.length) continue;
    out.push({ key: f.key, label: f.label, abbr: f.abbr, unit: f.unit, decimals: f.decimals ?? 1, norm: plain, tableNorm: table, bands });
  }
  return out;
}

/** Fields a dentist may hide for new input: every top-level field the standard form shows. */
export const hideableFields = (schema: WidgetSchema): Field[] => topFields(schema).filter((f) => !f.hidden);

/* ---------------------------------------------------------------- applying the settings */

const sameNumbers = (a: object, b: object): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Is this norm the standard one? (An edit equal to the standard is no edit.) */
export const isStandardNorm = (std: NormValue, edit: NormEdit): boolean => sameNumbers(std, edit);

const normFits = (std: NormValue, edit: NormEdit): boolean => ('mean' in std ? 'mean' in edit : 'low' in edit);

/** The norm of a field with the dentist's edit on it (the standard norm when there is none, or when the edit does not fit the field). */
export function editedNorm(f: NumericField, edit: FieldEdit | undefined): NumberField['norm'] {
  if (!edit?.norm || !f.norm || isNormTable(f.norm)) return f.norm;
  const e = edit.norm;
  if (!normFits(f.norm, e) || !valid(e)) return f.norm;
  return { ...e };
}

function valid(n: NormEdit): boolean {
  if ('mean' in n) return Number.isFinite(n.mean) && Number.isFinite(n.sd) && n.sd > 0;
  return Number.isFinite(n.low) && Number.isFinite(n.high) && n.low < n.high;
}

/** The limits a band has with the dentist's edit: only the keys the standard band has, only finite numbers. */
function editedLimits(std: Cond, edit: LimitEdit | undefined): Cond {
  if (!edit) return std;
  const out: Cond = { ...std };
  for (const k of ['lt', 'lte', 'gt', 'gte'] as const) {
    const v = edit[k];
    if (std[k] !== undefined && typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function editNumeric<F extends NumericField>(f: F, edit: FieldEdit | undefined): { field: F; edited: boolean } {
  if (!edit) return { field: f, edited: false };
  const norm = editedNorm(f, edit);
  const normChanged = norm !== f.norm;
  let bandChanged = false;
  const bands: Band[] | undefined = f.bands?.map((b, i) => {
    const e = edit.bands?.[String(i)];
    if (!e || !b.when || b.given) return b;
    const when = editedLimits(b.when, e);
    if (sameNumbers(when, b.when)) return b;
    bandChanged = true;
    return { ...b, when };
  });
  if (!normChanged && !bandChanged) return { field: f, edited: false };
  return { field: { ...f, norm, ...(bands ? { bands } : {}) }, edited: true };
}

/** The field of an own field declaration: `cf_` key, label as typed in both languages. */
export function ownToField(o: OwnField): Field {
  const label: L10n = both(o.label, o.label);
  if (o.kind === 'number') {
    const f: NumberField = { kind: 'number', key: o.id, label, min: -1_000_000, max: 1_000_000, decimals: 2, ...(o.unit ? { unit: o.unit } : {}) };
    return f;
  }
  if (o.kind === 'choice') {
    const f: SelectField = { kind: 'select', key: o.id, label, options: (o.options ?? []).map((c) => ({ value: c.id, label: both(c.label, c.label) })) };
    return f;
  }
  const f: TextField = { kind: 'text', key: o.id, label, maxLength: OWN_TEXT_MAX };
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

/** The tool's schema with a template's settings applied. Returns the same objects when there is nothing to apply. */
export function applySettings(schema: WidgetSchema, s: ToolSetting): Effective {
  const hide = new Set(s.hide ?? []);
  let normsEdited = false;
  let changed = false;
  const sections = schema.sections.map((sec) => {
    let secChanged = false;
    const fields = sec.fields.map((f): Field => {
      let next: Field = f;
      if (isNumeric(f) && s.edits?.[f.key]) {
        const r = editNumeric(f, s.edits[f.key]);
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

  const own = (s.own ?? []).map(ownToField);
  const full: WidgetSchema = own.length ? { ...plain, sections: [...plain.sections, { id: OWN_SECTION_ID, title: OWN_SECTION_TITLE, fields: own }] } : plain;
  return { full, plain, own, normsEdited };
}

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

export const isOwnKey = (key: string): boolean => key.startsWith(OWN_KEY_PREFIX);
