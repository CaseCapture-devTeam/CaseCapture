/**
 * Six more clinical records, all declared as data: shade guide, medical risk, children's caries risk, smile design, jaw joint exam and
 * sleep screening. Every number and sentence is here with its source. Where a published instrument is not freely reusable its text is
 * NOT reproduced (see the notes on `sleepScreen`); where a limit is a rule of thumb it says "please confirm" in the review document.
 * The app describes the readings; "consistent with …" is the strongest wording it ever uses for a category.
 */
import { both, type Band, type ComputedField, type GroupNote, type NumberField, type ScoreField, type SelectField, type Sug, type TextField, type ToothPickerField, type WidgetSchema } from './schema';
import { describeSections, plan, problem, finding, type NormRow } from './normsKit';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (widget: NormRow['widget'], key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget, key, measure, unit, normal, rules, source, notes });
const specOnly = (specialties: readonly string[], s: Sug): Sug => ({ ...s, specialties });

/* ============================================================ shade guide */

export const SHADE_TABS = {
  classical: ['A1', 'A2', 'A3', 'A3.5', 'A4', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D2', 'D3', 'D4'],
  master3d: ['0M1', '0M2', '0M3', '1M1', '1M2', '2L1.5', '2L2.5', '2M1', '2M2', '2M3', '2R1.5', '2R2.5', '3L1.5', '3L2.5', '3M1', '3M2', '3M3', '3R1.5', '3R2.5', '4L1.5', '4L2.5', '4M1', '4M2', '4M3', '4R1.5', '4R2.5', '5M1', '5M2', '5M3'],
  bleach: ['BL1', 'BL2', 'BL3', 'BL4'],
  stump: ['ND1', 'ND2', 'ND3', 'ND4', 'ND5', 'ND6', 'ND7', 'ND8', 'ND9'],
} as const;
const ALL_SHADES = [...SHADE_TABS.classical, ...SHADE_TABS.master3d, ...SHADE_TABS.bleach, ...SHADE_TABS.stump];

/** "a2", " A 2 " → "A2"; a name that is not a standard tab → undefined (the dentist may still write it). */
export function canonicalShade(text: string): string | undefined {
  const k = text.replace(/\s+/g, '').toUpperCase();
  return ALL_SHADES.find((s) => s.toUpperCase() === k);
}

const SHADE_SOURCE = 'VITA Zahnfabrik shade guides (VITA classical A1–D4, VITA SYSTEM 3D-MASTER, bleached shades); Ivoclar Natural Die material for stump shades';

const SHADE_TEETH: ToothPickerField = { kind: 'toothPicker', key: 'teeth', many: true, label: both('Teeth this shade is for', 'الأسنان التي ينطبق عليها اللون'), source: 'FDI two-digit notation' };
const SHADE_SYSTEM: SelectField = {
  kind: 'select',
  key: 'system',
  abbr: 'Guide',
  label: both('Shade guide', 'دليل الألوان'),
  source: SHADE_SOURCE,
  options: [
    { value: 'classical', label: both('VITA classical (A1–D4)', 'VITA الكلاسيكي (A1–D4)') },
    { value: 'master3d', label: both('VITA 3D-MASTER', 'VITA 3D-MASTER') },
    { value: 'other', label: both('Other guide', 'دليل آخر') },
  ],
};
const SHADE_TARGET: TextField = {
  kind: 'text',
  key: 'target',
  abbr: 'Target',
  label: both('Target shade (overall)', 'اللون المستهدف (عام)'),
  maxLength: 12,
  suggestions: [...SHADE_TABS.classical, ...SHADE_TABS.master3d, ...SHADE_TABS.bleach],
  source: SHADE_SOURCE,
  docRules: ['A recognised tab name (any letter case) suggests the same name for the Shade row of the plan; any other text is kept as typed and suggests nothing.'],
  suggest: (text) => {
    const tab = canonicalShade(text);
    return tab ? [plan('Shade', tab)] : [];
  },
};
const SHADE_TOOTH_SHADE: TextField = { kind: 'text', key: 'shade', abbr: 'Shade', label: both('Shade', 'اللون'), maxLength: 12, suggestions: [...SHADE_TABS.classical, ...SHADE_TABS.master3d, ...SHADE_TABS.bleach], source: SHADE_SOURCE };
const SHADE_STUMP: TextField = { kind: 'text', key: 'stump', abbr: 'Stump', label: both('Stump (die) shade', 'لون الدعامة'), maxLength: 12, suggestions: [...SHADE_TABS.stump], source: SHADE_SOURCE };
const SHADE_TRANSLUCENCY: SelectField = {
  kind: 'select',
  key: 'translucency',
  abbr: 'Translucency',
  label: both('Translucency', 'الشفافية'),
  source: 'Standard record item',
  options: [
    { value: 'low', label: both('Low (opaque)', 'منخفضة (معتم)') },
    { value: 'medium', label: both('Medium', 'متوسطة') },
    { value: 'high', label: both('High (incisal translucency)', 'عالية (شفافية قاطعة)') },
  ],
};
const SHADE_CHARACTER: TextField = { kind: 'text', key: 'characterisation', abbr: 'Characterisation', label: both('Characterisation (white spots, cracks, mamelons…)', 'التمييزات (بقع بيضاء، شقوق، حدبات…)'), maxLength: 120, source: 'Standard record item' };
const BLEACH_HISTORY: SelectField = {
  kind: 'select',
  key: 'bleaching',
  abbr: 'Bleaching',
  label: both('Bleaching history', 'سوابق التبييض'),
  source: 'Standard record item',
  options: [
    { value: 'none', label: both('None', 'لا يوجد') },
    { value: 'office', label: both('In-office', 'في العيادة') },
    { value: 'home', label: both('At home', 'منزلي') },
    { value: 'both', label: both('Both', 'كلاهما') },
  ],
};
const BLEACH_NOTES: TextField = { kind: 'text', key: 'bleachingNotes', abbr: 'Bleaching notes', label: both('Bleaching notes (when, product, result)', 'ملاحظات التبييض (متى، المنتج، النتيجة)'), maxLength: 120, source: 'Standard record item' };

export const SHADE_SCHEMA: WidgetSchema = {
  id: 'shade',
  version: 1,
  title: both('Shade guide', 'دليل درجات اللون'),
  slideTitle: both('Shade selection', 'اختيار اللون'),
  standard: both('VITA classical and 3D-MASTER tab names; no numeric norms', 'أسماء ألوان VITA الكلاسيكي و3D-MASTER؛ دون معايير رقمية'),
  sections: [
    { id: 'guide', title: both('Guide and target', 'الدليل واللون المستهدف'), fields: [SHADE_SYSTEM, SHADE_TARGET] },
    {
      id: 'teeth',
      title: both('Shade per tooth', 'اللون لكل سن'),
      fields: [
        {
          kind: 'repeat',
          key: 'records',
          label: both('Shades', 'الألوان'),
          itemLabel: both('Shade', 'لون'),
          max: 16,
          heading: (g, i) => {
            const shade = typeof g.shade === 'string' ? g.shade : '';
            const teeth = Array.isArray(g.teeth) ? (g.teeth as string[]).join(', ') : '';
            return both(`Shade ${i + 1}${shade ? ` — ${shade}` : ''}${teeth ? ` (${teeth})` : ''}`, `اللون ${i + 1}${shade ? ` — ${shade}` : ''}${teeth ? ` (${teeth})` : ''}`);
          },
          fields: [SHADE_TEETH, SHADE_TOOTH_SHADE, SHADE_STUMP, SHADE_TRANSLUCENCY, SHADE_CHARACTER],
        },
      ],
    },
    { id: 'bleaching', title: both('Bleaching', 'التبييض'), fields: [BLEACH_HISTORY, BLEACH_NOTES] },
  ],
};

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
  sections: [
    { id: 'status', title: both('Overall status', 'الحالة العامة'), fields: [ASA, CONDITIONS, ALLERGIES] },
    { id: 'values', title: both('Readings', 'القراءات'), fields: [HBA1C, SYSTOLIC, DIASTOLIC, INR, TRIMESTER] },
  ],
};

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

