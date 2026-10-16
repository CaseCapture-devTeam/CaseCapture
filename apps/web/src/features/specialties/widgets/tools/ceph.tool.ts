/**
 * Cephalometric analysis (`ceph`): the measurements of a lateral cephalogram with the norms of the named analyses (adult values).
 * Every number and sentence is here, with its source, so the owner reviews it in docs/clinical-norms.md.
 */
import {
  activeSetIds,
  both,
  type AnalysisSet,
  type ComputedField,
  type GroupNote,
  type Inputs,
  type L10n,
  type NormRule,
  type NormTable,
  type NormValue,
  type NumberField,
  type ProposalField,
  type ReadContext,
  type SelectField,
  type WidgetSchema,
} from '../schema';
import { describeSections, finding, problem } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { pagesBySet } from './setPages';
import { OVERBITE_SHARED, OVERJET_SHARED, withoutChips } from './incisorBands';

/** Labels the specialty's problem columns / plan rows are matched by (case-insensitive). */
const SKELETAL = 'Skeletal';
const DENTAL = 'Dental';
const SOFT = ['Soft tissue', 'Esthetic'] as const;

export const CEPH_STANDARD: L10n = both(
  'Steiner · Tweed · Downs · Jacobson (Wits) · Ricketts · Legan–Burstone — adult norms',
  'Steiner · Tweed · Downs · Jacobson (Wits) · Ricketts · Legan–Burstone — معايير البالغين',
);

/* ============================================================ cephalometric measurements */

const SNA: NumberField = {
  kind: 'number',
  key: 'sna',
  abbr: 'SNA',
  label: both('SNA — maxilla to cranial base', 'SNA — موضع الفك العلوي'),
  unit: '°',
  min: 55,
  max: 110,
  step: 0.5,
  // Steiner 1953: SNA 82° ± 2.
  norm: { mean: 82, sd: 2 },
  source: 'Steiner 1953',
  bands: [
    { at: 'low', label: both('Retrusive maxilla', 'تراجع الفك العلوي (Retrusive maxilla)'), suggest: [problem(SKELETAL, 'Maxillary deficiency')] },
    { at: 'high', label: both('Protrusive maxilla', 'بروز الفك العلوي (Protrusive maxilla)'), suggest: [problem(SKELETAL, 'Maxillary prognathism')] },
  ],
};

const SNB: NumberField = {
  kind: 'number',
  key: 'snb',
  abbr: 'SNB',
  label: both('SNB — mandible to cranial base', 'SNB — موضع الفك السفلي'),
  unit: '°',
  min: 55,
  max: 110,
  step: 0.5,
  // Steiner 1953: SNB 80° ± 2.
  norm: { mean: 80, sd: 2 },
  source: 'Steiner 1953',
  bands: [
    { at: 'low', label: both('Retrusive mandible', 'تراجع الفك السفلي (Retrusive mandible)'), suggest: [problem(SKELETAL, 'Mandibular retrognathia')] },
    { at: 'high', label: both('Protrusive mandible', 'بروز الفك السفلي (Protrusive mandible)'), suggest: [problem(SKELETAL, 'Mandibular prognathism')] },
  ],
};

const ANB: ComputedField = {
  kind: 'computed',
  key: 'anb',
  abbr: 'ANB',
  label: both('ANB — jaw relationship', 'ANB — العلاقة بين الفكين'),
  unit: '°',
  min: -15,
  max: 20,
  step: 0.5,
  headline: true,
  from: ['sna', 'snb'],
  // ANB = SNA − SNB, used only when the dentist has not typed ANB.
  compute: (v) => (v.sna !== undefined && v.snb !== undefined ? v.sna - v.snb : undefined),
  // Steiner 1953: ANB 2° ± 2, so Class I = 0° to 4°; above 4° = Class II, below 0° = Class III.
  norm: { mean: 2, sd: 2 },
  source: 'Steiner 1953',
  bands: [
    { at: 'high', label: both('Skeletal Class II', 'علاقة هيكلية Class II'), suggest: [problem(SKELETAL, 'Class II skeletal'), finding('Class II')] },
    { at: 'low', label: both('Skeletal Class III', 'علاقة هيكلية Class III'), suggest: [problem(SKELETAL, 'Class III skeletal'), finding('Class III')] },
    { at: 'normal', label: both('Skeletal Class I', 'علاقة هيكلية Class I'), suggest: [problem(SKELETAL, 'Class I skeletal')] },
  ],
};

const WITS: NumberField = {
  kind: 'number',
  key: 'wits',
  abbr: 'Wits',
  label: both('Wits appraisal (AO–BO)', 'تقييم Wits (AO–BO)'),
  unit: 'mm',
  min: -20,
  max: 20,
  step: 0.5,
  // Jacobson 1975: females 0 ± 2 mm, males −1 ± 2 mm. 0 ± 2 is used for both (see note).
  norm: { mean: 0, sd: 2 },
  source: 'Jacobson 1975',
  docRules: ['Positive = AO ahead of BO on the occlusal plane (Class II tendency); negative = BO ahead (Class III tendency).'],
  bands: [
    { at: 'high', label: both('Class II tendency (Wits)', 'ميل للـ Class II (Wits)') },
    { at: 'low', label: both('Class III tendency (Wits)', 'ميل للـ Class III (Wits)') },
  ],
};

const FMA: NumberField = {
  kind: 'number',
  key: 'fma',
  abbr: 'FMA',
  label: both('FMA — Frankfort–mandibular plane angle', 'FMA — زاوية فرانكفورت مع المستوى الفكي'),
  unit: '°',
  min: 5,
  max: 60,
  step: 0.5,
  headline: true,
  // Tweed 1954: FMA 25° (taught range 22°–28°).
  norm: { mean: 25, sd: 3 },
  source: 'Tweed 1954',
  bands: [
    { at: 'high', label: both('High angle / vertical grower', 'زاوية عالية High angle (نمو عمودي)'), suggest: [problem(SKELETAL, 'Increased FMA')] },
    { at: 'low', label: both('Low angle / horizontal grower', 'زاوية منخفضة Low angle (نمو أفقي)'), suggest: [problem(SKELETAL, 'Decreased FMA')] },
  ],
};

const SNMP: NumberField = {
  kind: 'number',
  key: 'snmp',
  abbr: 'SN–MP',
  label: both('SN–MP — mandibular plane angle', 'SN–MP — زاوية المستوى الفكي'),
  help: both('Also written SN–GoGn (the Steiner mandibular plane angle).', 'يكتب أيضاً SN–GoGn (زاوية المستوى الفكي في تحليل ستاينر).'),
  unit: '°',
  min: 10,
  max: 70,
  step: 0.5,
  headline: true,
  // Steiner: SN to mandibular plane 32° ± 5 (the FMA above is the Tweed equivalent).
  norm: { mean: 32, sd: 5 },
  source: 'Steiner (as tabulated by Jacobson)',
  bands: [
    { at: 'high', label: both('High angle / vertical grower', 'زاوية عالية High angle (نمو عمودي)'), suggest: [problem(SKELETAL, 'Increased FMA')] },
    { at: 'low', label: both('Low angle / horizontal grower', 'زاوية منخفضة Low angle (نمو أفقي)'), suggest: [problem(SKELETAL, 'Decreased FMA')] },
  ],
};

