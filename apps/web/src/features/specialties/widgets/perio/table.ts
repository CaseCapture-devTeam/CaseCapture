/**
 * The periodontal chart as rows for a table (slide, web page and the form's reading panel), as pages with their pictures, and the
 * numbering the chart uses. Everything here follows `norms.perio.ts`; this file only arranges it.
 */
import type { CaseRecord } from '@/domain/types';
import { both, pick, type L10n, type Lang, type ReadContext, type WidgetCell } from '../schema';
import { PERIO_NORMS, PERIO_WORDS } from '../norms.perio';
import { extentLabel, gradeLabel } from './grade';
import { storedSystem } from '../teeth/model';
import { NUMBERING_SYSTEMS, toothText, type NumberingSystem } from '../teeth/numbering';
import type { PrintedChart } from '../teeth/printSvg';
import { absentTeeth, chartTeeth, hasPerioData, isChartable, parsePerioChart, siteName, surfaceTeeth, type PerioChartData } from './model';
import { perioArchSvg } from './printSvg';
import { assessPerio } from './staging';
import { deepestText, pct, summarizePerio, type PerioSummary } from './summary';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

export interface SummaryRow {
  key: string;
  label: L10n;
  value: L10n;
  flag?: boolean;
}

const ROMAN = ['0', 'I', 'II', 'III'];
const whole = (n: number | null) => String(Math.round(n ?? 0));

/** The numbering the chart is shown in: its own, else the tooth chart's, else the dentist's default. A stored "FDI" is not a choice — same rule as the tooth chart (`storedSystem`). */
function perioSystem(data: PerioChartData, c?: Pick<CaseRecord, 'widgets'>): NumberingSystem {
  const own = data.system;
  if (own && own !== 'FDI' && NUMBERING_SYSTEMS.includes(own as NumberingSystem)) return own as NumberingSystem;
  return storedSystem((c?.widgets ?? {}).teeth) ?? defaultSystem();
}

/** Everything the chart needs from a case: its data, which teeth are charted and the numbering. */
export function perioContext(raw: unknown, c?: Pick<CaseRecord, 'widgets'>) {
  const data = parsePerioChart(raw);
  const absent = absentTeeth((c?.widgets ?? {}).teeth);
  const teeth = chartTeeth(data, absent);
  return { data, teeth, absent, system: perioSystem(data, c) };
}