/* ============================================================ smile design */

export const SMILE = {
  /** Gingival display at a full smile (mm): over this is a "gummy" smile; below zero the lip covers part of the crowns. */
  gingivalDisplayMax: 3,
  /** Midline deviation (mm) accepted. */
  midlineMax: 2,
  /** Maxillary incisor display at rest (mm). */
  restDisplay: { low: 2, high: 4 },
  /** Difference between the right and left central gingival zeniths (mm). */
  zenithMax: 1,
  /** Width-to-length ratio of the central incisors (%). */
  ratio: { low: 75, high: 85 },
} as const;
const S = SMILE;
const SMILE_SRC_KOKICH = 'Kokich, Kiyak & Shapiro 1999 (J Esthet Dent 11:311–324)';

const SMILE_LINE: SelectField = {
  kind: 'select',
  key: 'smileLine',
  abbr: 'Smile line',
  label: both('Smile line', 'خط الابتسامة'),
  source: 'Tjan, Miller & The 1984 (J Prosthet Dent 51:24–28)',
  docRules: ['Low: under 75% of the incisor crowns show; average: 75–100%; high: all of the crown and some gingiva. High is flagged and suggests “Gummy smile”.'],
  options: [
    { value: 'low', label: both('Low (under 75% of the crowns)', 'منخفض (أقل من 75% من التيجان)') },
    { value: 'average', label: both('Average (75–100%)', 'متوسط (75–100%)'), tone: 'normal' },
    { value: 'high', label: both('High (gingiva shows)', 'مرتفع (تظهر اللثة)'), tone: 'flag', suggest: [problem('Esthetic concerns', 'Gummy smile')] },
  ],
};
const GINGIVAL_DISPLAY: NumberField = {
  kind: 'number',
  key: 'gingivalDisplay',
  abbr: 'Gingival display',
  label: both('Gingival display at a full smile', 'ظهور اللثة عند الابتسامة الكاملة'),
  unit: 'mm',
  min: -8,
  max: 12,
  step: 0.5,
  source: SMILE_SRC_KOKICH,
  docRules: ['Negative = the lip covers part of the upper incisors.'],
  bands: [
    { when: { gt: S.gingivalDisplayMax }, label: both('Excess gingival display (gummy smile)', 'ظهور زائد للثة (ابتسامة لثوية)'), tone: 'flag', suggest: [problem('Gingival / soft tissue', 'Excess gingival display'), problem('Esthetic concerns', 'Gummy smile')] },
    { when: { gte: 0, lte: S.gingivalDisplayMax }, label: both('Within 3 mm', 'ضمن 3 مم'), tone: 'normal' },
    { when: { lt: 0 }, label: both('Part of the upper incisors is covered by the lip', 'جزء من القواطع العلوية مغطى بالشفة'), tone: 'low' },
  ],
};
const MIDLINE: NumberField = {
  kind: 'number',
  key: 'midline',
  abbr: 'Midline',
  label: both('Dental midline deviation from the face', 'انحراف الخط الوسطي السني عن الوجه'),
  unit: 'mm',
  min: 0,
  max: 10,
  step: 0.5,
  source: SMILE_SRC_KOKICH,
  bands: [
    { when: { gt: S.midlineMax }, label: both('Midline deviation more than 2 mm', 'انحراف الخط الوسطي أكثر من 2 مم'), tone: 'high', suggest: [plan('Smile design', 'Correct midline')] },
    { when: { lte: S.midlineMax }, label: both('Within 2 mm', 'ضمن 2 مم'), tone: 'normal' },
  ],
};
const REST_DISPLAY: NumberField = {
  kind: 'number',
  key: 'restDisplay',
  abbr: 'Incisor display at rest',
  label: both('Upper incisor display at rest', 'ظهور القواطع العلوية في الراحة'),
  unit: 'mm',
  min: -3,
  max: 10,
  step: 0.5,
  norm: { low: S.restDisplay.low, high: S.restDisplay.high },
  source: 'Vig & Brundo 1978 (J Prosthet Dent 39:502–504); Sarver 2001',
  docRules: ['Depends on age and sex: it is larger in young women and shrinks with age.'],
  bands: [
    { at: 'low', label: both('Reduced incisor display at rest', 'ظهور قليل للقواطع في الراحة'), suggest: [plan('Smile design', 'Increase tooth display')] },
    { at: 'high', label: both('Increased incisor display at rest', 'ظهور زائد للقواطع في الراحة') },
  ],
};
const BUCCAL: SelectField = {
  kind: 'select',
  key: 'buccalCorridor',
  abbr: 'Buccal corridor',
  label: both('Buccal corridor', 'الممر الشدقي'),
  source: 'Moore et al. 2005 (Am J Orthod Dentofacial Orthop 127:208–213)',
  options: [
    { value: 'minimal', label: both('Minimal', 'ضئيل') },
    { value: 'average', label: both('Average', 'متوسط'), tone: 'normal' },
    { value: 'wide', label: both('Wide (dark space at the corners)', 'واسع (فراغ داكن عند الزوايا)'), tone: 'flag' },
  ],
};
const ZENITH: NumberField = {
  kind: 'number',
  key: 'zenithDiff',
  abbr: 'Zenith difference',
  label: both('Gingival zenith difference, right vs left central incisor', 'فرق ذروة اللثة بين القاطعين المركزيين'),
  unit: 'mm',
  min: 0,
  max: 5,
  step: 0.5,
  norm: { low: 0, high: S.zenithMax },
  source: 'Chu et al. 2009 (J Esthet Restor Dent 21:113–120)',
  bands: [{ at: 'high', label: both('Gingival zenith asymmetry', 'عدم تماثل ذروة اللثة'), tone: 'flag', suggest: [problem('Gingival / soft tissue', 'Uneven gingival levels'), finding('Uneven gingival levels')] }],
};
const INCISOR_W: NumberField = { kind: 'number', key: 'incisorW', abbr: 'W', label: both('Central incisor width', 'عرض القاطع المركزي'), unit: 'mm', min: 5, max: 14, step: 0.1, source: 'Standard measurement' };
const INCISOR_L: NumberField = { kind: 'number', key: 'incisorL', abbr: 'L', label: both('Central incisor length', 'طول القاطع المركزي'), unit: 'mm', min: 6, max: 16, step: 0.1, source: 'Standard measurement' };
const RATIO: ComputedField = {
  kind: 'computed',
  key: 'ratio',
  abbr: 'W/L',
  label: both('Width / length ratio', 'نسبة العرض إلى الطول'),
  unit: '%',
  min: 40,
  max: 140,
  decimals: 0,
  readOnly: true,
  from: ['incisorW', 'incisorL'],
  compute: (v) => (v.incisorW !== undefined && v.incisorL !== undefined && v.incisorL > 0 ? (v.incisorW / v.incisorL) * 100 : undefined),
  norm: { low: S.ratio.low, high: S.ratio.high },
  source: 'Sterrett et al. 1999 (J Clin Periodontol 26:153–157); Wolfart et al. 2005',
  docRules: ['Width ÷ length × 100, whole percent. A typical central incisor reads 75–85%.'],
  bands: [
    { at: 'low', label: both('Long, narrow central incisors', 'قواطع مركزية طويلة وضيقة') },
    { at: 'high', label: both('Short, wide central incisors', 'قواطع مركزية قصيرة وعريضة'), suggest: [problem('Esthetic concerns', 'Short teeth')] },
  ],
};
const RULE: SelectField = {
  kind: 'select',
  key: 'rule',
  abbr: 'Proportion rule',
  label: both('Proportion rule used', 'قاعدة التناسب المستخدمة'),
  source: 'Lombardi 1973 (J Prosthet Dent 29:358–382); Ward 2001 (the RED proportion)',
  options: [
    { value: 'golden', label: both('Golden proportion', 'النسبة الذهبية'), suggest: [plan('Smile design', 'Golden proportion')] },
    { value: 'red', label: both('RED proportion', 'نسبة RED') },
    { value: 'custom', label: both('Custom / none', 'مخصص / لا يوجد') },
  ],
};
const PROPORTION_NOTE: TextField = { kind: 'text', key: 'proportionNote', abbr: 'Proportions', label: both('Tooth proportion note', 'ملاحظة تناسب الأسنان'), maxLength: 120, source: 'Standard record item' };