const LAFH: NumberField = {
  kind: 'number',
  key: 'lafh',
  abbr: 'LAFH',
  label: both('Lower anterior face height (% of N–Me)', 'ارتفاع الوجه الأمامي السفلي (% من N–Me)'),
  unit: '%',
  min: 40,
  max: 70,
  step: 0.5,
  // Common textbook proportion: upper 45 % : lower 55 % of the total anterior face height (nasion–menton).
  norm: { mean: 55, sd: 2 },
  source: 'Textbook facial proportion (45 : 55)',
  docRules: ['Optional. ANS–Me divided by N–Me, times 100.'],
  bands: [
    { at: 'high', label: both('Increased lower face height', 'زيادة ارتفاع الوجه السفلي (Long face)') },
    { at: 'low', label: both('Decreased lower face height', 'نقص ارتفاع الوجه السفلي (Short face)') },
  ],
};

const U1_SN: NumberField = {
  kind: 'number',
  key: 'u1sn',
  abbr: 'U1–SN',
  label: both('U1–SN — upper incisor inclination', 'U1–SN — ميلان القاطع العلوي'),
  unit: '°',
  min: 70,
  max: 140,
  step: 0.5,
  // Steiner / Michigan growth study: upper incisor to SN about 103°; SD as commonly tabulated (about 6°).
  norm: { mean: 103, sd: 6 },
  source: 'Steiner; Riolo et al. 1974 (Michigan)',
  bands: [
    { at: 'high', label: both('Proclined upper incisors', 'قواطع علوية مائلة للأمام (Proclined)'), suggest: [problem(DENTAL, 'Proclined upper incisors')] },
    { at: 'low', label: both('Retroclined upper incisors', 'قواطع علوية مائلة للخلف (Retroclined)'), suggest: [problem(DENTAL, 'Retroclined upper incisors')] },
  ],
};

const IMPA: NumberField = {
  kind: 'number',
  key: 'impa',
  abbr: 'IMPA',
  label: both('IMPA (L1–MP) — lower incisor inclination', 'IMPA (L1–MP) — ميلان القاطع السفلي'),
  unit: '°',
  min: 65,
  max: 125,
  step: 0.5,
  // Tweed 1954: IMPA 90° (taught range 85°–95°).
  norm: { mean: 90, sd: 5 },
  source: 'Tweed 1954',
  bands: [
    { at: 'high', label: both('Proclined lower incisors', 'قواطع سفلية مائلة للأمام (Proclined)'), suggest: [problem(DENTAL, 'Proclined lower incisors')] },
    { at: 'low', label: both('Retroclined lower incisors', 'قواطع سفلية مائلة للخلف (Retroclined)'), suggest: [problem(DENTAL, 'Retroclined lower incisors')] },
  ],
};

const INTERINCISAL: NumberField = {
  kind: 'number',
  key: 'interincisal',
  abbr: 'U1–L1',
  label: both('Interincisal angle (U1–L1)', 'الزاوية بين القواطع (U1–L1)'),
  unit: '°',
  min: 90,
  max: 180,
  step: 0.5,
  // Steiner 131°; Downs 135° ± 6. 131° ± 6 is used.
  norm: { mean: 131, sd: 6 },
  source: 'Steiner; Downs 1948',
  bands: [
    { at: 'high', label: both('Obtuse: upright incisors', 'زاوية منفرجة: قواطع منتصبة (Upright)') },
    { at: 'low', label: both('Acute: proclined incisors', 'زاوية حادة: قواطع مائلة للأمام (Proclined)') },
  ],
};

const NASOLABIAL: NumberField = {
  kind: 'number',
  key: 'nla',
  abbr: 'NLA',
  label: both('Nasolabial angle', 'الزاوية الأنفية الشفوية'),
  unit: '°',
  min: 60,
  max: 140,
  step: 0.5,
  // Legan & Burstone 1980: nasolabial angle 102° ± 8.
  norm: { mean: 102, sd: 8 },
  source: 'Legan & Burstone 1980',
  bands: [
    { at: 'low', label: both('Acute nasolabial angle', 'زاوية أنفية شفوية حادة (Acute)'), suggest: [problem(SOFT, 'Acute nasolabial angle')] },
    { at: 'high', label: both('Obtuse nasolabial angle', 'زاوية أنفية شفوية منفرجة (Obtuse)'), suggest: [problem(SOFT, 'Obtuse nasolabial angle')] },
  ],
};

const E_UPPER: NumberField = {
  kind: 'number',
  key: 'eUpper',
  layout: { pair: 'eline', caption: both('Upper lip', 'الشفة العليا'), title: both('Lips to the E-line', 'الشفتان إلى خط E') },
  abbr: 'Ls–E',
  label: both('Upper lip to E-line', 'الشفة العليا إلى خط E'),
  unit: 'mm',
  min: -15,
  max: 15,
  step: 0.5,
  // Ricketts 1968 esthetic plane (nose tip to chin tip): upper lip −4 mm ± 2 in adults.
  norm: { mean: -4, sd: 2 },
  source: 'Ricketts 1968',
  docRules: ['Negative = behind the E-line, positive = in front of it.'],
  bands: [
    { at: 'high', label: both('Protrusive upper lip', 'بروز الشفة العليا (Protrusive)'), suggest: [problem(SOFT, 'Protrusive upper lip')] },
    { at: 'low', label: both('Retrusive upper lip', 'تراجع الشفة العليا (Retrusive)'), suggest: [problem(SOFT, 'Retrusive upper lip')] },
  ],
};

const E_LOWER: NumberField = {
  kind: 'number',
  key: 'eLower',
  layout: { pair: 'eline', caption: both('Lower lip', 'الشفة السفلى') },
  abbr: 'Li–E',
  label: both('Lower lip to E-line', 'الشفة السفلى إلى خط E'),
  unit: 'mm',
  min: -15,
  max: 15,
  step: 0.5,
  // Ricketts 1968 esthetic plane: lower lip −2 mm ± 2 in adults.
  norm: { mean: -2, sd: 2 },
  source: 'Ricketts 1968',
  docRules: ['Negative = behind the E-line, positive = in front of it.'],
  bands: [
    { at: 'high', label: both('Protrusive lower lip', 'بروز الشفة السفلى (Protrusive)'), suggest: [problem(SOFT, 'Protrusive lower lip')] },
    { at: 'low', label: both('Retrusive lower lip', 'تراجع الشفة السفلى (Retrusive)'), suggest: [problem(SOFT, 'Retrusive lower lip')] },
  ],
};

// The incisor relationship a tracing report prints (Dolphin, WebCeph, ...). The orthodontic analysis reads these two softly ("From ceph") until the
// dentist types his own; the limits and words are shared with it (incisorBands.ts), without its problem-list chips.
const OVERJET: NumberField = {
  kind: 'number',
  key: 'overjet',
  abbr: 'OJ',
  label: both('Overjet (mm)', 'البروز الأفقي (Overjet) — مم'),
  ...OVERJET_SHARED,
  bands: withoutChips(OVERJET_SHARED.bands),
  docRules: ['The horizontal distance between the upper and lower incisal edges, as the tracing report prints it. The orthodontic analysis shows this number until a value is typed there.'],
};

const OVERBITE: NumberField = {
  kind: 'number',
  key: 'overbite',
  abbr: 'OB',
  label: both('Overbite (mm)', 'العضة العميقة (Overbite) — مم'),
  ...OVERBITE_SHARED,
  bands: withoutChips(OVERBITE_SHARED.bands),
  docRules: ['The vertical overlap of the upper and lower incisors, as the tracing report prints it. The orthodontic analysis shows this number until a value is typed there.'],
};

/* ============================================================ more measurements: the other named analyses */

