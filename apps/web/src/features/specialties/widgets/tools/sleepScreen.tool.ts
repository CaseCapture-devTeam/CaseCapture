/**
 * Sleep screening (`sleepScreen`): screening factors, Epworth total, Mallampati, BMI, neck, AHI and appliance advancement.
 * Where a published instrument is not freely reusable its text is NOT reproduced (see the notes below).
 */
import { both, type ComputedField, type GroupNote, type NumberField, type ScoreField, type SelectField, type TextField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (widget: NormRow['widget'], key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget, key, measure, unit, normal, rules, source, notes });

/* ============================================================ sleep screening */

export const SLEEP = {
  /** STOP-BANG total: intermediate from, high from. */
  stopbang: { intermediateFrom: 3, highFrom: 5 },
  /** Epworth total: mild from, moderate from, severe from. */
  ess: { mildFrom: 11, moderateFrom: 13, severeFrom: 16 },
  /** Neck circumference (cm): above this is large. */
  neckAbove: 40,
  /** BMI (kg/m²): WHO groups. */
  bmi: { obeseFrom: 30, underweightBelow: 18.5, over35: 35 },
  /** Apnoea-hypopnoea index (events per hour): mild from, moderate from, severe from. */
  ahi: { mildFrom: 5, moderateFrom: 15, severeFrom: 30 },
} as const;
const Z = SLEEP;
const STOPBANG_SRC = 'Chung et al. 2008 (Anesthesiology 108:812–821) and 2016 (Chest 149:631–638); scoring bands 0–2 / 3–4 / 5–8';