export const SMILE_SCHEMA: WidgetSchema = {
  id: 'smileDesign',
  version: 1,
  title: both('Smile design', 'تصميم الابتسامة'),
  slideTitle: both('Smile analysis', 'تحليل الابتسامة'),
  standard: both('Kokich, Vig & Brundo, Sterrett and the other analyses named in each entry', 'Kokich وVig & Brundo وSterrett والتحليلات المذكورة في كل بند'),
  sections: [
    { id: 'lips', title: both('Lips and gingiva', 'الشفاه واللثة'), fields: [SMILE_LINE, GINGIVAL_DISPLAY, REST_DISPLAY, ZENITH] },
    { id: 'frame', title: both('Midline and corridors', 'الخط الوسطي والممرات'), fields: [MIDLINE, BUCCAL] },
    { id: 'teeth', title: both('Tooth proportions', 'تناسب الأسنان'), fields: [INCISOR_W, INCISOR_L, RATIO, RULE, PROPORTION_NOTE] },
  ],
};

/* ============================================================ jaw joint (TMD) exam */

export const TMD = {
  /** Unassisted maximum opening (mm): under `limited` is limited, under `borderline` is borderline. */
  opening: { limited: 35, borderline: 40 },
  /** Assisted opening (mm): under this is the limited-opening criterion of the DC/TMD. */
  assistedLimited: 40,
  /** Lateral and protrusive movements (mm): under these is reduced. */
  lateralMin: 7,
  protrusiveMin: 6,
  /** Numeric rating scale for pain. */
  pain: { mildTo: 4, moderateTo: 6 },
} as const;
const T = TMD;
const DCTMD = 'DC/TMD, Schiffman et al. 2014 (J Oral Facial Pain Headache 28:6–27)';