const STEINER_1953 = 'Steiner 1953 (Am J Orthod 39:729)';
const STEINER_TABLE = 'https://apospublications.com/mean-values-of-steiner-tweed-ricketts-and-mcnamara-analysis-in-maratha-ethnic-population-a-cephalometric-study/ (Caucasian reference table)';
const TWEED_1954 = 'Tweed 1954 (Angle Orthod 24:121)';
const MCNAMARA_1984 = 'McNamara 1984 (Am J Orthod 86:449), adult Ann Arbor norms as tabulated in Aydemir et al., Turk J Orthod 2014;27:100, Table 2 (https://d2v96fxpocvxx.cloudfront.net/new/26a6643d-3380-4766-8ed8-4703e5d7d038/articles/TJO-D-14-00017/Turk%20J%20Orthod-27-100-En.pdf)';
const RICKETTS = 'Ricketts 1961 (Angle Orthod 31:141), as tabulated at https://www.bceph.com/ricketts-analysis and in the Caucasian reference table above';
const DOWNS_1948 = 'Downs 1948 (Am J Orthod 34:812), 20 adolescents with excellent occlusion; ranges are the sample minimum to maximum (https://www.bceph.com/downs-analysis)';
const JARABAK = 'Björk 1947; Jarabak & Fizzell 1972 (https://www.bceph.com/bjork-jarabak-analysis)';
const BACCETTI_2005 = 'Baccetti, Franchi & McNamara 2005 (Semin Orthod 11:119)';

/**
 * A norm that depends on the patient's sex from the age of 18 (adult values); the general norm stands in when sex or age is not on the
 * case. The published norms are by sex only, so each general norm is OUR approximation: the middle of the male and female means (to
 * one decimal) with the larger of the two spreads. It is labelled "general norm" wherever it is shown, and listed for the owner to confirm.
 */
const adultBySex = (male: NormValue, female: NormValue, general: NormValue): NormTable => ({
  general,
  rules: [
    { sex: 'male', ageFrom: 18, norm: male },
    { sex: 'female', ageFrom: 18, norm: female },
  ],
});

/**
 * McNamara's lengths (Co–A, Co–Gn, their differential and the lower anterior face height in mm) are ADULT values: they are not graded
 * under 18 or when the age is not on the case (no band, flag or chip; the number is recorded and a quiet note says so). From 18 the
 * sex-specific norm applies, and the general norm only stands in for an adult whose sex is not on the case (labelled "general norm").
 */
const adultLengthBySex = (male: NormValue, female: NormValue, general: NormValue): NormTable => ({ ...adultBySex(male, female, general), adultFrom: 18 });

/** Ricketts' norms grow or shrink by a fixed amount for every year after age 9 (adult value at 18, means to one decimal); the age-9 value is the general norm. */
const ricketts9 = (at9: number, perYear: number, sd: number): NormTable => {
  const at = (age: number): NormValue => ({ mean: Math.round((at9 + perYear * (age - 9)) * 10) / 10, sd });
  return {
    general: at(9),
    rules: [...Array.from({ length: 9 }, (_, i): NormRule => ({ ageFrom: 9 + i, ageTo: 10 + i, norm: at(9 + i) })), { ageFrom: 18, norm: at(18) }],
  };
};


// ---- Steiner

const SND: NumberField = {
  kind: 'number',
  key: 'snd',
  abbr: 'SND',
  label: both('SND — mandibular body (S–N–D)', 'SND — موضع جسم الفك السفلي'),
  unit: '°',
  min: 55,
  max: 100,
  step: 0.5,
  norm: { mean: 76, sd: 2 },
  source: `${STEINER_1953}; ${STEINER_TABLE}`,
  bands: [
    { at: 'low', label: both('Retrusive mandibular body (SND)', 'تراجع جسم الفك السفلي (SND)') },
    { at: 'high', label: both('Protrusive mandibular body (SND)', 'بروز جسم الفك السفلي (SND)') },
  ],
};

const U1_NA: NumberField = {
  kind: 'number',
  key: 'u1na',
  abbr: 'U1–NA°',
  label: both('U1–NA angle — upper incisor inclination', 'زاوية U1–NA — ميلان القاطع العلوي'),
  unit: '°',
  min: -10,
  max: 60,
  step: 0.5,
  norm: { mean: 22, sd: 2 },
  source: `${STEINER_1953}; spread as tabulated at https://www.bceph.com/steiner-analysis`,
  bands: [
    { at: 'high', label: both('Proclined upper incisors (to NA)', 'قواطع علوية مائلة للأمام (Proclined)'), suggest: [problem(DENTAL, 'Proclined upper incisors')] },
    { at: 'low', label: both('Retroclined upper incisors (to NA)', 'قواطع علوية مائلة للخلف (Retroclined)'), suggest: [problem(DENTAL, 'Retroclined upper incisors')] },
  ],
};

const U1_NA_MM: NumberField = {
  kind: 'number',
  key: 'u1naMm',
  abbr: 'U1–NA mm',
  label: both('U1–NA distance — upper incisor position', 'مسافة U1–NA — موضع القاطع العلوي'),
  unit: 'mm',
  min: -10,
  max: 20,
  step: 0.5,
  norm: { mean: 4, sd: 2 },
  source: `${STEINER_1953}; spread as tabulated at https://www.bceph.com/steiner-analysis`,
  bands: [
    { at: 'high', label: both('Upper incisors forward of NA', 'القواطع العلوية أمام خط NA') },
    { at: 'low', label: both('Upper incisors behind the usual position to NA', 'القواطع العلوية خلف الموضع المعتاد بالنسبة لـ NA') },
  ],
};

const L1_NB: NumberField = {
  kind: 'number',
  key: 'l1nb',
  abbr: 'L1–NB°',
  label: both('L1–NB angle — lower incisor inclination', 'زاوية L1–NB — ميلان القاطع السفلي'),
  unit: '°',
  min: -5,
  max: 70,
  step: 0.5,
  norm: { mean: 25, sd: 2 },
  source: `${STEINER_1953}; spread as tabulated at https://www.bceph.com/steiner-analysis`,
  bands: [
    { at: 'high', label: both('Proclined lower incisors (to NB)', 'قواطع سفلية مائلة للأمام (Proclined)'), suggest: [problem(DENTAL, 'Proclined lower incisors')] },
    { at: 'low', label: both('Retroclined lower incisors (to NB)', 'قواطع سفلية مائلة للخلف (Retroclined)'), suggest: [problem(DENTAL, 'Retroclined lower incisors')] },
  ],
};

const L1_NB_MM: NumberField = {
  kind: 'number',
  key: 'l1nbMm',
  abbr: 'L1–NB mm',
  label: both('L1–NB distance — lower incisor position', 'مسافة L1–NB — موضع القاطع السفلي'),
  unit: 'mm',
  min: -10,
  max: 20,
  step: 0.5,
  norm: { mean: 4, sd: 2 },
  source: `${STEINER_1953}; spread as tabulated at https://www.bceph.com/steiner-analysis`,
  bands: [
    { at: 'high', label: both('Lower incisors forward of NB', 'القواطع السفلية أمام خط NB') },
    { at: 'low', label: both('Lower incisors behind the usual position to NB', 'القواطع السفلية خلف الموضع المعتاد بالنسبة لـ NB') },
  ],
};

const OCC_SN: NumberField = {
  kind: 'number',
  key: 'occSn',
  abbr: 'Occ–SN',
  label: both('Occlusal plane to SN', 'المستوى الإطباقي إلى SN'),
  unit: '°',
  min: -10,
  max: 40,
  step: 0.5,
  source: `${STEINER_1953} (value 14°)`,
  docRules: ['Steiner gives 14° without a published spread, so the reading is recorded but not graded.'],
};

// ---- Tweed

