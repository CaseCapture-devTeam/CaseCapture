import type { CaseRecord } from '@/domain/types';
import type { DeckContext } from '@/features/export/context';
import { both, isFilled, pick, toTable, type L10n, type Lang, type WidgetCell } from './schema';
import { WIDGET_SCHEMAS } from './schemas';
import { PERIO_WORDS } from './norms.perio';
import { hasToothData, parseToothChart, summarize, teethText } from './teeth/model';
import { toothChartSvg, type PrintedChart } from './teeth/printSvg';
import { hasPerioData } from './perio/model';
import { archHasData, archRows, perioContext, perioImages, summaryRows, summaryTable } from './perio/table';
import { canalPages, implantPages } from './repeatPages';

export type { WidgetCell } from './schema';

export interface WidgetTable {
  head: string[];
  rows: WidgetCell[][];
  colW?: number[];
}

/** One slide (and one card of the web page) of a widget: a table, optionally under a picture and above a short note. */
export interface WidgetPage {
  /** Added to the widget's slide title ("Tooth 36", "Upper arch"). */
  suffix?: string;
  table: WidgetTable;
  /** Keys of `DeckContext.widgetImages` / `widgetCharts` drawn above the table (the first one is used). */
  images?: string[];
  /** A line or two under the table (the tooth-level facts of a canal record). */
  note?: string;
  /** Not worth a slide without its picture: dropped when the pictures were made and this one is missing. */
  needsImage?: boolean;
}

/** A specialty clinical widget (tooth chart, ceph table…): how it is named, tabulated and drawn for the exports. */
export interface WidgetDef {
  id: string;
  name: L10n;
  slideTitle: L10n;
  /** Has the dentist entered anything? (Decides the Clinical step's progress and the first-use usage event.) */
  isFilled: (data: unknown) => boolean;
  /** Turn the widget's stored data into one table (the whole widget, in the language of the export). */
  toTable?: (data: unknown, ctx: Pick<DeckContext, 'c'>) => WidgetTable;
  /** The widget as separate slides when one table is not enough (a slide per tooth, per site, per arch). Default: one page. */
  pages?: (data: unknown, ctx: Pick<DeckContext, 'c'>) => WidgetPage[];
  /** A picture for the slide and the web page (print-safe SVG), when the widget has one. */
  image?: (data: unknown, lang: Lang) => PrintedChart | null;
  /** Several pictures, keyed `id:part` (the periodontal chart has one per arch). */
  images?: (data: unknown, lang: Lang, c: Pick<CaseRecord, 'widgets'>) => Record<string, PrintedChart>;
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

function schemaDef(id: string, extra: Pick<WidgetDef, 'pages'> = {}): WidgetDef {
  const schema = WIDGET_SCHEMAS[id];
  return {
    id,
    name: schema.title,
    slideTitle: schema.slideTitle,
    isFilled: (data) => isFilled(schema, data),
    toTable: (data, ctx) => toTable(schema, data, langOf(ctx)),
    ...extra,
  };
}

const ARCH_SUFFIX = { upper: both('Upper arch', 'القوس العلوي'), lower: both('Lower arch', 'القوس السفلي') };

const perioChart: WidgetDef = {
  id: 'perioChart',
  name: both('Gum chart', 'مخطط اللثة'),
  slideTitle: PERIO_WORDS.title,
  isFilled: hasPerioData,
  toTable: (data, ctx) => {
    const { data: d, teeth: present, system } = perioContext(data, ctx.c);
    return summaryTable(summaryRows(d, present, system), langOf(ctx));
  },
  pages: (data, ctx) => {
    const lang = langOf(ctx);
    const { data: d, teeth: present, system } = perioContext(data, ctx.c);
    const pages: WidgetPage[] = [];
    const rows = summaryRows(d, present, system);
    if (rows.length) pages.push({ table: summaryTable(rows, lang) });
    for (const arch of ['upper', 'lower'] as const) {
      if (archHasData(d, present, arch)) pages.push({ suffix: pick(ARCH_SUFFIX[arch], lang), images: [`perioChart:${arch}`], needsImage: true, table: summaryTable(archRows(d, present, arch, system), lang) });
    }
    return pages;
  },
  images: (data, lang, c) => perioImages(data, lang, c),
};

export const WIDGET_DEFS: Record<string, WidgetDef> = {
  teeth,
  ceph: schemaDef('ceph'),
  orthoAnalysis: schemaDef('orthoAnalysis'),
  perioChart,
  implantSite: schemaDef('implantSite', { pages: (data, ctx) => implantPages(WIDGET_SCHEMAS.implantSite, data, langOf(ctx)) }),
  canals: schemaDef('canals', { pages: (data, ctx) => canalPages(WIDGET_SCHEMAS.canals, data, langOf(ctx)) }),
  shade: schemaDef('shade'),
  medicalRisk: schemaDef('medicalRisk'),
  pedoRisk: schemaDef('pedoRisk'),
  smileDesign: schemaDef('smileDesign'),
  tmdExam: schemaDef('tmdExam'),
  sleepScreen: schemaDef('sleepScreen'),
};

/** Does this widget have data worth saving / putting on a slide? Unknown ids and old cases never throw. */
export const widgetHasData = (id: string, data: unknown): boolean => !!WIDGET_DEFS[id]?.isFilled(data);
