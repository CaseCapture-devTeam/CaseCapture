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
  /** By band position in the field's list; only bands with fixed limits can be edited (the others follow the norm). */
  bands?: Record<string, LimitEdit>;
}

export interface OwnChoice {
  /** Stable id (stored in the case); the label may be edited later without losing what cases hold. */
  id: string;
  label: string;
}

/** A simple field of the dentist's own: a number with a unit, a single choice, or a short text. Typed once, shown as typed in both languages. */
export interface OwnField {
  /** `cf_` + a short random id: the key in the case's data. */
  id: string;
  kind: 'number' | 'choice' | 'text';
  label: string;
  unit?: string;
  options?: OwnChoice[];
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

/** A section that starts from the standard list: every standard tool on, in order, nothing changed yet. */
export const startClinical = (stdWidgets: readonly string[]): ClinicalConfig => ({
  v: CLINICAL_VERSION,
  tools: stdWidgets.map((id) => ({ id, on: true })),
  baseTools: [...stdWidgets],
});
