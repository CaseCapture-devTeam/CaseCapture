/**
 * Children's risk (`pedoRisk`): caries-risk lists, dmft / DMFT, Frankl behaviour, dental versus chronological age.
 */
import { both, type ComputedField, type GroupNote, type NumberField, type ScoreField, type SelectField, type Sug, type TextField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (widget: NormRow['widget'], key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget, key, measure, unit, normal, rules, source, notes });

/* ============================================================ children's risk */

const AAPD = 'AAPD Caries-risk Assessment tool (Guideline on Caries-risk Assessment and Management for Infants, Children and Adolescents, 2023): factor structure in the app’s own wording';

const RISK_ITEMS: ScoreField['items'] = [
  { key: 'caregiverCaries', label: both('Parent or caregiver has active caries', 'لدى الأب أو مقدم الرعاية تسوس نشط') },
  { key: 'sugarFrequent', label: both('More than 3 sugary snacks or drinks between meals a day', 'أكثر من 3 وجبات أو مشروبات سكرية بين الوجبات يوميًا') },
  { key: 'bottleNight', label: both('Sleeps with a bottle or drink that contains sugar', 'ينام مع رضاعة أو مشروب يحتوي على سكر') },
  { key: 'specialNeeds', label: both('Special health care needs', 'احتياجات صحية خاصة') },
  { key: 'limitedAccess', label: both('Limited access to dental care', 'محدودية الوصول إلى الرعاية السنية') },
  { key: 'dryMouth', label: both('Dry mouth or medicines that reduce saliva', 'جفاف الفم أو أدوية تقلل اللعاب') },
];
const PROTECTIVE_ITEMS: ScoreField['items'] = [
  { key: 'fluorideWater', label: both('Drinking water is fluoridated, or fluoride supplements are taken', 'ماء الشرب مفلور أو يُؤخذ مكمل فلورايد') },
  { key: 'fluorideBrush', label: both('Teeth are brushed every day with fluoride toothpaste', 'تُنظَّف الأسنان يوميًا بمعجون يحتوي فلورايد') },
  { key: 'fluorideProfessional', label: both('Topical fluoride from a dental professional', 'فلورايد موضعي من مختص أسنان') },
  { key: 'dentalHome', label: both('Regular dental visits (a dental home)', 'زيارات أسنان منتظمة (منزل سني)') },
];
const FINDING_ITEMS: ScoreField['items'] = [
  { key: 'cavities', weight: 10, label: both('Cavities, fillings or teeth lost to caries', 'تجاويف أو حشوات أو أسنان فُقدت بسبب التسوس') },
  { key: 'whiteSpots', weight: 10, label: both('White-spot (non-cavitated) lesions or enamel defects', 'آفات بقع بيضاء (غير متجوفة) أو عيوب مينا') },
  { key: 'plaque', weight: 1, label: both('Visible plaque on the teeth', 'لويحة ظاهرة على الأسنان') },
];

export const CARIES = {
  /** Risk factors ticked: from this many the risk is high. */
  highFromFactors: 3,
  /** A weight of this size or more in the findings list (cavities, white spots) makes the risk high. */
  highFinding: 10,
} as const;

const RISK_FACTORS: ScoreField = {
  kind: 'score',
  key: 'riskFactors',
  abbr: 'Risk factors',
  label: both('Risk factors', 'عوامل الخطر'),
  source: AAPD,
  items: RISK_ITEMS,
  bands: [
    { when: { gte: CARIES.highFromFactors }, label: both('Three or more risk factors', 'ثلاثة عوامل خطر أو أكثر'), tone: 'flag' },
    { when: { gte: 1, lt: CARIES.highFromFactors }, label: both('One or two risk factors', 'عامل خطر أو اثنان'), tone: 'high' },
  ],
};
const PROTECTIVE: ScoreField = {
  kind: 'score',
  key: 'protective',
  abbr: 'Protective',
  label: both('Protective factors', 'العوامل الواقية'),
  source: AAPD,
  docRules: ['Shown for the record. Protective factors never lower the band by themselves: the AAPD form leaves the overall call to the dentist.'],
  items: PROTECTIVE_ITEMS,
  bands: [
    { when: { gte: 3 }, label: both('Most protective factors present', 'معظم العوامل الواقية موجودة') },
    { when: { gte: 1, lt: 3 }, label: both('Some protective factors present', 'بعض العوامل الواقية موجودة') },
  ],
};
const FINDINGS: ScoreField = {
  kind: 'score',
  key: 'findings',
  abbr: 'Clinical findings',
  label: both('Clinical findings', 'الموجودات السريرية'),
  source: AAPD,
  items: FINDING_ITEMS,
  bands: [
    { when: { gte: CARIES.highFinding }, label: both('A high-risk finding is present', 'يوجد موجود عالي الخطورة'), tone: 'flag' },
    { when: { gte: 1, lt: CARIES.highFinding }, label: both('Plaque only', 'لويحة فقط'), tone: 'high' },
  ],
};