const STOPBANG_ITEMS: ScoreField['items'] = [
  { key: 'snoring', label: both('Snores loudly (louder than talking, or heard through a door)', 'يشخر بصوت عالٍ (أعلى من الكلام أو يُسمع من خلف الباب)') },
  { key: 'tired', label: both('Often tired or sleepy in the daytime', 'متعب أو ناعس غالبًا خلال النهار') },
  { key: 'observed', label: both('Breathing has been seen to stop in sleep', 'لوحظ توقف التنفس أثناء النوم') },
  { key: 'pressure', label: both('Has high blood pressure (treated or not)', 'لديه ضغط دم مرتفع (معالج أو لا)') },
  { key: 'bmi', label: both('BMI over 35', 'مؤشر كتلة الجسم فوق 35') },
  { key: 'age', label: both('Age over 50', 'العمر فوق 50') },
  { key: 'neck', label: both('Neck circumference over 40 cm', 'محيط الرقبة فوق 40 سم') },
  { key: 'male', label: both('Male', 'ذكر') },
];
const STOPBANG: ScoreField = {
  kind: 'score',
  key: 'stopbang',
  abbr: 'STOP-BANG',
  label: both('STOP-BANG screening factors', 'عوامل فحص STOP-BANG'),
  source: STOPBANG_SRC,
  docRules: [
    'LICENCE: the STOP-Bang questionnaire is the property of the University Health Network (Toronto). Its website says use needs permission (stopbang.ca). The app records the eight screening FACTORS in its own short wording and the published 0–2 / 3–4 / 5–8 bands; it does not copy the questionnaire layout. Please confirm with the owner whether a licence is needed before this is shipped.',
  ],
  items: STOPBANG_ITEMS,
  bands: [
    { when: { lt: Z.stopbang.intermediateFrom }, label: both('Low risk of obstructive sleep apnoea (0–2)', 'خطر منخفض لانقطاع النفس الانسدادي (0–2)'), tone: 'normal' },
    { when: { gte: Z.stopbang.intermediateFrom, lt: Z.stopbang.highFrom }, label: both('Intermediate risk (3–4)', 'خطر متوسط (3–4)'), tone: 'high', suggest: [problem('Screening', 'STOP-BANG ≥ 3')] },
    { when: { gte: Z.stopbang.highFrom }, label: both('High risk (5–8)', 'خطر مرتفع (5–8)'), tone: 'flag', suggest: [problem('Screening', 'STOP-BANG ≥ 3')] },
  ],
};
const ESS: NumberField = {
  kind: 'number',
  key: 'ess',
  abbr: 'Epworth',
  label: both('Epworth Sleepiness Scale: total score', 'مقياس إبوورث للنعاس: المجموع'),
  min: 0,
  max: 24,
  step: 1,
  decimals: 0,
  source: 'Johns 1991 (Sleep 14:540–545); bands as commonly used (0–10 normal, 11–12 mild, 13–15 moderate, 16–24 severe)',
  docRules: ['LICENCE: the scale’s eight questions are copyrighted (M. W. Johns) and licensed through Mapi Research Trust. The app asks only for the TOTAL the patient scored on their own licensed form and never shows the question text.'],
  bands: [
    { when: { lt: Z.ess.mildFrom }, label: both('Normal (10 or less)', 'طبيعي (10 فأقل)'), tone: 'normal' },
    { when: { gte: Z.ess.mildFrom, lt: Z.ess.moderateFrom }, label: both('Mild excessive daytime sleepiness (11–12)', 'نعاس نهاري مفرط خفيف (11–12)'), tone: 'high', suggest: [problem('Screening', 'Epworth > 10')] },
    { when: { gte: Z.ess.moderateFrom, lt: Z.ess.severeFrom }, label: both('Moderate excessive daytime sleepiness (13–15)', 'نعاس نهاري مفرط متوسط (13–15)'), tone: 'high', suggest: [problem('Screening', 'Epworth > 10')] },
    { when: { gte: Z.ess.severeFrom }, label: both('Severe excessive daytime sleepiness (16–24)', 'نعاس نهاري مفرط شديد (16–24)'), tone: 'flag', suggest: [problem('Screening', 'Epworth > 10')] },
  ],
};
const MALLAMPATI: SelectField = {
  kind: 'select',
  key: 'mallampati',
  abbr: 'Mallampati',
  label: both('Mallampati class', 'تصنيف Mallampati'),
  source: 'Mallampati et al. 1985 (Can Anaesth Soc J 32:429–434); Samsoon & Young 1987',
  options: [
    { value: 'I', label: both('I: soft palate, uvula and pillars seen', 'I: يُرى الحنك الرخو واللهاة والأعمدة'), tone: 'normal' },
    { value: 'II', label: both('II: soft palate and uvula seen', 'II: يُرى الحنك الرخو واللهاة'), tone: 'normal' },
    { value: 'III', label: both('III: soft palate and base of the uvula seen', 'III: يُرى الحنك الرخو وقاعدة اللهاة'), tone: 'flag', suggest: [problem('Screening', 'Mallampati III–IV')] },
    { value: 'IV', label: both('IV: only the hard palate seen', 'IV: يُرى الحنك الصلب فقط'), tone: 'flag', suggest: [problem('Screening', 'Mallampati III–IV')] },
  ],
};
const HEIGHT: NumberField = { kind: 'number', key: 'height', abbr: 'Height', label: both('Height', 'الطول'), unit: 'cm', min: 100, max: 230, step: 1, decimals: 0, source: 'Standard measurement' };
const WEIGHT: NumberField = { kind: 'number', key: 'weight', abbr: 'Weight', label: both('Weight', 'الوزن'), unit: 'kg', min: 20, max: 300, step: 0.5, source: 'Standard measurement' };
export const bmiOf = (v: Record<string, unknown>): number | undefined => {
  const h = typeof v.height === 'number' ? v.height : undefined;
  const w = typeof v.weight === 'number' ? v.weight : undefined;
  return h && w ? w / ((h / 100) * (h / 100)) : undefined;
};
const BMI: ComputedField = {
  kind: 'computed',
  key: 'bmi',
  abbr: 'BMI',
  label: both('BMI', 'مؤشر كتلة الجسم'),
  unit: 'kg/m²',
  min: 8,
  max: 100,
  readOnly: true,
  from: ['weight', 'height'],
  compute: (v) => (v.weight !== undefined && v.height !== undefined ? v.weight / ((v.height / 100) * (v.height / 100)) : undefined),
  source: 'WHO 2000 (Technical Report Series 894) adult BMI groups',
  docRules: ['Weight ÷ height² (height in metres), one decimal. 30 or more is called obese and suggests the “BMI > 30” chip (the chip wording is the specialty’s own preset).'],
  bands: [
    { when: { lt: Z.bmi.underweightBelow }, label: both('Underweight', 'نقص وزن'), tone: 'low' },
    { when: { gte: Z.bmi.underweightBelow, lt: 25 }, label: both('Healthy weight', 'وزن صحي'), tone: 'normal' },
    { when: { gte: 25, lt: Z.bmi.obeseFrom }, label: both('Overweight', 'زيادة وزن'), tone: 'high' },
    { when: { gte: Z.bmi.obeseFrom }, label: both('Obese (30 or more)', 'سمنة (30 فأكثر)'), tone: 'flag', suggest: [problem('Screening', 'BMI > 30')] },
  ],
};
const NECK: NumberField = {
  kind: 'number',
  key: 'neck',
  abbr: 'Neck',
  label: both('Neck circumference', 'محيط الرقبة'),
  unit: 'cm',
  min: 25,
  max: 70,
  step: 0.5,
  source: STOPBANG_SRC,
  docRules: ['STOP-Bang uses over 40 cm; other authors use over 43 cm for men and over 41 cm for women.'],
  bands: [
    { when: { gt: Z.neckAbove }, label: both('Large neck circumference (over 40 cm)', 'محيط رقبة كبير (فوق 40 سم)'), tone: 'flag', suggest: [problem('Screening', 'Large neck circumference')] },
    { when: { lte: Z.neckAbove }, label: both('40 cm or less', '40 سم فأقل'), tone: 'normal' },
  ],
};
const AHI: NumberField = {
  kind: 'number',
  key: 'ahi',
  abbr: 'AHI',
  label: both('AHI from a sleep study (events per hour)', 'مؤشر AHI من دراسة النوم (حدث في الساعة)'),
  min: 0,
  max: 150,
  step: 0.1,
  source: 'AASM, International Classification of Sleep Disorders, 3rd ed. 2014; AASM / AADSM oral appliance guideline (Ramar et al. 2015, J Clin Sleep Med 11:773–827)',
  docRules: ['Mild from 5 up to (not including) 15, moderate from 15 up to 30, severe from 30. Under 5 is within the normal range.'],
  bands: [
    { when: { lt: Z.ahi.mildFrom }, label: both('Within the normal range (under 5)', 'ضمن المعدل الطبيعي (أقل من 5)'), tone: 'normal' },
    { when: { gte: Z.ahi.mildFrom, lt: Z.ahi.moderateFrom }, label: both('Mild obstructive sleep apnoea (5 to under 15)', 'انقطاع نفس انسدادي خفيف (5 إلى أقل من 15)'), tone: 'high', suggest: [plan('Diagnosis', 'Mild OSA')] },
    { when: { gte: Z.ahi.moderateFrom, lt: Z.ahi.severeFrom }, label: both('Moderate obstructive sleep apnoea (15 to under 30)', 'انقطاع نفس انسدادي متوسط (15 إلى أقل من 30)'), tone: 'high', suggest: [plan('Diagnosis', 'Moderate OSA')] },
    { when: { gte: Z.ahi.severeFrom }, label: both('Severe (30 or more): CPAP is usually first-line; an oral appliance is considered when it is not tolerated', 'شديد (30 فأكثر): يكون CPAP عادةً الخيار الأول؛ ويُنظر في الجهاز الفموي إذا لم يُتحمل'), tone: 'flag', suggest: [plan('Diagnosis', 'Severe OSA (CPAP intolerant)')] },
  ],
};
const ADVANCEMENT: NumberField = { kind: 'number', key: 'advancement', abbr: 'Advancement', label: both('Appliance advancement', 'تقدّم الجهاز'), unit: 'mm', min: 0, max: 15, step: 0.5, source: 'Standard record item' };
const TITRATION: TextField = { kind: 'text', key: 'titration', abbr: 'Titration', label: both('Appliance titration notes', 'ملاحظات معايرة الجهاز'), maxLength: 120, source: 'Standard record item' };