const openingField = (key: string, abbr: string, label: string, ar: string, bands?: Band[]): NumberField => ({ kind: 'number', key, abbr, label: both(label, ar), unit: 'mm', min: 0, max: 80, step: 1, decimals: 0, source: DCTMD, bands });
const PAIN_FREE: NumberField = openingField('painFree', 'Pain-free', 'Pain-free opening', 'الفتح دون ألم');
const MAX_OPEN: NumberField = openingField('maxOpening', 'Max opening', 'Maximum unassisted opening', 'أقصى فتح دون مساعدة', [
  { when: { lt: T.opening.limited }, label: both('Limited opening', 'فتح محدود'), tone: 'flag', suggest: [problem('Examination', 'Limited opening')] },
  { when: { gte: T.opening.limited, lt: T.opening.borderline }, label: both('Borderline: under the 40 mm commonly used', 'حدّي: أقل من 40 مم المستخدمة عادةً'), tone: 'low' },
  { when: { gte: T.opening.borderline }, label: both('Normal opening', 'فتح طبيعي'), tone: 'normal' },
]);
MAX_OPEN.docRules = ['Measured between the incisal edges plus the vertical overlap. The DC/TMD limited-opening criterion uses ASSISTED opening under 40 mm; for unassisted opening 35–40 mm are the commonly used cut-offs.'];
const ASSISTED: NumberField = openingField('assisted', 'Assisted', 'Maximum assisted opening', 'أقصى فتح بمساعدة', [
  { when: { lt: T.assistedLimited }, label: both('Under 40 mm: limited-opening criterion of the DC/TMD', 'أقل من 40 مم: معيار الفتح المحدود في DC/TMD'), tone: 'flag', suggest: [problem('Examination', 'Limited opening')] },
  { when: { gte: T.assistedLimited }, label: both('40 mm or more', '40 مم فأكثر'), tone: 'normal' },
]);
const excursion = (key: string, abbr: string, label: string, ar: string, min: number): NumberField => ({
  kind: 'number',
  key,
  abbr,
  label: both(label, ar),
  unit: 'mm',
  min: 0,
  max: 25,
  step: 1,
  decimals: 0,
  source: 'Okeson, Management of Temporomandibular Disorders and Occlusion, 8th ed. 2019',
  bands: [
    { when: { lt: min }, label: both(`Reduced (under ${min} mm)`, `منخفضة (أقل من ${min} مم)`), tone: 'low' },
    { when: { gte: min }, label: both(`${min} mm or more`, `${min} مم فأكثر`), tone: 'normal' },
  ],
});
const LATERAL_R = excursion('lateralR', 'Lateral R', 'Lateral movement to the right', 'الحركة الجانبية لليمين', T.lateralMin);
const LATERAL_L = excursion('lateralL', 'Lateral L', 'Lateral movement to the left', 'الحركة الجانبية لليسار', T.lateralMin);
const PROTRUSIVE = excursion('protrusive', 'Protrusive', 'Protrusive movement', 'الحركة الأمامية', T.protrusiveMin);
const PATTERN: SelectField = {
  kind: 'select',
  key: 'pattern',
  abbr: 'Pattern',
  label: both('Opening pattern', 'نمط الفتح'),
  source: DCTMD,
  docRules: ['Deviation = the jaw moves aside and comes back to the midline; deflection = it moves aside and stays.'],
  options: [
    { value: 'straight', label: both('Straight', 'مستقيم'), tone: 'normal' },
    { value: 'devR', label: both('Deviation to the right', 'انحراف لليمين'), tone: 'flag', suggest: [problem('Examination', 'Deviation on opening')] },
    { value: 'devL', label: both('Deviation to the left', 'انحراف لليسار'), tone: 'flag', suggest: [problem('Examination', 'Deviation on opening')] },
    { value: 'defR', label: both('Deflection to the right', 'انحياز لليمين'), tone: 'flag', suggest: [problem('Examination', 'Deflection on opening')] },
    { value: 'defL', label: both('Deflection to the left', 'انحياز لليسار'), tone: 'flag', suggest: [problem('Examination', 'Deflection on opening')] },
  ],
};
const sound = (key: string, label: string, ar: string): SelectField => ({
  kind: 'select',
  key,
  abbr: key,
  label: both(label, ar),
  source: DCTMD,
  options: [
    { value: 'none', label: both('None', 'لا يوجد'), tone: 'normal' },
    { value: 'click', label: both('Click', 'طقطقة'), tone: 'flag', suggest: [problem('Symptoms', 'Clicking')] },
    { value: 'crepitus', label: both('Crepitus', 'خشخشة'), tone: 'flag', suggest: [problem('Symptoms', 'Crepitus')] },
    { value: 'both', label: both('Click and crepitus', 'طقطقة وخشخشة'), tone: 'flag', suggest: [problem('Symptoms', 'Clicking'), problem('Symptoms', 'Crepitus')] },
  ],
});
const SOUND_R = sound('soundR', 'Joint sounds, right', 'أصوات المفصل، اليمين');
const SOUND_L = sound('soundL', 'Joint sounds, left', 'أصوات المفصل، اليسار');
const sites = (kind: 'muscle' | 'joint'): SelectField['options'] =>
  kind === 'muscle'
    ? [
        { value: 'masseterR', label: both('Masseter right', 'الماضغة اليمنى'), tone: 'flag', suggest: [problem('Examination', 'Masseter tenderness')] },
        { value: 'masseterL', label: both('Masseter left', 'الماضغة اليسرى'), tone: 'flag', suggest: [problem('Examination', 'Masseter tenderness')] },
        { value: 'temporalisR', label: both('Temporalis right', 'الصدغية اليمنى'), tone: 'flag', suggest: [problem('Examination', 'Temporalis tenderness')] },
        { value: 'temporalisL', label: both('Temporalis left', 'الصدغية اليسرى'), tone: 'flag', suggest: [problem('Examination', 'Temporalis tenderness')] },
      ]
    : [
        { value: 'tmjR', label: both('Joint right (lateral pole)', 'المفصل الأيمن (القطب الجانبي)'), tone: 'flag', suggest: [problem('Examination', 'Joint tenderness')] },
        { value: 'tmjL', label: both('Joint left (lateral pole)', 'المفصل الأيسر (القطب الجانبي)'), tone: 'flag', suggest: [problem('Examination', 'Joint tenderness')] },
      ];
