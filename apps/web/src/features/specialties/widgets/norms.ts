/**
 * ALL clinical norms, thresholds and interpretation wording of the clinical widgets live in THIS file, so the owner
 * (a dentist) can review and sign them off in one place. `docs/clinical-norms.md` is generated from this file
 * (see `norms.test.ts`: the test fails when the document is out of date).
 *
 * How to read an entry
 *   norm      the normal value: `{ mean, sd }` (normal = mean ± 1 SD) or `{ low, high }` (normal = inside the range).
 *             A reading outside the norm is "low" / "high"; beyond two SD (or beyond one extra range-width) it is "marked".
 *   bands     what the reading MEANS, first match wins. `at: 'high'` = above the norm, `at: 'low'` = below it;
 *             `when` = an explicit number condition. `tone` overrides the status the norm would give.
 *   suggest   chips offered to the dentist for the problem list / plan / findings. The wording copies the specialty's
 *             own presets so a chip lands next to the dentist's usual ones.
 *   source    the named analysis the value comes from. Where authorities differ, the most widely taught value is used
 *             and the difference is said in `note`.
 *
 * Norms are adult values unless said otherwise. Nothing here is a diagnosis: the app only describes the numbers.
 */
import { both, type Band, type ComputedField, type Field, type L10n, type NumberField, type SelectField, type Sug, type ToothPickerField } from './schema';
import { isPrimary, positionOf, quadrantOf } from './teeth/numbering';

/** Labels the specialty's problem columns / plan rows are matched by (case-insensitive). */
const SKELETAL = 'Skeletal';
const DENTAL = 'Dental';
const SOFT = ['Soft tissue', 'Esthetic'] as const;
const PATHOLOGY = 'Pathology';
const EXTRACTIONS = 'Extractions';

const problem = (hint: string | readonly string[], text: string): Sug => ({ target: 'problem', hint, text });
const finding = (text: string, flag = false): Sug => ({ target: 'findings', text, flag });
const plan = (hint: string, text: string): Sug => ({ target: 'plan', hint, text });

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

/* ============================================================ orthodontic analysis (clinical / study model) */

const ANGLE_SOURCE = 'Angle 1899 classification (half-unit as used clinically)';

const classOptions = (what: 'molar' | 'canine'): SelectField['options'] => {
  const word = what === 'molar' ? 'molar relationship' : 'canine relationship';
  // A molar Class II / III also becomes a finding on the cover slide; a canine one stays in the problem list only.
  const sug = (cls: 'II' | 'III'): Sug[] => [problem(DENTAL, `Class ${cls} ${word}`), ...(what === 'molar' ? [finding(`Class ${cls}`)] : [])];
  return [
    { value: 'I', label: both('Class I', 'Class I'), tone: 'normal' },
    { value: 'II', label: both('Class II', 'Class II'), tone: 'flag', suggest: sug('II') },
    { value: 'II-half', label: both('Class II, half unit', 'Class II نصف وحدة'), tone: 'flag', suggest: sug('II') },
    { value: 'III', label: both('Class III', 'Class III'), tone: 'flag', suggest: sug('III') },
    { value: 'III-half', label: both('Class III, half unit', 'Class III نصف وحدة'), tone: 'flag', suggest: sug('III') },
  ];
};

const MOLAR_R: SelectField = {
  kind: 'select',
  key: 'molarR',
  abbr: 'Molar R',
  label: both('Molar relationship — right', 'علاقة الرحى — اليمين'),
  source: ANGLE_SOURCE,
  docRules: ['Class I is the expected answer; every other choice is flagged.'],
  options: classOptions('molar'),
};
const MOLAR_L: SelectField = { ...MOLAR_R, key: 'molarL', abbr: 'Molar L', label: both('Molar relationship — left', 'علاقة الرحى — اليسار'), options: classOptions('molar') };
const CANINE_R: SelectField = {
  kind: 'select',
  key: 'canineR',
  abbr: 'Canine R',
  label: both('Canine relationship — right', 'علاقة الناب — اليمين'),
  source: ANGLE_SOURCE,
  docRules: ['Class I is the expected answer; every other choice is flagged.'],
  options: classOptions('canine'),
};
const CANINE_L: SelectField = { ...CANINE_R, key: 'canineL', abbr: 'Canine L', label: both('Canine relationship — left', 'علاقة الناب — اليسار'), options: classOptions('canine') };