const FMIA: ComputedField = {
  kind: 'computed',
  key: 'fmia',
  abbr: 'FMIA',
  label: both('FMIA — lower incisor to Frankfort plane', 'FMIA — القاطع السفلي إلى مستوى فرانكفورت'),
  unit: '°',
  min: 30,
  max: 110,
  step: 0.5,
  from: ['fma', 'impa'],
  // The three angles of the Tweed triangle add up to 180°: FMIA = 180° − FMA − IMPA (used only when FMIA is not typed).
  compute: (v) => (v.fma !== undefined && v.impa !== undefined ? 180 - v.fma - v.impa : undefined),
  // Tweed's published norms: FMA 25°, IMPA 90°, so FMIA 65° (the clinical range is quoted as ± 5°).
  norm: { mean: 65, sd: 5 },
  source: `${TWEED_1954}; https://www.bceph.com/tweed-analysis`,
  docRules: ['Tweed gave 68° as the FMIA to aim for when the FMA is about 25° ± 4°, and 65° when the FMA is 30° or more. The norm here is the 65° of the triangle (25° + 90° + 65° = 180°).'],
  bands: [
    { at: 'low', label: both('Low FMIA: lower incisors proclined over the face', 'FMIA منخفضة: قواطع سفلية بارزة للأمام (Proclined)') },
    { at: 'high', label: both('High FMIA: lower incisors upright over the face', 'FMIA مرتفعة: قواطع سفلية منتصبة (Upright)') },
  ],
};

// ---- McNamara

const A_NPERP: NumberField = {
  kind: 'number',
  key: 'aNperp',
  abbr: 'A–N⊥',
  label: both('Point A to nasion perpendicular', 'النقطة A إلى عمودي الناسيون'),
  unit: 'mm',
  min: -15,
  max: 20,
  step: 0.5,
  norm: adultBySex({ mean: 1.1, sd: 2.7 }, { mean: 0.4, sd: 2.3 }, { mean: 0.8, sd: 2.7 }),
  source: MCNAMARA_1984,
  docRules: ['Positive = point A in front of the nasion perpendicular.'],
  bands: [
    { at: 'low', label: both('Maxilla behind the nasion perpendicular', 'الفك العلوي خلف عمودي الناسيون'), suggest: [problem(SKELETAL, 'Maxillary deficiency')] },
    { at: 'high', label: both('Maxilla in front of the nasion perpendicular', 'الفك العلوي أمام عمودي الناسيون'), suggest: [problem(SKELETAL, 'Maxillary prognathism')] },
  ],
};

const POG_NPERP: NumberField = {
  kind: 'number',
  key: 'pogNperp',
  abbr: 'Pog–N⊥',
  label: both('Pogonion to nasion perpendicular', 'البوجونيون إلى عمودي الناسيون'),
  unit: 'mm',
  min: -30,
  max: 20,
  step: 0.5,
  norm: adultBySex({ mean: -0.3, sd: 3.8 }, { mean: -1.8, sd: 4.5 }, { mean: -1.1, sd: 4.5 }),
  source: MCNAMARA_1984,
  docRules: ['Negative = pogonion behind the nasion perpendicular.'],
  bands: [
    { at: 'low', label: both('Chin behind the nasion perpendicular', 'الذقن خلف عمودي الناسيون'), suggest: [problem(SKELETAL, 'Mandibular retrognathia')] },
    { at: 'high', label: both('Chin in front of the nasion perpendicular', 'الذقن أمام عمودي الناسيون'), suggest: [problem(SKELETAL, 'Mandibular prognathism')] },
  ],
};

const CO_A: NumberField = {
  kind: 'number',
  key: 'coA',
  abbr: 'Co–A',
  label: both('Effective maxillary length (Co–A)', 'الطول الفعلي للفك العلوي (Co–A)'),
  unit: 'mm',
  min: 60,
  max: 130,
  step: 0.5,
  norm: adultLengthBySex({ mean: 99.8, sd: 6.0 }, { mean: 91.0, sd: 4.3 }, { mean: 95.4, sd: 6.0 }),
  source: MCNAMARA_1984,
  bands: [
    { at: 'low', label: both('Short maxilla (Co–A)', 'قصر الفك العلوي (Co–A)') },
    { at: 'high', label: both('Long maxilla (Co–A)', 'طول الفك العلوي (Co–A)') },
  ],
};

const CO_GN: NumberField = {
  kind: 'number',
  key: 'coGn',
  abbr: 'Co–Gn',
  label: both('Effective mandibular length (Co–Gn)', 'الطول الفعلي للفك السفلي (Co–Gn)'),
  unit: 'mm',
  min: 80,
  max: 170,
  step: 0.5,
  norm: adultLengthBySex({ mean: 134.3, sd: 6.8 }, { mean: 120.2, sd: 5.3 }, { mean: 127.3, sd: 6.8 }),
  source: MCNAMARA_1984,
  bands: [
    { at: 'low', label: both('Short mandible (Co–Gn)', 'قصر الفك السفلي (Co–Gn)') },
    { at: 'high', label: both('Long mandible (Co–Gn)', 'طول الفك السفلي (Co–Gn)') },
  ],
};

const MM_DIFF: ComputedField = {
  kind: 'computed',
  key: 'mmDiff',
  abbr: 'Mx–Md diff',
  label: both('Maxillomandibular differential (Co–Gn minus Co–A)', 'الفرق بين طولي الفكين (Co–Gn ناقص Co–A)'),
  unit: 'mm',
  min: 0,
  max: 60,
  step: 0.5,
  from: ['coA', 'coGn'],
  compute: (v) => (v.coA !== undefined && v.coGn !== undefined ? v.coGn - v.coA : undefined),
  norm: adultLengthBySex({ mean: 34.5, sd: 4.0 }, { mean: 29.2, sd: 3.3 }, { mean: 31.9, sd: 4.0 }),
  source: MCNAMARA_1984,
  bands: [
    { at: 'high', label: both('Mandible long for the maxilla (differential increased)', 'الفك السفلي طويل نسبةً للعلوي'), suggest: [problem(SKELETAL, 'Class III skeletal')] },
    { at: 'low', label: both('Mandible short for the maxilla (differential reduced)', 'الفك السفلي قصير نسبةً للعلوي'), suggest: [problem(SKELETAL, 'Class II skeletal')] },
  ],
};

const LAFH_MM: NumberField = {
  kind: 'number',
  key: 'lafhMm',
  abbr: 'LAFH mm',
  label: both('Lower anterior face height (ANS–Me, mm)', 'ارتفاع الوجه الأمامي السفلي (ANS–Me، مم)'),
  unit: 'mm',
  min: 40,
  max: 100,
  step: 0.5,
  norm: adultLengthBySex({ mean: 74.6, sd: 5.0 }, { mean: 66.7, sd: 4.1 }, { mean: 70.7, sd: 5.0 }),
  source: MCNAMARA_1984,
  docRules: ['In millimetres (ANS to menton). The "LAFH %" entry is the same region as a share of the total face height.'],
  bands: [
    { at: 'high', label: both('Increased lower face height (mm)', 'زيادة ارتفاع الوجه السفلي (مم)') },
    { at: 'low', label: both('Decreased lower face height (mm)', 'نقص ارتفاع الوجه السفلي (مم)') },
  ],
};

// ---- Ricketts

const FACIAL_AXIS: NumberField = {
  kind: 'number',
  key: 'facialAxis',
  abbr: 'Facial axis',
  label: both('Facial axis (Ba–N to Pt–Gn)', 'المحور الوجهي (Facial axis)'),
  unit: '°',
  min: 70,
  max: 110,
  step: 0.5,
  norm: { mean: 90, sd: 3.5 },
  source: RICKETTS,
  docRules: ['Above the norm: the chin grows forward (horizontal tendency). Below: down and back (vertical tendency).'],
  bands: [
    { at: 'high', label: both('Facial axis above the norm: forward (horizontal) growth tendency', 'محور وجهي أعلى من المعدل: نمو أفقي') },
    { at: 'low', label: both('Facial axis below the norm: downward (vertical) growth tendency', 'محور وجهي أقل من المعدل: نمو عمودي') },
  ],
};

