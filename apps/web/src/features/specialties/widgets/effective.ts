/**
 * The clinical tools of ONE specialty as a dentist's template shapes them. Everything that reads a tool for a case goes through here
 * (the form, the Clinical step, the exports, the steps' "done" state), so a template's settings apply everywhere or nowhere.
 *
 *  - `effectiveTool(sp, id)`: the tool with the template's settings applied, built ONCE per template revision (cached on the
 *    template's settings object, and by their content, so reading the same saved row again builds nothing) and never touching the shared tool.
 *  - `toolIdsForExport` / `toolIdsForStep`: which tools a case shows and exports. A template that dropped a tool still shows and exports
 *    it for a case that holds data for it (`removedWithData`), so nothing a dentist entered ever disappears.
 *
 * A specialty without a `clinical` section behaves exactly as before: every function here returns the shared tool and the specialty's list.
 */
import type { Specialty } from '@/features/specialties/catalog';
import { toolSetting, type ClinicalConfig, type ToolSetting } from './clinicalConfig';
import { applySettings, CUSTOM_NORMS_LABEL, CUSTOM_NORMS_NOTE, stampData, type Effective } from './customSchema';
import type { CaseRecord } from '@/domain/types';
import { readContextFor, toolOf } from './registry';
import type { ReadContext } from './context';
import { activeSetIds, interpret, isFilled, parseWidgetData, pick, readingTable, type Lang, type WidgetCell, type WidgetData, type WidgetSchema } from './schema';
import { langOf } from './widgetTypes';
import type { ClinicalTool, WidgetDef, WidgetPage, WidgetTable } from './widgetTypes';

type WithClinical = Pick<Specialty, 'widgets'> & { clinical?: ClinicalConfig };

const OWN_PAGE_TITLE = { en: 'My fields', ar: 'حقولي' } as const;

const settingHasEffect = (s: ToolSetting | undefined): s is ToolSetting => !!s && !!(s.hide?.length || s.sets?.length || (s.edits && Object.keys(s.edits).length) || s.own?.length);

/** Cells of a row, widened to the table's column count (the norm column is left empty). */
function widen(row: WidgetCell[], cols: number): WidgetCell[] {
  if (row.length >= cols) return row;
  return [...row.slice(0, 2), ...Array.from({ length: cols - row.length }, () => ''), ...row.slice(2)];
}

function wrapDef(def: WidgetDef, eff: Effective): WidgetDef {
  const { full, own, normsEdited } = eff;
  const noteRow = (lang: Lang, cols: number): WidgetCell[] => widen([pick(CUSTOM_NORMS_LABEL, lang), '', { text: pick(CUSTOM_NORMS_NOTE, lang) }], cols);
  const ownTable = (data: unknown, ctx: Parameters<NonNullable<WidgetDef['toTable']>>[1]): WidgetTable | null => {
    if (!own.length) return null;
    const t = readingTable(own, interpret(full, data, ctx.rc), langOf(ctx));
    return t.rows.length ? t : null;
  };

  const wrapped: WidgetDef = {
    ...def,
    isFilled: (data) => isFilled(full, data),
    toTable: (data, ctx) => {
      if (!isFilled(full, data)) return { head: [], rows: [] };
      const lang = langOf(ctx);
      const main = def.toTable?.(data, ctx) ?? { head: [], rows: [] };
      const mine = ownTable(data, ctx);
      let table: WidgetTable = main;
      if (mine) {
        table = main.rows.length ? { ...main, rows: [...main.rows, ...mine.rows.map((r) => widen(r, main.head.length))] } : mine;
      }
      return normsEdited && table.rows.length ? { ...table, rows: [...table.rows, noteRow(lang, table.head.length)] } : table;
    },
  };
  if (def.pages) {
    wrapped.pages = (data, ctx) => {
      if (!isFilled(full, data)) return [];
      const lang = langOf(ctx);
      const mine = ownTable(data, ctx);
      const pages: WidgetPage[] = [...(def.pages?.(data, ctx) ?? []), ...(mine ? [{ suffix: OWN_PAGE_TITLE[lang], table: mine }] : [])];
      const note = pick(CUSTOM_NORMS_NOTE, lang);
      return normsEdited ? pages.map((p) => ({ ...p, note: p.note ? `${p.note} ${note}` : note })) : pages;
    };
  }
  return wrapped;
}

function build(base: ClinicalTool, s: ToolSetting): { built: ClinicalTool; effective: Effective } | undefined {
  if (!base.schema || !base.rebuild) return undefined;
  const effective = applySettings(base.schema, s);
  const inner = base.rebuild(effective.plain);
  const built: ClinicalTool = { ...inner, schema: effective.full, def: wrapDef(inner.def, effective) };
  return { built, effective };
}

type Entry = { base: ClinicalTool; built: ClinicalTool; effective: Effective };