const OVERJET: NumberField = {
  kind: 'number',
  key: 'overjet',
  abbr: 'OJ',
  label: both('Overjet', 'البروز الأفقي (Overjet)'),
  unit: 'mm',
  min: -15,
  max: 20,
  step: 0.5,
  // Normal 1–3.5 mm: the upper limit is the IOTN grade-1 limit (3.5 mm); 2–4 mm and 2–3 mm are also quoted.
  norm: { low: 1, high: 3.5 },
  source: 'IOTN, Brook & Shaw 1989',
  bands: [
    { when: { lt: 0 }, label: both('Reverse overjet (anterior crossbite)', 'بروز معكوس (Anterior crossbite)'), tone: 'flag', suggest: [problem(DENTAL, 'Anterior crossbite'), finding('Crossbite')] },
    { when: { gte: 0, lt: 1 }, label: both('Edge-to-edge incisors', 'قواطع حافة بحافة (Edge-to-edge)'), tone: 'low' },
    // IOTN: more than 9 mm = grade 5a; more than 6 mm up to 9 mm = grade 4a.
    { when: { gt: 9 }, label: both('Severely increased overjet (more than 9 mm)', 'زيادة شديدة في البروز الأفقي (أكثر من 9 مم)'), tone: 'flag', suggest: [problem(DENTAL, 'Increased overjet'), finding('Increased OJ', true)] },
    { when: { gt: 6 }, label: both('Markedly increased overjet (more than 6 mm)', 'زيادة واضحة في البروز الأفقي (أكثر من 6 مم)'), tone: 'flag', suggest: [problem(DENTAL, 'Increased overjet'), finding('Increased OJ', true)] },
    { when: { gt: 3.5 }, label: both('Increased overjet', 'زيادة في البروز الأفقي (Increased overjet)'), tone: 'high', suggest: [problem(DENTAL, 'Increased overjet'), finding('Increased OJ')] },
    { when: { gte: 1, lte: 3.5 }, label: both('Normal overjet', 'بروز أفقي طبيعي'), tone: 'normal' },
  ],
};

const OVERBITE: NumberField = {
  kind: 'number',
  key: 'overbite',
  abbr: 'OB',
  label: both('Overbite (mm)', 'العضة العميقة (Overbite) — مم'),
  unit: 'mm',
  min: -15,
  max: 15,
  step: 0.5,
  // Textbooks quote 2–4 mm or 1–3 mm; 1–4 mm is used so borderline readings are not flagged.
  norm: { low: 1, high: 4 },
  source: 'Proffit, Contemporary Orthodontics (range widened, see note)',
  bands: [
    { when: { lt: 0 }, label: both('Anterior open bite', 'عضة مفتوحة أمامية (Anterior open bite)'), tone: 'flag', suggest: [problem(DENTAL, 'Anterior open bite'), finding('Open bite', true)] },
    { when: { gte: 0, lt: 1 }, label: both('Reduced overbite / edge-to-edge', 'عضة منخفضة / حافة بحافة'), tone: 'low' },
    { when: { gt: 6 }, label: both('Severely increased overbite (more than 6 mm)', 'عضة عميقة شديدة (أكثر من 6 مم)'), tone: 'flag', suggest: [problem(DENTAL, 'Increased overbite'), finding('Deep bite', true)] },
    { when: { gt: 4 }, label: both('Increased overbite (deep bite)', 'عضة عميقة (Deep bite)'), tone: 'high', suggest: [problem(DENTAL, 'Increased overbite'), finding('Deep bite')] },
    { when: { gte: 1, lte: 4 }, label: both('Normal overbite', 'عضة طبيعية'), tone: 'normal' },
  ],
};

