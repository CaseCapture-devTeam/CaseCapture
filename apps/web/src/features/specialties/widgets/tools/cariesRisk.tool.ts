/**
 * Adult caries risk (`cariesRisk`): disease indicators, risk factors and protective factors in the app's OWN WORDS, a suggested risk
 * band (low / moderate / high) that the dentist confirms, and the caries experience (D, M, F, DMFT) counted from the tooth chart.
 *
 * Basis (structure only; no form or table is copied): CAMBRA for ages 6 to adult (Featherstone et al. 2007, J Calif Dent Assoc 35:703–713;
 * Featherstone & Chaffee 2018, J Dent Res 97:1–5), the ADA Caries Risk Assessment Form for ages over 6 (ADA 2018, same low / moderate / high
 * rule: any item in the high column makes the patient high risk) and the ICCMS guide (Pitts et al. 2014: head and neck radiation, dry mouth
 * and dental sepsis (PUFA) always mean high risk).
 */
import { both, type ComputedField, type GroupNote, type L10n, type ProposalField, type ScoreField, type Sug, type WidgetSchema } from '../schema';
import { describeSections, problem, type NormRow } from '../normsKit';
import { isPrimary, positionOf } from '../teeth/numbering';
import { rootOf } from '@casecapture/shared';
import { hasRoot, type ToothChartData } from '../teeth/model';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const specOnly = (specialties: readonly string[], s: Sug): Sug => ({ ...s, specialties });

const CAMBRA = 'CAMBRA for ages 6 to adult: Featherstone et al. 2007 (J Calif Dent Assoc 35:703–713); Featherstone & Chaffee 2018 (J Dent Res 97:1–5). Structure only, in the app’s own words';
const ADA = 'ADA Caries Risk Assessment Form, ages over 6 (American Dental Association 2018): low, moderate or high from the columns; any high item makes the patient high risk. Structure only, in the app’s own words';
const ICCMS = 'ICCMS Guide for Practitioners and Educators (Pitts et al. 2014, ICDAS Foundation): head and neck radiation, dry mouth and dental sepsis (PUFA) always mean high risk';
const BASIS = `${CAMBRA}; ${ADA}; ${ICCMS}`;

/** Weights: an ordinary factor counts 1; a factor that always means high risk (ICCMS) counts 10. */
export const CARIES_RISK = { alwaysHigh: 10, highFromOrdinary: 3 } as const;

const INDICATORS: ScoreField = {
  kind: 'score',
  key: 'indicators',
  abbr: 'Disease indicators',
  label: both('Signs of active decay (disease indicators)', 'علامات التسوس النشط (مؤشرات المرض)'),
  source: BASIS,
  docRules: ['Any one of these makes the suggested risk HIGH (CAMBRA: any disease indicator means high risk).'],
  items: [
    { key: 'cavities', label: both('A cavity you can see, or decay on a radiograph that has reached the dentine', 'تجويف ظاهر أو تسوس في الأشعة وصل إلى العاج') },
    { key: 'proximalEnamel', label: both('Decay on a bitewing that is still in the enamel between the teeth', 'تسوس في صورة العض ما زال في المينا بين الأسنان') },
    { key: 'whiteSpots', label: both('Active white-spot (non-cavitated) lesions on smooth surfaces', 'بقع بيضاء نشطة (دون تجويف) على الأسطح الملساء') },
    { key: 'recentFillings', label: both('A filling placed because of decay in the last 3 years', 'حشوة وُضعت بسبب التسوس في آخر 3 سنوات') },
  ],
  bands: [{ when: { gte: 1 }, label: both('At least one sign of active decay: high caries risk', 'علامة واحدة على الأقل للتسوس النشط: خطر تسوس مرتفع'), tone: 'flag' }],
};