const MUSCLE_PAIN: SelectField = { kind: 'select', key: 'musclePain', abbr: 'Muscle pain', label: both('Pain on palpation: muscles', 'ألم عند الجس: العضلات'), multi: true, source: DCTMD, options: sites('muscle') };
const MUSCLE_FAMILIAR: SelectField = {
  kind: 'select',
  key: 'muscleFamiliar',
  abbr: 'Familiar (muscle)',
  label: both('Familiar pain on palpation: muscles', 'ألم مألوف للمريض عند الجس: العضلات'),
  multi: true,
  source: DCTMD,
  docRules: ['Familiar pain = the patient recognises it as the pain they come for. It is the examination part of the DC/TMD myalgia criteria.'],
  options: sites('muscle').map((o) => ({ ...o, suggest: [] })),
};
const JOINT_PAIN: SelectField = { kind: 'select', key: 'jointPain', abbr: 'Joint pain', label: both('Pain on palpation: joints', 'ألم عند الجس: المفاصل'), multi: true, source: DCTMD, options: sites('joint') };
const JOINT_FAMILIAR: SelectField = {
  kind: 'select',
  key: 'jointFamiliar',
  abbr: 'Familiar (joint)',
  label: both('Familiar pain on palpation: joints', 'ألم مألوف للمريض عند الجس: المفاصل'),
  multi: true,
  source: DCTMD,
  options: sites('joint').map((o) => ({ ...o, suggest: [] })),
};
const PAIN_SCORE: NumberField = {
  kind: 'number',
  key: 'pain',
  abbr: 'Pain 0–10',
  label: both('Pain now (0–10)', 'الألم الآن (0–10)'),
  min: 0,
  max: 10,
  step: 1,
  decimals: 0,
  source: 'Serlin et al. 1995 (Pain 61:277–284); Boonstra et al. 2014 use 1–3 / 4–7 / 8–10 for chronic musculoskeletal pain',
  bands: [
    { when: { lte: 0 }, label: both('No pain', 'لا ألم'), tone: 'normal' },
    { when: { gte: 1, lte: T.pain.mildTo }, label: both('Mild (1–4)', 'خفيف (1–4)') },
    { when: { gte: T.pain.mildTo + 1, lte: T.pain.moderateTo }, label: both('Moderate (5–6)', 'متوسط (5–6)'), tone: 'high' },
    { when: { gt: T.pain.moderateTo }, label: both('Severe (7–10)', 'شديد (7–10)'), tone: 'flag' },
  ],
};
const HEADACHE: SelectField = {
  kind: 'select',
  key: 'headache',
  abbr: 'Headache',
  label: both('Headache', 'الصداع'),
  source: DCTMD,
  options: [
    { value: 'none', label: both('None', 'لا يوجد'), tone: 'normal' },
    { value: 'temporal', label: both('Temple area', 'منطقة الصدغ'), tone: 'flag', suggest: [problem('Symptoms', 'Headache')] },
    { value: 'other', label: both('Other area', 'منطقة أخرى'), tone: 'flag', suggest: [problem('Symptoms', 'Headache')] },
  ],
};
const PARAFUNCTION: SelectField = {
  kind: 'select',
  key: 'parafunction',
  abbr: 'Parafunction',
  label: both('Parafunction', 'العادات الوظيفية الشاذة'),
  multi: true,
  source: 'Standard record item',
  options: [
    { value: 'bruxism', label: both('Sleep bruxism', 'صرير الأسنان أثناء النوم'), tone: 'flag', suggest: [problem('Contributing factors', 'Bruxism')] },
    { value: 'clenching', label: both('Awake clenching', 'الضغط على الأسنان أثناء اليقظة'), tone: 'flag', suggest: [problem('Contributing factors', 'Clenching')] },
    { value: 'nails', label: both('Nail biting', 'قضم الأظافر') },
    { value: 'gum', label: both('Chewing gum', 'مضغ العلكة') },
  ],
};