const OVERBITE_PCT: NumberField = {
  kind: 'number',
  key: 'overbitePct',
  abbr: 'OB %',
  label: both('Overbite (% of lower incisor crown)', 'العضة العميقة (% من تاج القاطع السفلي)'),
  unit: '%',
  min: -50,
  max: 100,
  step: 5,
  // Normal cover of the lower incisor crown: about one third (20 %–40 %).
  norm: { low: 20, high: 40 },
  source: 'Textbook: about one third of the lower incisor crown',
  docRules: ['Optional alternative to the millimetre reading; both are shown if both are entered.'],
  bands: [
    { when: { lt: 0 }, label: both('Anterior open bite', 'عضة مفتوحة أمامية (Anterior open bite)'), tone: 'flag', suggest: [problem(DENTAL, 'Anterior open bite'), finding('Open bite', true)] },
    { when: { gt: 40 }, label: both('Increased overbite (deep bite)', 'عضة عميقة (Deep bite)'), tone: 'high', suggest: [problem(DENTAL, 'Increased overbite'), finding('Deep bite')] },
    { when: { gte: 0, lt: 20 }, label: both('Reduced overbite', 'عضة منخفضة'), tone: 'low' },
    { when: { gte: 20, lte: 40 }, label: both('Normal overbite', 'عضة طبيعية'), tone: 'normal' },
  ],
};

/** Crowding (+) / spacing (−) per arch, in millimetres of space needed or left over. */
const crowdingBands = (arch: 'Upper' | 'Lower'): readonly Band[] => [
  // Common clinical grading: mild 1–4 mm, moderate 4–8 mm, severe 8 mm or more. Spacing is the same scale, negative.
  { when: { gte: 8 }, label: both('Severe crowding', 'ازدحام شديد (Severe crowding)'), tone: 'flag', suggest: [problem(DENTAL, `${arch} crowding`), finding('Crowding', true), plan(EXTRACTIONS, 'Therapeutic extraction')] },
  { when: { gte: 4, lt: 8 }, label: both('Moderate crowding', 'ازدحام متوسط (Moderate crowding)'), tone: 'high', suggest: [problem(DENTAL, `${arch} crowding`), finding('Crowding')] },
  { when: { gte: 1, lt: 4 }, label: both('Mild crowding', 'ازدحام خفيف (Mild crowding)'), tone: 'high', suggest: [problem(DENTAL, `${arch} crowding`), finding('Crowding')] },
  { when: { gt: -1, lt: 1 }, label: both('Well aligned', 'اصطفاف جيد'), tone: 'normal' },
  { when: { lte: -4 }, label: both('Marked spacing', 'فراغات واضحة (Marked spacing)'), tone: 'flag', suggest: [problem(DENTAL, 'Spacing'), finding('Spacing', true)] },
  { when: { lte: -1, gt: -4 }, label: both('Spacing', 'فراغات (Spacing)'), tone: 'low', suggest: [problem(DENTAL, 'Spacing'), finding('Spacing')] },
];

const CROWDING_U: NumberField = {
  kind: 'number',
  key: 'crowdingU',
  abbr: 'Upper',
  label: both('Upper arch: crowding (+) / spacing (−)', 'القوس العلوي: ازدحام (+) / فراغات (−)'),
  unit: 'mm',
  min: -20,
  max: 20,
  step: 0.5,
  source: 'Common clinical space-analysis grading',
  docRules: ['Space needed minus space available, in mm. Mild 1 to under 4; moderate 4 to under 8; severe 8 or more; spacing is the same scale below zero.'],
  bands: crowdingBands('Upper'),
};
const CROWDING_L: NumberField = {
  ...CROWDING_U,
  key: 'crowdingL',
  abbr: 'Lower',
  label: both('Lower arch: crowding (+) / spacing (−)', 'القوس السفلي: ازدحام (+) / فراغات (−)'),
  bands: crowdingBands('Lower'),
};