const RISK_FACTORS: ScoreField = {
  kind: 'score',
  key: 'riskFactors',
  abbr: 'Risk factors',
  label: both('Risk factors', 'عوامل الخطر'),
  source: BASIS,
  docRules: [
    `Three of the ordinary factors, with fewer protective factors than risk factors, suggest HIGH; one or two suggest MODERATE; none suggests LOW. The three factors marked “always high” (radiotherapy to the head and neck, dry mouth, dental sepsis) count ${CARIES_RISK.alwaysHigh} each and make the suggestion HIGH on their own (ICCMS).`,
  ],
  items: [
    { key: 'radiation', weight: CARIES_RISK.alwaysHigh, label: both('Radiotherapy to the head and neck (always high risk)', 'علاج إشعاعي للرأس والرقبة (خطر مرتفع دائمًا)') },
    { key: 'dryMouth', weight: CARIES_RISK.alwaysHigh, label: both('Dry mouth: low saliva, or medicines or illness that dry the mouth (always high risk)', 'جفاف الفم: لعاب قليل أو أدوية أو أمراض تجفف الفم (خطر مرتفع دائمًا)') },
    { key: 'pufa', weight: CARIES_RISK.alwaysHigh, label: both('Decay with an exposed pulp, a fistula or an abscess, or a root fragment ulcerating the soft tissue (always high risk)', 'تسوس مع لب مكشوف أو ناسور أو خراج أو جذر مكسور يجرح النسيج اللين (خطر مرتفع دائمًا)') },
    { key: 'sugar', label: both('Sugary food or drink between meals more than 3 times a day', 'طعام أو شراب سكري بين الوجبات أكثر من 3 مرات يوميًا') },
    { key: 'plaque', label: both('Thick plaque, or tooth cleaning less than twice a day', 'لويحة سميكة أو تنظيف الأسنان أقل من مرتين يوميًا') },
    { key: 'lowFluoride', label: both('Little or no fluoride (no fluoride toothpaste, no fluoridated water)', 'فلورايد قليل أو معدوم (دون معجون فلورايد أو ماء مفلور)') },
    { key: 'exposedRoots', label: both('Exposed root surfaces (gum recession)', 'أسطح جذور مكشوفة (انحسار لثوي)') },
    { key: 'appliances', label: both('Braces, partial dentures or other appliances that hold plaque', 'تقويم أو أطقم جزئية أو أجهزة أخرى تحتجز اللويحة') },
    { key: 'drugs', label: both('Recreational drug use', 'تعاطي مخدرات ترفيهية') },
    { key: 'painVisits', label: both('Sees a dentist only when in pain', 'يزور طبيب الأسنان عند الألم فقط') },
  ],
  bands: [
    { when: { gte: CARIES_RISK.alwaysHigh }, label: both('A factor that always means high risk is present', 'يوجد عامل يعني خطرًا مرتفعًا دائمًا'), tone: 'flag' },
    { when: { gte: 1, lt: CARIES_RISK.alwaysHigh }, label: both('Risk factors present', 'عوامل خطر موجودة'), tone: 'high' },
  ],
};

const PROTECTIVE: ScoreField = {
  kind: 'score',
  key: 'protective',
  abbr: 'Protective',
  label: both('Protective factors', 'العوامل الواقية'),
  source: BASIS,
  docRules: ['Protective factors only matter when the ordinary risk factors reach three: with as many protective factors as risk factors the suggestion stays MODERATE instead of HIGH. They never lower a signs-of-decay or always-high suggestion.'],
  items: [
    { key: 'toothpaste', label: both('Brushes at least twice a day with fluoride toothpaste', 'ينظف مرتين يوميًا على الأقل بمعجون فلورايد') },
    { key: 'rinse', label: both('Daily fluoride mouthrinse', 'غسول فلورايد يومي') },
    { key: 'highFluoride', label: both('High-fluoride toothpaste, or professional fluoride varnish in the last 6 months', 'معجون عالي الفلورايد أو ورنيش فلورايد مهني في آخر 6 أشهر') },
    { key: 'water', label: both('Fluoridated drinking water', 'ماء شرب مفلور') },
    { key: 'xylitol', label: both('Sugar-free gum or xylitol after meals', 'علكة دون سكر أو زيليتول بعد الوجبات') },
    { key: 'visits', label: both('Regular dental visits', 'زيارات أسنان منتظمة') },
  ],
  bands: [
    { when: { gte: 4 }, label: both('Most protective factors present', 'معظم العوامل الواقية موجودة') },
    { when: { gte: 1, lt: 4 }, label: both('Some protective factors present', 'بعض العوامل الواقية موجودة') },
  ],
};

