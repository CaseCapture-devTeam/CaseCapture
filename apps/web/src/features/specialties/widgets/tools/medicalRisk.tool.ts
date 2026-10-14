/**
 * Medical risk (`medicalRisk`): ASA status, conditions, allergies and the readings that decide whether treatment goes ahead
 * (HbA1c, blood pressure, INR, trimester), with quiet prompts for entries that go with a chosen condition.
 */
import { both, type GroupNote, type NumberField, type SelectField, type Sug, type TextField, type WidgetSchema } from '../schema';
import { describeSections, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (widget: NormRow['widget'], key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget, key, measure, unit, normal, rules, source, notes });
const specOnly = (specialties: readonly string[], s: Sug): Sug => ({ ...s, specialties });

/* ============================================================ medical risk */

export const MEDICAL = {
  /** HbA1c (%): the usual treatment target, and the level from which elective surgery is usually deferred. */
  hba1c: { target: 7, deferFrom: 9 },
  /** Blood pressure (mmHg): elevated from, and the level from which elective dental treatment is deferred. */
  systolic: { elevatedFrom: 140, deferFrom: 180 },
  diastolic: { elevatedFrom: 90, deferFrom: 110 },
  /** INR from which invasive dental treatment is delayed (SDCEP 2022). */
  inrDelayFrom: 4,
} as const;
const M = MEDICAL;

const ASA_SOURCE = 'ASA Physical Status Classification System (American Society of Anesthesiologists, last approved 2020)';
const ASA: SelectField = {
  kind: 'select',
  key: 'asa',
  abbr: 'ASA',
  label: both('ASA physical status', 'الحالة البدنية ASA'),
  source: ASA_SOURCE,
  docRules: ['I is the expected answer for a fit patient; III to VI are flagged. Only I suggests a chip ("Fit & well", surgery only).'],
  options: [
    { value: 'I', label: both('ASA I: healthy', 'ASA I: سليم'), tone: 'normal', suggest: [specOnly(['surgery'], problem('Medical considerations', 'Fit & well'))] },
    { value: 'II', label: both('ASA II: mild systemic disease', 'ASA II: مرض جهازي خفيف') },
    { value: 'III', label: both('ASA III: severe systemic disease', 'ASA III: مرض جهازي شديد'), tone: 'flag' },
    { value: 'IV', label: both('ASA IV: severe disease, constant threat to life', 'ASA IV: مرض شديد وتهديد دائم للحياة'), tone: 'flag' },
    { value: 'V', label: both('ASA V: moribund', 'ASA V: في حالة احتضار'), tone: 'flag' },
    { value: 'VI', label: both('ASA VI: brain-dead organ donor', 'ASA VI: متبرع بأعضاء بموت دماغي'), tone: 'flag' },
  ],
};

const CONDITIONS: SelectField = {
  kind: 'select',
  key: 'conditions',
  abbr: 'Conditions',
  label: both('Key conditions and medicines', 'الحالات والأدوية الرئيسية'),
  multi: true,
  source: 'Standard medical-history screen',
  docRules: ['Anticoagulants / antiplatelets and antiresorptives are flagged. Chips go to the surgery specialty’s “Medical considerations” column and to the oral medicine “Risk factors” column.'],
  options: [
    { value: 'diabetes', label: both('Diabetes', 'السكري'), suggest: [specOnly(['surgery'], problem('Medical considerations', 'Diabetes'))] },
    { value: 'hypertension', label: both('Hypertension', 'ارتفاع ضغط الدم') },
    { value: 'anticoagulant', label: both('Anticoagulant / antiplatelet', 'مضاد تخثر / مضاد صفيحات'), tone: 'flag', suggest: [specOnly(['surgery'], problem('Medical considerations', 'Anticoagulant therapy'))] },
    { value: 'antiresorptive', label: both('Bisphosphonate / antiresorptive', 'بيسفوسفونات / مضاد ارتشاف'), tone: 'flag', suggest: [specOnly(['surgery'], problem('Medical considerations', 'Bisphosphonates'))] },
    { value: 'pregnancy', label: both('Pregnancy', 'الحمل') },
    { value: 'cardiac', label: both('Heart disease', 'مرض قلبي'), suggest: [specOnly(['surgery'], problem('Medical considerations', 'Cardiac history'))] },
    { value: 'immuno', label: both('Immunocompromised', 'نقص مناعة'), suggest: [specOnly(['surgery'], problem('Medical considerations', 'Immunocompromised')), specOnly(['oralmed'], problem('Risk factors', 'Immunosuppression'))] },
    { value: 'smoking', label: both('Smoker', 'مدخن'), suggest: [specOnly(['oralmed'], problem('Risk factors', 'Smoking'))] },
  ],
};