/** Quiet prompts: a screen is not a diagnosis, and factors the measurements already show. */
export function sleepReview(d: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const picked = (d.stopbang && typeof d.stopbang === 'object' ? (d.stopbang as Record<string, boolean>) : {});
  const total = Object.values(picked).filter(Boolean).length;
  const bmi = bmiOf(d);
  if (bmi !== undefined && bmi > Z.bmi.over35 && !picked.bmi) notes.push({ key: 'bmi', tone: 'info', text: both('BMI is over 35: the BMI screening factor is not ticked', 'مؤشر الكتلة فوق 35: لم يُحدَّد عامل المؤشر في الفحص') });
  if (typeof d.neck === 'number' && d.neck > Z.neckAbove && !picked.neck) notes.push({ key: 'neck', tone: 'info', text: both('Neck circumference is over 40 cm: the neck screening factor is not ticked', 'محيط الرقبة فوق 40 سم: لم يُحدَّد عامل الرقبة في الفحص') });
  if (total >= Z.stopbang.intermediateFrom && d.ahi === undefined) notes.push({ key: 'study', tone: 'info', text: both('No sleep study recorded: a screening score is not a diagnosis', 'لا توجد دراسة نوم مسجلة: نتيجة الفحص ليست تشخيصًا') });
  return notes;
}