/** The rows of the summary, in the order of the slide. Rows with nothing to say are left out. */
export function summaryRows(data: PerioChartData, teeth: readonly string[], system: NumberingSystem, ctx?: ReadContext): SummaryRow[] {
  const s = summarizePerio(data, teeth);
  const a = assessPerio(data, teeth, s, ctx);
  const num = (fdi: string) => toothText(fdi, system);
  const rows: SummaryRow[] = [];
  const row = (key: string, label: L10n, value: L10n, flag = false) => rows.push({ key, label, value, flag });

  if (s.sitesProbed > 0) {
    row('teeth', both('Teeth charted', 'الأسنان المدرجة'), both(`${s.teeth} (${s.teethProbed} probed)`, `${s.teeth} (${s.teethProbed} مفحوصة)`));
    row('sites', both('Sites probed', 'المواضع المفحوصة'), both(String(s.sitesProbed)));
    row('bop', both('Bleeding on probing', 'النزف عند الجس'), both(`${whole(s.bopPct)}% (${s.sitesBop} of ${s.sitesProbed} sites)`, `${whole(s.bopPct)}% (${s.sitesBop} من ${s.sitesProbed} موضعا)`), (s.bopPct ?? 0) >= PERIO_NORMS.bop.healthyBelowPct);
    row('sites4', both('Sites 4 mm or more', 'مواضع 4 مم أو أكثر'), both(`${s.sites4} (${whole(s.pct4)}%)`), s.sites4 > 0);
    row('sites6', both('Sites 6 mm or more', 'مواضع 6 مم أو أكثر'), both(`${s.sites6} (${whole(s.pct6)}%)`), s.sites6 > 0);
    row('mean', both('Mean probing depth', 'متوسط عمق الجس'), both(`${s.meanPd} mm`, `${s.meanPd} مم`));
    if (s.deepest) row('deepest', both('Deepest site', 'أعمق موضع'), both(deepestText(s.deepest, num), deepestText(s.deepest, num, 'ar')), s.deepest.pd >= PERIO_NORMS.pd.deep);
  }
  if (s.mobility.length) row('mobility', both('Tooth mobility (grade)', 'حركة الأسنان (الدرجة)'), both(s.mobility.map((m) => `${num(m.tooth)}: ${m.grade}`).join(' · ')), s.mobility.some((m) => m.grade >= 2));
  if (s.furcation.length) row('furcation', both('Furcation involvement (degree)', 'إصابة التشعب (الدرجة)'), both(s.furcation.map((f) => `${num(f.tooth)}: ${ROMAN[f.degree]}`).join(' · ')), s.furcation.some((f) => f.degree >= 2));
  if (s.recessionTeeth > 0) row('recession', both('Gingival recession', 'انحسار اللثة'), both(`${s.recessionTeeth} teeth`, `${s.recessionTeeth} أسنان`));
  // Ticks are one mark per tooth and are often made only where plaque was seen, so they are printed as a count of marked teeth. The full-mouth
  // score is printed only when the dentist confirms plaque was assessed for the whole mouth (a share of ALL the charted teeth).
  if (s.plaqueTeeth > 0) row('plaque', both('Teeth marked with plaque', 'أسنان عليها علامة لويحة'), both(String(s.plaqueTeeth)));
  if (data.plaqueWholeMouth && s.teeth > 0) row('plaquePct', both('Full-mouth plaque score', 'نسبة اللويحة في الفم كله'), both(`${whole(pct(s.plaqueTeeth, s.teeth))}% (${s.plaqueTeeth} of ${s.teeth} teeth)`, `${whole(pct(s.plaqueTeeth, s.teeth))}% (${s.plaqueTeeth} من ${s.teeth} أسنان)`));
  if (data.boneLossPct !== undefined) row('boneLoss', both('Radiographic bone loss (worst tooth)', 'فقد العظم الشعاعي (أسوأ سن)'), both(`${data.boneLossPct}% of the root length`, `${data.boneLossPct}% من طول الجذر`));
  if (data.teethLost !== undefined && data.teethLost > 0) row('teethLost', both('Teeth lost to periodontitis', 'أسنان فقدت بسبب التهاب دواعم السن'), both(String(data.teethLost)), true);

  if (s.sitesProbed > 0) {
    if (a.gingival === 'health') row('pattern', both('Gingival pattern', 'نمط اللثة'), PERIO_WORDS.health);
    if (a.gingival === 'gingivitisLocalized') row('pattern', both('Gingival pattern', 'نمط اللثة'), PERIO_WORDS.gingivitisLocalized, true);
    if (a.gingival === 'gingivitisGeneralized') row('pattern', both('Gingival pattern', 'نمط اللثة'), PERIO_WORDS.gingivitisGeneralized, true);
    if (a.extent) row('extent', both('Extent of pockets', 'امتداد الجيوب'), pocketExtent(a.extent), a.extent.kind === 'generalized');
    if (a.caseDefinition === 'met') row('case', both('Periodontitis case definition', 'تعريف التهاب دواعم السن'), PERIO_WORDS.caseDefinitionMet, true);
    if (a.caseDefinition === 'needsCal') row('case', both('Periodontitis case definition', 'تعريف التهاب دواعم السن'), PERIO_WORDS.pocketsNeedCal);
    if (a.caseDefinition === 'notMet') row('case', both('Periodontitis case definition', 'تعريف التهاب دواعم السن'), PERIO_WORDS.noCaseDefinition);
    if (a.stage.state !== 'notApplicable') row('stage', both('Stage', 'المرحلة (Stage)'), a.stage.text, a.stage.state === 'derived');
    for (const f of a.stage.factors) row(`factor.${f.key}`, both('Complexity factor', 'عامل تعقيد'), f.text);
    if (a.caseDefinition === 'met' && !data.grade) row('grade', both('Grade', 'الدرجة (Grade)'), a.grade.text);
  }
  // What the dentist confirmed (the app only suggested it): printed whether or not the chart is complete.
  if (data.extentPattern) row('extentPattern', both('Extent and distribution', 'الامتداد والتوزع'), extentLabel(data.extentPattern.value), data.extentPattern.value === 'generalized');
  if (data.grade) {
    const ratio = a.gradeProposal.ratio;
    const label = gradeLabel(data.grade.value);
    row('grade', both('Grade', 'الدرجة (Grade)'), ratio === undefined ? label : both(`${label.en} (bone loss ÷ age = ${ratio})`, `${label.ar} (فقد العظم ÷ العمر = ${ratio})`), data.grade.value === 'C');
  }
  return rows;
}

