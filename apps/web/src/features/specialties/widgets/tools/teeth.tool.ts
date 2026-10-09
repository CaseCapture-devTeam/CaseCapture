/**
 * The tooth chart (`teeth`): a custom tool (its own picture and form, not the schema engine). Other tools may read the whole chart
 * through the typed input `{ tool: 'teeth', key: 'chart', type: 'toothChart' }` (a DMFT count or a Kennedy class works out of it).
 */
import { both, pick } from '../schema';
import { hasToothData, parseToothChart, summarize, teethText } from '../teeth/model';
import { treeFor } from '../teeth/options.store';
import { groupTextOf } from '../teeth/toothGroups';
import { toothChartSvg } from '../teeth/printSvg';
import { langOf, type ClinicalTool, type WidgetDef } from '../tool';

const TOOTH_HEAD = { status: both('Finding', 'الحالة'), teeth: both('Teeth', 'الأسنان') };

const def: WidgetDef = {
  id: 'teeth',
  name: both('Tooth chart', 'مخطط الأسنان'),
  slideTitle: both('Tooth chart', 'مخطط الأسنان'),
  isFilled: hasToothData,
  toTable: (data, ctx) => {
    const lang = langOf(ctx);
    const tree = treeFor(ctx.c);
    const chart = parseToothChart(data, tree);
    return {
      head: [pick(TOOTH_HEAD.status, lang), pick(TOOTH_HEAD.teeth, lang)],
      // teeth that are exactly the full mouth, an arch or a quarter are named by it; "other" keeps its notes, so it stays a list
      rows: summarize(chart, tree).map((s) => [pick(s.short, lang), (s.status === 'other' ? null : groupTextOf(s.teeth, chart.dentition, lang)) ?? teethText(chart, s)]),
      colW: [2.2, 3.8],
    };
  },
  image: (data, lang, c) => {
    if (!hasToothData(data)) return null;
    const tree = treeFor(c);
    return toothChartSvg(parseToothChart(data, tree), lang, tree);
  },
};

export const tool: ClinicalTool = {
  id: 'teeth',
  def,
  editor: () => import('../ToothChart').then((m) => ({ default: m.ToothChart })),
  provides: {
    chart: { type: 'toothChart', label: both('Tooth chart', 'مخطط الأسنان'), read: (data) => (hasToothData(data) ? parseToothChart(data) : undefined) },
  },
};