/* ---------------------------------------------------------------- caries experience, counted from the tooth chart */

export interface Dmft {
  d: number;
  m: number;
  f: number;
  /** Permanent teeth the chart has an entry for (a chart that records only primary teeth cannot be counted). */
  recorded: number;
}

/** Kinds of "missing" that are not a loss to decay: they do not count in the DMFT. */
const NOT_DECAY_LOSS: ReadonlySet<string> = new Set(['missing.congenital', 'missing.unerupted']);

/**
 * D, M, F of the 28 permanent teeth without the third molars (WHO / Klein–Palmer–Knutson convention for adults), read from the tooth chart:
 * D = marked caries (a filled tooth with caries counts once, as D); M = marked missing (not "congenitally missing" or "not erupted yet": a tooth that was never lost to decay); F = restoration, root canal treatment or crown
 * with no caries. Implants, bridge pontics, impacted and planned extractions are not counted by themselves. The chart cannot say WHY a tooth
 * was lost, so a plain "missing" and an "extracted" tooth are counted (see the review note).
 */
export function dmftOf(chart: ToothChartData): Dmft {
  const out: Dmft = { d: 0, m: 0, f: 0, recorded: 0 };
  for (const [fdi, entry] of Object.entries(chart.teeth)) {
    if (isPrimary(fdi) || positionOf(fdi) === 8) continue;
    out.recorded++;
    const s = entry.status;
    const gone = s.filter((id) => rootOf(id) === 'missing');
    // M is a tooth lost to decay: "congenitally missing" and "not erupted yet" are neither M, nor D, nor F
    if (gone.length) {
      if (gone.some((id) => !NOT_DECAY_LOSS.has(id))) out.m++;
    } else if (hasRoot(s, 'caries')) out.d++;
    else if (hasRoot(s, 'restoration') || hasRoot(s, 'rct') || hasRoot(s, 'crown')) out.f++;
  }
  return out;
}

const chartInput = { chart: { tool: 'teeth', key: 'chart', type: 'toothChart' as const, label: both('Tooth chart', 'مخطط الأسنان') } };
const DMFT_SOURCE = 'WHO, Oral Health Surveys: Basic Methods, 5th ed. 2013 (DMFT index, Klein, Palmer & Knutson 1938). 28 teeth, third molars left out (the usual adult convention); counted from the tooth chart of this case';
const counted = (key: string, abbr: string, label: L10n, pick: (d: Dmft) => number, rules: string): ComputedField => ({
  kind: 'computed',
  key,
  abbr,
  label,
  min: 0,
  max: 28,
  decimals: 0,
  readOnly: true,
  from: [],
  inputs: chartInput,
  compute: (_v, x) => {
    const d = dmftOf(x.chart as ToothChartData);
    return d.recorded ? pick(d) : undefined;
  },
  source: DMFT_SOURCE,
  docRules: [rules, 'Shown as a count; no band is applied. Needs the tooth chart of the case; a chart with only primary teeth gives nothing.'],
});
const D_COUNT = counted('dCount', 'D', both('Decayed teeth (D)', 'أسنان متسوسة (D)'), (d) => d.d, 'Teeth marked “caries” (and not missing).');
const M_COUNT = counted('mCount', 'M', both('Missing teeth (M)', 'أسنان مفقودة (M)'), (d) => d.m, 'Teeth marked “missing” or “missing · extracted”. The tooth chart cannot say whether decay was the reason, so both are counted; “congenitally missing” and “not erupted yet” are not counted (they were never lost to decay).');
const F_COUNT = counted('fCount', 'F', both('Filled teeth (F)', 'أسنان محشوة (F)'), (d) => d.f, 'Teeth marked restoration, root canal treated or crown, with no caries mark.');
const DMFT: ComputedField = {
  kind: 'computed',
  key: 'dmftCount',
  abbr: 'DMFT',
  label: both('DMFT (permanent teeth)', 'DMFT (الأسنان الدائمة)'),
  min: 0,
  max: 28,
  decimals: 0,
  readOnly: true,
  from: [],
  inputs: chartInput,
  compute: (_v, x) => {
    const d = dmftOf(x.chart as ToothChartData);
    return d.recorded ? d.d + d.m + d.f : undefined;
  },
  source: DMFT_SOURCE,
  docRules: ['D + M + F. Shown as a count; no band is applied (the WHO severity levels describe groups of 12-year-olds, not one adult).'],
};