export type CariesBand = 'low' | 'moderate' | 'high';
/** The band from the three lists, as documented: high with a cavity / white spot or 3+ risk factors; moderate with plaque or 1–2 factors; else low. */
export function cariesBand(d: Record<string, unknown>): CariesBand | undefined {
  const on = (k: string): Record<string, boolean> => (d[k] && typeof d[k] === 'object' ? (d[k] as Record<string, boolean>) : {});
  const factors = Object.values(on('riskFactors')).filter(Boolean).length;
  const f = on('findings');
  const anyEntry = factors > 0 || Object.values(on('protective')).some(Boolean) || Object.values(f).some(Boolean);
  if (!anyEntry) return undefined;
  if (f.cavities || f.whiteSpots || factors >= CARIES.highFromFactors) return 'high';
  if (f.plaque || factors >= 1) return 'moderate';
  return 'low';
}
const BAND_WORDS: Record<CariesBand, { en: string; ar: string; chip: string }> = {
  low: { en: 'Low', ar: 'منخفض', chip: 'Low risk' },
  moderate: { en: 'Moderate', ar: 'متوسط', chip: 'Moderate risk' },
  high: { en: 'High', ar: 'مرتفع', chip: 'High risk' },
};

export function pediatricReview(d: Record<string, unknown>): readonly GroupNote[] {
  const band = cariesBand(d);
  const notes: GroupNote[] = [];
  const on = (k: string): Record<string, boolean> => (d[k] && typeof d[k] === 'object' ? (d[k] as Record<string, boolean>) : {});
  if (band) {
    const w = BAND_WORDS[band];
    notes.push({
      key: 'band',
      tone: band === 'low' ? 'info' : 'flag',
      label: both('Caries risk', 'خطر التسوس'),
      text: both(`${w.en} caries risk`, `خطر تسوس ${w.ar}`),
      suggest: [problem('Caries risk', w.chip), ...(band === 'low' ? [] : [plan('Preventive', 'Fluoride varnish')])],
    });
  }
  const r = on('riskFactors');
  const items: Sug[] = [
    ...(r.sugarFrequent ? [problem('Caries risk', 'Frequent sugar intake'), plan('Preventive', 'Diet advice')] : []),
    ...(r.bottleNight ? [problem('Caries risk', 'Nighttime bottle')] : []),
    ...(on('findings').plaque ? [problem('Caries risk', 'Poor plaque control')] : []),
  ];
  if (items.length) notes.push({ key: 'items', tone: 'info', suggest: items });
  return notes;
}

