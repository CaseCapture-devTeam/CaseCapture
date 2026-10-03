import {
  OWN_FIELD_LIMIT,
  OWN_KEY_PREFIX,
  OWN_TOTAL_LIMIT,
  toolSetting,
  hasSettings,
  startClinical,
  type ClinicalConfig,
  type FieldEdit,
  type LimitEdit,
  type NormEdit,
  type OwnField,
  type ToolSetting,
} from '@/features/specialties/widgets/clinicalConfig';
import type { StaleEdit } from '@/features/specialties/widgets/customSchema';

export { validateClinical, tidyLabel, type ClinicalIssue } from './clinicalCheck';
export { staleEdits } from '@/features/specialties/widgets/customSchema';

/**
 * Pure edits of a template's clinical section (the Settings tab calls these through the session's `edit`). Every function returns a new
 * config; an edit that makes a tool equal to its standard is removed, so a "Reset to standard" is simply the absence of the setting.
 */

const without = <T extends object>(o: T, ...keys: (keyof T)[]): T => {
  const out = { ...o };
  for (const k of keys) delete out[k];
  return out;
};

/** The section being edited: the dentist's, or one started from the standard list. */
export const configOf = (cfg: ClinicalConfig | undefined, stdWidgets: readonly string[]): ClinicalConfig => cfg ?? startClinical(stdWidgets);

/** A tool setting with empty parts removed. */
function tidy(t: ToolSetting): ToolSetting {
  let out = t;
  if (out.export !== false && 'export' in out) out = without(out, 'export');
  if (out.sets && !out.sets.length) out = without(out, 'sets');
  if (out.hide && !out.hide.length) out = without(out, 'hide');
  if (out.edits && !Object.keys(out.edits).length) out = without(out, 'edits');
  if (out.own && !out.own.length) out = without(out, 'own');
  return out;
}

function withTools(cfg: ClinicalConfig, tools: ToolSetting[]): ClinicalConfig {
  // An off tool that holds no setting is the same as a tool that is not listed: drop it, so the list stays short.
  return { ...cfg, tools: tools.filter((t) => t.on || hasSettings(t)) };
}

/** Change one tool's setting (created when it is not listed yet). */
export function patchTool(cfg: ClinicalConfig, id: string, fn: (t: ToolSetting) => ToolSetting): ClinicalConfig {
  const found = cfg.tools.some((t) => t.id === id);
  const tools = found ? cfg.tools.map((t) => (t.id === id ? tidy(fn(t)) : t)) : [...cfg.tools, tidy(fn({ id, on: false }))];
  return withTools(cfg, tools);
}

/* ---------------------------------------------------------------- the list of tools */

/** Switch a tool on (at the end of the list when it was not listed) or off (its settings are kept). */
export function setToolOn(cfg: ClinicalConfig, id: string, on: boolean): ClinicalConfig {
  const t = cfg.tools.find((x) => x.id === id);
  if (t?.on === on) return cfg;
  if (!t) return on ? withTools(cfg, [...cfg.tools, { id, on: true }]) : cfg;
  // switching on a tool that was off puts it at the end of the tools in use, where the dentist will look for it
  if (on) return withTools(cfg, [...cfg.tools.filter((x) => x.id !== id), { ...t, on: true }]);
  return withTools(cfg, cfg.tools.map((x) => (x.id === id ? { ...x, on: false } : x)));
}

/** Move a tool one place up (-1) or down (+1) among the tools that are on. */
export function moveTool(cfg: ClinicalConfig, id: string, delta: -1 | 1): ClinicalConfig {
  const onIdx = cfg.tools.map((t, i) => (t.on ? i : -1)).filter((i) => i >= 0);
  const here = onIdx.findIndex((i) => cfg.tools[i]!.id === id);
  const there = here + delta;
  if (here < 0 || there < 0 || there >= onIdx.length) return cfg;
  const tools = [...cfg.tools];
  const a = onIdx[here]!;
  const b = onIdx[there]!;
  [tools[a], tools[b]] = [tools[b]!, tools[a]!];
  return { ...cfg, tools };
}

/**
 * "Reset the tool list to standard": exactly the standard tools, on, in the standard order. The settings of a tool the dentist keeps
 * (hidden fields, norms, own fields) stay; tools that are not standard go off but keep their settings.
 */
