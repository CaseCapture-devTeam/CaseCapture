/**
 * What a dentist can change about the clinical tools of a specialty (Settings > My specialty templates > Clinical records).
 * It is stored on the dentist's template row as `clinical`, travels with the template (.ccbackup, Google Drive library) and never
 * leaves the device otherwise. This file holds only types, limits and tiny pure helpers: it is read by the main bundle (the specialty
 * merge), so it must not import the engine. The engine side (the effective schema) is `customSchema.ts` / `effective.ts`.
 */

export const CLINICAL_VERSION = 1;

/** Own fields are stored in a case under this prefix + their id, so they can never collide with a built-in key of any tool, now or later. */
export const OWN_KEY_PREFIX = 'cf_';
/** At most this many own fields per tool. */
export const OWN_FIELD_LIMIT = 10;
export const OWN_LABEL_MAX = 40;
export const OWN_UNIT_MAX = 12;
export const OWN_OPTIONS_MIN = 2;
export const OWN_OPTIONS_MAX = 12;
export const OWN_OPTION_MAX = 40;
export const OWN_TEXT_MAX = 120;
/** The norm set a case is stamped with when its tool was read with the dentist's own norms (`_normSet`). */
export const CUSTOM_NORM_SET = 'custom';

/** A norm the dentist typed: the same two shapes the standard uses (`mean ± spread` or `low to high`). */
export type NormEdit = { mean: number; sd: number } | { low: number; high: number };
/** New limits of a band that has fixed limits (only the limits the standard band has). */
export interface LimitEdit {
  lt?: number;
  lte?: number;
  gt?: number;
  gte?: number;
}

/** The edits of ONE numeric field. Never the allowed entry range (min/max): that is an entry check, not a norm. */
export interface FieldEdit {
  norm?: NormEdit;
  /**
   * By the band's own id: the standard limits it was made from (`gt:6`, `gte:1|lte:3.5`; see `bandId` in customSchema.ts). Only bands with fixed
   * limits can be edited (the others follow the norm). An old edit keyed by list position (`4`) is still read, once, against that position.
   */
  bands?: Record<string, LimitEdit>;
}

export interface OwnChoice {
  /** Stable id (stored in the case); the label may be edited later without losing what cases hold. */
  id: string;
  label: string;
  /** Taken away by the dentist: kept so that cases holding this answer still show (and export) it with the label it had. */
  retired?: true;
}

/** A simple field of the dentist's own: a number with a unit, a single choice, or a short text. Typed once, shown as typed in both languages. */
export interface OwnField {
  /** `cf_` + a short random id: the key in the case's data. */
  id: string;
  kind: 'number' | 'choice' | 'text';
  label: string;
  unit?: string;
  options?: OwnChoice[];
  /** Taken away by the dentist: kept, hidden for new input, still shown and exported in a case that holds a value (labelled "retired"). */
  retired?: true;
}

/** What one tool is like in this template. A tool that is not `on` keeps its settings, so switching it back on brings them back. */
export interface ToolSetting {
  id: string;
  on: boolean;
  /** `false` = the tool never goes into exports of this specialty (the data stays in the case). Missing = included. */
  export?: false;
  /** The analysis sets that are on for a new case. Missing = the tool's own default. */
  sets?: string[];
  /** Top-level fields not shown for NEW input. A case that already holds a value there still shows (and exports) it. */
  hide?: string[];
  /** Edited norms and band limits, by field key. */
  edits?: Record<string, FieldEdit>;
  own?: OwnField[];
}

export interface ClinicalConfig {
  v: typeof CLINICAL_VERSION;
  /** In the order of the Clinical step. Only `on` tools are in the step; the others are kept for their settings. */
  tools: ToolSetting[];
  /** The standard list of tools when this section was started or last brought up to date (so what the owner adds later can be told apart). */
  baseTools: string[];
}

export const toolSetting = (cfg: Pick<ClinicalConfig, 'tools'> | undefined, id: string): ToolSetting | undefined => cfg?.tools.find((t) => t.id === id);

