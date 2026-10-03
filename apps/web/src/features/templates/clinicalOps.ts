import {
  CLINICAL_VERSION,
  OWN_FIELD_LIMIT,
  OWN_LABEL_MAX,
  OWN_OPTIONS_MAX,
  OWN_OPTIONS_MIN,
  OWN_OPTION_MAX,
  OWN_KEY_PREFIX,
  OWN_UNIT_MAX,
  hasSettings,
  startClinical,
  type ClinicalConfig,
  type FieldEdit,
  type LimitEdit,
  type NormEdit,
  type OwnField,
  type ToolSetting,
} from '@/features/specialties/widgets/clinicalConfig';
import { eqi } from '@/lib/text';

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

/** New limits for one band of a field (`undefined` goes back to the standard limits). */
export const setBandLimits = (cfg: ClinicalConfig, id: string, key: string, band: number, limits: LimitEdit | undefined): ClinicalConfig =>
  setEdit(cfg, id, key, (e) => {
    const bands = { ...(e.bands ?? {}) };
    if (limits === undefined) delete bands[String(band)];
    else bands[String(band)] = limits;
    return { ...e, bands };
  });

export const resetField = (cfg: ClinicalConfig, id: string, key: string): ClinicalConfig => setEdit(cfg, id, key, () => ({}));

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
    if ((t.own?.length ?? 0) >= OWN_FIELD_LIMIT) return t;
    const taken = new Set((t.own ?? []).map((o) => o.id));
    let fid = make();
    while (taken.has(fid)) fid = make();
    const field: OwnField = kind === 'choice' ? { id: fid, kind, label: '', options: [{ id: make().replace(OWN_KEY_PREFIX, 'o_'), label: '' }, { id: make().replace(OWN_KEY_PREFIX, 'o_'), label: '' }] } : { id: fid, kind, label: '' };
    return { ...t, own: [...(t.own ?? []), field] };
  });
}

export const updateOwnField = (cfg: ClinicalConfig, id: string, fieldId: string, fn: (f: OwnField) => OwnField): ClinicalConfig =>
  patchTool(cfg, id, (t) => ({ ...t, own: (t.own ?? []).map((o) => (o.id === fieldId ? fn(o) : o)) }));

export const removeOwnField = (cfg: ClinicalConfig, id: string, fieldId: string): ClinicalConfig => patchTool(cfg, id, (t) => ({ ...t, own: (t.own ?? []).filter((o) => o.id !== fieldId) }));

/** Move an own field one place up or down. */
export function moveOwnField(cfg: ClinicalConfig, id: string, fieldId: string, delta: -1 | 1): ClinicalConfig {
  return patchTool(cfg, id, (t) => {
    const list = [...(t.own ?? [])];
    const i = list.findIndex((o) => o.id === fieldId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return t;
    [list[i], list[j]] = [list[j]!, list[i]!];
    return { ...t, own: list };
  });
}

/* ---------------------------------------------------------------- checking */

export interface ClinicalIssue {
  /** `clinical.<toolId>.own.<n>.label`, `clinical.<toolId>.norm.<key>` … (the Settings tab finds its field by this path). */
  path: string;
  code: 'empty' | 'long' | 'duplicate' | 'few' | 'many' | 'badNumber' | 'badRange' | 'badSpread' | 'tooMany';
}

const tidy1 = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The problems in a clinical section. A section with a problem is not saved (like any other section of the template). */
export function validateClinical(cfg: ClinicalConfig | undefined): ClinicalIssue[] {
  const out: ClinicalIssue[] = [];
  if (!cfg) return out;
  for (const t of cfg.tools) {
    const own = t.own ?? [];
    if (own.length > OWN_FIELD_LIMIT) out.push({ path: `clinical.${t.id}.own`, code: 'tooMany' });
    const labels: string[] = [];
    own.forEach((o, n) => {
      const base = `clinical.${t.id}.own.${n}`;
      const label = tidy1(o.label);
      if (!label) out.push({ path: `${base}.label`, code: 'empty' });
      else if (label.length > OWN_LABEL_MAX) out.push({ path: `${base}.label`, code: 'long' });
      else if (labels.some((l) => eqi(l, label))) out.push({ path: `${base}.label`, code: 'duplicate' });
      labels.push(label);
      if (o.kind === 'number' && o.unit && tidy1(o.unit).length > OWN_UNIT_MAX) out.push({ path: `${base}.unit`, code: 'long' });
      if (o.kind === 'choice') {
        const opts = o.options ?? [];
        const names: string[] = [];
        let blank = false;
        opts.forEach((c, m) => {
          const name = tidy1(c.label);
          if (!name) {
            blank = true;
            out.push({ path: `${base}.options.${m}`, code: 'empty' });
          } else if (name.length > OWN_OPTION_MAX) out.push({ path: `${base}.options.${m}`, code: 'long' });
          else if (names.some((x) => eqi(x, name))) out.push({ path: `${base}.options.${m}`, code: 'duplicate' });
          names.push(name);
        });
        if (opts.length < OWN_OPTIONS_MIN && !blank) out.push({ path: `${base}.options`, code: 'few' });
        if (opts.length > OWN_OPTIONS_MAX) out.push({ path: `${base}.options`, code: 'many' });
      }
    });
    for (const [key, e] of Object.entries(t.edits ?? {})) {
      const n = e.norm;
      if (n) {
        if ('mean' in n) {
          if (!Number.isFinite(n.mean) || !Number.isFinite(n.sd)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badNumber' });
          else if (!(n.sd > 0)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badSpread' });
        } else if (!Number.isFinite(n.low) || !Number.isFinite(n.high)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badNumber' });
        else if (!(n.low < n.high)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badRange' });
      }
      for (const [band, lim] of Object.entries(e.bands ?? {})) {
        const values = Object.values(lim);
        const path = `clinical.${t.id}.band.${key}.${band}`;
        if (values.some((v) => typeof v !== 'number' || !Number.isFinite(v))) out.push({ path, code: 'badNumber' });
        else {
          const lo = lim.gt ?? lim.gte;
          const hi = lim.lt ?? lim.lte;
          if (lo !== undefined && hi !== undefined && !(lo < hi)) out.push({ path, code: 'badRange' });
        }
      }
    }
  }
  return out;
}

/** The labels a dentist typed, tidied the way they are stored and shown (spaces collapsed). */
export const tidyLabel = tidy1;

export { CLINICAL_VERSION };
