/**
 * Orthodontic analysis (`orthoAnalysis`): the clinical / study-model record (molar and canine relationship, overjet, overbite, space,
 * midlines, crossbite, Bolton, habits) with its thresholds. Every number and sentence is here, with its source.
 */
import { both, type AnalysisSet, type Band, type InputRef, type Inputs, type L10n, type NumberField, type SelectField, type Sug, type ToothPickerField, type WidgetSchema } from '../schema';
import { typeMatches, type BandReading } from '../inputs';
import { describeSections, finding, problem } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { isPrimary, positionOf, quadrantOf } from '../teeth/numbering';
import { LITTLE_1975, LITTLE_FIELDS, TANAKA_JOHNSTON, TJ_FIELDS } from './orthoSpace';
import { pagesBySet } from './setPages';

/** Labels the specialty's problem columns / plan rows are matched by (case-insensitive). */
const DENTAL = 'Dental';
const PATHOLOGY = 'Pathology';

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
  layout: { pair: 'molar', caption: both('Right', 'اليمين'), side: true },
  label: both('Molar relationship — right', 'علاقة الرحى — اليمين'),
  source: ANGLE_SOURCE,
  docRules: ['Class I is the expected answer; every other choice is flagged.'],
  options: classOptions('molar'),
};
const MOLAR_L: SelectField = { ...MOLAR_R, layout: { pair: 'molar', caption: both('Left', 'اليسار'), side: true }, key: 'molarL', abbr: 'Molar L', label: both('Molar relationship — left', 'علاقة الرحى — اليسار'), options: classOptions('molar') };
const CANINE_R: SelectField = {
  kind: 'select',
  key: 'canineR',
  abbr: 'Canine R',
  layout: { pair: 'canine', caption: both('Right', 'اليمين'), side: true },
  label: both('Canine relationship — right', 'علاقة الناب — اليمين'),
  source: ANGLE_SOURCE,
  docRules: ['Class I is the expected answer; every other choice is flagged.'],
  options: classOptions('canine'),
};
const CANINE_L: SelectField = { ...CANINE_R, layout: { pair: 'canine', caption: both('Left', 'اليسار'), side: true }, key: 'canineL', abbr: 'Canine L', label: both('Canine relationship — left', 'علاقة الناب — اليسار'), options: classOptions('canine') };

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
  // No extraction chip from the size alone: whether to extract is the dentist's decision (it also depends on growth, profile, anchorage and the Tanaka-Johnston estimate).
  { when: { gte: 8 }, label: both('Severe crowding', 'ازدحام شديد (Severe crowding)'), tone: 'flag', suggest: [problem(DENTAL, `${arch} crowding`), finding('Crowding', true)] },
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
  layout: { pair: 'crowding', caption: both('Upper', 'العلوي'), title: both('Crowding (+) / spacing (−), in mm', 'ازدحام (+) / فراغات (−)، بالمم') },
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
  layout: { pair: 'crowding', caption: both('Lower', 'السفلي') },
  key: 'crowdingL',
  abbr: 'Lower',
  label: both('Lower arch: crowding (+) / spacing (−)', 'القوس السفلي: ازدحام (+) / فراغات (−)'),
  bands: crowdingBands('Lower'),
};

const midlineBands: readonly Band[] = [
  // The app's own acceptability limit: a dental midline within 2 mm of the reference is accepted (the ABO sheet's 3 mm is an inter-arch score threshold, not this).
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
  source: 'The app’s own acceptability limit of 2 mm (a widely used rule of thumb). Not the ABO Discrepancy Index: that scores a dental midline discrepancy BETWEEN the arches from 3 mm or more (2 points), which is a different measure',
  bands: midlineBands,
};
const MIDLINE_U_SIDE: SelectField = { kind: 'select', key: 'midlineUSide', abbr: 'U side', layout: { with: 'midlineU', caption: both('Shifted to', 'منحرف إلى') }, label: both('Upper midline: shifted to', 'الخط الوسطي العلوي منحرف إلى'), options: sideOptions };
const MIDLINE_L: NumberField = {
  ...MIDLINE_U,
  key: 'midlineL',
  abbr: 'L midline',
  label: both('Lower midline shift from the upper', 'انحراف الخط الوسطي السفلي عن العلوي'),
};
const MIDLINE_L_SIDE: SelectField = { kind: 'select', key: 'midlineLSide', abbr: 'L side', layout: { with: 'midlineL', caption: both('Shifted to', 'منحرف إلى') }, label: both('Lower midline: shifted to', 'الخط الوسطي السفلي منحرف إلى'), options: sideOptions };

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
  layout: { pair: 'bolton', caption: both('Anterior', 'الأمامي'), title: both('Bolton ratio (lower ÷ upper)', 'نسبة Bolton (سفلي ÷ علوي)') },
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
  layout: { pair: 'bolton', caption: both('Overall', 'الكلي') },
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


