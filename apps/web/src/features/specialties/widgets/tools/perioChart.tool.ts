/**
 * The periodontal ("gum") chart (`perioChart`): a custom tool with its own form, two arch pictures and summary tables.
 * Its vocabulary and thresholds live in `../norms.perio.ts`, next to the `perio/` modules that use them.
 */
import { both, pick } from '../schema';
import { PERIO_CONFIRM, PERIO_NORM_NOTES, PERIO_NORM_ROWS, PERIO_WORDS } from '../norms.perio';
import { hasPerioData } from '../perio/model';
import { perioStale } from '../perio/stale';
import { perioSuggestions } from '../perio/staging';
import { archHasData, archRows, perioContext, perioImages, summaryRows, summaryTable } from '../perio/table';
import { langOf, type ClinicalTool, type WidgetDef, type WidgetPage } from '../tool';

const ARCH_SUFFIX = { upper: both('Upper arch', 'القوس العلوي'), lower: both('Lower arch', 'القوس السفلي') };

const def: WidgetDef = {
  id: 'perioChart',
  name: both('Gum chart', 'مخطط اللثة'),
  slideTitle: PERIO_WORDS.title,
  isFilled: hasPerioData,
  toTable: (data, ctx) => {
    const { data: d, teeth: present, system } = perioContext(data, ctx.c);
    return summaryTable(summaryRows(d, present, system, ctx.rc), langOf(ctx));
  },
  pages: (data, ctx) => {
    const lang = langOf(ctx);
    const { data: d, teeth: present, system } = perioContext(data, ctx.c);
    const pages: WidgetPage[] = [];
    const rows = summaryRows(d, present, system, ctx.rc);
    if (rows.length) pages.push({ table: summaryTable(rows, lang) });
    for (const arch of ['upper', 'lower'] as const) {
      if (archHasData(d, present, arch)) pages.push({ suffix: pick(ARCH_SUFFIX[arch], lang), images: [`perioChart:${arch}`], needsImage: true, table: summaryTable(archRows(d, present, arch, system), lang) });
    }
    return pages;
  },
  images: (data, lang, c) => perioImages(data, lang, c),
};

export const tool: ClinicalTool = {
  id: 'perioChart',
  def,
  stale: perioStale,
  suggest: (data, ctx) => {
    const { data: d, teeth } = perioContext(data, ctx.c);
    return perioSuggestions(d, teeth, ctx.specialty, ctx.rc);
  },
  editor: () => import('../PerioChart').then((m) => ({ default: m.PerioChart })),
  norms: { title: 'Periodontal chart (`perioChart`)', order: 50, rows: PERIO_NORM_ROWS, confirm: PERIO_CONFIRM, notes: PERIO_NORM_NOTES },
};