export function resetToolList(cfg: ClinicalConfig, stdWidgets: readonly string[]): ClinicalConfig {
  const byId = new Map(cfg.tools.map((t) => [t.id, t]));
  const std = stdWidgets.map((id): ToolSetting => ({ ...(byId.get(id) ?? { id }), id, on: true }));
  const rest = cfg.tools.filter((t) => !stdWidgets.includes(t.id)).map((t) => ({ ...t, on: false }));
  return withTools({ ...cfg, baseTools: [...stdWidgets] }, [...std, ...rest]);
}

/** Does the list of tools in use differ from the standard one (so "Reset to standard" has something to do)? */
export function toolListDiffers(cfg: ClinicalConfig | undefined, stdWidgets: readonly string[]): boolean {
  if (!cfg) return false;
  const on = cfg.tools.filter((t) => t.on).map((t) => t.id);
  return on.length !== stdWidgets.length || on.some((id, i) => id !== stdWidgets[i]);
}

/* ---------------------------------------------------------------- per tool */

export const setExport = (cfg: ClinicalConfig, id: string, include: boolean): ClinicalConfig => patchTool(cfg, id, (t) => (include ? without(t, 'export') : { ...t, export: false }));

export const setDefaultSets = (cfg: ClinicalConfig, id: string, sets: string[] | undefined): ClinicalConfig => patchTool(cfg, id, (t) => (sets?.length ? { ...t, sets: [...sets] } : without(t, 'sets')));

export function setHidden(cfg: ClinicalConfig, id: string, key: string, hidden: boolean): ClinicalConfig {
  return patchTool(cfg, id, (t) => {
    const list = (t.hide ?? []).filter((k) => k !== key);
    return { ...t, hide: hidden ? [...list, key] : list };
  });
}

/* ---------------------------------------------------------------- norms */

const editsOf = (t: ToolSetting): Record<string, FieldEdit> => ({ ...(t.edits ?? {}) });

function setEdit(cfg: ClinicalConfig, id: string, key: string, fn: (e: FieldEdit) => FieldEdit): ClinicalConfig {
  return patchTool(cfg, id, (t) => {
    const edits = editsOf(t);
    const next = fn(edits[key] ?? {});
    if (next.norm === undefined && !(next.bands && Object.keys(next.bands).length)) delete edits[key];
    else edits[key] = next;
    return { ...t, edits };
  });
}

/** The dentist's norm for a field (`undefined` goes back to the standard norm). */
export const setNorm = (cfg: ClinicalConfig, id: string, key: string, norm: NormEdit | undefined): ClinicalConfig =>
  setEdit(cfg, id, key, (e) => (norm === undefined ? without(e, 'norm') : { ...e, norm }));

/**
 * New limits for one band of a field, by the band's own id (undefined goes back to the standard limits). legacyIndex also clears an
 * older edit that was keyed by list position.
 */
export const setBandLimits = (cfg: ClinicalConfig, id: string, key: string, band: string, limits: LimitEdit | undefined, legacyIndex?: number): ClinicalConfig =>
  setEdit(cfg, id, key, (e) => {
    const bands = { ...(e.bands ?? {}) };
    if (legacyIndex !== undefined) delete bands[String(legacyIndex)];
    if (limits === undefined) delete bands[band];
    else bands[band] = limits;
    return { ...e, bands };
  });

/** Remove edits that no longer match the tool (see staleEdits). */
export function removeStaleEdits(cfg: ClinicalConfig, id: string, stale: readonly StaleEdit[]): ClinicalConfig {
  return patchTool(cfg, id, (t) => {
    const edits: Record<string, FieldEdit> = {};
    for (const [key, e] of Object.entries(t.edits ?? {})) {
      const mine = stale.filter((x) => x.field === key);
      if (!mine.length) edits[key] = e;
      else if (mine.some((x) => x.band === undefined)) continue; // the whole field's edit is gone
      else {
        const bands = Object.fromEntries(Object.entries(e.bands ?? {}).filter(([b]) => !mine.some((x) => x.band === b)));
        if (e.norm || Object.keys(bands).length) edits[key] = { ...(e.norm ? { norm: e.norm } : {}), ...(Object.keys(bands).length ? { bands } : {}) };
      }
    }
    return { ...t, edits };
  });
}

export const resetField = (cfg: ClinicalConfig, id: string, key: string): ClinicalConfig => setEdit(cfg, id, key, () => ({}));