const midlineBands: readonly Band[] = [
  // Common acceptability limit: a dental midline within 2 mm of the reference is accepted.
  { when: { gt: 2 }, label: both('Midline shift', 'انحراف الخط الوسطي (Midline shift)'), tone: 'high', suggest: [problem(DENTAL, 'Midline shift'), finding('Midline shift')] },
  { when: { lte: 2 }, label: both('Midline acceptable (2 mm or less)', 'الخط الوسطي مقبول (حتى 2 مم)'), tone: 'normal' },
];
const sideOptions: SelectField['options'] = [
  { value: 'R', label: both('Right', 'يمين') },
  { value: 'L', label: both('Left', 'يسار') },
];
const MIDLINE_U: NumberField = {
  kind: 'number',
  key: 'midlineU',
  abbr: 'U midline',
  label: both('Upper midline shift from the face', 'انحراف الخط الوسطي العلوي عن الوجه'),
  unit: 'mm',
  min: 0,
  max: 15,
  step: 0.5,
  source: 'Common acceptability limit of 2 mm (e.g. ABO discrepancy index)',
  bands: midlineBands,
};
const MIDLINE_U_SIDE: SelectField = { kind: 'select', key: 'midlineUSide', abbr: 'U side', label: both('Upper midline: shifted to', 'الخط الوسطي العلوي منحرف إلى'), options: sideOptions };
const MIDLINE_L: NumberField = {
  ...MIDLINE_U,
  key: 'midlineL',
  abbr: 'L midline',
  label: both('Lower midline shift from the upper', 'انحراف الخط الوسطي السفلي عن العلوي'),
};
const MIDLINE_L_SIDE: SelectField = { kind: 'select', key: 'midlineLSide', abbr: 'L side', label: both('Lower midline: shifted to', 'الخط الوسطي السفلي منحرف إلى'), options: sideOptions };

/** Crossbite: anterior = incisors and canines (positions 1–3); posterior = premolars and molars. Right = quadrants 1/4, left = 2/3. */
export function crossbiteReading(teeth: string[]): ReturnType<NonNullable<ToothPickerField['interpret']>> {
  const permanent = teeth.filter((t) => !isPrimary(t));
  const all = teeth.length ? teeth : permanent;
  if (!all.length) return undefined;
  const anterior = all.filter((t) => positionOf(t) <= 3);
  const posterior = all.filter((t) => positionOf(t) > 3);
  const sides = new Set(posterior.map((t) => (['UR', 'LR'].includes(quadrantOf(t)) ? 'R' : 'L')));
  const parts: L10n[] = [];
  const suggest: Sug[] = [finding('Crossbite')];
  if (anterior.length) {
    parts.push(both('Anterior crossbite', 'عضة متقاطعة أمامية (Anterior crossbite)'));
    suggest.push(problem(DENTAL, 'Anterior crossbite'));
  }
  if (posterior.length) {
    const bilateral = sides.size > 1;
    parts.push(
      bilateral
        ? both('Bilateral posterior crossbite', 'عضة متقاطعة خلفية من الجانبين (Posterior crossbite)')
        : both('Unilateral posterior crossbite', 'عضة متقاطعة خلفية من جانب واحد (Posterior crossbite)'),
    );
    suggest.push(problem(DENTAL, 'Posterior crossbite'));
  }
  return { label: { en: parts.map((p) => p.en).join(' + '), ar: parts.map((p) => p.ar).join(' + ') }, tone: 'flag', suggest };
}

const CROSSBITE: ToothPickerField = {
  kind: 'toothPicker',
  key: 'crossbite',
  abbr: 'Crossbite',
  label: both('Crossbite — teeth involved', 'العضة المتقاطعة — الأسنان المعنية'),
  many: true,
  source: 'Standard definition',
  docRules: [
    'Any tooth chosen = crossbite (flagged).',
    'Incisors and canines (positions 1–3) = anterior crossbite; premolars and molars = posterior crossbite.',
    'Posterior teeth on both sides = bilateral, on one side = unilateral.',
  ],
  interpret: crossbiteReading,
};