/** The tools of the Clinical step, in order. */
export const effectiveWidgets = (cfg: Pick<ClinicalConfig, 'tools'>): string[] => cfg.tools.filter((t) => t.on).map((t) => t.id);

/** Does a tool hold any setting besides being on/off? */
export const hasSettings = (t: ToolSetting): boolean =>
  t.export === false || !!t.sets?.length || !!t.hide?.length || !!(t.edits && Object.keys(t.edits).length) || !!t.own?.length;

/** A section that is the standard list, in the standard order, with nothing changed: the template then simply follows the standard again. */
export function isStandardClinical(cfg: ClinicalConfig | undefined, stdWidgets: readonly string[]): boolean {
  if (!cfg) return true;
  if (cfg.tools.some(hasSettings)) return false;
  const on = effectiveWidgets(cfg);
  return on.length === stdWidgets.length && on.every((id, i) => id === stdWidgets[i]);
}

/* ---------------------------------------------------------------- reading what was stored */

/** Own fields are keyed `cf_` + up to 16 lower-case letters or digits. Anything else cannot be a key of ours. */
export const OWN_ID = /^cf_[a-z0-9]{1,16}$/;
const OPTION_ID = /^[A-Za-z0-9_]{1,24}$/;
const TOOL_ID = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
/** Most tools and most retired + active own fields a section may hold (a safety cap for stored data; the screen stops earlier). */
const MAX_TOOLS = 100;
export const OWN_TOTAL_LIMIT = 40;
const MAX_LIST = 400;

const isRec = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const strings = (x: unknown): string[] | undefined => {
  if (!Array.isArray(x)) return undefined;
  const out: string[] = [];
  for (const v of x.slice(0, MAX_LIST)) if (typeof v === 'string' && v && v.length <= 80 && !out.includes(v)) out.push(v);
  return out;
};
/** A label read from storage: a string stays, a number is written out, anything else is empty (the checker then asks for a name). */
const text = (x: unknown): string => (typeof x === 'string' ? x : typeof x === 'number' && Number.isFinite(x) ? String(x) : '');

function parseNorm(x: unknown): NormEdit | undefined {
  if (!isRec(x)) return undefined;
  if (fin(x.mean) && fin(x.sd)) return { mean: x.mean, sd: x.sd };
  if (fin(x.low) && fin(x.high)) return { low: x.low, high: x.high };
  return undefined;
}

function parseLimits(x: unknown): LimitEdit | undefined {
  if (!isRec(x)) return undefined;
  const out: LimitEdit = {};
  for (const k of ['lt', 'lte', 'gt', 'gte'] as const) if (fin(x[k])) out[k] = x[k] as number;
  return Object.keys(out).length ? out : undefined;
}

