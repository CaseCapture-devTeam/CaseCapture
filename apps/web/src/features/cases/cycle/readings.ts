/**
 * The readings of the case's clinical tools that are outside their norm, offered in Plan as problems the dentist can choose a treatment for ("From your records"): a gonial angle
 * that is small, a growth tendency, a deep curve of Spee, a Bolton excess, "Class II, half unit", "Mouth breathing"... Every tool with a schema is read, not only one specialty's.
 * Pure: reads the case only. A reading that a diagnosis point already says (the chip its band suggests, or the same words) is not offered a second time (see coverage.ts).
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { effectiveTool, readContextForSpecialty, toolIdsForStep } from '@/features/specialties/widgets/effective';
import { toolOf } from '@/features/specialties/widgets/registry';
import { outsideNorm, pick, type Lang } from '@/features/specialties/widgets/schema';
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
      const list = outsideNorm(tool.schema, data, rc).map((r) => ({ key: readingKey(toolId, r.key), tool: toolId, group, text: pick(r.text, lang), marked: r.marked, suggested: r.suggested }));
      // flagged and marked readings first, the rest in the form's order
      out.push(...list.filter((r) => r.marked), ...list.filter((r) => !r.marked));
    } catch {
      /* a reading that cannot be made offers nothing */
    }
  }
  return out;
}