const HBA1C_SOURCE = 'ADA Standards of Care in Diabetes 2024 (Diabetes Care 47 Suppl 1); dental limit from Little & Falace, Dental Management of the Medically Compromised Patient, 9th ed. 2018';
const HBA1C: NumberField = {
  kind: 'number',
  key: 'hba1c',
  abbr: 'HbA1c',
  label: both('HbA1c', 'HbA1c'),
  unit: '%',
  min: 3,
  max: 20,
  step: 0.1,
  source: HBA1C_SOURCE,
  bands: [
    { when: { lt: M.hba1c.target }, label: both('At or below the usual 7% target', 'عند أو دون الهدف المعتاد 7%'), tone: 'normal' },
    { when: { gte: M.hba1c.target, lt: M.hba1c.deferFrom }, label: both('Above the usual target: physician advice may be wanted before elective surgery', 'فوق الهدف المعتاد: قد يلزم رأي الطبيب قبل الجراحة الاختيارية'), tone: 'high' },
    { when: { gte: M.hba1c.deferFrom }, label: both('Poorly controlled: elective surgery is usually deferred and the physician consulted', 'غير منضبط: تؤجَّل الجراحة الاختيارية عادةً ويُستشار الطبيب'), tone: 'flag' },
  ],
};
const BP_SOURCE = 'Little & Falace 2018 (dental treatment is deferred at 180/110 or higher); ACC/AHA 2017 (Whelton et al., Hypertension 2018;71:e13) for the 140/90 line';
const SYSTOLIC: NumberField = {
  kind: 'number',
  key: 'sys',
  layout: { pair: 'bp', caption: both('Systolic', 'الانقباضي'), title: both('Blood pressure (last reading)', 'ضغط الدم (آخر قراءة)') },
  abbr: 'SBP',
  label: both('Systolic blood pressure (last reading)', 'الضغط الانقباضي (آخر قراءة)'),
  unit: 'mmHg',
  min: 60,
  max: 260,
  step: 1,
  decimals: 0,
  source: BP_SOURCE,
  bands: [
    { when: { lt: M.systolic.elevatedFrom }, label: both('Below 140', 'أقل من 140'), tone: 'normal' },
    { when: { gte: M.systolic.elevatedFrom, lt: M.systolic.deferFrom }, label: both('Elevated: recheck; physician advice if it stays high', 'مرتفع: أعد القياس؛ ورأي الطبيب إن بقي مرتفعًا'), tone: 'high' },
    { when: { gte: M.systolic.deferFrom }, label: both('180 or more: defer elective dental treatment and seek medical advice', '180 فأكثر: أجِّل العلاج الاختياري واطلب رأي الطبيب'), tone: 'flag' },
  ],
};
const DIASTOLIC: NumberField = {
  kind: 'number',
  key: 'dia',
  layout: { pair: 'bp', caption: both('Diastolic', 'الانبساطي') },
  abbr: 'DBP',
  label: both('Diastolic blood pressure (last reading)', 'الضغط الانبساطي (آخر قراءة)'),
  unit: 'mmHg',
  min: 30,
  max: 160,
  step: 1,
  decimals: 0,
  source: BP_SOURCE,
  bands: [
    { when: { lt: M.diastolic.elevatedFrom }, label: both('Below 90', 'أقل من 90'), tone: 'normal' },
    { when: { gte: M.diastolic.elevatedFrom, lt: M.diastolic.deferFrom }, label: both('Elevated: recheck; physician advice if it stays high', 'مرتفع: أعد القياس؛ ورأي الطبيب إن بقي مرتفعًا'), tone: 'high' },
    { when: { gte: M.diastolic.deferFrom }, label: both('110 or more: defer elective dental treatment and seek medical advice', '110 فأكثر: أجِّل العلاج الاختياري واطلب رأي الطبيب'), tone: 'flag' },
  ],
};
const INR: NumberField = {
  kind: 'number',
  key: 'inr',
  abbr: 'INR',
  label: both('INR (warfarin-type drugs)', 'INR (أدوية من نوع الوارفارين)'),
  min: 0.5,
  max: 10,
  step: 0.1,
  source: 'SDCEP, Management of Dental Patients Taking Anticoagulants or Antiplatelet Drugs, 2nd ed. 2022',
  docRules: ['SDCEP: with an INR below 4 treat without interrupting the anticoagulant; at 4 or more delay invasive treatment. The INR should be checked within 24 hours (72 hours if it is stable).'],
  bands: [
    { when: { lt: M.inrDelayFrom }, label: both('Below 4: minor oral surgery can usually proceed without stopping the anticoagulant', 'أقل من 4: يمكن عادةً إجراء الجراحة الصغيرة دون إيقاف مضاد التخثر'), tone: 'normal' },
    { when: { gte: M.inrDelayFrom }, label: both('4 or more: delay invasive treatment and consult the physician', '4 فأكثر: أجِّل العلاج التداخلي واستشر الطبيب'), tone: 'flag', suggest: [specOnly(['surgery'], problem('Medical considerations', 'Anticoagulant therapy'))] },
  ],
};
const TRIMESTER: SelectField = {
  kind: 'select',
  key: 'trimester',
  abbr: 'Trimester',
  label: both('Pregnancy: trimester', 'الحمل: الثلث'),
  source: 'ACOG Committee Opinion 713 (2017); ADA oral health during pregnancy',
  docRules: ['The second trimester is the usual time for elective care and is shown as normal; first and third are flagged (urgent or short treatment preferred).'],
  options: [
    { value: '1', label: both('First (to 13 weeks)', 'الأول (حتى 13 أسبوعًا)'), tone: 'flag' },
    { value: '2', label: both('Second (14–27 weeks)', 'الثاني (14–27 أسبوعًا)'), tone: 'normal' },
    { value: '3', label: both('Third (28 weeks on)', 'الثالث (من 28 أسبوعًا)'), tone: 'flag' },
  ],
};
const ALLERGIES: TextField = { kind: 'text', key: 'allergies', abbr: 'Allergies', label: both('Allergies (drugs, latex…)', 'الحساسية (أدوية، لاتكس…)'), maxLength: 100, source: 'Standard medical-history item' };