const OPEN_BITE: SelectField = {
  kind: 'select',
  key: 'openBite',
  abbr: 'Open bite',
  label: both('Open bite', 'العضة المفتوحة (Open bite)'),
  source: 'Standard definition',
  options: [
    { value: 'none', label: both('None', 'لا يوجد'), tone: 'normal' },
    { value: 'anterior', label: both('Anterior', 'أمامية (Anterior)'), tone: 'flag', suggest: [problem(DENTAL, 'Anterior open bite'), finding('Open bite', true)] },
    { value: 'posterior-right', label: both('Posterior right', 'خلفية يمين'), tone: 'flag', suggest: [problem(DENTAL, 'Posterior open bite'), finding('Open bite')] },
    { value: 'posterior-left', label: both('Posterior left', 'خلفية يسار'), tone: 'flag', suggest: [problem(DENTAL, 'Posterior open bite'), finding('Open bite')] },
    { value: 'posterior-both', label: both('Posterior, both sides', 'خلفية من الجانبين'), tone: 'flag', suggest: [problem(DENTAL, 'Posterior open bite'), finding('Open bite')] },
  ],
};

const SPEE: NumberField = {
  kind: 'number',
  key: 'spee',
  abbr: 'Spee',
  label: both('Curve of Spee depth (lower)', 'عمق منحنى Spee (السفلي)'),
  unit: 'mm',
  min: 0,
  max: 10,
  step: 0.5,
  // Andrews 1972: a flat to slight curve is part of ideal occlusion; up to 2 mm is accepted here.
  norm: { low: 0, high: 2 },
  source: 'Andrews 1972 (six keys to normal occlusion)',
  bands: [
    { when: { gt: 4 }, label: both('Markedly deep curve of Spee', 'منحنى Spee عميق جداً'), tone: 'flag', suggest: [problem(DENTAL, 'Deep curve of Spee')] },
    { when: { gt: 2 }, label: both('Deep curve of Spee', 'منحنى Spee عميق (Deep curve of Spee)'), tone: 'high', suggest: [problem(DENTAL, 'Deep curve of Spee')] },
    { when: { lte: 2 }, label: both('Curve of Spee within the usual range', 'منحنى Spee ضمن المعتاد'), tone: 'normal' },
  ],
};

const BOLTON_ANT: NumberField = {
  kind: 'number',
  key: 'boltonAnterior',
  abbr: 'Bolton 3-3',
  label: both('Bolton anterior ratio (lower 6 ÷ upper 6)', 'نسبة Bolton الأمامية (سفلي 6 ÷ علوي 6)'),
  unit: '%',
  min: 60,
  max: 95,
  step: 0.1,
  decimals: 1,
  // Bolton 1958: anterior ratio 77.2 % ± 1.65.
  norm: { mean: 77.2, sd: 1.65 },
  source: 'Bolton 1958',
  docRules: ['Optional. Sum of lower canine-to-canine mesiodistal widths divided by the upper sum, times 100. Beyond 2 SD is marked.'],
  bands: [
    { at: 'high', label: both('Lower tooth-size excess (anterior)', 'زيادة حجم الأسنان السفلية (أمامي)') },
    { at: 'low', label: both('Upper tooth-size excess (anterior)', 'زيادة حجم الأسنان العلوية (أمامي)') },
  ],
};
const BOLTON_ALL: NumberField = {
  ...BOLTON_ANT,
  key: 'boltonOverall',
  abbr: 'Bolton 6-6',
  label: both('Bolton overall ratio (lower 12 ÷ upper 12)', 'نسبة Bolton الكلية (سفلي 12 ÷ علوي 12)'),
  // Bolton 1958: overall ratio 91.3 % ± 1.91.
  norm: { mean: 91.3, sd: 1.91 },
  min: 75,
  max: 110,
  bands: [
    { at: 'high', label: both('Lower tooth-size excess (overall)', 'زيادة حجم الأسنان السفلية (كلي)') },
    { at: 'low', label: both('Upper tooth-size excess (overall)', 'زيادة حجم الأسنان العلوية (كلي)') },
  ],
};

