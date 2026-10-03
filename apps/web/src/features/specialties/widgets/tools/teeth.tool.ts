/**
 * The tooth chart (`teeth`): a custom tool (its own picture and form, not the schema engine). Other tools may read the whole chart
 * through the typed input `{ tool: 'teeth', key: 'chart', type: 'toothChart' }` (a DMFT count or a Kennedy class works out of it).
 */
import { both, pick } from '../schema';
import { hasToothData, parseToothChart, summarize, teethText } from '../teeth/model';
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
    const chart = parseToothChart(data);
    return {
      head: [pick(TOOTH_HEAD.status, lang), pick(TOOTH_HEAD.teeth, lang)],
      rows: summarize(chart).map((s) => [pick(s.short, lang), teethText(chart, s)]),
      colW: [2.2, 3.8],
    };
  },
  image: (data, lang) => (hasToothData(data) ? toothChartSvg(parseToothChart(data), lang) : null),
};

export const tool: ClinicalTool = {
  id: 'teeth',
  def,
  editor: () => import('../ToothChart').then((m) => ({ default: m.ToothChart })),
  provides: {
    chart: { type: 'toothChart', label: both('Tooth chart', 'مخطط الأسنان'), read: (data) => (hasToothData(data) ? parseToothChart(data) : undefined) },
  },
};
