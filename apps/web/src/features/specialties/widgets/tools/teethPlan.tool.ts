/**
 * The planned-treatment tooth chart (`teethPlan`): what the dentist PLANS to do to each tooth, drawn over today's findings (faded).
 * A custom tool like the tooth chart (its own picture and form), but its form lives inside the Treatment plan step
 * (`placement: 'plan'`, mirrored by `step: 'plan'` in the shared catalogue), and it makes its own "Treatment plan chart" slide
 * right after the plan. Numbering and dentition follow the findings chart (`teeth`) of the same case.
 */
import { both, pick } from '../schema';
import { planChartContext } from '../teeth/planContext';
import { hasPlanData, parseToothPlan, planItemDef, planTeethText, summarizePlan } from '../teeth/planModel';
import { toothPlanSvg } from '../teeth/planSvg';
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
    const plan = parseToothPlan(data);
    const { system } = planChartContext(ctx.c.widgets, plan);
    return {
      head: [pick(HEAD.item, lang), pick(HEAD.teeth, lang)],
      rows: summarizePlan(plan).map((s) => [pick(planItemDef(s.item).short, lang), planTeethText(plan, s, system)]),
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
    const plan = parseToothPlan(data);
    const { findings, system, dentition } = planChartContext(c.widgets, plan);
    out[KEY] = toothPlanSvg(plan, findings, lang, system, dentition);
    return out;
  },
};

export const tool: ClinicalTool = {
  id: KEY,
  def,
  placement: 'plan',
  editor: () => import('../ToothPlanChart').then((m) => ({ default: m.ToothPlanChart })),
};