const HABITS: SelectField = {
  kind: 'select',
  key: 'habits',
  abbr: 'Habits',
  label: both('Oral habits', 'العادات الفموية'),
  multi: true,
  source: 'Standard list',
  options: [
    { value: 'digit', label: both('Digit sucking', 'مص الإصبع'), tone: 'flag', suggest: [problem(PATHOLOGY, 'Digit-sucking habit')] },
    { value: 'tongue', label: both('Tongue thrust', 'دفع اللسان (Tongue thrust)'), tone: 'flag', suggest: [problem(PATHOLOGY, 'Tongue thrust')] },
    { value: 'mouth', label: both('Mouth breathing', 'التنفس من الفم'), tone: 'flag', suggest: [problem(PATHOLOGY, 'Mouth breather')] },
    { value: 'lip', label: both('Lip biting / sucking', 'عض / مص الشفة'), tone: 'flag' },
    { value: 'nail', label: both('Nail biting', 'قضم الأظافر'), tone: 'flag' },
    { value: 'bruxism', label: both('Bruxism', 'صرير الأسنان (Bruxism)'), tone: 'flag', suggest: [problem(PATHOLOGY, 'Bruxism')] },
  ],
};

export const ORTHO_SECTIONS = [
  { id: 'sagittal', title: both('Molar and canine relationship', 'علاقة الأرحاء والأنياب'), fields: [MOLAR_R, MOLAR_L, CANINE_R, CANINE_L] },
  { id: 'incisors', title: both('Overjet, overbite and open bite', 'البروز، العضة والعضة المفتوحة'), fields: [OVERJET, OVERBITE, OVERBITE_PCT, OPEN_BITE, SPEE] },
  { id: 'space', title: both('Space and midlines', 'المسافات والخطوط الوسطية'), fields: [CROWDING_U, CROWDING_L, MIDLINE_U, MIDLINE_U_SIDE, MIDLINE_L, MIDLINE_L_SIDE] },
  { id: 'transverse', title: both('Crossbite, tooth size and habits', 'العضة المتقاطعة، حجم الأسنان والعادات'), fields: [CROSSBITE, BOLTON_ANT, BOLTON_ALL, HABITS] },
] as const;

/* ============================================================ the flat list for the review document */

export interface NormRow {
  widget: 'ceph' | 'orthoAnalysis';
  key: string;
  measure: string;
  unit: string;
  /** "82 ± 2" or "1–3.5"; empty when the reading has no numeric norm. */
  normal: string;
  /** The rules that give a reading its wording, in the order they are tried. */
  rules: { when: string; text: string; status: string; chips: string[] }[];
  source: string;
  notes: string[];
}

const num = (n: number) => String(Math.round(n * 1000) / 1000);

function condText(c: Band['when'], at: Band['at'], norm: NumberField['norm']): string {
  if (at) {
    if (!norm) return at;
    const [lo, hi] = 'mean' in norm ? [norm.mean - norm.sd, norm.mean + norm.sd] : [norm.low, norm.high];
    return at === 'low' ? `below ${num(lo)}` : at === 'high' ? `above ${num(hi)}` : `${num(lo)} to ${num(hi)}`;
  }
  const parts: string[] = [];
  if (c?.gte !== undefined) parts.push(`≥ ${num(c.gte)}`);
  if (c?.gt !== undefined) parts.push(`> ${num(c.gt)}`);
  if (c?.lte !== undefined) parts.push(`≤ ${num(c.lte)}`);
  if (c?.lt !== undefined) parts.push(`< ${num(c.lt)}`);
  return parts.join(' and ');
}

