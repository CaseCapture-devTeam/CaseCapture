/**
 * The planned-treatment tooth chart (`teethPlan`): what the dentist PLANS to do to each tooth, drawn over today's findings (faded).
 * A custom tool like the tooth chart (its own picture and form), but its form lives inside the Treatment plan step
 * (`placement: 'plan'`, mirrored by `step: 'plan'` in the shared catalogue), and it makes its own "Treatment plan chart" slide
 * right after the plan. Numbering and dentition follow the findings chart (`teeth`) of the same case.
 */
import { both, pick } from '../schema';
import { treeFor } from '../teeth/options.store';
import { planChartContext } from '../teeth/planContext';
import { hasPlanData, parseToothPlan, planTeethText, summarizePlan } from '../teeth/planModel';
import { toothPlanSvg } from '../teeth/planSvg';
import { groupTextOf } from '../teeth/toothGroups';
import type { PrintedChart } from '../teeth/printSvg';
import { langOf, type ClinicalTool, type WidgetDef } from '../tool';

const HEAD = { item: both('Planned treatment', 'العلاج المخطط'), teeth: both('Teeth', 'الأسنان') };
const KEY = 'teethPlan';

const def: WidgetDef = {
  id: KEY,
  name: both('Treatment plan chart', 'مخطط خطة العلاج'),
  slideTitle: both('Treatment plan chart', 'مخطط خطة العلاج'),
  isFilled: hasPlanData,
  toTable: (data, ctx) => {
    const lang = langOf(ctx);
    const tree = treeFor(ctx.c);
    const plan = parseToothPlan(data, tree);
    const { system, dentition } = planChartContext(ctx.c.widgets, plan, undefined, undefined, tree);
    return {
      head: [pick(HEAD.item, lang), pick(HEAD.teeth, lang)],
      // teeth that are exactly the full mouth, an arch or a quarter are named by it; "other" keeps its notes, so it stays a list
      rows: summarizePlan(plan, tree).map((s) => [pick(s.short, lang), (s.item === 'other' ? null : groupTextOf(s.teeth, dentition, lang)) ?? planTeethText(plan, s, system)]),
      colW: [2.2, 3.8],
    };
  },
  // One page: the picture (key `teethPlan`) over the summary table. The picture reads the findings chart of the same case.
  pages: (data, ctx) => {
    if (!hasPlanData(data)) return [];
    return [{ table: def.toTable!(data, ctx), images: [KEY] }];
  },
  images: (data, lang, c) => {
    const out: Record<string, PrintedChart> = {};
    if (!hasPlanData(data)) return out;
    const tree = treeFor(c);
    const plan = parseToothPlan(data, tree);
    const { findings, system, dentition } = planChartContext(c.widgets, plan, undefined, undefined, tree);
    out[KEY] = toothPlanSvg(plan, findings, lang, system, dentition, tree);
    return out;
  },
};

export const tool: ClinicalTool = {
  id: KEY,
  def,
  placement: 'plan',
  editor: () => import('../ToothPlanChart').then((m) => ({ default: m.ToothPlanChart })),
};