const decayed = (key: string, label: string, ar: string, max: number): NumberField => ({ kind: 'number', key, abbr: key, label: both(label, ar), min: 0, max, step: 1, decimals: 0, source: 'WHO, Oral Health Surveys: Basic Methods, 5th ed. 2013 (dmft / DMFT index, Klein, Palmer & Knutson 1938)' });
const DMFT_SOURCE = 'WHO, Oral Health Surveys: Basic Methods, 5th ed. 2013';
const DP = decayed('dp', 'Primary teeth: decayed (d)', 'الأسنان اللبنية: متسوسة (d)', 20);
const MP = decayed('mp', 'Primary teeth: missing due to caries (m)', 'الأسنان اللبنية: مفقودة بسبب التسوس (m)', 20);
const FP = decayed('fp', 'Primary teeth: filled (f)', 'الأسنان اللبنية: محشوة (f)', 20);
const DT = decayed('dt', 'Permanent teeth: decayed (D)', 'الأسنان الدائمة: متسوسة (D)', 32);
const MT = decayed('mt', 'Permanent teeth: missing due to caries (M)', 'الأسنان الدائمة: مفقودة بسبب التسوس (M)', 32);
const FT = decayed('ft', 'Permanent teeth: filled (F)', 'الأسنان الدائمة: محشوة (F)', 32);
const sumOf = (keys: readonly string[]) => (v: Record<string, number | undefined>) => (keys.some((k) => v[k] !== undefined) ? keys.reduce((a, k) => a + (v[k] ?? 0), 0) : undefined);
const DMFT_PRIMARY: ComputedField = { kind: 'computed', key: 'dmft', abbr: 'dmft', label: both('dmft (primary teeth)', 'dmft (الأسنان اللبنية)'), min: 0, max: 20, decimals: 0, readOnly: true, from: ['dp', 'mp', 'fp'], compute: sumOf(['dp', 'mp', 'fp']), source: DMFT_SOURCE, docRules: ['d + m + f. Shown as a count; no band is applied (the WHO severity levels describe groups of 12-year-olds, not one child).'] };
const DMFT_PERMANENT: ComputedField = { kind: 'computed', key: 'DMFT', abbr: 'DMFT', label: both('DMFT (permanent teeth)', 'DMFT (الأسنان الدائمة)'), min: 0, max: 32, decimals: 0, readOnly: true, from: ['dt', 'mt', 'ft'], compute: sumOf(['dt', 'mt', 'ft']), source: DMFT_SOURCE, docRules: ['D + M + F. Shown as a count; no band is applied.'] };

const FRANKL: SelectField = {
  kind: 'select',
  key: 'frankl',
  abbr: 'Frankl',
  label: both('Behaviour (Frankl scale)', 'السلوك (مقياس Frankl)'),
  source: 'Frankl, Shiere & Fogels 1962 (J Dent Child 29:150–163); AAPD Behavior Guidance for the Pediatric Dental Patient 2020',
  docRules: ['1 and 2 are flagged and suggest “Uncooperative”; 3 and 4 are shown as normal and suggest “Cooperative”.'],
  options: [
    { value: '1', label: both('1: definitely negative', '1: سلبي بشكل قاطع'), tone: 'flag', suggest: [problem('Behaviour', 'Uncooperative')] },
    { value: '2', label: both('2: negative', '2: سلبي'), tone: 'flag', suggest: [problem('Behaviour', 'Uncooperative')] },
    { value: '3', label: both('3: positive', '3: إيجابي'), tone: 'normal', suggest: [problem('Behaviour', 'Cooperative')] },
    { value: '4', label: both('4: definitely positive', '4: إيجابي بشكل قاطع'), tone: 'normal', suggest: [problem('Behaviour', 'Cooperative')] },
  ],
};
const AGE_SOURCE = 'Demirjian, Goldstein & Tanner 1973 (Hum Biol 45:211–227); a difference of more than 1 year is the usual limit';
const CHRONO_AGE: NumberField = { kind: 'number', key: 'chronoAge', abbr: 'Age', label: both('Chronological age', 'العمر الزمني'), unit: 'years', min: 0, max: 18, step: 0.1, source: AGE_SOURCE };
const DENTAL_AGE: NumberField = { kind: 'number', key: 'dentalAge', abbr: 'Dental age', label: both('Dental age (optional)', 'العمر السني (اختياري)'), unit: 'years', min: 0, max: 18, step: 0.1, source: AGE_SOURCE };
const AGE_GAP: ComputedField = {
  kind: 'computed',
  key: 'ageGap',
  abbr: 'Gap',
  label: both('Dental age minus chronological age', 'العمر السني ناقص العمر الزمني'),
  unit: 'years',
  min: -18,
  max: 18,
  readOnly: true,
  from: ['dentalAge', 'chronoAge'],
  compute: (v) => (v.dentalAge !== undefined && v.chronoAge !== undefined ? v.dentalAge - v.chronoAge : undefined),
  source: AGE_SOURCE,
  bands: [
    { when: { gt: 1 }, label: both('Dental age more than 1 year ahead', 'العمر السني متقدم بأكثر من سنة'), tone: 'high' },
    { when: { lt: -1 }, label: both('Dental age more than 1 year behind', 'العمر السني متأخر بأكثر من سنة'), tone: 'low' },
    { when: { gte: -1, lte: 1 }, label: both('Within 1 year', 'ضمن سنة واحدة'), tone: 'normal' },
  ],
};
const SPACE_NOTE: TextField = { kind: 'text', key: 'space', abbr: 'Space', label: both('Space analysis note', 'ملاحظة تحليل المسافة'), maxLength: 120, source: 'Standard record item' };

