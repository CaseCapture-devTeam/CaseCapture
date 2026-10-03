/**
 * The abutment evaluation (`abutmentEval`): one group per tooth that may carry a crown, bridge or partial denture. The app works out the
 * crown-root ratio and PROPOSES favourable / questionable / poor; the dentist confirms. Every limit below has a named source or is
 * said to be a rule of this app in the review notes.
 */
import { both, type ComputedField, type GroupNote, type L10n, type NumberField, type ProposalField, type SelectField, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { implantPages } from '../repeatPages';

const SHILLINGBURG = 'Shillingburg et al., Fundamentals of Fixed Prosthodontics, 4th ed. 2012; Grossmann & Sadan 2005 (J Prosthet Dent 93:559–562) https://www.researchgate.net/publication/7798995_The_prosthodontic_concept_of_crown-to-root_ratio_A_review_of_the_literature';
const MILLER = 'Miller 1950 (Textbook of Periodontia, 3rd ed.); review: Advancements in methods of classification and measurement used to assess tooth mobility (PMC10779763) https://pmc.ncbi.nlm.nih.gov/articles/PMC10779763/';
const CHAPPLE = 'Chapple et al. 2018 (J Periodontol 89 Suppl 1:S74–S84) https://aap.onlinelibrary.wiley.com/doi/10.1002/JPER.17-0719';
const JULOSKI = 'Juloski et al. 2012 (J Endod 38:11–19), Ferrule effect: a literature review https://www.sciencedirect.com/science/article/abs/pii/S0099239911011496';

export const ABUTMENT_NORMS = {
  /** Crown : root (crown divided by the root inside bone): 2:3 or better is the ideal, 1:1 the lowest acceptable. */
  ratio: { ideal: 0.67, minimum: 1 },
  /** Healthy probing depth (mm) at most. */
  probingHealthy: 3,
  /** The app calls a probing depth of this much or more "deep": the periodontal condition is treated first. */
  probingDeep: 5,
  /** Ferrule (mm of sound tooth above the margin, all round) wanted. */
  ferrule: 1.5,
} as const;
const N = ABUTMENT_NORMS;

const TOOTH: ToothPickerField = { kind: 'toothPicker', key: 'tooth', label: both('Abutment tooth (FDI)', 'السن الداعم (FDI)'), source: 'FDI two-digit notation' };

const CROWN_LENGTH: NumberField = {
  kind: 'number',
  key: 'crownLength',
  abbr: 'Crown',
  label: both('Clinical crown (from the bone crest to the tip of the crown)', 'التاج السريري (من قمة العظم إلى طرف التاج)'),
  unit: 'mm',
  min: 1,
  max: 30,
  step: 0.5,
  source: SHILLINGBURG,
};
const ROOT_LENGTH: NumberField = {
  kind: 'number',
  key: 'rootLength',
  abbr: 'Root in bone',
  label: both('Root held by bone (from the bone crest to the apex)', 'الجذر المحاط بالعظم (من قمة العظم إلى الذروة)'),
  unit: 'mm',
  min: 1,
  max: 30,
  step: 0.5,
  source: SHILLINGBURG,
};

const RATIO: ComputedField = {
  kind: 'computed',
  key: 'ratio',
  abbr: 'Crown : root',
  label: both('Crown-root ratio (crown ÷ root)', 'نسبة التاج إلى الجذر (التاج ÷ الجذر)'),
  decimals: 2,
  min: 0.05,
  max: 30,
  readOnly: true,
  from: ['crownLength', 'rootLength'],
  compute: (v) => (v.crownLength !== undefined && v.rootLength !== undefined && v.rootLength > 0 ? v.crownLength / v.rootLength : undefined),
  source: SHILLINGBURG,
  docRules: [`Crown ÷ root, rounded to 2 digits. ${N.ratio.ideal} (about 2:3) or less is the ideal; up to ${N.ratio.minimum} (1:1) is the lowest acceptable; above ${N.ratio.minimum} is poor. The ratio is a guide only: published evidence for the exact limits is thin.`],
  bands: [
    { when: { lte: N.ratio.ideal }, label: both('About 2:3 or better: the ideal ratio', 'نحو 2:3 أو أفضل: النسبة المثالية'), tone: 'normal' },
    { when: { gt: N.ratio.ideal, lte: N.ratio.minimum }, label: both('Between 2:3 and 1:1: acceptable at the minimum', 'بين 2:3 و1:1: مقبولة كحد أدنى') },
    { when: { gt: N.ratio.minimum }, label: both('Worse than 1:1: a poor ratio for an abutment', 'أسوأ من 1:1: نسبة ضعيفة لسن داعم'), tone: 'flag' },
  ],
};

const MOBILITY: SelectField = {
  kind: 'select',
  key: 'mobility',
  abbr: 'Mobility',
  label: both('Mobility (Miller)', 'الحركة (Miller)'),
  source: MILLER,
  docRules: ['Grade 2 makes the abutment questionable; grade 3 makes it poor (rule of this app).'],
  options: [
    { value: '0', label: both('Grade 0: normal movement only', 'الدرجة 0: حركة طبيعية فقط'), tone: 'normal' },
    { value: '1', label: both('Grade 1: slightly more than normal', 'الدرجة 1: أكثر من الطبيعي قليلًا') },
    { value: '2', label: both('Grade 2: moderate sideways movement', 'الدرجة 2: حركة جانبية متوسطة') },
    { value: '3', label: both('Grade 3: severe, or the tooth moves up and down', 'الدرجة 3: شديدة، أو يتحرك السن عموديًا'), tone: 'flag' },
  ],
};

const PROBING: NumberField = {
  kind: 'number',
  key: 'probing',
  abbr: 'Probing',
  label: both('Deepest probing depth', 'أعمق عمق جسّ'),
  unit: 'mm',
  min: 0,
  max: 15,
  step: 0.5,
  source: CHAPPLE,
  docRules: [`${N.probingHealthy} mm or less is the healthy range (Chapple 2018). ${N.probingDeep} mm or more is called deep by this app and adds a "periodontally involved" chip (rule of this app).`],
  bands: [
    { when: { lte: N.probingHealthy }, label: both('Within the healthy range (3 mm or less)', 'ضمن المعدل الصحي (3 مم أو أقل)'), tone: 'normal' },
    { when: { gt: N.probingHealthy, lt: N.probingDeep }, label: both('Deeper than 3 mm', 'أعمق من 3 مم'), tone: 'high' },
    { when: { gte: N.probingDeep }, label: both('5 mm or more: periodontal treatment comes first', '5 مم أو أكثر: العلاج اللثوي أولًا'), tone: 'high', suggest: [{ target: 'problem', hint: 'Findings', text: 'Periodontally involved' }] },
  ],
};

const ENDO: SelectField = {
  kind: 'select',
  key: 'endo',
  abbr: 'Endo',
  label: both('Root canal status', 'حالة علاج الجذر'),
  source: 'Standard record item',
  docRules: ['A faulty root filling or a tooth that needs treatment makes the abutment questionable (rule of this app).'],
  options: [
    { value: 'vital', label: both('Vital, no root canal treatment', 'حي، دون علاج لبّي'), tone: 'normal' },
    { value: 'treatedSound', label: both('Root canal treated, good filling, no apical disease', 'معالج لبيًا، حشو جيد، دون مرض ذروي'), suggest: [{ target: 'problem', hint: 'Findings', text: 'Endodontically treated' }] },
    { value: 'treatedFaulty', label: both('Root canal treated, poor filling or apical disease: retreatment to consider', 'معالج لبيًا، حشو ضعيف أو مرض ذروي: يُدرس إعادة العلاج'), suggest: [{ target: 'problem', hint: 'Findings', text: 'Endodontically treated' }] },
    { value: 'needsTreatment', label: both('Needs root canal treatment', 'يحتاج علاجًا لبيًا') },
  ],
};

const REMAINING: SelectField = {
  kind: 'select',
  key: 'remaining',
  abbr: 'Structure',
  label: both('Coronal tooth structure left', 'بنية التاج المتبقية'),
  source: 'Standard record item',
  docRules: ['One wall or none left makes the abutment questionable and suggests "insufficient tooth structure" (rule of this app).'],
  options: [
    { value: 'walls3', label: both('Three or four walls left', 'بقي ثلاثة جدران أو أربعة'), tone: 'normal' },
    { value: 'walls2', label: both('Two walls left', 'بقي جداران') },
    { value: 'walls1', label: both('One wall left', 'بقي جدار واحد'), suggest: [{ target: 'problem', hint: 'Findings', text: 'Insufficient tooth structure' }] },
    { value: 'none', label: both('No coronal structure: a build-up is needed', 'لا بنية تاجية: يلزم بناء'), suggest: [{ target: 'problem', hint: 'Findings', text: 'Insufficient tooth structure' }] },
  ],
};

const FERRULE: NumberField = {
  kind: 'number',
  key: 'ferrule',
  abbr: 'Ferrule',
  label: both('Ferrule (sound tooth above the margin, all round)', 'الطوق Ferrule (بنية سليمة فوق الحد، على كامل المحيط)'),
  unit: 'mm',
  min: 0,
  max: 8,
  step: 0.5,
  source: JULOSKI,
  docRules: [`The review found 1.5 to 2 mm of ferrule helps; this app uses ${N.ferrule} mm as the lower limit (please confirm 1.5 or 2).`],
  bands: [
    { when: { lt: N.ferrule }, label: both('Less than 1.5 mm: crown lengthening or extrusion is often considered', 'أقل من 1.5 مم: يُدرس عادةً إطالة التاج أو السحب التقويمي'), tone: 'low' },
    { when: { gte: N.ferrule }, label: both('1.5 mm or more of ferrule', '1.5 مم أو أكثر من الطوق'), tone: 'normal' },
  ],
};

export type AbutmentGrade = 'favourable' | 'questionable' | 'poor';

/** The proposal of one abutment: the worst factor decides. Pure, so the tests can walk every rule. */
export function abutmentGrade(x: { ratio: number; mobility: string; probing?: number; endo?: string; remaining?: string; ferrule?: number }): { grade: AbutmentGrade; reasons: L10n[] } {
  const poor: L10n[] = [];
  const doubtful: L10n[] = [];
  const ratio = Math.round(x.ratio * 100) / 100; // the same rounding the ratio line itself uses
  if (x.mobility === '3') poor.push(both('mobility grade 3', 'حركة من الدرجة 3'));
  if (ratio > N.ratio.minimum) poor.push(both(`crown-root ratio ${ratio} (worse than 1:1)`, `نسبة التاج إلى الجذر ${ratio} (أسوأ من 1:1)`));
  if (x.mobility === '2') doubtful.push(both('mobility grade 2', 'حركة من الدرجة 2'));
  if (ratio > N.ratio.ideal && ratio <= N.ratio.minimum) doubtful.push(both(`crown-root ratio ${ratio} (between 2:3 and 1:1)`, `نسبة التاج إلى الجذر ${ratio} (بين 2:3 و1:1)`));
  if (x.probing !== undefined && x.probing >= N.probingDeep) doubtful.push(both(`probing ${x.probing} mm`, `عمق الجسّ ${x.probing} مم`));
  if (x.endo === 'treatedFaulty' || x.endo === 'needsTreatment') doubtful.push(both('root canal treatment to do or redo', 'علاج لبّي يجب إجراؤه أو إعادته'));
  if (x.remaining === 'walls1' || x.remaining === 'none') doubtful.push(both('little coronal structure left', 'بنية تاجية قليلة متبقية'));
  if (x.ferrule !== undefined && x.ferrule < N.ferrule) doubtful.push(both(`ferrule ${x.ferrule} mm`, `الطوق ${x.ferrule} مم`));
  return poor.length ? { grade: 'poor', reasons: poor } : doubtful.length ? { grade: 'questionable', reasons: doubtful } : { grade: 'favourable', reasons: [] };
}

const GRADE: ProposalField = {
  kind: 'proposal',
  key: 'grade',
  abbr: 'Abutment',
  label: both('Abutment grade', 'تقييم السن الداعم'),
  source: 'Rule of this app on the published limits above (Shillingburg; Miller; Chapple; Juloski)',
  docRules: [
    'Needs the mobility grade and the crown and root lengths (for the ratio). The other entries are used when filled in.',
    'POOR if the mobility is grade 3 or the crown-root ratio is worse than 1:1.',
    'QUESTIONABLE if any of: mobility grade 2; ratio between 2:3 and 1:1; probing depth 5 mm or more; root canal treatment poor or still to do; one wall or none of the crown left; ferrule under 1.5 mm.',
    'FAVOURABLE if none of these applies. The dentist always confirms; slides print only the dentist\'s choice.',
  ],
  options: [
    { value: 'favourable', label: both('Favourable abutment', 'سن داعم مناسب'), tone: 'normal' },
    { value: 'questionable', label: both('Questionable abutment', 'سن داعم موضع شك') },
    { value: 'poor', label: both('Poor abutment', 'سن داعم ضعيف'), tone: 'flag' },
  ],
  inputs: {
    ratio: { key: 'ratio', type: 'number', label: both('Crown-root ratio (enter the crown and the root lengths)', 'نسبة التاج إلى الجذر (أدخل طولي التاج والجذر)') },
    mobility: { key: 'mobility', type: 'choice', label: both('Mobility', 'الحركة') },
    probing: { key: 'probing', type: 'number', optional: true },
    endo: { key: 'endo', type: 'choice', optional: true },
    remaining: { key: 'remaining', type: 'choice', optional: true },
    ferrule: { key: 'ferrule', type: 'number', optional: true },
  },
  propose: (x) => {
    const r = abutmentGrade({
      ratio: x.ratio as number,
      mobility: x.mobility as string,
      probing: x.probing as number | undefined,
      endo: x.endo as string | undefined,
      remaining: x.remaining as string | undefined,
      ferrule: x.ferrule as number | undefined,
    });
    const why = r.reasons.length ? both(r.reasons.map((l) => l.en).join('; '), r.reasons.map((l) => l.ar).join('؛ ')) : both('no limiting factor among the entries', 'لا عامل مقيِّد بين المدخلات');
    return { value: r.grade, reason: why };
  },
};

export const ABUTMENT_FIELDS = [TOOTH, CROWN_LENGTH, ROOT_LENGTH, RATIO, MOBILITY, PROBING, ENDO, REMAINING, FERRULE, GRADE] as const;

export const abutmentHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  return both(t ? `Abutment: tooth ${t}` : `Abutment ${index + 1}`, t ? `دعامة: السن ${t}` : `الدعامة ${index + 1}`);
};

