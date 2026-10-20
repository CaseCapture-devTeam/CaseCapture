import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';

/**
 * Does the shared case hold a findings chart worth drawing (a tooth with a finding)? Read with the editor's own tolerant reader, so a damaged or unexpected value simply
 * answers no. Kept out of the lazy chart file so the page can decide without loading the drawing.
 */
export function hasFindingsChart(widgets: Record<string, unknown> | undefined): boolean {
  try {
    return Object.keys(parseToothChart(widgets?.teeth).teeth).length > 0;
  } catch {
    return false;
  }
}

/** Does the shared case hold a tooth chart worth drawing, of either side? */
export function hasToothCharts(widgets: Record<string, unknown> | undefined): boolean {
  return hasFindingsChart(widgets) || hasPlanChart(widgets);
}

/**
 * Does the shared case hold a planned-treatment chart with at least one tooth in it (read the same tolerant way)? The Overview draws the progress in the
 * mouth only when it does, or when a journey step names teeth; otherwise it shows the journey timeline.
 */
export function hasPlanChart(widgets: Record<string, unknown> | undefined): boolean {
  try {
    return Object.keys(parseToothPlan(widgets?.teethPlan).teeth).length > 0;
  } catch {
    return false;
  }
}

/** How many teeth a chart has marked (0 when it cannot be read). `findings`: the findings chart, `plan`: the planned treatment. */
export function markedTeeth(widgets: Record<string, unknown> | undefined, side: 'findings' | 'plan'): number {
  try {
    return Object.keys(side === 'findings' ? parseToothChart(widgets?.teeth).teeth : parseToothPlan(widgets?.teethPlan).teeth).length;
  } catch {
    return 0;
  }
}