/** Quiet prompts for entries that go with a chosen condition, and the antiresorptive caution. */
export function medicalReview(d: Record<string, unknown>): readonly GroupNote[] {
  const has = (c: string) => Array.isArray(d.conditions) && (d.conditions as string[]).includes(c);
  const notes: GroupNote[] = [];
  if (has('diabetes') && d.hba1c === undefined) notes.push({ key: 'hba1c', tone: 'info', text: both('Diabetes chosen: HbA1c not recorded', 'تم اختيار السكري: لم تُسجَّل HbA1c') });
  if (has('hypertension') && (d.sys === undefined || d.dia === undefined)) notes.push({ key: 'bp', tone: 'info', text: both('Hypertension chosen: blood pressure not fully recorded', 'تم اختيار ارتفاع الضغط: لم يُسجَّل الضغط كاملًا') });
  if (has('anticoagulant') && d.inr === undefined) notes.push({ key: 'inr', tone: 'info', text: both('Anticoagulant chosen: INR not recorded (needed for warfarin-type drugs, not for most direct oral anticoagulants)', 'تم اختيار مضاد تخثر: لم يُسجَّل INR (مطلوب للوارفارين وليس لمعظم مضادات التخثر الفموية المباشرة)') });
  if (has('pregnancy') && d.trimester === undefined) notes.push({ key: 'trimester', tone: 'info', text: both('Pregnancy chosen: trimester not recorded', 'تم اختيار الحمل: لم يُسجَّل الثلث') });
  if (has('antiresorptive')) {
    notes.push({
      key: 'mronj',
      tone: 'flag',
      label: both('Caution', 'تنبيه'),
      text: both('Antiresorptive therapy: risk of medication-related osteonecrosis of the jaw; consult the prescriber before extractions or implants', 'علاج مضاد للارتشاف: خطر نخر العظم الفكي المرتبط بالدواء؛ استشر الطبيب قبل الخلع أو الزرع'),
    });
  }
  return notes;
}

