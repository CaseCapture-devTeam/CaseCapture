/**
 * Facial analysis (`faceAnalysis`): the face around the smile: the incisal plane against the interpupillary line, the side of the dental
 * midline, the facial thirds, the profile, the lips at rest and the smile. It complements `smileDesign` and does not repeat its fields
 * (the SIZE of the midline deviation, the incisor display at rest, the gingival display and the smile line are in `smileDesign`).
 * Written in our own words; no vendor checklist is copied.
 */
import { both, type ComputedField, type NumberField, type SelectField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { sectionPages } from '../sectionPages';
import { schemaTool, type ClinicalTool } from '../tool';

export const FACE = {
  /** Incisal plane cant (mm), measured on the smile photograph: dentists rated this less attractive from `dentists`, lay people from `layPeople`. */
  cant: { dentists: 1, layPeople: 3 },
  /** Soft-tissue facial convexity angle (glabella, subnasale, soft-tissue pogonion), degrees. */
  convexity: { mean: 12, sd: 4 },
} as const;
const F = FACE;
const KOKICH = 'Kokich, Kiyak & Shapiro 1999 (J Esthet Dent 11:311–324)';
const LEGAN = 'Legan & Burstone 1980 (J Oral Surg 38:744–751); the value 12 ± 4° is quoted from a later paper that uses their analysis (J Orthod Sci 2018), the original was not read';
const ARNETT = 'Arnett & Bergman 1993 (Am J Orthod Dentofacial Orthop 103:299–312 and 395–411), facial keys';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'faceAnalysis', key, measure, unit, normal, rules, source, notes });

const unevenSmile = [problem('Esthetic concerns', 'Uneven smile line'), plan('Smile design', 'Level incisal edges')];

/* ---------------------------------------------------------------- lines and planes */

const IP_LINE: SelectField = {
  kind: 'select',
  key: 'ipLine',
  abbr: 'Pupil line',
  label: both('Interpupillary line against the true horizontal', 'الخط بين الحدقتين مقابل الأفقي الحقيقي'),
  source: ARNETT,
  options: [
    { value: 'level', label: both('Level', 'أفقي'), tone: 'normal' },
    { value: 'rightLow', label: both('Lower on the right', 'أخفض في اليمين'), tone: 'flag' },
    { value: 'leftLow', label: both('Lower on the left', 'أخفض في اليسار'), tone: 'flag' },
  ],
};
const CANT_RELATION: SelectField = {
  kind: 'select',
  key: 'cantRelation',
  abbr: 'Incisal plane',
  label: both('Incisal plane compared with the interpupillary line', 'المستوى القاطع مقارنة بالخط بين الحدقتين'),
  source: `${ARNETT}; ${KOKICH}`,
  docRules: ['Ideally the incisal plane is parallel to the interpupillary line. The size of the cant is the next entry.'],
  options: [
    { value: 'parallel', label: both('Parallel', 'موازٍ'), tone: 'normal' },
    { value: 'rightLower', label: both('Canted: lower on the right', 'مائل: أخفض في اليمين'), tone: 'flag', suggest: unevenSmile },
    { value: 'leftLower', label: both('Canted: lower on the left', 'مائل: أخفض في اليسار'), tone: 'flag', suggest: unevenSmile },
  ],
};
const INCISAL_CANT: NumberField = {
  kind: 'number',
  key: 'incisalCant',
  abbr: 'Cant',
  label: both('Incisal plane cant: height difference, right to left', 'ميل المستوى القاطع: فرق الارتفاع بين اليمين واليسار'),
  unit: 'mm',
  min: 0,
  max: 10,
  step: 0.5,
  source: KOKICH,
  docRules: [
    'Measured on a smile photograph against the interpupillary line. In Kokich et al. an incisal plane cant of 1 mm was rated significantly less attractive by orthodontists and general dentists; lay people did not notice it until 3 mm.',
  ],
  bands: [
    { when: { lt: F.cant.dentists }, label: both('Under 1 mm: below the level dentists noticed', 'أقل من 1 مم: دون المستوى الذي لاحظه الأطباء'), tone: 'normal' },
    { when: { gte: F.cant.dentists, lt: F.cant.layPeople }, label: both('1 mm or more: dentists rated this cant less attractive', '1 مم أو أكثر: قيّم الأطباء هذا الميل بأنه أقل جاذبية'), tone: 'high', suggest: unevenSmile },
    { when: { gte: F.cant.layPeople }, label: both('3 mm or more: lay people also noticed this cant', '3 مم أو أكثر: لاحظ غير المختصين هذا الميل أيضًا'), tone: 'flag', suggest: unevenSmile },
  ],
};
const MIDLINE_SIDE: SelectField = {
  kind: 'select',
  key: 'midlineSide',
  abbr: 'Midline side',
  label: both('Dental midline compared with the facial midline', 'الخط الوسطي السني مقارنة بالخط الوسطي للوجه'),
  source: KOKICH,
  help: both('The size of the deviation (mm) is in Smile design.', 'مقدار الانحراف (مم) في تصميم الابتسامة.'),
  options: [
    { value: 'aligned', label: both('On the facial midline', 'على الخط الوسطي للوجه'), tone: 'normal' },
    { value: 'right', label: both('Shifted to the patient’s right', 'منحرف إلى يمين المريض') },
    { value: 'left', label: both('Shifted to the patient’s left', 'منحرف إلى يسار المريض') },
  ],
};

