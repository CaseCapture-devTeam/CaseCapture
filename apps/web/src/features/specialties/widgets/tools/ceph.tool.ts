/**
 * Cephalometric analysis (`ceph`): the measurements of a lateral cephalogram with the norms of the named analyses (adult values).
 * Every number and sentence is here, with its source, so the owner reviews it in docs/clinical-norms.md.
 */
import { both, type ComputedField, type L10n, type NumberField, type WidgetSchema } from '../schema';
import { describeSections, finding, problem } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';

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

export const CEPH_SECTIONS = [
  { id: 'skeletal', title: both('Skeletal (antero-posterior)', 'الهيكل (أمامي–خلفي)'), fields: [SNA, SNB, ANB, WITS] },
  { id: 'vertical', title: both('Vertical', 'العمودي'), fields: [FMA, SNMP, LAFH] },
  { id: 'dental', title: both('Dental', 'الأسنان'), fields: [U1_SN, IMPA, INTERINCISAL] },
  { id: 'soft', title: both('Soft tissue', 'الأنسجة الرخوة'), fields: [NASOLABIAL, E_UPPER, E_LOWER] },
] as const;

export const CEPH_SCHEMA: WidgetSchema = {
  id: 'ceph',
  version: 1,
  title: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  slideTitle: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  standard: CEPH_STANDARD,
  sections: CEPH_SECTIONS,
};

export const tool: ClinicalTool = schemaTool({
  schema: CEPH_SCHEMA,
  // the schema form with a "read values from a tracing" action on top
  editor: () => import('../CephEditor').then((m) => ({ default: m.CephEditor })),
  norms: {
    title: 'Cephalometric analysis (`ceph`)',
    order: 10,
    intro: `Cephalometric standard: ${CEPH_STANDARD.en}.`,
    rows: describeSections('ceph', CEPH_SECTIONS),
    confirm: [
      { item: 'Spread of LAFH, U1–SN and the interincisal angle', question: 'The 55 % lower face height, 103° ± 6 and 131° ± 6 are the commonly taught values but their spreads are approximate. Agree?' },
    ],
    notes: {
      wits: 'Jacobson gives 0 ± 2 mm for women and −1 ± 2 mm for men; one value (0 ± 2) is used for both.',
      lafh: 'The 55 % proportion is the commonly taught one; the ± 2 spread is approximate. Please confirm.',
      u1sn: 'Authorities quote 102° to 104°; 103° ± 6 is used (the spread is approximate). Please confirm.',
      interincisal: 'Steiner 131°, Downs 135°: 131° is used; the spread is approximate. Please confirm.',
      fma: 'Tweed range 22°–28°; the Steiner SN–MP angle below is the same idea on another plane.',
      eUpper: 'Ricketts values are for adults; lips sit further back with age, so children read as "protrusive" more easily.',
      eLower: 'Same note as the upper lip.',
    },
  },
});