/* ============================================================ filled in by itself from the cephalogram */

/**
 * The six rows of the orthodontic analysis that the cephalometric tracing can already tell. Each is a plain choice that, until the dentist picks
 * one, reads its value from the `ceph` tool (marked "From ceph" in the form), through the graded reading of the measurement: the norm and the
 * direction (high / low) are the ceph tool's own, as the specialty's template shapes them, so this form can never disagree with the ceph form.
 * Nothing is stored until the dentist chooses; his choice stays even when the ceph numbers change. Without a ceph tool (clear aligners) or without
 * the numbers they are ordinary empty choices. They carry no chips of their own (the ceph tool keeps those).
 */
const CEPH_SOURCE = { tool: 'ceph', label: both('ceph', 'السيفالومتري') } as const;
const bandOf = (key: string): InputRef => ({ tool: 'ceph', key, type: 'band', optional: true });
const readBand = (x: Inputs, name: string): BandReading | undefined => (typeMatches('band', x[name]) ? (x[name] as BandReading) : undefined);

/** "ANB 6°: Skeletal Class II": the measurement, its value, and the wording of its band (or that it is within the norm). */
function whyBand(b: BandReading): L10n {
  const within = both('within the norm', 'ضمن المعدل');
  const name = b.abbr ? `${b.abbr} ` : '';
  return both(`${name}${b.display.en}: ${(b.label ?? within).en}`, `${name}${b.display.ar}: ${(b.label ?? within).ar}`);
}

/** "ANB 6°": only the measurement and its value, for the short line of the compact row (the long sentence is `whyBand`). */
function basisBand(b: BandReading): L10n {
  const name = b.abbr ? `${b.abbr} ` : '';
  return both(`${name}${b.display.en}`.trim(), `${name}${b.display.ar}`.trim());
}

/** The first of these measurements (in order) that has a graded value gives the answer: below its norm, inside it, above it. */
function bySide(names: readonly string[], answer: { low: string; normal: string; high: string }) {
  return (x: Inputs): { value: string; reason: L10n; basis: L10n } | undefined => {
    for (const n of names) {
      const b = readBand(x, n);
      if (b) return { value: answer[b.at], reason: whyBand(b), basis: basisBand(b) };
    }
    return undefined;
  };
}

const fromCeph = (extra: Omit<SelectField, 'kind' | 'derive'>, inputs: Record<string, InputRef>, rule: NonNullable<SelectField['derive']>['rule']): SelectField => ({
  kind: 'select',
  ...extra,
  derive: { from: CEPH_SOURCE, inputs, rule },
});

const SKELETAL_CLASS: SelectField = fromCeph(
  {
    key: 'skeletalClass',
    abbr: 'Skeletal class',
    label: both('Skeletal class', 'الصنف الهيكلي'),
    source: 'Cephalometric analysis: the class the dentist confirmed there, else ANB (Steiner 1953: ANB 2° ± 2, so Class I is 0° to 4°)',
    docRules: ['Filled from the cephalometric analysis: the skeletal class the dentist confirmed there; if none, ANB (above its norm = Class II, below = Class III, inside = Class I).'],
    options: [
      { value: 'I', label: both('Class I', 'Class I') },
      { value: 'II', label: both('Class II', 'Class II') },
      { value: 'III', label: both('Class III', 'Class III') },
    ],
  },
  { confirmed: { tool: 'ceph', key: 'skeletalClass', type: 'choice', optional: true }, anb: bandOf('anb') },
  (x) => {
    const sure = x.confirmed;
    if (sure === 'I' || sure === 'II' || sure === 'III') return { value: sure, reason: both('Class confirmed in the cephalometric analysis', 'الصنف المؤكَّد في التحليل السيفالومتري'), basis: both('Class confirmed', 'الصنف المؤكَّد') };
    return bySide(['anb'], { low: 'III', normal: 'I', high: 'II' })(x);
  },
);