/** "Consistent with …" impressions from the examination part of the DC/TMD criteria. The history part is the dentist's to confirm. */
export function tmdReview(d: Record<string, unknown>): readonly GroupNote[] {
  const list = (k: string) => (Array.isArray(d[k]) ? (d[k] as string[]) : []);
  const notes: GroupNote[] = [];
  const label = both('Consistent with', 'يتوافق مع');
  if (list('muscleFamiliar').length) {
    notes.push({
      key: 'myalgia',
      tone: 'flag',
      label,
      text: both('Myalgia (DC/TMD): familiar pain on palpation of a masseter or temporalis. The history criterion, pain modified by jaw movement or function, must also be met', 'ألم عضلي (DC/TMD): ألم مألوف عند جس الماضغة أو الصدغية. ويجب أيضًا تحقق معيار القصة: ألم يتأثر بحركة الفك أو وظيفته'),
      suggest: [problem('Diagnosis (DC/TMD)', 'Myalgia'), plan('Diagnosis', 'Myalgia')],
    });
  }
  if (list('jointFamiliar').length) {
    notes.push({
      key: 'arthralgia',
      tone: 'flag',
      label,
      text: both('Arthralgia (DC/TMD): familiar pain on palpation of the lateral pole. The history criterion, joint pain modified by movement or function, must also be met', 'ألم مفصلي (DC/TMD): ألم مألوف عند جس القطب الجانبي. ويجب أيضًا تحقق معيار القصة: ألم المفصل يتأثر بالحركة أو الوظيفة'),
      suggest: [problem('Diagnosis (DC/TMD)', 'Arthralgia'), plan('Diagnosis', 'Arthralgia')],
    });
  }
  const assisted = typeof d.assisted === 'number' ? d.assisted : undefined;
  if (assisted !== undefined && assisted < T.assistedLimited) {
    notes.push({
      key: 'limited',
      tone: 'flag',
      label,
      text: both('The limited-opening criterion of disc displacement without reduction (DC/TMD); it also needs a history of the jaw locking', 'معيار الفتح المحدود في انزياح القرص دون ارتداد (DC/TMD)؛ ويحتاج أيضًا إلى قصة انقفال الفك'),
    });
  }
  return notes;
}