/* ---------------------------------------------------------------- the suggested band */

export type RiskBand = 'low' | 'moderate' | 'high';
export const bandWords: Record<RiskBand, L10n> = {
  low: both('Low caries risk', 'خطر تسوس منخفض'),
  moderate: both('Moderate caries risk', 'خطر تسوس متوسط'),
  high: both('High caries risk', 'خطر تسوس مرتفع'),
};

/** The suggested band from the three totals (see CARIES_RISK). `undefined` when nothing was entered. */
export function proposeBand(x: { ind?: unknown; risk?: unknown; prot?: unknown }): { value: RiskBand; reason: L10n } | undefined {
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const ind = num(x.ind);
  const risk = num(x.risk);
  const prot = num(x.prot);
  if (ind === undefined && risk === undefined && prot === undefined) return undefined;
  const always = Math.floor((risk ?? 0) / CARIES_RISK.alwaysHigh);
  const ordinary = (risk ?? 0) % CARIES_RISK.alwaysHigh;
  const protective = prot ?? 0;
  if ((ind ?? 0) >= 1) return { value: 'high', reason: both('a sign of active decay is present', 'توجد علامة على تسوس نشط') };
  if (always >= 1) return { value: 'high', reason: both('a factor that always means high risk is present (radiotherapy, dry mouth or dental sepsis)', 'يوجد عامل يعني خطرًا مرتفعًا دائمًا (علاج إشعاعي أو جفاف فم أو إنتان سني)') };
  if (ordinary >= CARIES_RISK.highFromOrdinary && protective < ordinary) {
    return { value: 'high', reason: both(`${ordinary} risk factors and only ${protective} protective factor${protective === 1 ? '' : 's'}`, `${ordinary} عوامل خطر و${protective} فقط من العوامل الواقية`) };
  }
  if (ordinary >= 1) {
    return { value: 'moderate', reason: both(`${ordinary} risk factor${ordinary === 1 ? '' : 's'}, no sign of active decay`, `${ordinary} من عوامل الخطر ودون علامة على تسوس نشط`) };
  }
  return { value: 'low', reason: both('no sign of active decay and no risk factor', 'لا علامة على تسوس نشط ولا عامل خطر') };
}

const RISK_BAND: ProposalField = {
  kind: 'proposal',
  key: 'riskBand',
  abbr: 'Caries risk',
  label: both('Caries risk (suggested; you confirm)', 'خطر التسوس (مقترح؛ وأنت تؤكده)'),
  source: BASIS,
  docRules: [
    'Suggested only; the stored value is the dentist’s choice. Order of the rules: any sign of active decay → high; any “always high” factor → high; 3 or more ordinary risk factors with fewer protective factors than risk factors → high; 1 or more ordinary risk factors → moderate; otherwise → low.',
    'The CAMBRA “extreme” level (high risk with severe dry mouth) is not offered: write it in the notes of the case if you use it.',
  ],
  options: [
    { value: 'low', label: bandWords.low, tone: 'normal', suggest: [problem('Caries risk', 'Low risk')] },
    { value: 'moderate', label: bandWords.moderate, suggest: [problem('Caries risk', 'Moderate risk')] },
    { value: 'high', label: bandWords.high, tone: 'flag', suggest: [problem('Caries risk', 'High risk'), specOnly(['general'], problem('Notes', 'High caries risk'))] },
  ],
  inputs: {
    ind: { key: 'indicators', type: 'number', optional: true },
    risk: { key: 'riskFactors', type: 'number', optional: true },
    prot: { key: 'protective', type: 'number', optional: true },
  },
  propose: (x) => proposeBand(x),
};

/** Chips for the habits behind the risk (the restorative specialty’s own “Caries risk” wording). */
export function cariesReview(d: Record<string, unknown>): readonly GroupNote[] {
  const on = (k: string): Record<string, boolean> => (d[k] && typeof d[k] === 'object' ? (d[k] as Record<string, boolean>) : {});
  const r = on('riskFactors');
  const chips: Sug[] = [...(r.dryMouth ? [problem('Caries risk', 'Xerostomia')] : []), ...(r.sugar ? [problem('Caries risk', 'Frequent snacking')] : []), ...(r.plaque ? [problem('Caries risk', 'Poor hygiene')] : [])];
  return chips.length ? [{ key: 'habits', tone: 'info', suggest: chips }] : [];
}