const FACIAL_DEPTH: NumberField = {
  kind: 'number',
  key: 'facialDepth',
  abbr: 'Facial depth',
  label: both('Facial angle / facial depth (FH to N–Pog)', 'الزاوية الوجهية / العمق الوجهي (FH إلى N–Pog)'),
  unit: '°',
  min: 70,
  max: 105,
  step: 0.5,
  norm: ricketts9(87, 0.33, 3),
  source: `${RICKETTS}; same angle as the Downs facial angle`,
  docRules: ['Ricketts: 87° ± 3 at age 9, increasing by 0.33° each year (the norm follows the patient’s age; at 18 and over it stays at the age-18 value). Downs gave 87.8° (range 82–95) for the same angle.'],
  bands: [
    { at: 'high', label: both('Prominent chin (facial angle above the norm)', 'ذقن بارز (زاوية وجهية أعلى من المعدل)'), suggest: [problem(SKELETAL, 'Mandibular prognathism')] },
    { at: 'low', label: both('Retruded chin (facial angle below the norm)', 'ذقن متراجع (زاوية وجهية أقل من المعدل)'), suggest: [problem(SKELETAL, 'Mandibular retrognathia')] },
  ],
};

const LFH_ANGLE: NumberField = {
  kind: 'number',
  key: 'lfhAngle',
  abbr: 'LFH angle',
  label: both('Lower face height angle (ANS–Xi–Pm)', 'زاوية ارتفاع الوجه السفلي (ANS–Xi–Pm)'),
  unit: '°',
  min: 30,
  max: 65,
  step: 0.5,
  norm: { mean: 47, sd: 4 },
  source: RICKETTS,
  bands: [
    { at: 'high', label: both('Increased lower face height (angle)', 'زيادة ارتفاع الوجه السفلي (زاوية)') },
    { at: 'low', label: both('Decreased lower face height (angle)', 'نقص ارتفاع الوجه السفلي (زاوية)') },
  ],
};

const CONVEXITY_MM: NumberField = {
  kind: 'number',
  key: 'convexityMm',
  abbr: 'Convexity',
  label: both('Convexity of point A to N–Pog (mm)', 'تحدب النقطة A بالنسبة لـ N–Pog (مم)'),
  unit: 'mm',
  min: -15,
  max: 20,
  step: 0.5,
  norm: ricketts9(2, -0.2, 2),
  source: RICKETTS,
  docRules: ['Ricketts: 2 mm ± 2 at age 9, decreasing by 0.2 mm each year (the norm follows the patient’s age; at 18 and over it stays at the age-18 value).'],
  bands: [
    { at: 'high', label: both('Convex skeletal profile (Class II tendency)', 'بروفايل هيكلي محدب (ميل Class II)') },
    { at: 'low', label: both('Flat or concave skeletal profile (Class III tendency)', 'بروفايل هيكلي مسطح أو مقعر (ميل Class III)') },
  ],
};

const L1_APOG: NumberField = {
  kind: 'number',
  key: 'l1apog',
  abbr: 'L1–APog',
  label: both('Lower incisor to A–Pog (mm)', 'القاطع السفلي إلى A–Pog (مم)'),
  unit: 'mm',
  min: -12,
  max: 15,
  step: 0.5,
  norm: { mean: 1, sd: 2 },
  source: RICKETTS,
  bands: [
    { at: 'high', label: both('Lower incisors forward of A–Pog', 'القواطع السفلية أمام خط A–Pog'), suggest: [problem(DENTAL, 'Proclined lower incisors')] },
    { at: 'low', label: both('Lower incisors behind A–Pog', 'القواطع السفلية خلف خط A–Pog'), suggest: [problem(DENTAL, 'Retroclined lower incisors')] },
  ],
};

// ---- Downs

const CONVEXITY_ANGLE: NumberField = {
  kind: 'number',
  key: 'convexityAngle',
  abbr: 'Convexity°',
  label: both('Angle of convexity (N–A–Pog)', 'زاوية التحدب (N–A–Pog)'),
  unit: '°',
  min: -30,
  max: 30,
  step: 0.5,
  norm: { low: -8.5, high: 10 },
  source: DOWNS_1948,
  docRules: ['Downs: mean 0°; positive = convex profile.'],
  bands: [
    { at: 'high', label: both('Convex skeletal profile (Class II tendency)', 'بروفايل هيكلي محدب (ميل Class II)') },
    { at: 'low', label: both('Concave skeletal profile (Class III tendency)', 'بروفايل هيكلي مقعر (ميل Class III)') },
  ],
};

const AB_PLANE: NumberField = {
  kind: 'number',
  key: 'abPlane',
  abbr: 'A–B plane',
  label: both('A–B plane angle (to N–Pog)', 'زاوية مستوى A–B (إلى N–Pog)'),
  unit: '°',
  min: -20,
  max: 10,
  step: 0.5,
  norm: { low: -9, high: 0 },
  source: DOWNS_1948,
  docRules: ['Downs: mean about −4.6° (some tabulations give −4.8°). Negative = B behind A.'],
  bands: [
    { at: 'high', label: both('A–B plane above the range (Class III tendency)', 'مستوى A–B أعلى من المدى (ميل Class III)') },
    { at: 'low', label: both('A–B plane below the range (Class II tendency)', 'مستوى A–B أقل من المدى (ميل Class II)') },
  ],
};

const Y_AXIS: NumberField = {
  kind: 'number',
  key: 'yAxis',
  abbr: 'Y-axis',
  label: both('Y-axis (S–Gn to Frankfort)', 'المحور Y (S–Gn إلى فرانكفورت)'),
  unit: '°',
  min: 45,
  max: 80,
  step: 0.5,
  norm: { low: 53, high: 66 },
  source: DOWNS_1948,
  docRules: ['Downs: mean 59.4°.'],
  bands: [
    { at: 'high', label: both('Y-axis above the range: downward-backward growth', 'المحور Y أعلى من المدى: نمو للأسفل والخلف') },
    { at: 'low', label: both('Y-axis below the range: forward growth', 'المحور Y أقل من المدى: نمو للأمام') },
  ],
};

const OCC_FH: NumberField = {
  kind: 'number',
  key: 'occPlaneFh',
  abbr: 'Occ–FH',
  label: both('Occlusal plane to Frankfort', 'المستوى الإطباقي إلى فرانكفورت'),
  unit: '°',
  min: -10,
  max: 30,
  step: 0.5,
  norm: { low: 1.5, high: 14 },
  source: DOWNS_1948,
  docRules: ['Downs: mean 9.3° (the cant of the occlusal plane).'],
  bands: [
    { at: 'high', label: both('Steep occlusal plane', 'مستوى إطباقي شديد الميل') },
    { at: 'low', label: both('Flat occlusal plane', 'مستوى إطباقي مسطح') },
  ],
};

const L1_OCC: NumberField = {
  kind: 'number',
  key: 'l1Occ',
  abbr: 'L1–Occ',
  label: both('Lower incisor to occlusal plane', 'القاطع السفلي إلى المستوى الإطباقي'),
  unit: '°',
  min: -10,
  max: 50,
  step: 0.5,
  norm: { low: 3.5, high: 20 },
  source: DOWNS_1948,
  docRules: ['Downs: mean 14.5°.'],
  bands: [
    { at: 'high', label: both('Lower incisor angle above the range to the occlusal plane', 'زاوية القاطع السفلي أعلى من المدى') },
    { at: 'low', label: both('Lower incisor angle below the range to the occlusal plane', 'زاوية القاطع السفلي أقل من المدى') },
  ],
};