/* ---------------------------------------------------------------- facial thirds */

const third = (key: string, abbr: string, label: string, ar: string, min: number, max: number): NumberField => ({ kind: 'number', key, abbr, label: both(label, ar), unit: 'mm', min, max, step: 1, decimals: 0, source: ARNETT });
const UPPER_THIRD = third('upperThird', 'Upper third', 'Upper third (hairline to glabella)', 'الثلث العلوي (خط الشعر إلى ما بين الحاجبين)', 20, 120);
const MIDDLE_THIRD = third('middleThird', 'Middle third', 'Middle third (glabella to the base of the nose)', 'الثلث الأوسط (ما بين الحاجبين إلى قاعدة الأنف)', 20, 120);
const LOWER_THIRD = third('lowerThird', 'Lower third', 'Lower third (base of the nose to the chin)', 'الثلث السفلي (قاعدة الأنف إلى الذقن)', 20, 140);
const pct = (key: string, abbr: string, label: string, ar: string, of: 'upperThird' | 'middleThird' | 'lowerThird'): ComputedField => ({
  kind: 'computed',
  key,
  abbr,
  label: both(label, ar),
  unit: '%',
  min: 0,
  max: 100,
  decimals: 0,
  readOnly: true,
  from: ['upperThird', 'middleThird', 'lowerThird'],
  compute: (v) => {
    const a = v.upperThird;
    const b = v.middleThird;
    const c = v.lowerThird;
    if (a === undefined || b === undefined || c === undefined) return undefined;
    const part = of === 'upperThird' ? a : of === 'middleThird' ? b : c;
    return (part / (a + b + c)) * 100;
  },
  source: `${ARNETT}; the thirds are said to be about equal, the app gives no limit`,
  docRules: ['Part ÷ (upper + middle + lower) × 100, whole percent. Equal thirds would read about 33% each. No limit is applied: the proportions are for the dentist to read.'],
});
const UPPER_PCT = pct('upperPct', 'Upper %', 'Upper third, share of the face height', 'الثلث العلوي، حصته من ارتفاع الوجه', 'upperThird');
const MIDDLE_PCT = pct('middlePct', 'Middle %', 'Middle third, share of the face height', 'الثلث الأوسط، حصته من ارتفاع الوجه', 'middleThird');
const LOWER_PCT = pct('lowerPct', 'Lower %', 'Lower third, share of the face height', 'الثلث السفلي، حصته من ارتفاع الوجه', 'lowerThird');
const UPPER_LIP: NumberField = { kind: 'number', key: 'upperLip', abbr: 'Upper lip', label: both('Lower third: base of the nose to the lip opening (upper lip)', 'الثلث السفلي: قاعدة الأنف إلى فتحة الشفتين (الشفة العليا)'), unit: 'mm', min: 5, max: 40, step: 0.5, source: ARNETT };
const LOWER_LIP_CHIN: NumberField = { kind: 'number', key: 'lowerLipChin', abbr: 'Lower lip and chin', label: both('Lower third: lip opening to the chin (lower lip and chin)', 'الثلث السفلي: فتحة الشفتين إلى الذقن (الشفة السفلى والذقن)'), unit: 'mm', min: 20, max: 100, step: 0.5, source: ARNETT };
const UPPER_LIP_SHARE: ComputedField = {
  kind: 'computed',
  key: 'upperLipShare',
  abbr: 'Upper lip share',
  label: both('Upper lip, share of the lower third', 'الشفة العليا، حصتها من الثلث السفلي'),
  unit: '%',
  min: 0,
  max: 100,
  decimals: 0,
  readOnly: true,
  from: ['upperLip', 'lowerLipChin'],
  compute: (v) => (v.upperLip !== undefined && v.lowerLipChin !== undefined ? (v.upperLip / (v.upperLip + v.lowerLipChin)) * 100 : undefined),
  source: `${ARNETT}; the lower third is described as one part upper lip to two parts lower lip and chin (about 33%); the app gives no limit`,
  docRules: ['Upper lip ÷ (upper lip + lower lip and chin) × 100, whole percent. About 33% reads as one to two. No limit is applied.'],
};