export const CARIES_RISK_SCHEMA: WidgetSchema = {
  id: 'cariesRisk',
  version: 1,
  title: both('Caries risk (adults)', 'خطر التسوس (البالغين)'),
  slideTitle: both('Caries risk assessment', 'تقييم خطر التسوس'),
  standard: both('Own wording, based on CAMBRA, the ADA caries risk form and ICCMS; DMFT from the WHO survey method', 'بصياغة مستقلة، استنادًا إلى CAMBRA ونموذج ADA لخطر التسوس وICCMS؛ وDMFT وفق طريقة منظمة الصحة العالمية'),
  review: cariesReview,
  sections: [
    { id: 'indicators', title: both('Signs of active decay', 'علامات التسوس النشط'), fields: [INDICATORS] },
    { id: 'risk', title: both('Risk and protective factors', 'عوامل الخطر والعوامل الواقية'), fields: [RISK_FACTORS, PROTECTIVE] },
    { id: 'experience', title: both('Caries experience (from the tooth chart)', 'خبرة التسوس (من مخطط الأسنان)'), fields: [D_COUNT, M_COUNT, F_COUNT, DMFT] },
    { id: 'assessment', title: both('Caries risk', 'خطر التسوس'), fields: [RISK_BAND] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: CARIES_RISK_SCHEMA,
  norms: {
    title: 'Adult caries risk (`cariesRisk`)',
    order: 65,
    rows: [
      ...describeSections('cariesRisk', CARIES_RISK_SCHEMA.sections),
      {
        widget: 'cariesRisk',
        key: 'habitChips',
        measure: 'Chips from the risk factors',
        unit: '',
        normal: '',
        rules: [rule('dry mouth ticked', 'Caries risk: Xerostomia', '', ['Problem · Caries risk: Xerostomia']), rule('sugary snacks ticked', 'Caries risk: Frequent snacking', '', ['Problem · Caries risk: Frequent snacking']), rule('thick plaque ticked', 'Caries risk: Poor hygiene', '', ['Problem · Caries risk: Poor hygiene'])],
        source: 'The restorative specialty’s own wording',
        notes: ['Offered only where the specialty has a “Caries risk” column.'],
      } satisfies NormRow,
    ],
    confirm: [
      { item: 'Risk band rules', question: 'Suggested HIGH: any sign of active decay, or radiotherapy / dry mouth / dental sepsis, or 3 or more ordinary risk factors with fewer protective factors. MODERATE: 1 or more ordinary risk factors. LOW: none. The three published tools (CAMBRA, ADA, ICCMS) agree on “any high item means high”, but the exact balance of ordinary factors is the app’s own reading. Agree?' },
      { item: 'Own-wording factors', question: 'The factors are written in the app’s own words from the structure of CAMBRA, the ADA form and ICCMS (no form is copied). Are the lists complete and clear for your patients? Is “always high risk” right for the three marked factors (radiotherapy to the head and neck, dry mouth, dental sepsis)? ICCMS names these three; signs of active decay are a separate rule that also gives HIGH.' },
      { item: 'DMFT rules', question: 'DMFT counts 28 teeth (third molars left out). D = marked caries; M = every tooth marked missing or extracted (the chart cannot say if decay was the reason), but not teeth marked congenitally missing or not erupted yet; F = restoration, root canal or crown with no caries mark; implants, pontics and planned extractions are not counted. Agree?' },
      { item: 'Licence check', question: 'CAMBRA, the ADA form and ICCMS are cited as the basis only. The ADA states its form may be reproduced for non-commercial use; CAMBRA and the ICCMS forms are not copied. Please confirm you are comfortable with this.' },
    ],
    notes: {
      'cariesRisk.dmftCount': 'WHO counts missing teeth only when decay was the reason; for adults the usual practice is to count all missing teeth that were lost to decay or whose cause is unknown. The tooth chart cannot record the reason, so please confirm.',
    },
  },
});
