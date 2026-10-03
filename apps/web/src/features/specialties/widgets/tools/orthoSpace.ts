/**
 * The space analyses of the orthodontic record (`orthoAnalysis`): the Tanaka–Johnston prediction for the mixed dentition and Little's
 * irregularity index. Not a tool of its own (it has no `.tool.ts` name): `orthoAnalysis.tool.ts` puts these fields on its form as
 * two analysis sets that the dentist can switch on.
 */
import { both, type Band, type ComputedField, type NumberField } from '../schema';
import { problem } from '../normsKit';

const DENTAL = 'Dental';

export const TANAKA_JOHNSTON = 'Tanaka & Johnston 1974 (J Am Dent Assoc 88:798): https://en.wikipedia.org/wiki/Tanaka_and_Johnston_analysis; https://pmc.ncbi.nlm.nih.gov/articles/PMC5535476/';
export const LITTLE_1975 = 'Little 1975 (Am J Orthod 68:554): https://en.wikipedia.org/wiki/Little%27s_irregularity_index';

/* ---------------------------------------------------------------- Tanaka–Johnston */

/** Half the four lower incisors plus this much = the width of canine + two premolars of one side (the published constants). */
export const TJ_CONSTANT = { lower: 10.5, upper: 11.0 } as const;

const width = (key: string, abbr: string, tooth: string, en: string, ar: string): NumberField => ({
  kind: 'number',
  key,
  abbr,
  label: both(`Width of tooth ${tooth} (${en})`, `عرض السن ${tooth} (${ar})`),
  unit: 'mm',
  min: 3,
  max: 9.5,
  step: 0.1,
});

export const TJ_W42 = width('tjW42', 'W 42', '42', 'lower right lateral incisor', 'القاطع الجانبي السفلي الأيمن');
export const TJ_W41 = width('tjW41', 'W 41', '41', 'lower right central incisor', 'القاطع المركزي السفلي الأيمن');
export const TJ_W31 = width('tjW31', 'W 31', '31', 'lower left central incisor', 'القاطع المركزي السفلي الأيسر');
export const TJ_W32 = width('tjW32', 'W 32', '32', 'lower left lateral incisor', 'القاطع الجانبي السفلي الأيسر');

/** The four lower incisor widths added up (typed directly when the dentist already has the sum). */
export const TJ_SUM: ComputedField = {
  kind: 'computed',
  key: 'tjSum',
  abbr: 'Σ 4 incisors',
  label: both('Sum of the four lower incisors', 'مجموع عرض القواطع السفلية الأربعة'),
  unit: 'mm',
  min: 12,
  max: 38,
  step: 0.1,
  from: ['tjW42', 'tjW41', 'tjW31', 'tjW32'],
  compute: (v) => (v.tjW42 !== undefined && v.tjW41 !== undefined && v.tjW31 !== undefined && v.tjW32 !== undefined ? v.tjW42 + v.tjW41 + v.tjW31 + v.tjW32 : undefined),
  source: TANAKA_JOHNSTON,
  docRules: ['Worked out from the four widths when left empty; the dentist may type the sum instead.'],
};

const predicted = (key: string, arch: 'lower' | 'upper'): ComputedField => ({
  kind: 'computed',
  key,
  abbr: arch === 'lower' ? 'Pred. lower' : 'Pred. upper',
  label: both(
    `Predicted width of canine + two premolars, one side (${arch})`,
    `العرض المتوقع للناب + الضاحكتين في جانب واحد (${arch === 'lower' ? 'سفلي' : 'علوي'})`,
  ),
  unit: 'mm',
  min: 15,
  max: 40,
  step: 0.1,
  from: [],
  readOnly: true,
  inputs: { sum: { key: 'tjSum', type: 'number', label: both('Sum of the four lower incisors', 'مجموع القواطع السفلية الأربعة') } },
  compute: (_v, x) => (x.sum as number) / 2 + TJ_CONSTANT[arch],
  source: TANAKA_JOHNSTON,
  docRules: [`Half the sum of the four lower incisors plus ${TJ_CONSTANT[arch]} mm (the ${arch} arch). The same value is used for the right and the left side.`],
});
export const TJ_PRED_LOWER = predicted('tjPredLower', 'lower');
export const TJ_PRED_UPPER = predicted('tjPredUpper', 'upper');

export const SIDES = [
  { key: 'UR', arch: 'upper', en: 'upper right', ar: 'علوي أيمن' },
  { key: 'UL', arch: 'upper', en: 'upper left', ar: 'علوي أيسر' },
  { key: 'LR', arch: 'lower', en: 'lower right', ar: 'سفلي أيمن' },
  { key: 'LL', arch: 'lower', en: 'lower left', ar: 'سفلي أيسر' },
] as const;