/** Fast path: the settings object of a loaded template row. */
const bySetting = new WeakMap<ToolSetting, Entry>();
/**
 * Second path: the same settings read again from the database (a saved row comes back as new objects) build nothing twice. Keyed by
 * tool and the settings themselves; small, because a dentist has a handful of customised tools.
 */
const bySignature = new Map<string, Entry>();
const SIGNATURE_CAP = 64;

function entryOf(base: ClinicalTool, s: ToolSetting): Entry | undefined {
  const fast = bySetting.get(s);
  if (fast && fast.base === base) return fast;
  const key = `${s.id}|${JSON.stringify(s)}`;
  let hit = bySignature.get(key);
  if (!hit || hit.base !== base) {
    const made = build(base, s);
    if (!made) return undefined;
    hit = { base, ...made };
    bySignature.delete(key);
    bySignature.set(key, hit);
    if (bySignature.size > SIGNATURE_CAP) bySignature.delete(bySignature.keys().next().value as string);
  }
  bySetting.set(s, hit);
  return hit;
}

/** The tool as this specialty uses it: the shared tool, or (when the template has settings for it) a version built once per template revision. `undefined` while the tool is not loaded. */
export function effectiveTool(sp: Pick<WithClinical, 'clinical'> | undefined, id: string): ClinicalTool | undefined {
  const base = toolOf(id);
  const cfg = sp?.clinical;
  if (!base || !cfg) return base;
  const s = toolSetting(cfg, id);
  if (!settingHasEffect(s)) return base;
  return entryOf(base, s)?.built ?? base;
}

/**
 * The reading context of a case for this specialty: the patient, and the other tools of the case read through the schemas this specialty's template
 * shapes (edited norms), so a value one tool takes from another (the skeletal class from the cephalogram) follows the same norms as the form of
 * the tool it comes from. Without a template section it is exactly `readContextFor`.
 */
export function readContextForSpecialty(c: Pick<CaseRecord, 'patient'> & Partial<Pick<CaseRecord, 'widgets'>>, sp: Pick<WithClinical, 'clinical'> | undefined, now?: Date): ReadContext {
  return readContextFor(c, now, sp?.clinical ? (id) => effectiveTool(sp, id)?.schema : undefined);
}

/** The effective schema of a tool for this specialty, or `fallback` when there is nothing to apply (or the tool is unknown). */
export function effectiveSchema(sp: Pick<WithClinical, 'clinical'> | undefined, schema: WidgetSchema): WidgetSchema {
  return effectiveTool(sp, schema.id)?.schema ?? schema;
}

/** Were the tool's norms edited by this template? (Decides the "Norms: customised" line; also true for a tool that is off.) */
export function normsEditedFor(sp: Pick<WithClinical, 'clinical'> | undefined, id: string): boolean {
  const base = toolOf(id);
  const cfg = sp?.clinical;
  const s = toolSetting(cfg, id);
  if (!base?.schema || !cfg || !settingHasEffect(s)) return false;
  return entryOf(base, s)?.effective.normsEdited ?? false;
}

/** Does this tool hold anything the dentist entered, read with the template's schema (own fields count)? */
export function toolHasData(sp: Pick<WithClinical, 'clinical'> | undefined, id: string, data: unknown): boolean {
  return !!effectiveTool(sp, id)?.def.isFilled(data);
}

/** The tools a case holds data for that the template no longer lists. Only a template with a clinical section can have them. */
export function removedWithData(sp: WithClinical, widgets: Record<string, unknown> | undefined): string[] {
  if (!sp.clinical) return [];
  return Object.entries(widgets ?? {})
    .filter(([id, data]) => !sp.widgets.includes(id) && toolHasData(sp, id, data))
    .map(([id]) => id);
}

/**
 * What to store when a dentist changes a tool's data in a case of this specialty: the data with the norm stamp (`_normSet`: `custom`
 * while the template's norms are edited) and, for a tool whose template changed the default sets, the sets the record is using from now
 * on (so a later change of the template's default never re-words this case). Anything else passes through untouched.
 */
export function stampFor(sp: Pick<WithClinical, 'clinical'> | undefined, id: string, next: unknown, previous: unknown): unknown {
  const schema = effectiveTool(sp, id)?.schema;
  if (!schema || !next || typeof next !== 'object' || Array.isArray(next)) return next;
  return stampData(schema, next as WidgetData, parseWidgetData(schema, previous), (d) => activeSetIds(schema, d));
}

/** The tools whose forms the Clinical step shows for this case: the template's tools, then any removed tool the case holds data for. */
export const toolIdsForStep = (sp: WithClinical, widgets: Record<string, unknown> | undefined): string[] => [...sp.widgets, ...removedWithData(sp, widgets)];

/** The tools that may go into this case's exports: the template's tools that are included, plus removed tools that hold data (unless excluded). */
export function toolIdsForExport(sp: WithClinical, widgets: Record<string, unknown> | undefined): string[] {
  const cfg = sp.clinical;
  if (!cfg) return sp.widgets;
  return toolIdsForStep(sp, widgets).filter((id) => toolSetting(cfg, id)?.export !== false);
}