const VERTICAL_PATTERN: SelectField = fromCeph(
  {
    key: 'verticalPattern',
    abbr: 'Vertical',
    label: both('Vertical pattern', 'النمط العمودي'),
    source: 'Cephalometric analysis: FMA (Tweed 1954: 25° ± 3), else SN–MP (Steiner: 32° ± 5)',
    docRules: ['Filled from the cephalometric analysis: FMA; if not there, SN–MP. Above its norm = high angle, below = low angle, inside = average.'],
    options: [
      { value: 'low', label: both('Low angle', 'زاوية منخفضة (Low angle)') },
      { value: 'average', label: both('Average', 'متوسطة (Average)') },
      { value: 'high', label: both('High angle', 'زاوية عالية (High angle)') },
    ],
  },
  { fma: bandOf('fma'), snmp: bandOf('snmp') },
  bySide(['fma', 'snmp'], { low: 'low', normal: 'average', high: 'high' }),
);

const incisorOptions: SelectField['options'] = [
  { value: 'retroclined', label: both('Retroclined', 'مائلة للخلف (Retroclined)') },
  { value: 'normal', label: both('Normal', 'طبيعية (Normal)') },
  { value: 'proclined', label: both('Proclined', 'مائلة للأمام (Proclined)') },
];
const INCISOR_SIDES = { low: 'retroclined', normal: 'normal', high: 'proclined' } as const;

const UPPER_INCISORS: SelectField = fromCeph(
  {
    key: 'upperIncisors',
    abbr: 'U1',
    label: both('Upper incisor inclination', 'ميلان القواطع العلوية'),
    source: 'Cephalometric analysis: U1–SN (Steiner; Riolo et al. 1974: 103° ± 6), else U1–NA (Steiner 1953: 22° ± 2)',
    docRules: ['Filled from the cephalometric analysis: U1–SN; if not there, U1–NA. Above its norm = proclined, below = retroclined, inside = normal.'],
    options: incisorOptions,
  },
  { u1sn: bandOf('u1sn'), u1na: bandOf('u1na') },
  bySide(['u1sn', 'u1na'], INCISOR_SIDES),
);

const LOWER_INCISORS: SelectField = fromCeph(
  {
    key: 'lowerIncisors',
    abbr: 'L1',
    label: both('Lower incisor inclination', 'ميلان القواطع السفلية'),
    source: 'Cephalometric analysis: IMPA (Tweed 1954: 90° ± 5), else L1–NB (Steiner 1953: 25° ± 2)',
    docRules: ['Filled from the cephalometric analysis: IMPA; if not there, L1–NB. Above its norm = proclined, below = retroclined, inside = normal.'],
    options: incisorOptions,
  },
  { impa: bandOf('impa'), l1nb: bandOf('l1nb') },
  bySide(['impa', 'l1nb'], INCISOR_SIDES),
);

const LIPS: SelectField = fromCeph(
  {
    key: 'lips',
    abbr: 'Lips',
    label: both('Lips', 'الشفتان'),
    source: 'Cephalometric analysis: lower lip to the E-line (Ricketts 1968: −2 mm ± 2), else the upper lip (−4 mm ± 2)',
    docRules: ['Filled from the cephalometric analysis: the lower lip to the E-line; if not there, the upper lip. In front of its norm = protrusive, behind = retrusive, inside = normal. Ricketts’ values are adult values: a child may read as protrusive more easily.'],
    options: [
      { value: 'retrusive', label: both('Retrusive', 'متراجعة (Retrusive)') },
      { value: 'normal', label: both('Normal', 'طبيعية (Normal)') },
      { value: 'protrusive', label: both('Protrusive', 'بارزة (Protrusive)') },
    ],
  },
  { eLower: bandOf('eLower'), eUpper: bandOf('eUpper') },
  bySide(['eLower', 'eUpper'], { low: 'retrusive', normal: 'normal', high: 'protrusive' }),
);