export const SLEEP_SCHEMA: WidgetSchema = {
  id: 'sleepScreen',
  version: 1,
  title: both('Sleep screening', 'فحص النوم'),
  slideTitle: both('Sleep apnoea screening', 'فحص انقطاع النفس أثناء النوم'),
  standard: both('STOP-BANG bands, Epworth total bands, Mallampati, WHO BMI groups and AASM AHI groups', 'نطاقات STOP-BANG ومجموع إبوورث وMallampati وفئات BMI لمنظمة الصحة العالمية وفئات AHI لـ AASM'),
  review: sleepReview,
  sections: [
    { id: 'screen', title: both('Screening', 'الفحص'), fields: [STOPBANG, ESS, MALLAMPATI] },
    { id: 'body', title: both('Body measures', 'قياسات الجسم'), fields: [HEIGHT, WEIGHT, BMI, NECK] },
    { id: 'study', title: both('Sleep study and appliance', 'دراسة النوم والجهاز'), fields: [AHI, ADVANCEMENT, TITRATION] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: SLEEP_SCHEMA,
  norms: {
    title: 'Sleep screening (`sleepScreen`)',
    order: 110,
    rows: [
      ...describeSections('sleepScreen', SLEEP_SCHEMA.sections),
      row('sleepScreen', 'prompts', 'Prompts', '', '', [
        rule('BMI over 35 and the BMI factor not ticked', 'BMI is over 35: the factor is not ticked', 'info'),
        rule('neck over 40 cm and the neck factor not ticked', 'Neck circumference is over 40 cm: the factor is not ticked', 'info'),
        rule('STOP-BANG 3 or more and no AHI', 'No sleep study recorded: a screening score is not a diagnosis', 'info'),
      ], 'Standard record prompts', ['Prompts appear only in the form.']),
    ],
    confirm: [
      { item: 'STOP-BANG licence', question: 'STOP-Bang belongs to the University Health Network and its website asks for permission/licence. The app uses the eight screening factors in its own words with the published bands. Do you want to (a) obtain a licence, (b) keep our own-words factors, or (c) replace it with a plain risk-factor count?' },
      { item: 'Epworth licence', question: 'Epworth questions are licensed (Mapi Research Trust). The app records only the total from the patient’s own form. Agree?' },
      { item: 'Epworth, AHI, BMI, neck bands', question: 'Epworth 11 / 13 / 16; AHI 5 / 15 / 30 (from, not including the upper limit); BMI WHO groups; neck over 40 cm. Agree?' },
    ],
    notes: {
      'sleepScreen.stopbang': 'LICENCE QUESTION: see the first table. The item wording here is our own short wording of the eight published factors.',
      'sleepScreen.ess': 'LICENCE: the questionnaire text is not reproduced; only the total is entered.',
    },
  },
});