export const TJ_AVAIL: NumberField[] = SIDES.map((s) => ({
  kind: 'number',
  key: `tjAvail${s.key}`,
  abbr: `Space ${s.key}`,
  label: both(`Space available, ${s.en} (lateral incisor to first molar)`, `المسافة المتاحة، ${s.ar} (من الجانبي إلى الرحى الأولى)`),
  unit: 'mm',
  min: 10,
  max: 40,
  step: 0.1,
  docRules: ['Measured on the model or scan from the distal of the lateral incisor to the mesial of the first permanent molar.'],
}));

const sideBands: readonly Band[] = [
  { when: { lt: 0 }, label: both('Predicted shortage of space on this side', 'نقص متوقع في المسافة في هذا الجانب'), tone: 'high' },
  { when: { gte: 0 }, label: both('Enough predicted space on this side', 'مسافة متوقعة كافية في هذا الجانب'), tone: 'normal' },
];

export const TJ_BALANCE: ComputedField[] = SIDES.map((s) => ({
  kind: 'computed',
  key: `tjBal${s.key}`,
  abbr: `Balance ${s.key}`,
  label: both(`Predicted space balance, ${s.en}`, `رصيد المسافة المتوقع، ${s.ar}`),
  unit: 'mm',
  min: -25,
  max: 25,
  step: 0.1,
  from: [],
  readOnly: true,
  inputs: {
    avail: { key: `tjAvail${s.key}`, type: 'number' },
    pred: { key: s.arch === 'upper' ? 'tjPredUpper' : 'tjPredLower', type: 'number', label: both(`Predicted width (${s.arch})`, `العرض المتوقع (${s.arch === 'upper' ? 'علوي' : 'سفلي'})`) },
  },
  compute: (_v, x) => (x.avail as number) - (x.pred as number),
  source: TANAKA_JOHNSTON,
  docRules: ['Space available minus predicted width. Negative = predicted shortage. Below zero is read as a shortage; there is no other cut-off for one side.'],
  bands: sideBands,
}));

/** The same grading as the crowding entry: mild 1 to under 4 mm, moderate 4 to under 8, severe 8 or more (here as a shortage = a negative balance). */
const archBands = (arch: 'Upper' | 'Lower'): readonly Band[] => [
  { when: { lte: -8 }, label: both('Severe predicted shortage of space', 'نقص شديد متوقع في المسافة'), tone: 'flag', suggest: [problem(DENTAL, `${arch} crowding`)] },
  { when: { gt: -8, lte: -4 }, label: both('Moderate predicted shortage of space', 'نقص متوسط متوقع في المسافة'), tone: 'high', suggest: [problem(DENTAL, `${arch} crowding`)] },
  { when: { gt: -4, lte: -1 }, label: both('Mild predicted shortage of space', 'نقص خفيف متوقع في المسافة'), tone: 'high', suggest: [problem(DENTAL, `${arch} crowding`)] },
  { when: { gt: -1, lt: 1 }, label: both('Predicted space balanced', 'المسافة المتوقعة متوازنة'), tone: 'normal' },
  { when: { gte: 1 }, label: both('Predicted spare space', 'مسافة متوقعة فائضة'), tone: 'low' },
];

const archTotal = (arch: 'Upper' | 'Lower'): ComputedField => {
  const [r, l] = arch === 'Upper' ? ['UR', 'UL'] : ['LR', 'LL'];
  return {
    kind: 'computed',
    key: `tjArch${arch}`,
    abbr: `Arch ${arch}`,
    label: both(`${arch} arch: predicted space balance (both sides)`, `القوس ${arch === 'Upper' ? 'العلوي' : 'السفلي'}: رصيد المسافة المتوقع (الجانبان)`),
    unit: 'mm',
    min: -50,
    max: 50,
    step: 0.1,
    from: [],
    readOnly: true,
    inputs: {
      r: { key: `tjBal${r}`, type: 'number' },
      l: { key: `tjBal${l}`, type: 'number' },
    },
    compute: (_v, x) => (x.r as number) + (x.l as number),
    source: `${TANAKA_JOHNSTON}; grading as the crowding entry (common clinical grading)`,
    docRules: ['Sum of the two sides. Shortage grading: mild 1 to under 4 mm, moderate 4 to under 8, severe 8 or more (the same as the crowding entry). Never suggests an extraction: in the mixed dentition the plan depends on growth and leeway space.'],
    bands: archBands(arch),
  };
};
export const TJ_ARCH_UPPER = archTotal('Upper');
export const TJ_ARCH_LOWER = archTotal('Lower');