const U1_APOG: NumberField = {
  kind: 'number',
  key: 'u1apog',
  abbr: 'U1–APog',
  label: both('Upper incisor to A–Pog (mm)', 'القاطع العلوي إلى A–Pog (مم)'),
  unit: 'mm',
  min: -10,
  max: 15,
  step: 0.5,
  source: 'Downs 1948 (value could not be verified: not graded)',
  docRules: ['Recorded only. Downs’ value for this distance could not be checked against a source, so no norm is applied.'],
};

// ---- Jarabak

const SADDLE: NumberField = {
  kind: 'number',
  key: 'saddle',
  abbr: 'Saddle',
  label: both('Saddle angle (N–S–Ar)', 'زاوية السرج (N–S–Ar)'),
  unit: '°',
  min: 100,
  max: 150,
  step: 0.5,
  norm: { mean: 123, sd: 5 },
  source: JARABAK,
  bands: [
    { at: 'high', label: both('Large saddle angle (posterior condyle position)', 'زاوية سرج كبيرة') },
    { at: 'low', label: both('Small saddle angle (anterior condyle position)', 'زاوية سرج صغيرة') },
  ],
};

const ARTICULAR: NumberField = {
  kind: 'number',
  key: 'articular',
  abbr: 'Articular',
  label: both('Articular angle (S–Ar–Go)', 'الزاوية المفصلية (S–Ar–Go)'),
  unit: '°',
  min: 120,
  max: 170,
  step: 0.5,
  norm: { mean: 143, sd: 6 },
  source: JARABAK,
  bands: [
    { at: 'high', label: both('Large articular angle (retrognathic mandible tendency)', 'زاوية مفصلية كبيرة') },
    { at: 'low', label: both('Small articular angle (prognathic mandible tendency)', 'زاوية مفصلية صغيرة') },
  ],
};

const GONIAL: NumberField = {
  kind: 'number',
  key: 'gonial',
  abbr: 'Gonial',
  label: both('Gonial angle (Ar–Go–Me)', 'الزاوية الفكية (Ar–Go–Me)'),
  unit: '°',
  min: 100,
  max: 150,
  step: 0.5,
  norm: { mean: 130, sd: 7 },
  source: JARABAK,
  docRules: ['Some tabulations give 128° ± 7 for the gonial angle (and 394° for the sum); the Björk / Jarabak values 130° and 396° are used.'],
  bands: [
    { at: 'high', label: both('Large gonial angle (open, vertical form)', 'زاوية فكية كبيرة') },
    { at: 'low', label: both('Small gonial angle (closed, horizontal form)', 'زاوية فكية صغيرة') },
  ],
};

const JARABAK_SUM: ComputedField = {
  kind: 'computed',
  key: 'jarabakSum',
  abbr: 'Σ angles',
  label: both('Sum of the three angles (saddle + articular + gonial)', 'مجموع الزوايا الثلاث (سرج + مفصلية + فكية)'),
  unit: '°',
  min: 340,
  max: 440,
  step: 0.5,
  from: ['saddle', 'articular', 'gonial'],
  compute: (v) => (v.saddle !== undefined && v.articular !== undefined && v.gonial !== undefined ? v.saddle + v.articular + v.gonial : undefined),
  norm: { mean: 396, sd: 6 },
  source: JARABAK,
  docRules: ['Above the norm: clockwise (vertical) growth tendency; below: counter-clockwise (horizontal) tendency.'],
  bands: [
    { at: 'high', label: both('Clockwise (vertical) growth tendency', 'ميل للنمو العمودي (Clockwise)') },
    { at: 'low', label: both('Counter-clockwise (horizontal) growth tendency', 'ميل للنمو الأفقي (Counter-clockwise)') },
  ],
};

const S_GO: NumberField = {
  kind: 'number',
  key: 'sGo',
  abbr: 'S–Go',
  label: both('Posterior face height (S–Go)', 'ارتفاع الوجه الخلفي (S–Go)'),
  unit: 'mm',
  min: 40,
  max: 110,
  step: 0.5,
};

const N_ME: NumberField = {
  kind: 'number',
  key: 'nMe',
  abbr: 'N–Me',
  label: both('Anterior face height (N–Me)', 'ارتفاع الوجه الأمامي (N–Me)'),
  unit: 'mm',
  min: 70,
  max: 160,
  step: 0.5,
};

const JARABAK_RATIO: ComputedField = {
  kind: 'computed',
  key: 'jarabakRatio',
  abbr: 'S–Go/N–Me',
  label: both('Face height ratio (S–Go ÷ N–Me)', 'نسبة ارتفاع الوجه (S–Go ÷ N–Me)'),
  unit: '%',
  min: 40,
  max: 90,
  step: 0.5,
  from: ['sGo', 'nMe'],
  compute: (v) => (v.sGo !== undefined && v.nMe !== undefined && v.nMe > 0 ? (100 * v.sGo) / v.nMe : undefined),
  norm: { low: 62, high: 65 },
  source: JARABAK,
  docRules: ['Posterior over anterior face height. 62–65 % is a straight downward growth type; below 62 % a vertical type; above 65 % a horizontal type.'],
  bands: [
    { at: 'high', label: both('Horizontal growth tendency (ratio above 65 %)', 'ميل للنمو الأفقي (النسبة أعلى من 65%)') },
    { at: 'low', label: both('Vertical growth tendency (ratio below 62 %)', 'ميل للنمو العمودي (النسبة أقل من 62%)') },
  ],
};

// ---- Growth stage and the skeletal class

const CVM: SelectField = {
  kind: 'select',
  key: 'cvm',
  abbr: 'CVM',
  label: both('Growth stage (cervical vertebral maturation)', 'مرحلة النمو (نضج الفقرات العنقية)'),
  help: both(
    'Read the second to fourth neck vertebrae on the lateral ceph. The lower borders of C2, then C3, then C4 develop a curve, and the bodies of C3 and C4 change from wedge-shaped to rectangular to square.',
    'اقرأ الفقرات العنقية الثانية إلى الرابعة على الصورة الجانبية. تظهر تقعرات الحافة السفلية لـ C2 ثم C3 ثم C4، وتتحول أجسام C3 وC4 من شكل إسفيني إلى مستطيل ثم مربع.',
  ),
  source: BACCETTI_2005,
  docRules: ['CS1–CS2 pre-pubertal, CS3–CS4 pubertal, CS5–CS6 post-pubertal. The peak of mandibular growth falls between CS3 and CS4.'],
  options: [
    { value: 'CS1', label: both('CS1 — pre-pubertal: peak growth about 2 years away', 'CS1 — قبل البلوغ: ذروة النمو بعد نحو سنتين') },
    { value: 'CS2', label: both('CS2 — pre-pubertal: peak growth about 1 year away', 'CS2 — قبل البلوغ: ذروة النمو بعد نحو سنة') },
    { value: 'CS3', label: both('CS3 — pubertal: peak growth within the next year', 'CS3 — البلوغ: ذروة النمو خلال السنة القادمة') },
    { value: 'CS4', label: both('CS4 — pubertal: peak growth passed in the last 1–2 years', 'CS4 — البلوغ: ذروة النمو مرّت قبل 1–2 سنة') },
    { value: 'CS5', label: both('CS5 — post-pubertal: peak ended at least 1 year ago', 'CS5 — بعد البلوغ: انتهت الذروة قبل سنة على الأقل') },
    { value: 'CS6', label: both('CS6 — post-pubertal: peak ended at least 2 years ago', 'CS6 — بعد البلوغ: انتهت الذروة قبل سنتين على الأقل') },
  ],
};