const PROFILE: SelectField = fromCeph(
  {
    key: 'profile',
    abbr: 'Profile',
    label: both('Profile (skeletal convexity)', 'البروفايل (التحدب الهيكلي)'),
    source: 'Cephalometric analysis: the angle of convexity N–A–Pog (Downs 1948: −8.5° to 10°)',
    docRules: ['Filled from the cephalometric analysis: the angle of convexity. Above its range = convex, below = concave, inside = straight.'],
    options: [
      { value: 'concave', label: both('Concave', 'مقعر (Concave)') },
      { value: 'straight', label: both('Straight', 'مستقيم (Straight)') },
      { value: 'convex', label: both('Convex', 'محدب (Convex)') },
    ],
  },
  { convexity: bandOf('convexityAngle') },
  bySide(['convexity'], { low: 'concave', normal: 'straight', high: 'convex' }),
);

/** The rows the tracing can tell, with the order each is read from (the first measurement that is there decides). Exported for the tests. */
export const CEPH_DERIVED = [SKELETAL_CLASS, VERTICAL_PATTERN, UPPER_INCISORS, LOWER_INCISORS, LIPS, PROFILE] as const;

export const ORTHO_SECTIONS = [
  { id: 'fromCeph', title: both('From the cephalogram', 'من الأشعة السيفالومترية'), fields: CEPH_DERIVED },
  { id: 'sagittal', title: both('Molar and canine relationship', 'علاقة الأرحاء والأنياب'), fields: [MOLAR_R, MOLAR_L, CANINE_R, CANINE_L] },
  { id: 'incisors', title: both('Overjet, overbite and open bite', 'البروز، العضة والعضة المفتوحة'), fields: [OVERJET, OVERBITE, OVERBITE_PCT, OPEN_BITE, SPEE] },
  { id: 'space', title: both('Space and midlines', 'المسافات والخطوط الوسطية'), fields: [CROWDING_U, CROWDING_L, MIDLINE_U, MIDLINE_U_SIDE, MIDLINE_L, MIDLINE_L_SIDE] },
  { id: 'transverse', title: both('Crossbite, tooth size and habits', 'العضة المتقاطعة، حجم الأسنان والعادات'), fields: [CROSSBITE, BOLTON_ANT, BOLTON_ALL, HABITS] },
  { id: 'mixed', title: both('Mixed-dentition space prediction (Tanaka–Johnston)', 'توقع المسافة في الأسنان المختلطة (Tanaka–Johnston)'), fields: TJ_FIELDS },
  { id: 'little', title: both('Little’s irregularity index', 'مؤشر Little لعدم الانتظام'), fields: LITTLE_FIELDS },
] as const;

const CORE_KEYS = [MOLAR_R, MOLAR_L, CANINE_R, CANINE_L, OVERJET, OVERBITE, OVERBITE_PCT, OPEN_BITE, SPEE, CROWDING_U, CROWDING_L, MIDLINE_U, MIDLINE_U_SIDE, MIDLINE_L, MIDLINE_L_SIDE, CROSSBITE, BOLTON_ANT, BOLTON_ALL, HABITS].map((f) => f.key);

/**
 * The record has always had the bite and alignment entries (the "core" set, on by default, so saved cases look the same). The two
 * space analyses are sets the dentist switches on when the case needs them.
 */
export const ORTHO_SETS: readonly AnalysisSet[] = [
  { id: 'fromCeph', label: both('From the cephalogram', 'من الأشعة السيفالومترية'), source: 'Filled in by itself from the cephalometric analysis; the dentist’s own choice always wins', fields: CEPH_DERIVED.map((f) => f.key) },
  { id: 'core', label: both('Bite and alignment', 'الإطباق والاصطفاف'), fields: CORE_KEYS },
  { id: 'mixed', label: both('Mixed-dentition space (Tanaka–Johnston)', 'مسافة الأسنان المختلطة (Tanaka–Johnston)'), source: TANAKA_JOHNSTON, fields: TJ_FIELDS.map((f) => f.key) },
  { id: 'little', label: both('Little’s irregularity index', 'مؤشر Little لعدم الانتظام'), source: LITTLE_1975, fields: LITTLE_FIELDS.map((f) => f.key) },
];