const chipText = (s: Sug) => `${s.target === 'findings' ? 'Findings' : s.target === 'plan' ? `Plan · ${[s.hint].flat().join('/')}` : `Problem · ${[s.hint].flat().join('/')}`}: ${s.text}`;

function describe(widget: NormRow['widget'], f: Field): NormRow {
  const notes: string[] = [...(f.docRules ?? [])];
  const base = { widget, key: f.key, measure: f.label.en, source: f.source ?? '' };
  if (f.kind === 'number' || f.kind === 'computed') {
    const unit = f.unit ?? '';
    if (f.kind === 'computed') notes.unshift(`Calculated from ${f.from.join(' and ')} when left empty (ANB = SNA − SNB).`);
    const norm = f.norm;
    return {
      ...base,
      unit,
      normal: norm ? ('mean' in norm ? `${num(norm.mean)} ± ${num(norm.sd)}` : `${num(norm.low)} to ${num(norm.high)}`) : '',
      rules: (f.bands ?? []).map((b) => ({ when: condText(b.when, b.at, norm), text: b.label.en, status: b.tone ?? b.at ?? '', chips: (b.suggest ?? []).map(chipText) })),
      notes,
    };
  }
  if (f.kind === 'select') {
    return {
      ...base,
      unit: '',
      normal: '',
      rules: f.options.map((o) => ({ when: o.value, text: o.label.en, status: o.tone ?? '', chips: (o.suggest ?? []).map(chipText) })),
      notes,
    };
  }
  if (f.kind === 'toothPicker') return { ...base, unit: '', normal: '', rules: [], notes };
  return { ...base, unit: '', normal: '', rules: [], notes };
}

/** Every measure of every clinical widget with its norm, thresholds and wording, for review. */
export const CLINICAL_NORMS: readonly NormRow[] = [
  ...CEPH_SECTIONS.flatMap((s) => s.fields.filter((f) => f.source).map((f) => describe('ceph', f))),
  // Plain pickers without a source (the "shifted to right / left" answers) carry no clinical value to review.
  ...ORTHO_SECTIONS.flatMap((s) => s.fields.filter((f) => f.source).map((f) => describe('orthoAnalysis', f))),
];

/** Review notes where authorities differ or a value is approximate (shown in the review document). */
export const NORM_REVIEW_NOTES: Record<string, string> = {
  wits: 'Jacobson gives 0 ± 2 mm for women and −1 ± 2 mm for men; one value (0 ± 2) is used for both.',
  lafh: 'The 55 % proportion is the commonly taught one; the ± 2 spread is approximate. Please confirm.',
  u1sn: 'Authorities quote 102° to 104°; 103° ± 6 is used (the spread is approximate). Please confirm.',
  interincisal: 'Steiner 131°, Downs 135°: 131° is used; the spread is approximate. Please confirm.',
  fma: 'Tweed range 22°–28°; the Steiner SN–MP angle below is the same idea on another plane.',
  eUpper: 'Ricketts values are for adults; lips sit further back with age, so children read as "protrusive" more easily.',
  eLower: 'Same note as the upper lip.',
  overjet: 'Textbooks give the upper limit of normal as 2, 3, 3.5 or 4 mm; the IOTN limit (3.5 mm) is used.',
  overbite: 'Textbooks quote 2–4 mm or 1–3 mm; 1–4 mm is used so borderline readings are not flagged.',
  crowdingU: 'Grading bands (1 / 4 / 8 mm) are the common clinical ones; there is no single published standard.',
  midlineU: 'The 2 mm limit is a widely used acceptability limit, not a diagnostic threshold.',
  spee: 'Andrews describes a flat to slight curve; 2 mm is used as the limit of "usual".',
  boltonAnterior: 'Bolton ratios are clinically significant beyond about 2 SD; readings between 1 and 2 SD are shown as mild.',
};