export const PEDO_SCHEMA: WidgetSchema = {
  id: 'pedoRisk',
  version: 1,
  title: both('Children’s risk', 'مخاطر الأطفال'),
  slideTitle: both('Children’s caries risk and behaviour', 'خطر التسوس وسلوك الطفل'),
  standard: both('AAPD caries-risk factor structure (own wording), WHO dmft / DMFT counts, Frankl behaviour scale', 'بنية عوامل الخطر في AAPD (بصياغة مستقلة)، عدّ dmft / DMFT لمنظمة الصحة العالمية، مقياس Frankl للسلوك'),
  review: pediatricReview,
  sections: [
    { id: 'caries', title: both('Caries risk', 'خطر التسوس'), fields: [RISK_FACTORS, PROTECTIVE, FINDINGS] },
    { id: 'counts', title: both('Caries counts', 'عدّ التسوس'), fields: [DP, MP, FP, DMFT_PRIMARY, DT, MT, FT, DMFT_PERMANENT] },
    { id: 'behaviour', title: both('Behaviour and development', 'السلوك والنمو'), fields: [FRANKL, CHRONO_AGE, DENTAL_AGE, AGE_GAP, SPACE_NOTE] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: PEDO_SCHEMA,
  norms: {
    title: 'Children’s risk (`pedoRisk`)',
    order: 140,
    rows: [
      ...describeSections('pedoRisk', PEDO_SCHEMA.sections),
      row('pedoRisk', 'band', 'Caries risk band (from the three lists)', '', '', [
        rule(`a cavity / white spot, or ${CARIES.highFromFactors} or more risk factors`, 'High caries risk', 'flag', ['Problem · Caries risk: High risk', 'Plan · Preventive: Fluoride varnish']),
        rule('visible plaque, or 1–2 risk factors', 'Moderate caries risk', 'flag', ['Problem · Caries risk: Moderate risk', 'Plan · Preventive: Fluoride varnish']),
        rule('anything entered, none of the above', 'Low caries risk', '', ['Problem · Caries risk: Low risk']),
        rule('sugary snacks ticked', 'Frequent sugar intake / Diet advice', '', ['Problem · Caries risk: Frequent sugar intake', 'Plan · Preventive: Diet advice']),
        rule('sleeps with a sugary bottle ticked', 'Nighttime bottle', '', ['Problem · Caries risk: Nighttime bottle']),
        rule('plaque ticked', 'Poor plaque control', '', ['Problem · Caries risk: Poor plaque control']),
      ], AAPD, ['This band logic is the app’s own reading of the AAPD factor lists: the AAPD form leaves the overall call to the dentist. Protective factors are shown but never lower the band. Please confirm the rule, and that fluoride varnish may be suggested for moderate and high risk.']),
    ],
    confirm: [
      { item: 'Caries risk band', question: 'High: a cavity or white spot, or 3 or more risk factors. Moderate: plaque or 1–2 factors. Protective factors never lower the band. Agree?' },
      { item: 'Dental age limit', question: 'A dental age more than 1 year from the chronological age is marked. Agree?' },
    ],
  },
});