export function abutmentReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  if (!Array.isArray(g.tooth) || !g.tooth.length) notes.push({ key: 'noTooth', tone: 'info', text: both('Choose the tooth this record is for', 'اختر السن الذي يخصه هذا السجل') });
  return notes;
}

const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'abutmentEval', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

export const ABUTMENT_NORM_ROWS: NormRow[] = [
  ...describeSections('abutmentEval', [{ fields: ABUTMENT_FIELDS }]).filter((r) => r.key !== 'tooth'),
  row(
    'gradeRules',
    'How the abutment grade is proposed',
    '',
    '',
    [
      rule('mobility grade 3, or crown-root ratio > 1', 'Poor abutment', 'flag'),
      rule(`mobility grade 2, ratio > ${N.ratio.ideal} up to ${N.ratio.minimum}, probing ≥ ${N.probingDeep} mm, root canal poor or to do, one wall or none left, ferrule < ${N.ferrule} mm`, 'Questionable abutment'),
      rule('none of these', 'Favourable abutment', 'normal'),
    ],
    'Rule of this app on the published limits of the rows above',
    ['The proposal is a prompt for the dentist; the dentist\'s own choice is what the slides print.'],
  ),
];

export const ABUTMENT_CONFIRM: { widget: 'abutmentEval'; item: string; question: string }[] = [
  { widget: 'abutmentEval', item: 'Crown-root ratio', question: 'Ideal 2:3 (0.67) or better, lowest acceptable 1:1, above 1:1 poor. The crown is measured from the bone crest and the root from the bone crest to the apex. Agree?' },
  { widget: 'abutmentEval', item: 'Mobility', question: 'Grade 2 = questionable, grade 3 = poor (Miller grades). Agree?' },
  { widget: 'abutmentEval', item: 'Probing depth', question: '3 mm or less healthy (Chapple 2018). 5 mm or more makes the abutment questionable and suggests the "Periodontally involved" chip: this 5 mm is a rule of the app. Agree?' },
  { widget: 'abutmentEval', item: 'Ferrule', question: 'Lower limit 1.5 mm (the literature says 1.5 to 2 mm). Keep 1.5 or use 2?' },
  { widget: 'abutmentEval', item: 'Walls and root canal status', question: 'One wall or none left, and a root canal that is poor or still to do, each make the abutment questionable. Agree?' },
  { widget: 'abutmentEval', item: 'Grade rules', question: 'Poor if mobility 3 or ratio worse than 1:1; questionable if any of the doubtful factors; otherwise favourable. Agree with these rules?' },
];

