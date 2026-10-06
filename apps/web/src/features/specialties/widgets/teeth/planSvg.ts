/**
 * The planned-treatment tooth chart as one self-contained SVG string with the fixed print palette (white page, no theme tokens):
 * what goes into the PowerPoint / PDF slide (rasterised at export time), the live preview and the web page. Pure: no DOM.
 *
 * It reuses the geometry of the findings chart picture (`renderChartSvg`), draws today's findings underneath in neutral grey at a
 * third of their strength, and the planned marks on top in the one "planned" look (see `planArt.ts`).
 */
import type { ToothOptionTree } from '@casecapture/shared';
import { both, pick, type L10n, type Lang } from '../schema';
import { BUILTIN_TREE } from './builtinTree';
import { PRINT_PALETTE, primsToSvg, toothPrims } from './art';
import { FADED_OPACITY, FADED_PRINT, PLAN_PRINT, planLegendPrims, planPrims } from './planArt';
import { summarizePlan, type ToothPlanData } from './planModel';
import type { ToothChartData } from './model';
import type { Dentition, NumberingSystem } from './numbering';
import { dentitionNeeded } from './numbering';
import { renderChartSvg, type PrintedChart } from './printSvg';

/** The legend line that explains the faded grey marks. */
export const FADED_LEGEND: L10n = both('Grey: today’s findings', 'رمادي: الموجودات الحالية');

/** The dentition a plan picture needs: the one asked for, widened so no planned or recorded tooth is ever left out. */
export function dentitionFor(base: Dentition, plan: ToothPlanData, findings?: ToothChartData): Dentition {
  const teeth = [...Object.keys(plan.teeth), ...Object.keys(findings?.teeth ?? {})];
  if (!teeth.length || base === 'mixed') return base;
  return dentitionNeeded(teeth) === base ? base : 'mixed';
}

export function toothPlanSvg(plan: ToothPlanData, findings: ToothChartData | undefined, lang: Lang, system: NumberingSystem, dentition: Dentition, tree: ToothOptionTree = BUILTIN_TREE): PrintedChart {
  const planCtx = { tree, labels: plan.labels };
  const findingsCtx = { tree, labels: findings?.labels };
  const faded = (fdi: string) => findings?.teeth[fdi]?.status ?? [];
  const usedFindings = Object.values(findings?.teeth ?? {}).some((e) => e.status.length > 0);
  return renderChartSvg({
    dentition: dentitionFor(dentition, plan, findings),
    system,
    tooth: (fdi) => {
      const items = plan.teeth[fdi]?.plan ?? [];
      const under = faded(fdi);
      const underMarkup = under.length ? `<g opacity="${FADED_OPACITY}">${primsToSvg(toothPrims(fdi, under, FADED_PRINT, findingsCtx))}</g>` : primsToSvg(toothPrims(fdi, [], PRINT_PALETTE));
      return { markup: underMarkup + primsToSvg(planPrims(fdi, items, PLAN_PRINT, planCtx)), marked: items.length > 0 };
    },
    legend: [
      ...summarizePlan(plan, tree).map((s) => ({ markup: primsToSvg(planLegendPrims(s.item, PLAN_PRINT, planCtx)), label: pick(s.label, lang) })),
      ...(usedFindings ? [{ markup: `<g opacity="${FADED_OPACITY}">${primsToSvg(toothPrims('11', ['caries'], FADED_PRINT))}</g>`, label: pick(FADED_LEGEND, lang) }] : []),
    ],
  });
}
