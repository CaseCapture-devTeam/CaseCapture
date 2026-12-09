/**
 * What the planned-treatment chart borrows from the findings chart of the same case: the findings themselves (shown faded), the
 * numbering system and the dentition. Pure; the editor adds the dentist's saved numbering preference on top when there is no
 * findings chart yet (the exports have no preference to read, so they use FDI).
 */
import type { ToothOptionTree } from '@casecapture/shared';
import { BUILTIN_TREE } from './builtinTree';
import { parseToothChart, storedSystem, type ToothChartData } from './model';
import { DENTITIONS, type Dentition, type NumberingSystem } from './numbering';
import { dentitionFor } from './planSvg';
import type { ToothPlanData } from './planModel';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

export interface PlanChartContext {
  /** The findings chart of the case, or undefined when the case has none (or it holds no tooth and no setting). */
  findings: ToothChartData | undefined;
  system: NumberingSystem;
  /** The dentition the chart shows (widened so no planned or recorded tooth is hidden). */
  dentition: Dentition;
}

/**
 * Read the findings chart out of a case's `widgets`. `fallbackSystem` / `fallbackDentition` are used when the case has no findings
 * chart that states them (the editor passes the saved preference and its own choice; the exports pass nothing).
 */
export function planChartContext(widgets: Record<string, unknown> | undefined, plan: ToothPlanData, fallbackSystem: NumberingSystem = defaultSystem(), fallbackDentition: Dentition = 'permanent', tree: ToothOptionTree = BUILTIN_TREE): PlanChartContext {
  const raw = widgets?.teeth;
  const hasRaw = !!raw && typeof raw === 'object' && !Array.isArray(raw);
  const parsed = hasRaw ? parseToothChart(raw, tree) : undefined;
  const system = storedSystem(raw) ?? fallbackSystem;
  const statedDentition = hasRaw && DENTITIONS.includes((raw as { dentition?: Dentition }).dentition as Dentition) ? parsed!.dentition : undefined;
  const base = statedDentition ?? fallbackDentition;
  return { findings: parsed, system, dentition: dentitionFor(base, plan, parsed) };
}