/* ---------------------------------------------------------------- profile and lips */

const PROFILE: SelectField = {
  kind: 'select',
  key: 'profile',
  abbr: 'Profile',
  label: both('Profile (side view)', 'الجانب (منظر جانبي)'),
  source: 'Standard record item',
  options: [
    { value: 'straight', label: both('Straight', 'مستقيم'), tone: 'normal' },
    { value: 'convex', label: both('Convex', 'محدّب') },
    { value: 'concave', label: both('Concave', 'مقعّر') },
  ],
};
const CONVEXITY: NumberField = {
  kind: 'number',
  key: 'convexity',
  abbr: 'Convexity',
  label: both('Soft-tissue facial convexity (glabella, subnasale, pogonion)', 'تحدّب الوجه في الأنسجة الرخوة (ما بين الحاجبين، تحت الأنف، الذقن)'),
  unit: '°',
  min: -30,
  max: 50,
  step: 1,
  decimals: 0,
  norm: { mean: F.convexity.mean, sd: F.convexity.sd },
  source: LEGAN,
  docRules: ['The angle between the line glabella–subnasale and the line subnasale–soft-tissue pogonion; more than the norm reads convex, less reads straight or concave. Adult norm.'],
  bands: [
    { at: 'low', label: both('Flatter than the norm: straight or concave profile', 'أكثر استواءً من المعدل: جانب مستقيم أو مقعّر') },
    { at: 'high', label: both('More convex than the norm', 'أكثر تحدبًا من المعدل') },
  ],
};
const LIPS_REST: SelectField = {
  kind: 'select',
  key: 'lipsRest',
  abbr: 'Lips at rest',
  label: both('Lips at rest', 'الشفتان في الراحة'),
  source: 'Standard record item',
  options: [
    { value: 'competent', label: both('Together without effort', 'مغلقتان دون جهد'), tone: 'normal' },
    { value: 'strained', label: both('Together with muscle effort', 'مغلقتان بجهد عضلي'), tone: 'flag' },
    { value: 'apart', label: both('Apart', 'مفتوحتان') },
  ],
};

/* ---------------------------------------------------------------- the smile */

const LIP_MOBILITY: NumberField = {
  kind: 'number',
  key: 'lipMobility',
  abbr: 'Lip mobility',
  label: both('Upper lip movement from rest to a full smile', 'حركة الشفة العليا من الراحة إلى الابتسامة الكاملة'),
  unit: 'mm',
  min: 0,
  max: 20,
  step: 0.5,
  source: 'Peck, Peck & Kataja 1992 (Angle Orthod 62:91–100) studied lip elevation in the gingival smile; the app gives no norm',
  docRules: ['A review quotes an average of 7–8 mm with a range of 2–12 mm for this movement (citing Peck et al. 1992), but that was not checked in the paper, so no limit is applied.'],
};
const SMILE_ARC: SelectField = {
  kind: 'select',
  key: 'smileArc',
  abbr: 'Smile arc',
  label: both('Smile arc (upper incisal edges against the lower lip)', 'قوس الابتسامة (حواف القواطع العلوية مقابل الشفة السفلى)'),
  source: 'Sarver 2001 (Am J Orthod Dentofacial Orthop 120:98–111)',
  options: [
    { value: 'consonant', label: both('Consonant: follows the curve of the lower lip', 'متوافق: يتبع انحناء الشفة السفلى'), tone: 'normal' },
    { value: 'flat', label: both('Flat', 'مسطح'), tone: 'flag' },
    { value: 'reverse', label: both('Reverse', 'معكوس'), tone: 'flag' },
  ],
};
const SMILE_TEETH: NumberField = { kind: 'number', key: 'smileTeeth', abbr: 'Teeth shown', label: both('Upper teeth showing at a full smile (width of the smile)', 'عدد الأسنان العلوية الظاهرة في الابتسامة الكاملة (عرض الابتسامة)'), min: 0, max: 16, step: 1, decimals: 0, source: 'Standard record item' };

