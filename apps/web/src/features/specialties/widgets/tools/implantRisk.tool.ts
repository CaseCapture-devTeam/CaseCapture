/**
 * The implant esthetic risk and complexity record (`implantRisk`): twelve factors, each low / medium / high, and a PROPOSED
 * straightforward / advanced / complex class for the surgery and for the prosthetics that the dentist confirms.
 *
 * Licence rule: the ITI Esthetic Risk Assessment and the SAC Assessment tool are ITI / Quintessence material. The factor names are the
 * published method; every description below is ours, and the class rule is a rule of this app (see the review notes). It is NOT the
 * official ITI tool.
 */
import { both, type ComputedField, type L10n, type ProposalField, type SelectField, type Sug, type WidgetSchema } from '../schema';
import type { InputRefs } from '../inputs';
import { describeSections, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';

export const SAC_DISCLAIMER = 'Based on the ITI SAC classification / Esthetic Risk Assessment (not the official ITI tool)';
const ITI_ERA = 'ITI Esthetic Risk Assessment (Martin, Morton & Buser 2007, ITI Treatment Guide vol. 1, Quintessence); SAC Classification (Dawson & Chen 2009, Quintessence) https://www.iti.org/resources/sac-classification/';
const TARNOW = 'Tarnow, Magner & Fletcher 1992 (J Periodontol 63:995–996)';

export type Risk = 'low' | 'medium' | 'high';

interface Factor {
  key: string;
  label: L10n;
  abbr: string;
  low: L10n;
  medium: L10n;
  high: L10n;
  /** Which of the two proposals read it. */
  surgery: boolean;
  prosthetics: boolean;
  source: string;
  suggest?: { medium?: readonly Sug[]; high?: readonly Sug[] };
}

/** The twelve factors, in the order of the published assessment. */
export const FACTORS: readonly Factor[] = [
  { key: 'medical', abbr: 'Medical', label: both('Medical status', 'الحالة الطبية'), low: both('Healthy, nothing that affects healing', 'سليم: لا شيء يؤثر في الالتئام'), medium: both('A stable, well-controlled condition', 'حالة مستقرة ومضبوطة جيدًا'), high: both('A condition that lowers healing or immunity', 'حالة تخفض الالتئام أو المناعة'), surgery: true, prosthetics: true, source: ITI_ERA },
  { key: 'smoking', abbr: 'Smoking', label: both('Smoking', 'التدخين'), low: both('Does not smoke', 'لا يدخن'), medium: both('Light smoker (up to 10 a day)', 'مدخن خفيف (حتى 10 يوميًا)'), high: both('Heavy smoker (more than 10 a day)', 'مدخن شره (أكثر من 10 يوميًا)'), surgery: true, prosthetics: true, source: ITI_ERA },
  { key: 'expectations', abbr: 'Expectations', label: both('Patient\'s esthetic expectations', 'توقعات المريض الجمالية'), low: both('Low expectations', 'توقعات منخفضة'), medium: both('Medium expectations', 'توقعات متوسطة'), high: both('High, demanding expectations', 'توقعات عالية ومتطلبة'), surgery: true, prosthetics: true, source: ITI_ERA },
  { key: 'smileLine', abbr: 'Smile line', label: both('Smile line (lip line)', 'خط الابتسامة (خط الشفة)'), low: both('The gum is not shown', 'اللثة لا تظهر'), medium: both('Part of the papillae is shown', 'تظهر أجزاء من اللحمية'), high: both('A band of gum is shown', 'يظهر شريط من اللثة'), surgery: false, prosthetics: true, source: ITI_ERA },
  { key: 'phenotype', abbr: 'Phenotype', label: both('Gingival phenotype', 'النمط اللثوي'), low: both('Thick, flat gum', 'لثة سميكة ومسطحة'), medium: both('Medium thickness, moderate scallop', 'سماكة متوسطة، تقوس معتدل'), high: both('Thin, highly scalloped gum', 'لثة رقيقة شديدة التقوس'), surgery: true, prosthetics: true, source: ITI_ERA, suggest: { high: [{ target: 'problem', hint: 'Bone & soft tissue', text: 'Thin biotype' }] } },
  { key: 'crownShape', abbr: 'Crown shape', label: both('Shape of the crowns', 'شكل التيجان'), low: both('Rectangular', 'مستطيل'), medium: both('Slightly triangular', 'مثلث قليلًا'), high: both('Triangular', 'مثلث'), surgery: false, prosthetics: true, source: `${ITI_ERA} (two levels on the ITI form, rectangular and triangular; the “slightly triangular” medium level is the app's own)` },
  { key: 'infection', abbr: 'Infection', label: both('Infection at the implant site', 'التهاب في موضع الزرعة'), low: both('None', 'لا يوجد'), medium: both('Chronic', 'مزمن'), high: both('Acute', 'حاد'), surgery: true, prosthetics: false, source: ITI_ERA },
  { key: 'adjacentBone', abbr: 'Adjacent bone', label: both('Bone level at the neighbouring teeth', 'مستوى العظم عند الأسنان المجاورة'), low: both('Bone crest about 5 mm or less from the contact point', 'قمة العظم على بعد نحو 5 مم أو أقل من نقطة التماس'), medium: both('About 5.5 to 6.5 mm from the contact point', 'نحو 5.5 إلى 6.5 مم من نقطة التماس'), high: both('About 7 mm or more from the contact point', 'نحو 7 مم أو أكثر من نقطة التماس'), surgery: true, prosthetics: false, source: `${ITI_ERA}; ${TARNOW}` },
  { key: 'neighbours', abbr: 'Neighbours', label: both('Restorative status of the neighbouring teeth', 'الحالة الترميمية للأسنان المجاورة'), low: both('Unrestored', 'غير مرممة'), medium: both('Small restorations', 'ترميمات صغيرة'), high: both('Crowns or large restorations', 'تيجان أو ترميمات كبيرة'), surgery: false, prosthetics: true, source: ITI_ERA },
  { key: 'span', abbr: 'Span', label: both('Width of the gap', 'عرض الفراغ'), low: both('One tooth, 7 mm or more wide', 'سن واحد، عرضه 7 مم أو أكثر'), medium: both('One tooth, under 7 mm wide', 'سن واحد، عرضه أقل من 7 مم'), high: both('Two or more teeth', 'سنان أو أكثر'), surgery: true, prosthetics: true, source: ITI_ERA },
  { key: 'softTissue', abbr: 'Soft tissue', label: both('Soft-tissue anatomy', 'تشريح النسيج الرخو'), low: both('Intact', 'سليم'), medium: both('A small defect', 'عيب صغير'), high: both('A clear soft-tissue defect', 'عيب واضح في النسيج الرخو'), surgery: true, prosthetics: false, source: ITI_ERA },
  { key: 'boneAnatomy', abbr: 'Bone', label: both('Bone anatomy of the ridge', 'تشريح عظم الحافة'), low: both('No bone deficiency', 'لا نقص في العظم'), medium: both('Horizontal bone deficiency', 'نقص أفقي في العظم'), high: both('Vertical bone deficiency', 'نقص عمودي في العظم'), surgery: true, prosthetics: false, source: ITI_ERA, suggest: { medium: [{ target: 'problem', hint: 'Bone & soft tissue', text: 'Insufficient bone width' }], high: [{ target: 'problem', hint: 'Bone & soft tissue', text: 'Insufficient bone height' }] } },
];

const factorField = (f: Factor): SelectField => ({
  kind: 'select',
  key: f.key,
  abbr: f.abbr,
  label: f.label,
  source: f.source,
  options: [
    { value: 'low', label: both(`Low: ${f.low.en}`, `منخفض: ${f.low.ar}`), tone: 'normal' },
    { value: 'medium', label: both(`Medium: ${f.medium.en}`, `متوسط: ${f.medium.ar}`), ...(f.suggest?.medium ? { suggest: f.suggest.medium } : {}) },
    { value: 'high', label: both(`High: ${f.high.en}`, `مرتفع: ${f.high.ar}`), tone: 'flag', ...(f.suggest?.high ? { suggest: f.suggest.high } : {}) },
  ],
});

export type SacClass = 'straightforward' | 'advanced' | 'complex';

/**
 * The proposal for one side (surgery or prosthetics) from the factors that side reads: any high factor = complex; otherwise any medium
 * factor = advanced; otherwise straightforward (the ITI allows "straightforward" only with a low esthetic risk). `undefined` while a
 * factor of that side is not answered: nothing is guessed.
 */
export function sacProposal(answers: Readonly<Record<string, unknown>>, side: 'surgery' | 'prosthetics'): { value: SacClass; high: string[]; medium: string[] } | undefined {
  const mine = FACTORS.filter((f) => f[side]);
  const levels = mine.map((f) => answers[f.key]);
  if (levels.some((v) => v !== 'low' && v !== 'medium' && v !== 'high')) return undefined;
  const high = mine.filter((f) => answers[f.key] === 'high').map((f) => f.label.en);
  const medium = mine.filter((f) => answers[f.key] === 'medium').map((f) => f.label.en);
  return { value: high.length ? 'complex' : medium.length ? 'advanced' : 'straightforward', high, medium };
}

const inputsFor = (side: 'surgery' | 'prosthetics'): InputRefs =>
  Object.fromEntries(FACTORS.filter((f) => f[side]).map((f) => [f.key, { key: f.key, type: 'choice' as const, label: f.label }]));

const SAC_OPTIONS: ProposalField['options'] = [
  { value: 'straightforward', label: both('Straightforward', 'مباشر (Straightforward)'), tone: 'normal' },
  { value: 'advanced', label: both('Advanced', 'متقدم (Advanced)') },
  { value: 'complex', label: both('Complex', 'معقد (Complex)'), tone: 'flag' },
];

const sacField = (side: 'surgery' | 'prosthetics'): ProposalField => {
  const list = FACTORS.filter((f) => f[side]).map((f) => f.label.en).join(', ');
  return {
    kind: 'proposal',
    key: side === 'surgery' ? 'sacSurgery' : 'sacProsthetics',
    abbr: side === 'surgery' ? 'SAC surgery' : 'SAC prosthetics',
    label: side === 'surgery' ? both('Class for the surgery (esthetic risk part)', 'صنف الجراحة (جزء المخاطر الجمالية)') : both('Class for the prosthetics (esthetic risk part)', 'صنف التعويض (جزء المخاطر الجمالية)'),
    source: `${ITI_ERA}; rule of this app`,
    docRules: [
      `Reads these factors only (${list}); all of them must be answered.`,
      'COMPLEX if any of them is high; otherwise ADVANCED if any is medium; otherwise STRAIGHTFORWARD. The ITI allows "straightforward" only with a low esthetic risk.',
      'The official SAC also weighs the procedure itself (grafting, number of implants, timing…): the dentist should raise the class when the procedure needs it. The dentist always confirms; slides print only the dentist\'s choice.',
    ],
    options: SAC_OPTIONS,
    inputs: inputsFor(side),
    propose: (x) => {
      const p = sacProposal(x, side);
      if (!p) return undefined;
      const why = p.high.length
        ? both(`high: ${p.high.join(', ')}`, `مرتفع: ${FACTORS.filter((f) => p.high.includes(f.label.en)).map((f) => f.label.ar).join('، ')}`)
        : p.medium.length
          ? both(`medium: ${p.medium.join(', ')}`, `متوسط: ${FACTORS.filter((f) => p.medium.includes(f.label.en)).map((f) => f.label.ar).join('، ')}`)
          : both('every factor is low', 'كل العوامل منخفضة');
      return { value: p.value, reason: why };
    },
  };
};

const ALL_FACTOR_INPUTS: InputRefs = Object.fromEntries(FACTORS.map((f) => [f.key, { key: f.key, type: 'choice' as const, optional: true }]));

const countField = (key: 'highCount' | 'mediumCount', level: 'high' | 'medium'): ComputedField => ({
  kind: 'computed',
  key,
  readOnly: true,
  decimals: 0,
  abbr: level === 'high' ? 'High' : 'Medium',
  label: level === 'high' ? both('Factors rated high', 'عوامل مصنفة مرتفعة') : both('Factors rated medium', 'عوامل مصنفة متوسطة'),
  min: 0,
  max: 12,
  from: [],
  inputs: ALL_FACTOR_INPUTS,
  compute: (_v, x) => (FACTORS.some((f) => typeof x[f.key] === 'string') ? FACTORS.filter((f) => x[f.key] === level).length : undefined),
  source: 'Count of the answers above',
  bands: level === 'high' ? [{ when: { gte: 1 }, label: both('At least one high-risk factor: "straightforward" is not usual', 'عامل مرتفع الخطورة واحد على الأقل: ليس معتادًا وصف الحالة بالمباشرة'), tone: 'flag' }] : undefined,
});

export const IMPLANT_RISK_SCHEMA: WidgetSchema = {
  id: 'implantRisk',
  version: 1,
  title: both('Implant esthetic risk and complexity', 'المخاطر الجمالية وتعقيد الزرعة'),
  slideTitle: both('Implant esthetic risk and complexity', 'المخاطر الجمالية وتعقيد الزرعة'),
  standard: both(SAC_DISCLAIMER, 'مبني على تصنيف ITI SAC / تقييم المخاطر الجمالية (وليس أداة ITI الرسمية)'),
  sections: [
    { id: 'factors', title: both('Twelve esthetic risk factors', 'اثنا عشر عامل خطورة جمالية'), fields: FACTORS.map(factorField) },
    { id: 'class', title: both('Overall class (proposal)', 'الصنف العام (اقتراح)'), fields: [countField('highCount', 'high'), countField('mediumCount', 'medium'), sacField('surgery'), sacField('prosthetics')] },
  ],
};

const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'implantRisk', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

export const IMPLANT_RISK_NORM_ROWS: NormRow[] = [
  ...describeSections('implantRisk', IMPLANT_RISK_SCHEMA.sections),
  row(
    'sacRule',
    'Which factors each class reads',
    '',
    '',
    [
      rule(`surgery: ${FACTORS.filter((f) => f.surgery).map((f) => f.label.en).join(', ')}`, 'any high → Complex; else any medium → Advanced; else Straightforward', ''),
      rule(`prosthetics: ${FACTORS.filter((f) => f.prosthetics).map((f) => f.label.en).join(', ')}`, 'the same rule', ''),
    ],
    `${ITI_ERA}; rule of this app`,
    [`Label shown with the record: "${SAC_DISCLAIMER}".`],
  ),
];

export const IMPLANT_RISK_CONFIRM: { widget: 'implantRisk'; item: string; question: string }[] = [
  { widget: 'implantRisk', item: 'Class rule', question: 'Complex if any factor is high, advanced if any is medium, straightforward only if all are low. This is the app\'s own rule; the ITI gives no formula. Agree?' },
  { widget: 'implantRisk', item: 'Which factors count for surgery and for prosthetics', question: 'Surgery reads medical status, smoking, expectations, gingival phenotype, infection, neighbouring bone level, width of the gap, soft tissue, bone. Prosthetics reads medical status, smoking, expectations, smile line, phenotype, crown shape, neighbouring restorations, width of the gap. Agree?' },
  { widget: 'implantRisk', item: 'Medium and high descriptions', question: 'The ITI form has two or three levels per factor with its own wording; ours are shorter and where the ITI has no middle level we wrote one (medical status, neighbours, soft tissue, and the crown shape: “slightly triangular” is our own medium level between rectangular and triangular). Please check each description, the crown-shape medium level especially.' },
  { widget: 'implantRisk', item: 'Numbers in the descriptions', question: 'Bone crest to contact point: 5 mm or less / 5.5–6.5 / 7 or more (Tarnow 1992 and the ITI table); gap: 7 mm; smoking: 10 a day. Agree?' },
  { widget: 'implantRisk', item: 'Licence', question: 'The record is labelled "Based on the ITI SAC classification / Esthetic Risk Assessment (not the official ITI tool)" and all wording is ours. Do you want written confirmation from the ITI before release?' },
];

export const IMPLANT_RISK_NORM_NOTES: Record<string, string> = {
  'implantRisk.sacSurgery': 'The ITI SAC also depends on the procedure (grafting, timing, number of implants), which this record does not hold; raise the class yourself when needed.',
  'implantRisk.adjacentBone': 'Tarnow 1992: the papilla is present in nearly all sites when the bone is 5 mm or less from the contact point.',
};

export const tool: ClinicalTool = schemaTool({
  schema: IMPLANT_RISK_SCHEMA,
  norms: { title: 'Implant esthetic risk and complexity (`implantRisk`)', order: 95, rows: IMPLANT_RISK_NORM_ROWS, confirm: IMPLANT_RISK_CONFIRM, notes: IMPLANT_RISK_NORM_NOTES },
});
