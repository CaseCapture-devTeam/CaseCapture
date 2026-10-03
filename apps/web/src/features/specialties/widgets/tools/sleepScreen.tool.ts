/**
 * Sleep screening (`sleepScreen`): a plain risk-factor count (our own words), Epworth total, Mallampati, BMI, neck, AHI and the oral
 * appliance record (protrusive range, advancement, titration log, AHI with the appliance).
 * Where a published instrument is not freely reusable its text is NOT reproduced (see the notes below).
 */
import { both, type ComputedField, type DateField, type GroupNote, type L10n, type NumberField, type RepeatField, type ScoreField, type SelectField, type TextField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { sectionPages } from '../sectionPages';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (widget: NormRow['widget'], key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget, key, measure, unit, normal, rules, source, notes });

/* ============================================================ sleep screening */

export const SLEEP = {
  /** General OSA risk-factor count (0–8): "several" from, "many" from. */
  riskCount: { severalFrom: 3, manyFrom: 5 },
  /** Oral appliance outcome targets named in the AASM / AADSM guideline: AHI under 5, AHI under 10, more than 50% lower than before. */
  appliance: { ahiUnder: 5, ahiUnderLooser: 10, reductionOver: 50 },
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
const RISK_SRC =
  'Factors: Young, Skatrud & Peppard 2004 (JAMA 291:2013–2016) and Peppard et al. 2013 (Am J Epidemiol 177:1006–1014). The counts 3 and 5 follow the published validation of an eight-item screening tool (Chung et al. 2016, Chest 149:631–638); that tool is licensed and is NOT reproduced here';

const RISK_ITEMS: ScoreField['items'] = [
  { key: 'snoring', label: both('Snores loudly (louder than talking, or heard through a door)', 'يشخر بصوت عالٍ (أعلى من الكلام أو يُسمع من خلف الباب)') },
  { key: 'tired', label: both('Often tired or sleepy in the daytime', 'متعب أو ناعس غالبًا خلال النهار') },
  { key: 'observed', label: both('Breathing has been seen to stop in sleep', 'لوحظ توقف التنفس أثناء النوم') },
  { key: 'pressure', label: both('Has high blood pressure (treated or not)', 'لديه ضغط دم مرتفع (معالج أو لا)') },
  { key: 'bmi', label: both('BMI over 35', 'مؤشر كتلة الجسم فوق 35') },
  { key: 'age', label: both('Age over 50', 'العمر فوق 50') },
  { key: 'neck', label: both('Neck circumference over 40 cm', 'محيط الرقبة فوق 40 سم') },
  { key: 'male', label: both('Male', 'ذكر') },
];
/** The stored key stays `stopbang` and so do the eight item keys: cases saved before the wording changed keep working. Only what the dentist reads is ours. */
const RISK_COUNT: ScoreField = {
  kind: 'score',
  key: 'stopbang',
  abbr: 'Risk factors',
  label: both('General OSA risk-factor count', 'عدد عوامل الخطر العامة لانقطاع النفس الانسدادي'),
  help: both('A plain count of well-known risk factors, not a validated questionnaire score and not a diagnosis.', 'عدّ بسيط لعوامل خطر معروفة، وليس نتيجة استبيان معتمد وليس تشخيصًا.'),
  source: RISK_SRC,
  docRules: [
    'Our own plain list of eight factors (snoring, tiredness, observed breathing pauses, blood pressure, BMI, age, neck size, sex), counted one point each. It is NOT called, scored or laid out like a licensed questionnaire, and it is not a diagnosis; a sleep study decides.',
    'The key stored in saved cases is still `stopbang` (and the item keys snoring, tired, observed, pressure, bmi, age, neck, male), so cases saved earlier read exactly as before.',
    'The cut-off counts (3 and 5) and the numeric limits of three factors (BMI over 35, age over 50, neck over 40 cm) are the ones published with the validated eight-item tool; see the licence question.',
  ],
  items: RISK_ITEMS,
  bands: [
    { when: { lt: Z.riskCount.severalFrom }, label: both('Fewer risk factors (0–2)', 'عوامل خطر أقل (0–2)'), tone: 'normal' },
    { when: { gte: Z.riskCount.severalFrom, lt: Z.riskCount.manyFrom }, label: both('Several risk factors (3–4): a sleep study is worth discussing', 'عدة عوامل خطر (3–4): يستحق النقاش إجراء دراسة نوم'), tone: 'high', suggest: [problem('Screening', 'OSA risk factors ≥ 3')] },
    { when: { gte: Z.riskCount.manyFrom }, label: both('Many risk factors (5–8): a sleep study is worth discussing', 'عوامل خطر كثيرة (5–8): يستحق النقاش إجراء دراسة نوم'), tone: 'flag', suggest: [problem('Screening', 'OSA risk factors ≥ 3')] },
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
  source: 'Over 40 cm as in the validated eight-item screening tool (Chung et al. 2016, Chest 149:631–638); other authors use sex-specific limits',
  docRules: ['The limit of 40 cm is the one published with the validated eight-item screening tool; other authors use over 43 cm for men and over 41 cm for women.'],
  bands: [
    { when: { gt: Z.neckAbove }, label: both('Large neck circumference (over 40 cm)', 'محيط رقبة كبير (فوق 40 سم)'), tone: 'flag', suggest: [problem('Screening', 'Large neck circumference')] },
    { when: { lte: Z.neckAbove }, label: both('40 cm or less', '40 سم فأقل'), tone: 'normal' },
  ],
};
const AHI: NumberField = {
  kind: 'number',
  key: 'ahi',
  abbr: 'AHI',
  label: both('AHI from a sleep study, before the appliance (events per hour)', 'مؤشر AHI من دراسة النوم، قبل الجهاز (حدث في الساعة)'),
  min: 0,
  max: 150,
  step: 0.1,
  source: 'AASM, International Classification of Sleep Disorders, 3rd ed. 2014; AASM / AADSM oral appliance guideline (Ramar et al. 2015, J Clin Sleep Med 11:773–827)',
  docRules: ['Mild from 5 up to (not including) 15, moderate from 15 up to 30, severe from 30. Under 5 is within the normal range.'],
  bands: [
    { when: { lt: Z.ahi.mildFrom }, label: both('Within the normal range (under 5)', 'ضمن المعدل الطبيعي (أقل من 5)'), tone: 'normal' },
    { when: { gte: Z.ahi.mildFrom, lt: Z.ahi.moderateFrom }, label: both('Mild obstructive sleep apnoea (5 to under 15)', 'انقطاع نفس انسدادي خفيف (5 إلى أقل من 15)'), tone: 'high', suggest: [plan('Diagnosis', 'Mild OSA')] },
    { when: { gte: Z.ahi.moderateFrom, lt: Z.ahi.severeFrom }, label: both('Moderate obstructive sleep apnoea (15 to under 30)', 'انقطاع نفس انسدادي متوسط (15 إلى أقل من 30)'), tone: 'high', suggest: [plan('Diagnosis', 'Moderate OSA')] },
    { when: { gte: Z.ahi.severeFrom }, label: both('Severe (30 or more): CPAP is usually first-line; an oral appliance is considered when it is not tolerated', 'شديد (30 فأكثر): يكون CPAP عادةً الخيار الأول؛ ويُنظر في الجهاز الفموي إذا لم يُتحمل'), tone: 'flag', suggest: [plan('Diagnosis', 'Severe OSA (AHI >= 30)')] },
  ],
};
const ADVANCEMENT: NumberField = { kind: 'number', key: 'advancement', abbr: 'Advancement', label: both('Appliance advancement (now)', 'تقدّم الجهاز (الآن)'), unit: 'mm', min: 0, max: 15, step: 0.5, source: 'Standard record item' };
const TITRATION: TextField = { kind: 'text', key: 'titration', abbr: 'Titration', label: both('Appliance titration notes', 'ملاحظات معايرة الجهاز'), maxLength: 120, source: 'Standard record item' };

/* ---------------------------------------------------------------- the oral appliance record */

const APPLIANCE_SRC = 'Ramar et al. 2015, AASM / AADSM guideline (J Clin Sleep Med 11:773–827): custom, titratable appliance; follow-up sleep testing and periodic visits';
const PROTRUSIVE_RANGE: NumberField = {
  kind: 'number',
  key: 'protrusiveRange',
  abbr: 'Protrusive range',
  label: both('Maximum protrusive range of the jaw', 'مدى الحركة الأمامية القصوى للفك'),
  unit: 'mm',
  min: 3,
  max: 25,
  step: 0.5,
  source: 'Standard record item (measured before the appliance is made)',
};
const START_PCT: NumberField = {
  kind: 'number',
  key: 'startPct',
  abbr: 'Start %',
  label: both('Starting advancement (% of the protrusive range)', 'التقدّم الابتدائي (% من مدى الحركة الأمامية)'),
  unit: '%',
  min: 0,
  max: 100,
  step: 5,
  decimals: 0,
  source: 'Standard record item. The starting percentage varies between protocols, so the app gives it no norm',
};
const ADVANCEMENT_PCT: ComputedField = {
  kind: 'computed',
  key: 'advancementPct',
  abbr: 'Advancement %',
  label: both('Advancement now (% of the protrusive range)', 'التقدّم الآن (% من مدى الحركة الأمامية)'),
  unit: '%',
  min: 0,
  max: 150,
  decimals: 0,
  readOnly: true,
  from: ['advancement', 'protrusiveRange'],
  compute: (v) => (v.advancement !== undefined && v.protrusiveRange !== undefined && v.protrusiveRange > 0 ? (v.advancement / v.protrusiveRange) * 100 : undefined),
  source: 'Worked out: advancement ÷ protrusive range × 100, whole percent',
  docRules: ['Never typed and never stored; no norm (practice varies). A value over 100% means the advancement is larger than the recorded range: check both entries.'],
};
const AHI_APPLIANCE: NumberField = {
  kind: 'number',
  key: 'ahiAppliance',
  abbr: 'AHI with appliance',
  label: both('AHI with the appliance, from a follow-up sleep study (events per hour)', 'مؤشر AHI مع الجهاز، من دراسة نوم متابعة (حدث في الساعة)'),
  min: 0,
  max: 150,
  step: 0.1,
  source: APPLIANCE_SRC,
  docRules: ['The guideline names three targets: AHI under 5, AHI under 10, or more than 50% lower than before. Which one counts as success is the sleep physician’s and the dentist’s call.'],
  bands: [
    { when: { lt: Z.appliance.ahiUnder }, label: both('Under 5 with the appliance', 'أقل من 5 مع الجهاز'), tone: 'normal' },
    { when: { gte: Z.appliance.ahiUnder, lt: Z.appliance.ahiUnderLooser }, label: both('5 to under 10 with the appliance', '5 إلى أقل من 10 مع الجهاز'), tone: 'high' },
    { when: { gte: Z.appliance.ahiUnderLooser }, label: both('10 or more with the appliance', '10 فأكثر مع الجهاز'), tone: 'high' },
  ],
};
/** Percent lower than before the appliance: (before − with) ÷ before × 100. Negative = higher than before. */
export const ahiReduction = (before: number | undefined, withAppliance: number | undefined): number | undefined => (before !== undefined && withAppliance !== undefined && before > 0 ? ((before - withAppliance) / before) * 100 : undefined);
const AHI_CHANGE: ComputedField = {
  kind: 'computed',
  key: 'ahiChange',
  abbr: 'AHI change',
  label: both('AHI lower than before the appliance', 'انخفاض AHI عن ما قبل الجهاز'),
  unit: '%',
  min: -1000,
  max: 100,
  decimals: 1,
  readOnly: true,
  from: ['ahi', 'ahiAppliance'],
  compute: (v) => ahiReduction(v.ahi, v.ahiAppliance),
  source: APPLIANCE_SRC,
  docRules: [
    'Worked out: (AHI before − AHI with the appliance) ÷ AHI before × 100, one decimal. Needs an AHI before the appliance above 0. A negative value means the AHI is higher than before.',
    'The guideline’s response target is a reduction of more than 50%; exactly 50% is not “more than 50%”.',
  ],
  bands: [
    { when: { gt: Z.appliance.reductionOver }, label: both('More than 50% lower than before the appliance', 'أقل بأكثر من 50% عن ما قبل الجهاز'), tone: 'normal' },
    { when: { gte: 0, lte: Z.appliance.reductionOver }, label: both('Lower by 50% or less', 'أقل بنسبة 50% أو أقل'), tone: 'high' },
    { when: { lt: 0 }, label: both('Higher than before the appliance', 'أعلى من ما قبل الجهاز'), tone: 'flag' },
  ],
};
const sideEffectOptions: SelectField['options'] = [
  { value: 'toothSoreness', label: both('Tooth soreness', 'ألم في الأسنان') },
  { value: 'jawPain', label: both('Jaw or joint pain', 'ألم في الفك أو المفصل') },
  { value: 'muscleStiffness', label: both('Jaw muscle stiffness on waking', 'تيبس عضلات الفك عند الاستيقاظ') },
  { value: 'salivation', label: both('More saliva', 'زيادة اللعاب') },
  { value: 'dryMouth', label: both('Dry mouth', 'جفاف الفم') },
  { value: 'gumIrritation', label: both('Gum irritation', 'تهيج اللثة') },
  { value: 'biteChange', label: both('Bite feels different on waking', 'الإطباق مختلف عند الاستيقاظ') },
  { value: 'jointNoise', label: both('New joint noise', 'صوت جديد في المفصل') },
];
const symptomOptions: SelectField['options'] = [
  { value: 'snoring', label: both('Snoring', 'الشخير') },
  { value: 'observedApnoea', label: both('Breathing pauses seen', 'توقف التنفس الملاحَظ') },
  { value: 'sleepiness', label: both('Daytime sleepiness', 'النعاس النهاري') },
  { value: 'morningHeadache', label: both('Morning headache', 'صداع الصباح') },
  { value: 'wakeTired', label: both('Wakes up unrefreshed', 'يستيقظ غير مرتاح') },
  { value: 'dryMouth', label: both('Dry mouth on waking', 'جفاف الفم عند الاستيقاظ') },
];
const LOG_DATE: DateField = { kind: 'date', key: 'date', abbr: 'Date', label: both('Date of the visit', 'تاريخ الزيارة'), source: 'Standard record item' };
const LOG_ADVANCEMENT: NumberField = { kind: 'number', key: 'advance', abbr: 'Advancement', label: both('Advancement at this visit', 'التقدّم في هذه الزيارة'), unit: 'mm', min: 0, max: 25, step: 0.5, source: 'Standard record item' };
const LOG_SYMPTOMS: SelectField = { kind: 'select', key: 'symptoms', abbr: 'Symptoms', label: both('Symptoms still present', 'الأعراض المتبقية'), multi: true, source: 'Standard record item', options: symptomOptions };
const LOG_SIDE_EFFECTS: SelectField = { kind: 'select', key: 'sideEffects', abbr: 'Side effects', label: both('Side effects', 'الآثار الجانبية'), multi: true, source: 'Standard record item; the guideline asks for periodic dental follow-up (Ramar et al. 2015)', options: sideEffectOptions };
const TITRATION_LOG: RepeatField = {
  kind: 'repeat',
  key: 'titrationLog',
  label: both('Titration log', 'سجل المعايرة'),
  itemLabel: both('Visit', 'زيارة'),
  max: 12,
  fields: [LOG_DATE, LOG_ADVANCEMENT, LOG_SYMPTOMS, LOG_SIDE_EFFECTS],
  heading: (g, i): L10n => {
    const d = typeof g.date === 'string' && g.date ? g.date : '';
    const a = typeof g.advance === 'number' ? ` · ${g.advance} mm` : '';
    const aAr = typeof g.advance === 'number' ? ` · ${g.advance} مم` : '';
    return both(d ? `Visit ${i + 1}: ${d}${a}` : `Visit ${i + 1}${a}`, d ? `الزيارة ${i + 1}: ${d}${aAr}` : `الزيارة ${i + 1}${aAr}`);
  },
};

/** Quiet prompts: a screen is not a diagnosis, and factors the measurements already show. */
export function sleepReview(d: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const picked = (d.stopbang && typeof d.stopbang === 'object' ? (d.stopbang as Record<string, boolean>) : {});
  const total = Object.values(picked).filter(Boolean).length;
  const bmi = bmiOf(d);
  if (bmi !== undefined && bmi > Z.bmi.over35 && !picked.bmi) notes.push({ key: 'bmi', tone: 'info', text: both('BMI is over 35: the BMI screening factor is not ticked', 'مؤشر الكتلة فوق 35: لم يُحدَّد عامل المؤشر في الفحص') });
  if (typeof d.neck === 'number' && d.neck > Z.neckAbove && !picked.neck) notes.push({ key: 'neck', tone: 'info', text: both('Neck circumference is over 40 cm: the neck screening factor is not ticked', 'محيط الرقبة فوق 40 سم: لم يُحدَّد عامل الرقبة في الفحص') });
  if (total >= Z.riskCount.severalFrom && d.ahi === undefined) notes.push({ key: 'study', tone: 'info', text: both('No sleep study recorded: a screening score is not a diagnosis', 'لا توجد دراسة نوم مسجلة: نتيجة الفحص ليست تشخيصًا') });
  const adv = typeof d.advancement === 'number' ? d.advancement : undefined;
  const range = typeof d.protrusiveRange === 'number' ? d.protrusiveRange : undefined;
  if (adv !== undefined && range !== undefined && adv > range) notes.push({ key: 'advancement', tone: 'info', text: both('The advancement is larger than the recorded protrusive range: check both entries', 'التقدّم أكبر من مدى الحركة الأمامية المسجل: يُرجى مراجعة القيمتين') });
  const before = typeof d.ahi === 'number' ? d.ahi : undefined;
  const during = typeof d.ahiAppliance === 'number' ? d.ahiAppliance : undefined;
  if (during !== undefined && before === undefined) notes.push({ key: 'noBaseline', tone: 'info', text: both('AHI with the appliance is entered but the AHI before it is not: the change cannot be worked out', 'أُدخل AHI مع الجهاز لكن AHI قبله غير مُدخل: لا يمكن حساب التغيّر') });
  if (before !== undefined && during !== undefined) {
    const cut = ahiReduction(before, during);
    const under5 = during < Z.appliance.ahiUnder;
    const under10 = during < Z.appliance.ahiUnderLooser;
    const half = cut !== undefined && cut > Z.appliance.reductionOver;
    const word = (ok: boolean) => ({ en: ok ? 'met' : 'not met', ar: ok ? 'تحقق' : 'لم يتحقق' });
    notes.push({
      key: 'applianceResult',
      tone: under5 || under10 || half ? 'info' : 'flag',
      label: both('Appliance result', 'نتيجة الجهاز'),
      text: both(
        `Targets named in the AASM / AADSM guideline: AHI under 5 ${word(under5).en}; AHI under 10 ${word(under10).en}; more than 50% lower ${word(half).en}. Which target counts as success is for the dentist and the sleep physician; a follow-up sleep study confirms it`,
        `الأهداف المذكورة في إرشادات AASM / AADSM: AHI أقل من 5 ${word(under5).ar}؛ AHI أقل من 10 ${word(under10).ar}؛ انخفاض بأكثر من 50% ${word(half).ar}. تحديد هدف النجاح يعود للطبيب وطبيب النوم؛ ودراسة نوم متابعة تؤكده`,
      ),
      suggest: [plan('Monitoring', 'Follow-up sleep study')],
    });
  }
  return notes;
}

export const SLEEP_SCHEMA: WidgetSchema = {
  id: 'sleepScreen',
  version: 1,
  title: both('Sleep screening', 'فحص النوم'),
  slideTitle: both('Sleep apnoea screening', 'فحص انقطاع النفس أثناء النوم'),
  standard: both('General OSA risk-factor count, Epworth total bands, Mallampati, WHO BMI groups, AASM AHI groups and the AASM / AADSM oral appliance targets', 'عدد عوامل الخطر العامة ونطاقات مجموع إبوورث وMallampati وفئات BMI لمنظمة الصحة العالمية وفئات AHI لـ AASM وأهداف الجهاز الفموي حسب AASM / AADSM'),
  review: sleepReview,
  // sleepReview words fixed thresholds (BMI over 35, neck over 40 cm, the AHI targets): these readings keep the standard limits
  fixedReads: ['bmi', 'neck', 'ahi', 'ahiAppliance', 'ahiChange'],
  sections: [
    { id: 'screen', title: both('Screening', 'الفحص'), fields: [RISK_COUNT, ESS, MALLAMPATI] },
    { id: 'body', title: both('Body measures', 'قياسات الجسم'), fields: [HEIGHT, WEIGHT, BMI, NECK] },
    { id: 'study', title: both('Sleep study', 'دراسة النوم'), fields: [AHI] },
    { id: 'appliance', title: both('Oral appliance', 'الجهاز الفموي'), fields: [PROTRUSIVE_RANGE, START_PCT, ADVANCEMENT, ADVANCEMENT_PCT, TITRATION, TITRATION_LOG, AHI_APPLIANCE, AHI_CHANGE] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: SLEEP_SCHEMA,
  pages: sectionPages,
  norms: {
    title: 'Sleep screening (`sleepScreen`)',
    order: 180,
    rows: [
      ...describeSections('sleepScreen', SLEEP_SCHEMA.sections),
      row('sleepScreen', 'prompts', 'Prompts', '', '', [
        rule('BMI over 35 and the BMI factor not ticked', 'BMI is over 35: the factor is not ticked', 'info'),
        rule('neck over 40 cm and the neck factor not ticked', 'Neck circumference is over 40 cm: the factor is not ticked', 'info'),
        rule('risk-factor count 3 or more and no AHI', 'No sleep study recorded: a screening score is not a diagnosis', 'info'),
        rule('advancement larger than the protrusive range', 'The advancement is larger than the recorded protrusive range: check both entries', 'info'),
        rule('AHI with the appliance entered, AHI before it missing', 'The change cannot be worked out', 'info'),
      ], 'Standard record prompts', ['Prompts appear only in the form.']),
      row('sleepScreen', 'applianceResult', 'Appliance result (printed on the slide)', '', '', [
        rule(`AHI with the appliance < ${Z.appliance.ahiUnder}`, 'Target “AHI under 5”: met', 'info'),
        rule(`AHI with the appliance < ${Z.appliance.ahiUnderLooser}`, 'Target “AHI under 10”: met', 'info'),
        rule(`AHI lower by more than ${Z.appliance.reductionOver}%`, 'Target “more than 50% lower”: met', 'info', ['Plan · Monitoring: Follow-up sleep study']),
        rule('none of the three targets met', 'Printed as a flagged line', 'flag', ['Plan · Monitoring: Follow-up sleep study']),
      ], APPLIANCE_SRC, ['The guideline says treatment success is usually defined as a post-treatment AHI under 5 or a reduction of more than 50%, and lists AHI under 10 as another target; it does not choose one. The app therefore reports all three and leaves “success” to the dentist and sleep physician. A follow-up sleep study to confirm efficacy is the guideline’s suggestion to sleep physicians.']),
    ],
    confirm: [
      { item: 'OSA risk-factor count: licence and cut-offs', question: 'The licensed eight-item screening tool is no longer shown or named. The app counts the same eight plain factors in our own words (as you decided), with the cut-offs 3 and 5 and the limits BMI over 35, age over 50, neck over 40 cm, which come from the validation papers of that tool. Is it acceptable that these numbers match, or should they be different (a different count, or other limits)? Old saved answers are kept and still count.' },
      { item: 'Epworth licence', question: 'Epworth questions are licensed (Mapi Research Trust). The app records only the total from the patient’s own form. Agree?' },
      { item: 'Epworth, AHI, BMI, neck bands', question: 'Epworth 11 / 13 / 16; AHI 5 / 15 / 30 (from, not including the upper limit); BMI WHO groups; neck over 40 cm. Agree?' },
      { item: 'Oral appliance targets', question: 'AHI with the appliance under 5, under 10, or more than 50% lower than before (the targets the AASM / AADSM guideline names). The app reports all three and does not pick “success”. Agree? The starting advancement % has no norm because protocols differ.' },
    ],
    notes: {
      'sleepScreen.stopbang': 'The stored key is still `stopbang` so saved cases keep working; the wording is ours. The licence question is in the table of questions.',
      'sleepScreen.ess': 'LICENCE: the questionnaire text is not reproduced; only the total is entered.',
      'sleepScreen.startPct': 'No norm: practice varies. Please confirm that recording it without a limit is enough.',
    },
  },
});