/** Set (or, with undefined, clear) everything edited for one field at once: its norm and the limits of its bands. */
export const setFieldEdit = (cfg: ClinicalConfig, id: string, key: string, edit: FieldEdit | undefined): ClinicalConfig => setEdit(cfg, id, key, () => edit ?? {});

export const resetNorms = (cfg: ClinicalConfig, id: string): ClinicalConfig => patchTool(cfg, id, (t) => without(t, 'edits'));

/* ---------------------------------------------------------------- own fields */

/** A short random id for an own field or one of its choices (never reused: a removed field's values stay in cases, unreadable but safe). */
export function newOwnId(prefix = OWN_KEY_PREFIX): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const raw = typeof c?.randomUUID === 'function' ? c.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return prefix + raw.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8);
}

export function addOwnField(cfg: ClinicalConfig, id: string, kind: OwnField['kind'], make: () => string = newOwnId): ClinicalConfig {
  return patchTool(cfg, id, (t) => {
    if (activeOwn(t) >= OWN_FIELD_LIMIT || (t.own?.length ?? 0) >= OWN_TOTAL_LIMIT) return t;
    const taken = new Set((t.own ?? []).map((o) => o.id));
    let fid = make();
    while (taken.has(fid)) fid = make();
    const field: OwnField = kind === 'choice' ? { id: fid, kind, label: '', options: [{ id: make().replace(OWN_KEY_PREFIX, 'o_'), label: '' }, { id: make().replace(OWN_KEY_PREFIX, 'o_'), label: '' }] } : { id: fid, kind, label: '' };
    return { ...t, own: [...(t.own ?? []), field] };
  });
}

export const updateOwnField = (cfg: ClinicalConfig, id: string, fieldId: string, fn: (f: OwnField) => OwnField): ClinicalConfig =>
  patchTool(cfg, id, (t) => ({ ...t, own: (t.own ?? []).map((o) => (o.id === fieldId ? fn(o) : o)) }));

/** How many own fields are in use (retired ones do not count towards the limit of ten). */
export const activeOwn = (t: ToolSetting | undefined): number => (t?.own ?? []).filter((o) => !o.retired).length;

/**
 * Retire an own field instead of deleting it: it stays in the definition, hidden for new input, and a case that holds a value for it still
 * shows and exports it (labelled "retired"). Restoring brings it back (when there is room: ten fields in use at most).
 */
export const retireOwnField = (cfg: ClinicalConfig, id: string, fieldId: string): ClinicalConfig => updateOwnField(cfg, id, fieldId, (f) => ({ ...f, retired: true }));
export function restoreOwnField(cfg: ClinicalConfig, id: string, fieldId: string): ClinicalConfig {
  if (activeOwn(toolSetting(cfg, id)) >= OWN_FIELD_LIMIT) return cfg;
  return updateOwnField(cfg, id, fieldId, (f) => {
    const { retired: _r, ...rest } = f;
    return rest;
  });
}
/** Retire one choice of an own choice field (it keeps its last label for the cases that hold it) or bring it back. */
export const setOptionRetired = (cfg: ClinicalConfig, id: string, fieldId: string, optionId: string, retired: boolean): ClinicalConfig =>
  updateOwnField(cfg, id, fieldId, (f) => ({
    ...f,
    options: (f.options ?? []).map((o) => {
      if (o.id !== optionId) return o;
      const { retired: _r, ...rest } = o;
      return retired ? { ...rest, retired: true as const } : rest;
    }),
  }));

export const removeOwnField = (cfg: ClinicalConfig, id: string, fieldId: string): ClinicalConfig => patchTool(cfg, id, (t) => ({ ...t, own: (t.own ?? []).filter((o) => o.id !== fieldId) }));

/** Move an own field one place up or down. */
export function moveOwnField(cfg: ClinicalConfig, id: string, fieldId: string, delta: -1 | 1): ClinicalConfig {
  return patchTool(cfg, id, (t) => {
    const list = [...(t.own ?? [])];
    const i = list.findIndex((o) => o.id === fieldId);
    let j = i + delta;
    while (j >= 0 && j < list.length && list[j]!.retired) j += delta; // a retired field is out of the way: move past it
    if (i < 0 || j < 0 || j >= list.length) return t;
    [list[i], list[j]] = [list[j]!, list[i]!];
    return { ...t, own: list };
  });
}