export const ABUTMENT_NORM_NOTES: Record<string, string> = {
  'abutmentEval.ratio': 'Shillingburg: 1:1.5 (2:3) ideal, 1:1 minimum. Evidence for exact limits is limited (Grossmann & Sadan 2005): a guide, not a rule.',
  'abutmentEval.mobility': 'Miller grade wording is ours; textbooks quote different millimetre limits, so none is printed.',
  'abutmentEval.probing': 'Chapple 2018 case definition for periodontal health: probing depths 3 mm or less with under 10% of sites bleeding.',
};

/** A list of abutment teeth, one group each (its fields are declared above). */
export const ABUTMENT_SCHEMA: WidgetSchema = {
  id: 'abutmentEval',
  version: 1,
  title: both('Abutment evaluation', 'تقييم الأسنان الداعمة'),
  slideTitle: both('Abutment evaluation', 'تقييم الأسنان الداعمة'),
  standard: both('Crown-root ratio (Shillingburg), Miller mobility, probing depth (Chapple 2018) and ferrule (Juloski 2012)', 'نسبة التاج إلى الجذر (Shillingburg)، حركة Miller، عمق الجسّ (Chapple 2018)، والطوق (Juloski 2012)'),
  sections: [
    {
      id: 'abutments',
      title: both('Abutment teeth', 'الأسنان الداعمة'),
      fields: [{ kind: 'repeat', key: 'abutments', label: both('Abutment teeth', 'الأسنان الداعمة'), itemLabel: both('Abutment', 'دعامة'), max: 16, heading: abutmentHeading, review: (g) => abutmentReview(g), fields: ABUTMENT_FIELDS }],
    },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: ABUTMENT_SCHEMA,
  pages: implantPages,
  norms: { title: 'Abutment evaluation (`abutmentEval`)', order: 301, rows: ABUTMENT_NORM_ROWS, confirm: ABUTMENT_CONFIRM, notes: ABUTMENT_NORM_NOTES },
});