const pocketExtent = (e: NonNullable<ReturnType<typeof assessPerio>['extent']>): L10n => {
  const [en, ar] = [`${e.kind === 'localized' ? 'Localized' : 'Generalized'}: ${e.teeth} of ${e.of} teeth (${Math.round(e.pct)}%)`, `${e.kind === 'localized' ? 'موضعي' : 'معمم'}: ${e.teeth} من ${e.of} أسنان (${Math.round(e.pct)}%)`];
  return both(`Pockets of 4 mm or more · ${en}`, `جيوب 4 مم أو أكثر · ${ar}`);
};

const HEAD = { measure: both('Measure', 'القياس'), reading: both('Reading', 'القراءة') };

/** The summary as a table for a slide or web card; `rows` is empty when nothing is charted. */
export function summaryTable(rows: readonly SummaryRow[], lang: Lang): { head: string[]; rows: WidgetCell[][]; colW: number[] } {
  return {
    head: [pick(HEAD.measure, lang), pick(HEAD.reading, lang)],
    rows: rows.map((r) => [pick(r.label, lang), { text: pick(r.value, lang), flag: !!r.flag }]),
    colW: [3.6, 8.35],
  };
}

/** The same numbers for one arch, as rows under its picture. */
export function archRows(data: PerioChartData, teeth: readonly string[], arch: 'upper' | 'lower', system: NumberingSystem): SummaryRow[] {
  const mine = arch === 'upper' ? surfaceTeeth('UB', teeth) : surfaceTeeth('LL', teeth);
  const s: PerioSummary = summarizePerio(data, mine);
  const num = (fdi: string) => toothText(fdi, system);
  const rows: SummaryRow[] = [];
  const label = arch === 'upper' ? 'upper' : 'lower';
  if (s.sitesProbed > 0) {
    rows.push({ key: 'bop', label: both(`Bleeding (${label})`, `النزف (${arch === 'upper' ? 'العلوي' : 'السفلي'})`), value: both(`${whole(s.bopPct)}%`), flag: (s.bopPct ?? 0) >= PERIO_NORMS.bop.healthyBelowPct });
    rows.push({ key: 'sites4', label: both(`Sites 4 mm or more (${label})`, `مواضع 4 مم فأكثر (${arch === 'upper' ? 'العلوي' : 'السفلي'})`), value: both(`${s.sites4} (${whole(s.pct4)}%)`), flag: s.sites4 > 0 });
    if (s.deepest) rows.push({ key: 'deepest', label: both(`Deepest (${label})`, `الأعمق (${arch === 'upper' ? 'العلوي' : 'السفلي'})`), value: both(deepestText(s.deepest, num), deepestText(s.deepest, num, 'ar')), flag: s.deepest.pd >= PERIO_NORMS.pd.deep });
  }
  return rows;
}

/** Does this arch have any reading worth a picture? */
export const archHasData = (data: PerioChartData, teeth: readonly string[], arch: 'upper' | 'lower'): boolean =>
  (arch === 'upper' ? surfaceTeeth('UB', teeth) : surfaceTeeth('LL', teeth)).some((t) => !!data.teeth[t]);

/** One picture per arch that has anything to show. Keys are `perioChart:upper` / `perioChart:lower`. */
export function perioImages(raw: unknown, lang: Lang, c?: Pick<CaseRecord, 'widgets'>): Record<string, PrintedChart> {
  if (!hasPerioData(raw)) return {};
  const { data, teeth, system } = perioContext(raw, c);
  const out: Record<string, PrintedChart> = {};
  for (const arch of ['upper', 'lower'] as const) if (archHasData(data, teeth, arch)) out[`perioChart:${arch}`] = perioArchSvg(data, teeth, arch, lang, system);
  return out;
}

/** The "n of m" helper for the form's progress text. */
const chartedShare = (s: PerioSummary): number | null => pct(s.teethProbed, s.teeth);

;