export const TJ_FIELDS = [TJ_W42, TJ_W41, TJ_W31, TJ_W32, TJ_SUM, TJ_PRED_LOWER, TJ_PRED_UPPER, ...TJ_AVAIL, ...TJ_BALANCE, TJ_ARCH_UPPER, TJ_ARCH_LOWER] as const;

/* ---------------------------------------------------------------- Little's irregularity index */

/** Contact points of the six anterior teeth, from the right canine to the left canine. */
const CONTACTS = {
  lower: ['43–42', '42–41', '41–31', '31–32', '32–33'],
  upper: ['13–12', '12–11', '11–21', '21–22', '22–23'],
} as const;

const contact = (arch: 'lower' | 'upper', i: number): NumberField => ({
  kind: 'number',
  key: `lit${arch === 'lower' ? 'L' : 'U'}${i + 1}`,
  abbr: CONTACTS[arch][i],
  label: both(`${arch === 'lower' ? 'Lower' : 'Upper'}: displacement of contact ${CONTACTS[arch][i]}`, `${arch === 'lower' ? 'السفلي' : 'العلوي'}: إزاحة نقطة التماس ${CONTACTS[arch][i]}`),
  unit: 'mm',
  min: 0,
  max: 15,
  step: 0.1,
  docRules: ['Horizontal distance between the contact points of neighbouring teeth, read from the model or scan (never negative).'],
});

export const LITTLE_CONTACTS: Record<'lower' | 'upper', NumberField[]> = {
  lower: [0, 1, 2, 3, 4].map((i) => contact('lower', i)),
  upper: [0, 1, 2, 3, 4].map((i) => contact('upper', i)),
};

/** Little's scale: 0 perfect alignment, 1–3 minimal, 4–6 moderate, 7–9 severe, 10 or more very severe (read on the continuous total). */
const littleBands = (arch: 'Upper' | 'Lower'): readonly Band[] => [
  { when: { gte: 10 }, label: both('Very severe irregularity', 'عدم انتظام شديد جداً'), tone: 'flag', suggest: [problem(DENTAL, `${arch} crowding`)] },
  { when: { gte: 7, lt: 10 }, label: both('Severe irregularity', 'عدم انتظام شديد'), tone: 'high', suggest: [problem(DENTAL, `${arch} crowding`)] },
  { when: { gte: 4, lt: 7 }, label: both('Moderate irregularity', 'عدم انتظام متوسط'), tone: 'high', suggest: [problem(DENTAL, `${arch} crowding`)] },
  { when: { gt: 0, lt: 4 }, label: both('Minimal irregularity', 'عدم انتظام طفيف') },
  { when: { lte: 0 }, label: both('Perfect alignment', 'اصطفاف مثالي'), tone: 'normal' },
];

const littleTotal = (arch: 'lower' | 'upper'): ComputedField => {
  const k = arch === 'lower' ? 'L' : 'U';
  const name = arch === 'lower' ? 'Lower' : 'Upper';
  return {
    kind: 'computed',
    key: `little${k}`,
    abbr: `Little ${k}`,
    label: both(`${name} arch: Little's irregularity index`, `القوس ${arch === 'lower' ? 'السفلي' : 'العلوي'}: مؤشر Little لعدم الانتظام`),
    unit: 'mm',
    min: 0,
    max: 60,
    step: 0.1,
    from: [1, 2, 3, 4, 5].map((i) => `lit${k}${i}`),
    compute: (v) => {
      const parts = [1, 2, 3, 4, 5].map((i) => v[`lit${k}${i}`]);
      return parts.every((p) => p !== undefined) ? (parts as number[]).reduce((a, b) => a + b, 0) : undefined;
    },
    source: arch === 'lower' ? LITTLE_1975 : `${LITTLE_1975} (Little described the lower arch; the same method and scale are used for the upper)`,
    docRules: [
      'Sum of the five displacements of neighbouring contact points (needs all five; or type the total).',
      'Scale: 0 perfect alignment; 1 to 3 minimal; 4 to 6 moderate; 7 to 9 severe; 10 or more very severe. Totals with decimals are read on the same scale (for example 3.4 is minimal, 4.0 is moderate).',
    ],
    bands: littleBands(name),
  };
};
export const LITTLE_LOWER = littleTotal('lower');
export const LITTLE_UPPER = littleTotal('upper');

export const LITTLE_FIELDS = [...LITTLE_CONTACTS.lower, LITTLE_LOWER, ...LITTLE_CONTACTS.upper, LITTLE_UPPER] as const;
