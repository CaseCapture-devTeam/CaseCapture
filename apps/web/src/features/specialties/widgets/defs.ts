import type { DeckContext } from '@/features/export/context';
import { both, isFilled, pick, toTable, type L10n, type Lang, type WidgetCell } from './schema';
import { WIDGET_SCHEMAS } from './schemas';
import { hasToothData, parseToothChart, summarize, teethText } from './teeth/model';
import { toothChartSvg, type PrintedChart } from './teeth/printSvg';

export type { WidgetCell } from './schema';

export interface WidgetTable {
  head: string[];
  rows: WidgetCell[][];
  colW?: number[];
}

/** A specialty clinical widget (tooth chart, ceph table…): how it is named, tabulated and drawn for the exports. */
export interface WidgetDef {
  id: string;
  name: L10n;
  slideTitle: L10n;
  /** Has the dentist entered anything? (Decides the Clinical step's progress and the first-use usage event.) */
  isFilled: (data: unknown) => boolean;
  /** Turn the widget's stored data into a table for its slide / web section (in the language of the export). */
  toTable?: (data: unknown, ctx: Pick<DeckContext, 'c'>) => WidgetTable;
  /** A picture for the slide and the web page (print-safe SVG), when the widget has one. */
  image?: (data: unknown, lang: Lang) => PrintedChart | null;
}

const langOf = (ctx: Pick<DeckContext, 'c'>): Lang => (ctx.c.output?.lang === 'ar' ? 'ar' : 'en');

const TOOTH_HEAD = { status: both('Finding', 'الحالة'), teeth: both('Teeth', 'الأسنان') };

const teeth: WidgetDef = {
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

function schemaDef(id: string): WidgetDef {
  const schema = WIDGET_SCHEMAS[id];
  return {
    id,
    name: schema.title,
    slideTitle: schema.slideTitle,
    isFilled: (data) => isFilled(schema, data),
    toTable: (data, ctx) => toTable(schema, data, langOf(ctx)),
  };
}

export const WIDGET_DEFS: Record<string, WidgetDef> = {
  teeth,
  ceph: schemaDef('ceph'),
  orthoAnalysis: schemaDef('orthoAnalysis'),
};

/** Does this widget have data worth saving / putting on a slide? Unknown ids and old cases never throw. */
export const widgetHasData = (id: string, data: unknown): boolean => !!WIDGET_DEFS[id]?.isFilled(data);