/**
 * The skeletal class is proposed from ANB (and compared with Wits when it is there); the dentist confirms or chooses another.
 * Only the dentist's choice is stored and printed.
 */
export const skeletalClassProposal = (x: Inputs): { value: string; reason: L10n } | undefined => {
  const anb = x.anb;
  if (typeof anb !== 'number') return undefined;
  const value = anb > 4 ? 'II' : anb < 0 ? 'III' : 'I';
  const wits = typeof x.wits === 'number' ? x.wits : undefined;
  const witsSide = wits === undefined ? undefined : wits > 2 ? 'II' : wits < -2 ? 'III' : 'I';
  const shown = Math.round(anb * 10) / 10;
  const en = `ANB ${shown}° (Class I is 0° to 4°)${witsSide && witsSide !== value ? `; Wits points to Class ${witsSide}, please check` : ''}`;
  const ar = `ANB ${shown}° (Class I من 0° إلى 4°)${witsSide && witsSide !== value ? `؛ Wits يشير إلى Class ${witsSide}، يُرجى التأكد` : ''}`;
  return { value, reason: both(en, ar) };
};

const SKELETAL_CLASS: ProposalField = {
  kind: 'proposal',
  key: 'skeletalClass',
  abbr: 'Skeletal class',
  label: both('Skeletal class (confirmed by the dentist)', 'الصنف الهيكلي (يؤكده الطبيب)'),
  source: 'Steiner 1953 (ANB 2° ± 2: Class I is 0° to 4°); Jacobson 1975 (Wits)',
  docRules: ['The app suggests the class from ANB (above 4° = Class II, below 0° = Class III) and says when Wits points the other way. Only the dentist’s choice is stored and printed.'],
  inputs: {
    anb: { key: 'anb', type: 'number', label: both('ANB', 'ANB') },
    wits: { key: 'wits', type: 'number', optional: true },
  },
  propose: skeletalClassProposal,
  options: [
    { value: 'I', label: both('Skeletal Class I', 'علاقة هيكلية Class I'), tone: 'normal', suggest: [problem(SKELETAL, 'Class I skeletal')] },
    { value: 'II', label: both('Skeletal Class II', 'علاقة هيكلية Class II'), tone: 'flag', suggest: [problem(SKELETAL, 'Class II skeletal'), finding('Class II')] },
    { value: 'III', label: both('Skeletal Class III', 'علاقة هيكلية Class III'), tone: 'flag', suggest: [problem(SKELETAL, 'Class III skeletal'), finding('Class III')] },
  ],
};

/* ============================================================ sets, sections, schema */

export const CEPH_SECTIONS = [
  { id: 'skeletal', title: both('Skeletal (antero-posterior)', 'الهيكل (أمامي–خلفي)'), fields: [SNA, SNB, ANB, SND, WITS, A_NPERP, POG_NPERP, CO_A, CO_GN, MM_DIFF, FACIAL_AXIS, FACIAL_DEPTH, CONVEXITY_MM, CONVEXITY_ANGLE, AB_PLANE] },
  { id: 'vertical', title: both('Vertical', 'العمودي'), fields: [FMA, SNMP, LAFH, LAFH_MM, LFH_ANGLE, Y_AXIS, OCC_FH, OCC_SN, SADDLE, ARTICULAR, GONIAL, JARABAK_SUM, S_GO, N_ME, JARABAK_RATIO] },
  { id: 'dental', title: both('Dental', 'الأسنان'), fields: [U1_SN, U1_NA, U1_NA_MM, L1_NB, L1_NB_MM, IMPA, FMIA, INTERINCISAL, L1_OCC, L1_APOG, U1_APOG] },
  { id: 'incisorRel', title: both('Incisor relationship', 'علاقة القواطع'), fields: [OVERJET, OVERBITE] },
  { id: 'soft', title: both('Soft tissue', 'الأنسجة الرخوة'), fields: [NASOLABIAL, E_UPPER, E_LOWER] },
  { id: 'growth', title: both('Growth stage', 'مرحلة النمو'), fields: [CVM] },
  { id: 'classification', title: both('Classification', 'التصنيف'), fields: [SKELETAL_CLASS] },
] as const;

/**
 * The named analyses. A measurement in several sets has ONE key and ONE value (IMPA is IMPA in Tweed, Downs and the others). The
 * defaults cover every measurement the table had before the sets existed, so saved cases look the same.
 */
export const CEPH_SETS: readonly AnalysisSet[] = [
  { id: 'steiner', label: both('Steiner', 'ستاينر (Steiner)'), source: STEINER_1953, fields: ['sna', 'snb', 'anb', 'snd', 'u1sn', 'u1na', 'u1naMm', 'l1nb', 'l1nbMm', 'interincisal', 'occSn', 'snmp'] },
  { id: 'tweed', label: both('Tweed', 'تويد (Tweed)'), source: TWEED_1954, fields: ['fma', 'fmia', 'impa'] },
  { id: 'extras', label: both('Other measurements (Wits, face height %, soft tissue, overjet, overbite)', 'قياسات أخرى (Wits، ارتفاع الوجه %، الأنسجة الرخوة، البروز والعضة)'), source: 'Jacobson 1975; Legan & Burstone 1980; Ricketts 1968', fields: ['wits', 'lafh', 'nla', 'eUpper', 'eLower', 'overjet', 'overbite'] },
  { id: 'mcnamara', label: both('McNamara', 'ماكنمارا (McNamara)'), source: MCNAMARA_1984, fields: ['aNperp', 'pogNperp', 'coA', 'coGn', 'mmDiff', 'lafhMm'] },
  { id: 'ricketts', label: both('Ricketts', 'ريكيتس (Ricketts)'), source: RICKETTS, fields: ['facialAxis', 'facialDepth', 'fma', 'lfhAngle', 'convexityMm', 'l1apog', 'eUpper', 'eLower'] },
  { id: 'downs', label: both('Downs', 'داونز (Downs)'), source: DOWNS_1948, fields: ['facialDepth', 'convexityAngle', 'abPlane', 'fma', 'yAxis', 'occPlaneFh', 'interincisal', 'l1Occ', 'impa', 'u1apog'] },
  { id: 'jarabak', label: both('Jarabak (Björk polygon)', 'جاراباك (Jarabak)'), source: JARABAK, fields: ['saddle', 'articular', 'gonial', 'jarabakSum', 'sGo', 'nMe', 'jarabakRatio'] },
];

/** The McNamara measurements whose norms are adult lengths (the A / pogonion to nasion-perpendicular distances are not in this group). */
const MCNAMARA_ADULT_LENGTH_KEYS = ['coA', 'coGn', 'mmDiff', 'lafhMm'];

/** Quiet note: McNamara's length norms are adult values, so under 18 (or with no age on the case) the lengths are not graded. */
export function cephReview(data: Record<string, unknown>, ctx?: ReadContext): readonly GroupNote[] {
  const age = ctx?.patient?.ageYears;
  const using = activeSetIds(CEPH_SCHEMA, data).includes('mcnamara') && MCNAMARA_ADULT_LENGTH_KEYS.some((k) => typeof data[k] === 'number');
  if (using && (age === undefined || age < 18)) {
    return [
      {
        key: 'mcnamaraAdult',
        tone: 'info',
        text: both(
          'McNamara length norms apply to adults; not graded for a growing patient (or when the age is not on the case). The lengths are recorded without a band or flag.',
          'معايير أطوال ماكنمارا للبالغين؛ لا تُقيَّم لدى المريض في طور النمو (أو عند غياب العمر في الحالة). تُسجَّل الأطوال دون نطاق أو علامة.',
        ),
      },
    ];
  }
  return [];
}