export const MEDICAL_SCHEMA: WidgetSchema = {
  id: 'medicalRisk',
  version: 1,
  title: both('Medical risk', 'المخاطر الطبية'),
  slideTitle: both('Medical risk summary', 'ملخص المخاطر الطبية'),
  standard: both('ASA physical status, ADA diabetes targets, SDCEP anticoagulant guidance and common dental blood-pressure limits', 'الحالة البدنية ASA، أهداف السكري، إرشادات SDCEP لمضادات التخثر وحدود الضغط المعتمدة في طب الأسنان'),
  review: medicalReview,
  // the INR, HbA1c and blood-pressure bands carry published thresholds with clinical advice (INR 4, HbA1c 7 and 9, 140/180, 90/110)
  fixedReads: ['hba1c', 'sys', 'dia', 'inr'],
  sections: [
    { id: 'status', title: both('Overall status', 'الحالة العامة'), fields: [ASA, CONDITIONS, ALLERGIES] },
    { id: 'values', title: both('Readings', 'القراءات'), fields: [HBA1C, SYSTOLIC, DIASTOLIC, INR, TRIMESTER] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: MEDICAL_SCHEMA,
  norms: {
    title: 'Medical risk (`medicalRisk`)',
    order: 130,
    rows: [
      ...describeSections('medicalRisk', MEDICAL_SCHEMA.sections),
      row('medicalRisk', 'prompts', 'Prompts for entries that go with a chosen condition', '', '', [
        rule('diabetes chosen, no HbA1c', 'HbA1c not recorded', 'info'),
        rule('hypertension chosen, pressure not complete', 'Blood pressure not fully recorded', 'info'),
        rule('anticoagulant chosen, no INR', 'INR not recorded', 'info'),
        rule('pregnancy chosen, no trimester', 'Trimester not recorded', 'info'),
        rule('antiresorptive chosen', 'Caution: medication-related osteonecrosis of the jaw; consult the prescriber', 'flag'),
      ], 'AAOMS position paper 2022 (Ruggiero et al., J Oral Maxillofac Surg 80:920–943) for the antiresorptive caution', ['Quiet prompts appear only in the form. The antiresorptive caution is written on the slide.']),
    ],
    confirm: [
      { item: 'INR limit', question: 'INR 4.0 or more flags “consult the physician” (SDCEP 2022: below 4 can proceed). Your usual limit may be 3.5. Which do you want?' },
      { item: 'HbA1c bands', question: 'Usual target 7%; from 9% elective surgery is “usually deferred”. Agree?' },
      { item: 'Blood pressure limits', question: 'Elevated from 140 / 90; defer elective treatment from 180 / 110. Agree?' },
      { item: 'Pregnancy', question: 'Second trimester is shown as normal; first and third are flagged. Agree?' },
    ],
    notes: {
      'medicalRisk.inr': 'The commonly cited limit differs: SDCEP 2022 says below 4; some older sources say 3.5. Please confirm.',
      'medicalRisk.hba1c': 'The 9% deferral line is a rule of thumb from dental medicine texts, not a single published limit. Please confirm.',
      'medicalRisk.sys': 'Please confirm the 140 and 180 limits.',
      'medicalRisk.dia': 'Please confirm the 90 and 110 limits.',
    },
  },
});