export const ORTHO_SCHEMA: WidgetSchema = {
  id: 'orthoAnalysis',
  version: 1,
  title: both('Orthodontic analysis', 'تحليل التقويم'),
  slideTitle: both('Orthodontic analysis', 'تحليل التقويم'),
  sections: ORTHO_SECTIONS,
  sets: ORTHO_SETS,
  defaultSets: ['fromCeph', 'core'],
};

export const tool: ClinicalTool = schemaTool({
  schema: ORTHO_SCHEMA,
  // the bite and alignment rows on the first slide; each space analysis in use on a slide of its own
  pages: pagesBySet(['core']),
  norms: {
    title: 'Orthodontic analysis (`orthoAnalysis`)',
    order: 20,
    // Plain pickers without a source (the "shifted to right / left" answers) carry no clinical value to review.
    rows: describeSections('orthoAnalysis', ORTHO_SECTIONS),
    confirm: [
      {
        item: 'Rows filled in from the cephalogram',
        question:
          'Six rows are filled in by themselves from the cephalometric analysis until the dentist picks a value: skeletal class (the class confirmed there, else ANB: above its norm = Class II, below = Class III), vertical pattern (FMA, else SN–MP: above = high angle, below = low angle), upper incisors (U1–SN, else U1–NA: above = proclined, below = retroclined), lower incisors (IMPA, else L1–NB: same directions), lips (lower lip to the E-line, else the upper lip: in front of the norm = protrusive, behind = retrusive) and profile (angle of convexity: above = convex, below = concave). The limits are the cephalometric tool’s own norms. Agree with the order of the measurements and the directions?',
      },
      { item: 'Lips for a growing patient', question: 'Ricketts’ E-line values are adult values (the lips sit further back with age), so the lips row can read “protrusive” more easily in a child. It is only a starting point the dentist can change. Keep it for all ages?' },
      { item: 'Tanaka–Johnston prediction', question: 'The width of canine + two premolars of one side is predicted as half the sum of the four lower incisors plus 10.5 mm (lower arch) or 11.0 mm (upper arch). The balance is the space available minus that prediction; below zero is a shortage. The formula predicts an average, with an error of a millimetre or two. Agree?' },
      { item: 'Grading of the predicted shortage', question: 'For a whole arch the shortage is graded like the crowding entry: mild 1 to under 4 mm, moderate 4 to under 8, severe 8 or more. For one side only the sign is used. The app never suggests an extraction from this prediction. Agree?' },
      { item: 'Little’s irregularity index bands', question: '0 perfect, 1–3 minimal, 4–6 moderate, 7–9 severe, 10 or more very severe (Little 1975, lower arch). With decimals the app reads 3.4 as minimal and 4.0 as moderate. The same scale is used for the upper arch, which Little did not describe. Agree?' },
    ],
    notes: {
      tjSum: 'Half of this sum + 10.5 mm (lower) or + 11.0 mm (upper) is the predicted width of canine and two premolars on one side.',
      tjArchUpper: 'Same grading as the crowding entry; no extraction chip in the mixed dentition.',
      littleL: 'Little 1975 described the lower arch only.',
      overjet: 'Textbooks give the upper limit of normal as 2, 3, 3.5 or 4 mm; the IOTN limit (3.5 mm) is used.',
      overbite: 'Textbooks quote 2–4 mm or 1–3 mm; 1–4 mm is used so borderline readings are not flagged.',
      crowdingU: 'Grading bands (1 / 4 / 8 mm) are the common clinical ones; there is no single published standard.',
      midlineU: 'The 2 mm limit is the app’s own rule of thumb (widely used), not a diagnostic threshold and not the ABO Discrepancy Index line (which scores a midline difference between the arches from 3 mm).',
      spee: 'Andrews describes a flat to slight curve; 2 mm is used as the limit of "usual".',
      boltonAnterior: 'Bolton ratios are clinically significant beyond about 2 SD; readings between 1 and 2 SD are shown as mild.',
    },
  },
});