export const CEPH_SCHEMA: WidgetSchema = {
  id: 'ceph',
  version: 1,
  title: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  slideTitle: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  standard: CEPH_STANDARD,
  sections: CEPH_SECTIONS,
  sets: CEPH_SETS,
  defaultSets: ['steiner', 'tweed', 'extras'],
  review: cephReview,
};

/** The sets to switch on so that every one of these measurements is shown (a measurement already shown needs nothing). */
export function setsToShow(keys: readonly string[], selected: readonly string[]): string[] {
  const shown = new Set(CEPH_SETS.filter((s) => selected.includes(s.id)).flatMap((s) => s.fields));
  const inAnySet = new Set(CEPH_SETS.flatMap((s) => s.fields));
  const add: string[] = [];
  for (const k of keys) {
    if (shown.has(k) || !inAnySet.has(k)) continue;
    const set = CEPH_SETS.find((s) => s.fields.includes(k))!;
    add.push(set.id);
    for (const f of set.fields) shown.add(f);
  }
  return add;
}

/** The slides: the Steiner / Tweed / other rows the table always had on the first slide, then one slide for each further analysis in use. */
export const cephPages = pagesBySet(['steiner', 'tweed', 'extras']);

export const tool: ClinicalTool = schemaTool({
  schema: CEPH_SCHEMA,
  pages: cephPages,
  // the schema form with a "read values from a tracing" action on top
  editor: () => import('../CephEditor').then((m) => ({ default: m.CephEditor })),
  norms: {
    title: 'Cephalometric analysis (`ceph`)',
    order: 10,
    intro: `Cephalometric standard: ${CEPH_STANDARD.en}. Analyses the dentist can switch on: Steiner, Tweed and “other measurements” (on by default, so older cases look the same), McNamara, Ricketts, Downs, Jarabak.`,
    rows: describeSections('ceph', CEPH_SECTIONS),
    confirm: [
      { item: 'Spread of LAFH, U1–SN and the interincisal angle', question: 'The 55 % lower face height, 103° ± 6 and 131° ± 6 are the commonly taught values but their spreads are approximate. Agree?' },
      { item: 'Steiner spreads', question: 'SNA, SNB, ANB and SND have ± 2 in the tabulations. For U1–NA (22°, 4 mm) and L1–NB (25°, 4 mm) Steiner gave single values; the ± 2 used here is the spread tabulated by bceph.com. Occlusal plane to SN (14°) has no spread, so it is recorded but not graded. Agree?' },
      { item: 'SN–MP is the Steiner GoGn–SN', question: 'The existing SN–MP entry (32° ± 5) is used for Steiner’s GoGn–SN angle (32°). The two planes differ by a degree or two. Keep one entry?' },
      { item: 'Tweed FMIA 65° ± 5', question: 'FMIA is worked out as 180° − FMA − IMPA and compared with 65° ± 5. Tweed also gave 68° as the aim for FMA 25° ± 4. Keep 65°?' },
      { item: 'McNamara sex norms', question: 'Adult norms by sex are from McNamara 1984 (Co–A 99.8 / 91.0, Co–Gn 134.3 / 120.2, ANS–Me 74.6 / 66.7 mm and so on, male / female). The paper itself could not be opened: the values are as tabulated in a 2014 paper. When sex or age (under 18) is missing, the app uses the average of the two means with the larger spread (our approximation, labelled “general norm”). Agree?' },
      { item: 'Ricketts age rule', question: 'Facial depth is 87° ± 3 at 9 years, plus 0.33° a year; convexity is 2 mm ± 2 at 9 years, minus 0.2 mm a year; both stop changing at 18. The yearly rates were found in secondary sources only. Agree?' },
      { item: 'Ricketts facial axis and lower face height', question: 'Facial axis 90° ± 3.5 and lower face height angle 47° ± 4 (secondary sources). Agree?' },
      { item: 'Shared measurements keep one norm', question: 'FMA (Tweed 25° ± 3) is also the mandibular plane of Downs, Ricketts and McNamara, whose own means differ (22°, 26°). IMPA and the interincisal angle are shared the same way. Keep one norm per measurement?' },
      { item: 'Downs ranges', question: 'Downs’ ranges are the lowest to highest of 20 adolescents (convexity −8.5 to 10, A–B plane −9 to 0, Y-axis 53 to 66, occlusal plane 1.5 to 14, lower incisor to occlusal plane 3.5 to 20). A–B plane mean is −4.6° in some tabulations and −4.8° in others. Upper incisor to A–Pog could not be verified and has no norm. Agree?' },
      { item: 'Jarabak values', question: 'Saddle 123° ± 5, articular 143° ± 6, gonial 130° ± 7, sum 396° ± 6, S–Go/N–Me 62–65 %. Some tabulations give 128° and 394°. Which do you use?' },
      { item: 'Growth stage (CVM)', question: 'The six stages are described in our own words from Baccetti et al. 2005 (CS1–CS2 pre-pubertal, CS3–CS4 pubertal, CS5–CS6 post-pubertal, with the timing of the growth peak). Agree?' },
    ],
    notes: {
      wits: 'Jacobson gives 0 ± 2 mm for women and −1 ± 2 mm for men; one value (0 ± 2) is used for both.',
      lafh: 'The 55 % proportion is the commonly taught one; the ± 2 spread is approximate. Please confirm.',
      u1sn: 'Authorities quote 102° to 104°; 103° ± 6 is used (the spread is approximate). Please confirm.',
      interincisal: 'Steiner 131°, Downs 135° (range 130–150.5): 131° is used; the spread is approximate. Please confirm.',
      fma: 'Tweed range 22°–28°; the Steiner SN–MP angle below is the same idea on another plane. Downs, Ricketts and McNamara use the same angle with their own means (about 22°, 26°, 22°); one norm is kept.',
      snmp: 'Also the GoGn–SN angle of Steiner’s analysis (32°).',
      eUpper: 'Ricketts values are for adults; lips sit further back with age, so children read as "protrusive" more easily.',
      eLower: 'Same note as the upper lip.',
      aNperp: 'Male 1.1 ± 2.7, female 0.4 ± 2.3 (adults). The general norm is the average of the two means with the larger spread: our approximation, please confirm.',
      pogNperp: 'Male −0.3 ± 3.8, female −1.8 ± 4.5 (adults). General norm: average of the means, larger spread.',
      coA: 'Male 99.8 ± 6.0, female 91.0 ± 4.3 (adults). General norm: average of the means, larger spread.',
      coGn: 'Male 134.3 ± 6.8, female 120.2 ± 5.3 (adults). General norm: average of the means, larger spread.',
      mmDiff: 'Male 34.5 ± 4.0, female 29.2 ± 3.3 (adults). Worked out as Co–Gn minus Co–A when not typed.',
      lafhMm: 'Male 74.6 ± 5.0, female 66.7 ± 4.1 (adults).',
      facialDepth: 'One value for the Ricketts facial depth and the Downs facial angle (FH to N–Pog). The norm follows Ricketts’ age rule.',
      convexityMm: 'Age rule from Ricketts: please confirm the yearly change.',
      fmia: 'Worked out as 180° − FMA − IMPA when not typed.',
      jarabakSum: 'Worked out as saddle + articular + gonial when not typed.',
      jarabakRatio: 'Worked out as S–Go ÷ N–Me × 100 when not typed.',
      occSn: 'Steiner’s 14° has no published spread: the reading is shown without a High or Low word.',
      u1apog: 'Downs’ value could not be verified: shown without a High or Low word.',
      cvm: 'Own-words descriptions of the Baccetti stages; no drawings are used.',
    },
  },
});