export const TMD_SCHEMA: WidgetSchema = {
  id: 'tmdExam',
  version: 1,
  title: both('Jaw joint exam', 'فحص المفصل الفكي'),
  slideTitle: both('Jaw joint and muscle examination', 'فحص المفصل الفكي والعضلات'),
  standard: both('DC/TMD examination (Schiffman et al. 2014)', 'فحص DC/TMD (Schiffman وزملاؤه 2014)'),
  review: tmdReview,
  sections: [
    { id: 'movement', title: both('Movement', 'الحركة'), fields: [PAIN_FREE, MAX_OPEN, ASSISTED, LATERAL_R, LATERAL_L, PROTRUSIVE, PATTERN] },
    { id: 'sounds', title: both('Joint sounds', 'أصوات المفصل'), fields: [SOUND_R, SOUND_L] },
    { id: 'palpation', title: both('Palpation', 'الجس'), fields: [MUSCLE_PAIN, MUSCLE_FAMILIAR, JOINT_PAIN, JOINT_FAMILIAR] },
    { id: 'history', title: both('Pain and habits', 'الألم والعادات'), fields: [PAIN_SCORE, HEADACHE, PARAFUNCTION] },
  ],
};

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

/* ============================================================ the review document */

const SECTIONS_BY_WIDGET = [
  ['shade', SHADE_SCHEMA],
  ['medicalRisk', MEDICAL_SCHEMA],
  ['pedoRisk', PEDO_SCHEMA],
  ['smileDesign', SMILE_SCHEMA],
  ['tmdExam', TMD_SCHEMA],
  ['sleepScreen', SLEEP_SCHEMA],
] as const;

export const MORE_NORM_ROWS: NormRow[] = [
  ...SECTIONS_BY_WIDGET.flatMap(([id, schema]) => describeSections(id, schema.sections)),
  row('medicalRisk', 'prompts', 'Prompts for entries that go with a chosen condition', '', '', [
    rule('diabetes chosen, no HbA1c', 'HbA1c not recorded', 'info'),
    rule('hypertension chosen, pressure not complete', 'Blood pressure not fully recorded', 'info'),
    rule('anticoagulant chosen, no INR', 'INR not recorded', 'info'),
    rule('pregnancy chosen, no trimester', 'Trimester not recorded', 'info'),
    rule('antiresorptive chosen', 'Caution: medication-related osteonecrosis of the jaw; consult the prescriber', 'flag'),
  ], 'AAOMS position paper 2022 (Ruggiero et al., J Oral Maxillofac Surg 80:920–943) for the antiresorptive caution', ['Quiet prompts appear only in the form. The antiresorptive caution is written on the slide.']),
  row('pedoRisk', 'band', 'Caries risk band (from the three lists)', '', '', [
    rule(`a cavity / white spot, or ${CARIES.highFromFactors} or more risk factors`, 'High caries risk', 'flag', ['Problem · Caries risk: High risk', 'Plan · Preventive: Fluoride varnish']),
    rule('visible plaque, or 1–2 risk factors', 'Moderate caries risk', 'flag', ['Problem · Caries risk: Moderate risk', 'Plan · Preventive: Fluoride varnish']),
    rule('anything entered, none of the above', 'Low caries risk', '', ['Problem · Caries risk: Low risk']),
    rule('sugary snacks ticked', 'Frequent sugar intake / Diet advice', '', ['Problem · Caries risk: Frequent sugar intake', 'Plan · Preventive: Diet advice']),
    rule('sleeps with a sugary bottle ticked', 'Nighttime bottle', '', ['Problem · Caries risk: Nighttime bottle']),
    rule('plaque ticked', 'Poor plaque control', '', ['Problem · Caries risk: Poor plaque control']),
  ], AAPD, ['This band logic is the app’s own reading of the AAPD factor lists: the AAPD form leaves the overall call to the dentist. Protective factors are shown but never lower the band. Please confirm the rule, and that fluoride varnish may be suggested for moderate and high risk.']),
  row('tmdExam', 'impressions', 'Impressions (“consistent with …”)', '', '', [
    rule('familiar pain on a masseter or temporalis', 'Consistent with myalgia (examination part of the DC/TMD criteria)', 'flag', ['Problem · Diagnosis (DC/TMD): Myalgia', 'Plan · Diagnosis: Myalgia']),
    rule('familiar pain on a joint’s lateral pole', 'Consistent with arthralgia', 'flag', ['Problem · Diagnosis (DC/TMD): Arthralgia', 'Plan · Diagnosis: Arthralgia']),
    rule(`assisted opening < ${TMD.assistedLimited} mm`, 'The limited-opening criterion of disc displacement without reduction', 'flag'),
  ], DCTMD, ['The wording is never stronger than “consistent with”; the history criteria of the DC/TMD are the dentist’s to confirm and are said so in the sentence.']),
  row('sleepScreen', 'prompts', 'Prompts', '', '', [
    rule('BMI over 35 and the BMI factor not ticked', 'BMI is over 35: the factor is not ticked', 'info'),
    rule('neck over 40 cm and the neck factor not ticked', 'Neck circumference is over 40 cm: the factor is not ticked', 'info'),
    rule('STOP-BANG 3 or more and no AHI', 'No sleep study recorded: a screening score is not a diagnosis', 'info'),
  ], 'Standard record prompts', ['Prompts appear only in the form.']),
];