function parseEdits(x: unknown): Record<string, FieldEdit> | undefined {
  if (!isRec(x)) return undefined;
  const out: Record<string, FieldEdit> = {};
  for (const [key, raw] of Object.entries(x)) {
    if (key === '__proto__' || !isRec(raw)) continue;
    const norm = parseNorm(raw.norm);
    let bands: Record<string, LimitEdit> | undefined;
    if (isRec(raw.bands)) {
      for (const [b, l] of Object.entries(raw.bands)) {
        const lim = b === '__proto__' ? undefined : parseLimits(l);
        if (lim) (bands ??= {})[b] = lim;
      }
    }
    if (norm || bands) out[key] = { ...(norm ? { norm } : {}), ...(bands ? { bands } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

function parseOwn(x: unknown): OwnField[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: OwnField[] = [];
  const ids = new Set<string>();
  let active = 0;
  for (const raw of x.slice(0, MAX_LIST)) {
    if (!isRec(raw) || typeof raw.id !== 'string' || !OWN_ID.test(raw.id) || ids.has(raw.id)) continue;
    if (raw.kind !== 'number' && raw.kind !== 'choice' && raw.kind !== 'text') continue;
    const retired = raw.retired === true;
    if (!retired && active >= OWN_FIELD_LIMIT) continue;
    if (out.length >= OWN_TOTAL_LIMIT) break;
    const f: OwnField = { id: raw.id, kind: raw.kind, label: text(raw.label) };
    if (raw.kind === 'number' && typeof raw.unit === 'string') f.unit = raw.unit;
    if (raw.kind === 'choice') {
      const options: OwnChoice[] = [];
      const seen = new Set<string>();
      for (const o of Array.isArray(raw.options) ? raw.options.slice(0, 40) : []) {
        if (!isRec(o) || typeof o.id !== 'string' || !OPTION_ID.test(o.id) || seen.has(o.id)) continue;
        seen.add(o.id);
        options.push({ id: o.id, label: text(o.label), ...(o.retired === true ? { retired: true as const } : {}) });
      }
      f.options = options;
    }
    if (retired) f.retired = true;
    ids.add(f.id);
    if (!retired) active++;
    out.push(f);
  }
  return out;
}

/**
 * The clinical section of a template as it may be trusted: read from anything that was stored, imported from a backup or a Drive file, or
 * written by another version of the app. Never throws. A section that is not one, or has no list of tools, is `undefined` (the template
 * then follows the standard); a malformed tool, setting or own field is dropped on its own, so one bad entry never costs the rest.
 * Own fields must be `cf_` ids, unique, at most {@link OWN_FIELD_LIMIT} in use; labels are strings; unknown tool ids are kept but harmless.
 */
export function parseClinical(raw: unknown): ClinicalConfig | undefined {
  try {
    if (!isRec(raw) || raw.v !== CLINICAL_VERSION || !Array.isArray(raw.tools)) return undefined;
    const tools: ToolSetting[] = [];
    const seen = new Set<string>();
    for (const t of raw.tools.slice(0, MAX_TOOLS)) {
      if (!isRec(t) || typeof t.id !== 'string' || !TOOL_ID.test(t.id) || seen.has(t.id)) continue;
      seen.add(t.id);
      const sets = strings(t.sets);
      const hide = strings(t.hide);
      const edits = parseEdits(t.edits);
      const own = parseOwn(t.own);
      tools.push({
        id: t.id,
        on: t.on === true,
        ...(t.export === false ? { export: false as const } : {}),
        ...(sets?.length ? { sets } : {}),
        ...(hide?.length ? { hide } : {}),
        ...(edits ? { edits } : {}),
        ...(own?.length ? { own } : {}),
      });
    }
    return { v: CLINICAL_VERSION, tools, baseTools: strings(raw.baseTools) ?? [] };
  } catch {
    return undefined;
  }
}

/**
 * A template row with a trustworthy clinical section: the section read through {@link parseClinical} (dropped when it is not one) and its
 * timestamp checked. Everything else in the row is left exactly as it is. Used wherever templates come in (backup, Drive, the database).
 */
export function sanitizeClinicalRow<T extends { clinical?: unknown; clinicalAt?: unknown; widgets?: unknown }>(row: T): T {
  if (!('clinical' in row) && !('clinicalAt' in row)) return row;
  const { clinical, clinicalAt, ...rest } = row;
  const parsed = parseClinical(clinical);
  const out: Record<string, unknown> = { ...rest };
  if (parsed) {
    out.clinical = parsed;
    out.widgets = effectiveWidgets(parsed);
  }
  // a section that could not be read must not count as "deleted on purpose" when rows are merged: its timestamp goes with it
  if (fin(clinicalAt) && (parsed || clinical === undefined)) out.clinicalAt = clinicalAt;
  return out as T;
}

/** A section that starts from the standard list: every standard tool on, in order, nothing changed yet. */
export const startClinical = (stdWidgets: readonly string[]): ClinicalConfig => ({
  v: CLINICAL_VERSION,
  tools: stdWidgets.map((id) => ({ id, on: true })),
  baseTools: [...stdWidgets],
});