export const FACE_SCHEMA: WidgetSchema = {
  id: 'faceAnalysis',
  version: 1,
  title: both('Facial analysis', 'تحليل الوجه'),
  slideTitle: both('Facial analysis', 'تحليل الوجه'),
  standard: both('Kokich (incisal plane), Legan & Burstone (profile) and the facial keys of Arnett & Bergman; Smile design holds the rest of the smile', 'Kokich (المستوى القاطع) وLegan & Burstone (الجانب) والمفاتيح الوجهية لـ Arnett & Bergman؛ وتصميم الابتسامة يضم بقية الابتسامة'),
  // the incisal cant bands cite what dentists and lay people were found to notice
  fixedReads: ['incisalCant'],
  sections: [
    { id: 'lines', title: both('Lines and planes', 'الخطوط والمستويات'), fields: [IP_LINE, CANT_RELATION, INCISAL_CANT, MIDLINE_SIDE] },
    { id: 'thirds', title: both('Facial thirds', 'ثلاثات الوجه'), fields: [UPPER_THIRD, MIDDLE_THIRD, LOWER_THIRD, UPPER_PCT, MIDDLE_PCT, LOWER_PCT, UPPER_LIP, LOWER_LIP_CHIN, UPPER_LIP_SHARE] },
    { id: 'profile', title: both('Profile and lips', 'الجانب والشفتان'), fields: [PROFILE, CONVEXITY, LIPS_REST] },
    { id: 'smile', title: both('Smile', 'الابتسامة'), fields: [LIP_MOBILITY, SMILE_ARC, SMILE_TEETH] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: FACE_SCHEMA,
  pages: sectionPages,
  norms: {
    title: 'Facial analysis (`faceAnalysis`)',
    order: 165,
    rows: [
      ...describeSections('faceAnalysis', FACE_SCHEMA.sections),
      row('overlap', 'What is NOT here (it is in Smile design)', '', '', [
        rule('size of the dental midline deviation (mm)', 'Smile design: “Dental midline deviation from the face”', ''),
        rule('incisor display at rest, gingival display, smile line, buccal corridor, zenith, width/length ratio', 'Smile design', ''),
      ], 'Smile design (`smileDesign`)', ['This tool only adds the side of the midline shift, the incisal plane cant, the facial thirds, the profile, the lips at rest and the smile arc and width.']),
    ],
    confirm: [
      { item: 'Incisal plane cant', question: 'A cant of 1 mm or more is rated less attractive by dentists, 3 mm or more also by lay people (Kokich 1999). Agree with these two limits, and with offering the chips “Uneven smile line” and “Level incisal edges”?' },
      { item: 'Facial convexity norm', question: 'Soft-tissue facial convexity 12 ± 4° (Legan & Burstone). I found the value only in a later paper that uses their analysis, not in the original. Keep it, change it, or remove the norm?' },
      { item: 'Facial thirds and lip proportions', question: 'The thirds are shown as percentages with no limit (equal thirds would be about 33% each; upper lip about 33% of the lower third). Do you want limits, and which?' },
      { item: 'Lip mobility', question: 'Upper lip movement is recorded in millimetres with no limit. A review quotes about 7–8 mm on average (range 2–12 mm). Do you want a limit?' },
    ],
    notes: {
      'faceAnalysis.convexity': 'Value from a secondary source: please confirm 12 ± 4°.',
      'faceAnalysis.lipMobility': 'No norm: the commonly quoted 7–8 mm average was not verified in the primary paper.',
    },
  },
});