export const MORE_CONFIRM: { widget: NormRow['widget']; item: string; question: string }[] = [
  { widget: 'sleepScreen', item: 'STOP-BANG licence', question: 'STOP-Bang belongs to the University Health Network and its website asks for permission/licence. The app uses the eight screening factors in its own words with the published bands. Do you want to (a) obtain a licence, (b) keep our own-words factors, or (c) replace it with a plain risk-factor count?' },
  { widget: 'sleepScreen', item: 'Epworth licence', question: 'Epworth questions are licensed (Mapi Research Trust). The app records only the total from the patient’s own form. Agree?' },
  { widget: 'sleepScreen', item: 'Epworth, AHI, BMI, neck bands', question: 'Epworth 11 / 13 / 16; AHI 5 / 15 / 30 (from, not including the upper limit); BMI WHO groups; neck over 40 cm. Agree?' },
  { widget: 'medicalRisk', item: 'INR limit', question: 'INR 4.0 or more flags “consult the physician” (SDCEP 2022: below 4 can proceed). Your usual limit may be 3.5. Which do you want?' },
  { widget: 'medicalRisk', item: 'HbA1c bands', question: 'Usual target 7%; from 9% elective surgery is “usually deferred”. Agree?' },
  { widget: 'medicalRisk', item: 'Blood pressure limits', question: 'Elevated from 140 / 90; defer elective treatment from 180 / 110. Agree?' },
  { widget: 'medicalRisk', item: 'Pregnancy', question: 'Second trimester is shown as normal; first and third are flagged. Agree?' },
  { widget: 'pedoRisk', item: 'Caries risk band', question: 'High: a cavity or white spot, or 3 or more risk factors. Moderate: plaque or 1–2 factors. Protective factors never lower the band. Agree?' },
  { widget: 'pedoRisk', item: 'Dental age limit', question: 'A dental age more than 1 year from the chronological age is marked. Agree?' },
  { widget: 'smileDesign', item: 'Smile limits', question: 'Gingival display over 3 mm, midline over 2 mm, incisor display at rest 2–4 mm, zenith difference over 1 mm, width/length ratio 75–85%. Agree?' },
  { widget: 'tmdExam', item: 'Opening and movement limits', question: 'Unassisted opening under 35 mm limited, 35–40 borderline; assisted under 40 mm (DC/TMD); lateral under 7 mm and protrusive under 6 mm reduced. Agree?' },
  { widget: 'tmdExam', item: 'Pain bands', question: 'Pain 1–4 mild, 5–6 moderate, 7–10 severe (Serlin 1995). Agree?' },
  { widget: 'shade', item: 'Shade names', question: 'Standard VITA classical and 3D-MASTER tab names are suggested while typing; any other text is kept as typed. Agree?' },
];

export const MORE_NORM_NOTES: Record<string, string> = {
  'sleepScreen.stopbang': 'LICENCE QUESTION: see the first table. The item wording here is our own short wording of the eight published factors.',
  'sleepScreen.ess': 'LICENCE: the questionnaire text is not reproduced; only the total is entered.',
  'medicalRisk.inr': 'The commonly cited limit differs: SDCEP 2022 says below 4; some older sources say 3.5. Please confirm.',
  'medicalRisk.hba1c': 'The 9% deferral line is a rule of thumb from dental medicine texts, not a single published limit. Please confirm.',
  'medicalRisk.sys': 'Please confirm the 140 and 180 limits.',
  'medicalRisk.dia': 'Please confirm the 90 and 110 limits.',
  'tmdExam.maxOpening': 'Please confirm 35 / 40 mm for unassisted opening.',
  'smileDesign.gingivalDisplay': 'The 3 mm limit is a commonly used one; Kokich found dentists notice 2 mm and lay people 4 mm. Please confirm.',
  'smileDesign.restDisplay': 'Please confirm 2–4 mm (it depends on age and sex).',
};
