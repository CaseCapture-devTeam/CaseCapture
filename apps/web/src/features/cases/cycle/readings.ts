/**
 * The readings of the case's clinical tools that are outside their norm, offered in Plan as problems the dentist can choose a treatment for ("From your records"): a gonial angle
 * that is small, a growth tendency, a deep curve of Spee, a Bolton excess, "Class II, half unit", "Mouth breathing"... Every tool with a schema is read, not only one specialty's.
 * Pure: reads the case only. A reading that a diagnosis point already says (the chip its band suggests, or the same words) is not offered a second time (see coverage.ts).
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { effectiveTool, readContextForSpecialty, toolIdsForStep } from '@/features/specialties/widgets/effective';
import { toolOf } from '@/features/specialties/widgets/registry';
import { interpret, outsideNorm, parseWidgetData, pick, suggestions, type FieldResult, type Lang } from '@/features/specialties/widgets/schema';
import { isPlanStepWidget } from '@casecapture/shared';
import { TEETH_TOOL } from './autoDiagnosis';

export interface ReadingPoint {
  /** `r:<tool>|<field>` (a field inside a repeat: `<repeat>.<group id>.<field>`). */
  key: string;
  tool: string;
  /** The tool's title in the case language: the group the reading is listed under. */
  group: string;
  /** What the reading says, in the case language. */
  text: string;
  /** Flagged or marked: listed first. */
  marked: boolean;
  /** The chips the reading itself suggests. */
  suggested: string[];
  /** What was measured ("Overjet") and what it reads ("4.4 mm"), in the case language: where a point that came from it says it came from. */
  measure: string;
  value: string;
}

/** Where a point came from: the clinical tool's title in the case language and, when known, the reading ("Overjet", "4.4 mm"). */
export interface ReadingSource {
  tool: string;
  measure?: string;
  value?: string;
}

/** The key of a reading. */
export const readingKey = (tool: string, field: string): string => `r:${tool}|${field}`;

export function readingPoints(c: CaseRecord, sp: Specialty, lang: Lang): ReadingPoint[] {
  const widgets = c.widgets ?? {};
  const out: ReadingPoint[] = [];
  let rc: ReturnType<typeof readContextForSpecialty> | undefined;
  for (const toolId of toolIdsForStep(sp, widgets)) {
    if (toolId === TEETH_TOOL || isPlanStepWidget(toolId)) continue;
    const data = widgets[toolId];
    if (data === undefined || data === null) continue;
    const tool = effectiveTool(sp, toolId) ?? toolOf(toolId);
    if (!tool?.schema || !tool.def.isFilled(data)) continue;
    try {
      rc ??= readContextForSpecialty(c, sp);
      const group = pick(tool.schema.title, lang);
      const list = outsideNorm(tool.schema, data, rc).map((r) => ({ key: readingKey(toolId, r.key), tool: toolId, group, text: pick(r.text, lang), marked: r.marked, suggested: r.suggested, measure: pick(r.label, lang), value: pick(r.display, lang) }));
      // flagged and marked readings first, the rest in the form's order
      out.push(...list.filter((r) => r.marked), ...list.filter((r) => !r.marked));
    } catch {
      /* a reading that cannot be made offers nothing */
    }
  }
  return out;
}

/**
 * Where each chip a clinical tool suggests comes from, keyed `<tool>|<suggestion id>` (the same pair a diagnosis item carries): the tool's title and the first reading that led to it
 * ("Overjet", "4.4 mm"). A tool without a schema, or a suggestion that comes from a note, is told by its tool alone. Pure: reads the case only.
 */
export function suggestionSources(c: CaseRecord, sp: Specialty, lang: Lang): Map<string, ReadingSource> {
  const widgets = c.widgets ?? {};
  const out = new Map<string, ReadingSource>();
  let rc: ReturnType<typeof readContextForSpecialty> | undefined;
  for (const toolId of toolIdsForStep(sp, widgets)) {
    if (toolId === TEETH_TOOL || isPlanStepWidget(toolId)) continue;
    const data = widgets[toolId];
    if (data === undefined || data === null) continue;
    const tool = effectiveTool(sp, toolId) ?? toolOf(toolId);
    if (!tool || !tool.def.isFilled(data)) continue;
    const title = pick(tool.schema?.title ?? tool.def.name, lang);
    try {
      rc ??= readContextForSpecialty(c, sp);
      if (!tool.schema) {
        for (const s of tool.suggest?.(data, { c, rc, specialty: sp.id }) ?? []) out.set(`${toolId}|${s.id}`, { tool: title });
        continue;
      }
      const parsed = parseWidgetData(tool.schema, data);
      const reading = interpret(tool.schema, parsed, rc);
      const find = (key: string, fields: Record<string, FieldResult>, groups: Record<string, Array<{ fields: Record<string, FieldResult>; groups: Record<string, unknown[]> }>>): FieldResult | undefined => {
        const own = fields[key];
        if (own?.filled) return own;
        for (const list of Object.values(groups)) for (const g of list) {
          const hit = find(key, g.fields, g.groups as never);
          if (hit) return hit;
        }
        return undefined;
      };
      for (const s of suggestions(tool.schema, parsed, sp.id, rc)) {
        const field = s.from.map((k) => find(k, reading.fields, reading.groups as never)).find((f): f is FieldResult => !!f);
        out.set(`${toolId}|${s.id}`, field ? { tool: title, measure: pick(field.label, lang), value: pick(field.display, lang) } : { tool: title });
      }
    } catch {
      /* a reading that cannot be made names nothing */
    }
  }
  return out;
}
