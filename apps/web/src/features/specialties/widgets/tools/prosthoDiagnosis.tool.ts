/**
 * The prosthodontic diagnosis (`prosthoDiagnosis`): the Kennedy class of each arch (PROPOSED from the tooth chart, the dentist confirms),
 * a complexity class I to IV in our own words based on the ACP Prosthodontic Diagnostic Index, and the residual ridge classes
 * (Cawood & Howell, Seibert). The app proposes; it never decides: what is stored is always the dentist's choice.
 *
 * Licence rule: the ACP PDI form is an ACP document. The wording below is ours, the structure (criteria, class I to IV, "the most
 * complex criterion decides") is the published method, and the source is named. It is NOT an official ACP form.
 */
import { both, type L10n, type NumberField, type ProposalField, type SelectField, type WidgetSchema } from '../schema';
import { describeSections, type NormRow } from '../normsKit';
import { ARCH_ORDER } from '../teeth/numbering';
import { hasRoot, parseToothChart, type ToothChartData } from '../teeth/model';
import type { InputRefs } from '../inputs';
import { schemaTool, type ClinicalTool } from '../tool';

const KENNEDY = 'Kennedy 1923 (Partial Denture Construction, Dental Items of Interest); Applegate 1960 (J Prosthet Dent 10:891–907), rules as taught in prosthodontic textbooks';
const PDI_PARTIAL = 'ACP Prosthodontic Diagnostic Index, partial edentulism (McGarry et al. 2002, J Prosthodont 11:181–193) https://www.prosthodontics.org/assets/1/7/ACP_PDI_Partial_Edentulism1.pdf';
const PDI_COMPLETE = 'ACP Prosthodontic Diagnostic Index, complete edentulism checklist https://www.prosthodontics.org/assets/1/7/Complete_Edentulism_Checklist.pdf (McGarry et al. 1999, J Prosthodont 8:27–39)';
const CAWOOD = 'Cawood & Howell 1988 (Int J Oral Maxillofac Surg 17:232–236) https://www.ijoms.com/article/S0901-5027(88)80047-X/fulltext';
const SEIBERT = 'Seibert 1983 (Compend Contin Educ Dent 4:437–453)';

/** Own-words disclaimer shown with the complexity class. */
export const PDI_DISCLAIMER = 'Based on the ACP Prosthodontic Diagnostic Index (not an official ACP form)';

/* ---------------------------------------------------------------- Kennedy from the tooth chart */

export type KennedyClass = 'I' | 'II' | 'III' | 'IV';
export interface KennedyReading {
  /** `dentate`: no edentulous area. `edentulous`: every tooth missing (no Kennedy class). `class`: a Kennedy class. */
  state: 'dentate' | 'edentulous' | 'class';
  cls?: KennedyClass;
  /** Edentulous areas other than the one(s) that decide the class (Applegate rules 6 and 7: only the number counts). */
  modifications: number;
  /** The edentulous areas, each a list of FDI numbers, in arch order. */
  areas: string[][];
  /** How many of the areas are free ends (no tooth distal to them). */
  freeEnds: number;
}

const isThirdMolar = (fdi: string) => fdi.endsWith('8');
const MIDLINE_SIDE: Record<string, 0 | 1> = { '1': 0, '4': 0, '2': 1, '3': 1 };

/**
 * The Kennedy class of one arch, from the teeth that are missing. `arch` lists the teeth of the arch in order from the last right
 * tooth to the last left tooth (so an edentulous area across the midline is one run). A third molar is left out of the arch unless the
 * dentist marked it as counted (replaced or used as an abutment): Applegate's rule that a third molar that is not to be replaced or
 * used is not considered. Rule 4 in the same spirit: a MISSING second molar the dentist says will not be replaced is not considered
 * either (a present second molar is a tooth like any other).
 */
export function kennedyOf(arch: readonly string[], missing: ReadonlySet<string>, countedThirdMolars: ReadonlySet<string>, ignoredSecondMolars: ReadonlySet<string> = new Set()): KennedyReading {
  const seq = arch.filter((t) => (!isThirdMolar(t) || countedThirdMolars.has(t)) && !(missing.has(t) && ignoredSecondMolars.has(t)));
  const gone = seq.map((t) => missing.has(t));
  if (!gone.some(Boolean)) return { state: 'dentate', modifications: 0, areas: [], freeEnds: 0 };
  if (gone.every(Boolean)) return { state: 'edentulous', modifications: 0, areas: [seq.slice()], freeEnds: 0 };
  const runs: { from: number; to: number }[] = [];
  for (let i = 0; i < seq.length; i++) {
    if (!gone[i]) continue;
    if (runs.length && runs[runs.length - 1].to === i - 1) runs[runs.length - 1].to = i;
    else runs.push({ from: i, to: i });
  }
  const areas = runs.map((r) => seq.slice(r.from, r.to + 1));
  const freeEnds = runs.filter((r) => r.from === 0 || r.to === seq.length - 1).length;
  const crossesMidline = (area: string[]) => new Set(area.map((t) => MIDLINE_SIDE[t[0]])).size === 2;
  if (freeEnds === 2) return { state: 'class', cls: 'I', modifications: runs.length - 2, areas, freeEnds };
  if (freeEnds === 1) return { state: 'class', cls: 'II', modifications: runs.length - 1, areas, freeEnds };
  // every area is bounded by teeth: Class IV is one area across the midline in front of the remaining teeth; otherwise Class III
  if (runs.length === 1 && crossesMidline(areas[0])) return { state: 'class', cls: 'IV', modifications: 0, areas, freeEnds };
  return { state: 'class', cls: 'III', modifications: runs.length - 1, areas, freeEnds };
}

/**
 * Teeth of the chart that count as missing: marked missing, and teeth planned for extraction (Applegate rule 1: classify AFTER any planned
 * extractions) unless the dentist chose "count as present"; a tooth already replaced (implant, pontic) does not.
 */
export function missingTeeth(chart: ToothChartData, extractionsAs: unknown): Set<string> {
  const out = new Set<string>();
  for (const [fdi, e] of Object.entries(chart.teeth)) {
    if (hasRoot(e.status, 'implant') || hasRoot(e.status, 'pontic')) continue;
    if (hasRoot(e.status, 'missing') || (extractionsAs !== 'present' && hasRoot(e.status, 'extraction'))) out.add(fdi);
  }
  return out;
}

type ArchName = 'upper' | 'lower';
const ARCHES: Record<ArchName, readonly string[]> = { upper: ARCH_ORDER.permanent.upper, lower: ARCH_ORDER.permanent.lower };
const ARCH_WORDS: Record<ArchName, L10n> = { upper: both('upper arch', 'الفك العلوي'), lower: both('lower arch', 'الفك السفلي') };

function readArch(x: Readonly<Record<string, unknown>>, arch: ArchName): { reading: KennedyReading; missing: string[] } | undefined {
  const chart = parseToothChart(x.chart);
  if (chart.dentition === 'primary') return undefined;
  const counted = new Set(Array.isArray(x.third) ? (x.third as string[]) : []);
  const secondNot = new Set(Array.isArray(x.secondNot) ? (x.secondNot as string[]) : []);
  const gone = missingTeeth(chart, x.extractions);
  const shown = ARCHES[arch].filter((t) => gone.has(t) && !secondNot.has(t));
  return { reading: kennedyOf(ARCHES[arch], gone, counted, secondNot), missing: shown };
}

const list = (teeth: string[]) => teeth.join(', ');

function areaWords(r: KennedyReading): L10n {
  const n = r.areas.length;
  const ends = r.freeEnds === 2 ? both('free ends on both sides', 'نهايتان حرتان على الجانبين') : r.freeEnds === 1 ? both('a free end on one side', 'نهاية حرة على جانب واحد') : both('every area has teeth on both sides', 'كل منطقة محاطة بأسنان من الجهتين');
  return both(`${n} edentulous area${n === 1 ? '' : 's'}, ${ends.en}`, `${n} ${n === 1 ? 'منطقة' : 'مناطق'} بلا أسنان، ${ends.ar}`);
}

const THIRD_INPUTS = {
  chart: { tool: 'teeth', key: 'chart', type: 'toothChart', label: both('Tooth chart', 'مخطط الأسنان') },
  third: { key: 'thirdMolarsUsed', type: 'multi', optional: true },
  extractions: { key: 'extractionsAs', type: 'choice', optional: true },
  secondNot: { key: 'secondMolarsNotReplaced', type: 'multi', optional: true },
} as const;

const CLASS_OPTIONS = [
  { value: 'I', label: both('Class I: free-end areas on both sides', 'Class I: نهايتان حرتان على الجانبين') },
  { value: 'II', label: both('Class II: a free-end area on one side', 'Class II: نهاية حرة على جانب واحد') },
  { value: 'III', label: both('Class III: an area with teeth on both sides', 'Class III: منطقة محاطة بأسنان من الجهتين') },
  { value: 'IV', label: both('Class IV: one area across the midline, in front of the remaining teeth', 'Class IV: منطقة واحدة تعبر الخط الأوسط أمام الأسنان المتبقية') },
  { value: 'dentate', label: both('No missing tooth: no Kennedy class', 'لا توجد أسنان مفقودة: لا يوجد Kennedy class') },
  { value: 'edentulous', label: both('Every tooth missing: no Kennedy class', 'كل الأسنان مفقودة: لا يوجد Kennedy class') },
] as const;

export const KENNEDY_MODS = ['0', '1', '2', '3', '4', '5', '6', '7'] as const;
const MOD_OPTIONS = KENNEDY_MODS.map((n) => ({
  value: n,
  label: n === '0' ? both('0 (no modification area)', '0 (بلا مناطق تعديل)') : both(`${n} modification area${n === '1' ? '' : 's'}`, `${n} ${n === '1' ? 'منطقة تعديل' : 'مناطق تعديل'}`),
}));

function classProposal(arch: ArchName): ProposalField {
  const cap = arch === 'upper' ? 'Upper' : 'Lower';
  return {
    kind: 'proposal',
    key: `kennedy${cap}`,
    label: arch === 'upper' ? both('Kennedy class, upper arch', 'Kennedy class، الفك العلوي') : both('Kennedy class, lower arch', 'Kennedy class، الفك السفلي'),
    abbr: arch === 'upper' ? 'Kennedy U' : 'Kennedy L',
    source: KENNEDY,
    docRules: [
      'Proposed from the teeth marked MISSING in the tooth chart (a tooth with no mark counts as present). Teeth marked implant or bridge pontic count as already replaced. Teeth marked "extraction planned" count as MISSING (Applegate rule 1: classify after the planned extractions) unless the dentist chooses "count as present". Primary teeth: no proposal.',
      'Third molars (18, 28, 38, 48) are ignored unless the dentist ticks them as counted (to be replaced, or used as an abutment).',
      'A MISSING second molar (17, 27, 37, 47) that the dentist ticks as "will not be replaced" is ignored too (Applegate rule 4); a present second molar always counts.',
      'An edentulous area with no tooth behind it is a free end: free ends on both sides = Class I; on one side = Class II. With no free end, one area across the midline = Class IV, otherwise Class III.',
      'The dentist always confirms: the stored value is the dentist\'s choice, and slides print only that choice.',
    ],
    options: CLASS_OPTIONS,
    inputs: THIRD_INPUTS,
    propose: (x) => {
      const a = readArch(x, arch);
      if (!a) return undefined;
      const r = a.reading;
      if (r.state === 'dentate') return { value: 'dentate', reason: both(`No tooth is marked missing in the ${ARCH_WORDS[arch].en}`, `لا توجد أسنان مفقودة في ${ARCH_WORDS[arch].ar}`) };
      if (r.state === 'edentulous') return { value: 'edentulous', reason: both(`Every counted tooth of the ${ARCH_WORDS[arch].en} is marked missing`, `كل الأسنان المحسوبة في ${ARCH_WORDS[arch].ar} مفقودة`) };
      const w = areaWords(r);
      return { value: r.cls!, reason: both(`${ARCH_WORDS[arch].en}: missing ${list(a.missing)}; ${w.en}`, `${ARCH_WORDS[arch].ar}: المفقود ${list(a.missing)}؛ ${w.ar}`) };
    },
  };
}

function modsProposal(arch: ArchName): ProposalField {
  const cap = arch === 'upper' ? 'Upper' : 'Lower';
  return {
    kind: 'proposal',
    key: `mods${cap}`,
    label: arch === 'upper' ? both('Modification areas, upper arch', 'مناطق التعديل، الفك العلوي') : both('Modification areas, lower arch', 'مناطق التعديل، الفك السفلي'),
    abbr: arch === 'upper' ? 'Mods U' : 'Mods L',
    source: KENNEDY,
    docRules: ['Every edentulous area besides the one(s) that decide the class is a modification; only their number counts, not their size. Class IV has none. Same tooth-chart rules as the Kennedy class.'],
    options: MOD_OPTIONS,
    inputs: THIRD_INPUTS,
    propose: (x) => {
      const a = readArch(x, arch);
      if (!a || a.reading.state !== 'class') return a ? { value: '0', reason: both('No Kennedy class, so no modification area', 'لا يوجد Kennedy class، فلا توجد مناطق تعديل') } : undefined;
      const n = a.reading.modifications;
      const total = a.reading.areas.length;
      return { value: String(n), reason: both(`${total} edentulous area${total === 1 ? '' : 's'} in total; ${n} besides the one${a.reading.freeEnds === 2 ? 's' : ''} that decide${a.reading.freeEnds === 2 ? '' : 's'} the class`, `${total} ${total === 1 ? 'منطقة' : 'مناطق'} بلا أسنان؛ ${n} إضافة إلى ما يحدد الصنف`) };
    },
  };
}

const THIRD_MOLARS: SelectField = {
  kind: 'select',
  key: 'thirdMolarsUsed',
  multi: true,
  abbr: '3rd molars',
  label: both('Third molars to count (to be replaced, or used as abutments)', 'أضراس العقل المحسوبة (ستُعوَّض أو تُستخدم دعامات)'),
  source: KENNEDY,
  docRules: ['A third molar that is not ticked is left out of the Kennedy class, whether it is present or missing.'],
  options: ['18', '28', '38', '48'].map((t) => ({ value: t, label: both(`Tooth ${t}`, `السن ${t}`) })),
};

const SECOND_MOLARS: SelectField = {
  kind: 'select',
  key: 'secondMolarsNotReplaced',
  multi: true,
  abbr: '2nd molars',
  label: both('Missing second molars that will not be replaced', 'أضراس الـ12 سنة المفقودة التي لن تُعوَّض'),
  source: KENNEDY,
  docRules: ['Applegate rule 4: a missing second molar that is not to be replaced is not considered in the classification. Tick the ones that will not be replaced (one tick per tooth, so each arch and side can differ). A second molar that is present is never left out.'],
  options: ['17', '27', '37', '47'].map((t) => ({ value: t, label: both(`Tooth ${t}`, `السن ${t}`) })),
};

const EXTRACTIONS_AS: SelectField = {
  kind: 'select',
  key: 'extractionsAs',
  abbr: 'Extractions',
  label: both('Teeth marked for extraction', 'الأسنان المحددة للخلع'),
  source: 'Convention of this app',
  docRules: ['Left empty, the teeth marked “extraction planned” count as MISSING (Applegate rule 1: the class is read after the planned extractions). Choose “count as present” to classify the mouth as it is today.'],
  options: [
    { value: 'missing', label: both('Count as missing (the class after the extractions; the default)', 'تُحسب مفقودة (الصنف بعد الخلع؛ الافتراضي)') },
    { value: 'present', label: both('Count as present (the mouth as it is today)', 'تُحسب موجودة (الفم كما هو اليوم)') },
  ],
};

/* ---------------------------------------------------------------- complexity class (ACP PDI, our wording) */

const pdiOptions = (parts: readonly [string, string, string][]): SelectField['options'] => parts.map(([value, en, ar]) => ({ value, label: both(en, ar) }));

const PDI_CLASS_WORDS: Record<1 | 2 | 3 | 4, L10n> = {
  1: both('Class I: ideal or only slightly compromised', 'Class I: مثالية أو متأثرة قليلًا'),
  2: both('Class II: moderately compromised', 'Class II: متأثرة بدرجة متوسطة'),
  3: both('Class III: substantially compromised', 'Class III: متأثرة بدرجة كبيرة'),
  4: both('Class IV: severely compromised', 'Class IV: متأثرة بدرجة شديدة'),
};
const ROMAN = ['', 'I', 'II', 'III', 'IV'] as const;

/** Mandibular bone height (mm) to PDI class: 21 or more = I, 16 to 20 = II, 11 to 15 = III, 10 or less = IV. */
export const PDI_BONE_HEIGHT = { classI: 21, classII: 16, classIII: 11 } as const;
export const pdiBoneClass = (mm: number): 1 | 2 | 3 | 4 => (mm >= PDI_BONE_HEIGHT.classI ? 1 : mm >= PDI_BONE_HEIGHT.classII ? 2 : mm >= PDI_BONE_HEIGHT.classIII ? 3 : 4);

const BONE_HEIGHT: NumberField = {
  kind: 'number',
  key: 'pdiBoneHeight',
  abbr: 'Bone height',
  label: both('Mandibular bone height (edentulous mandible, on the radiograph)', 'ارتفاع عظم الفك السفلي (فك بلا أسنان، على الأشعة)'),
  unit: 'mm',
  min: 1,
  max: 60,
  step: 1,
  decimals: 0,
  source: PDI_COMPLETE,
  docRules: [`${PDI_BONE_HEIGHT.classI} mm or more = class I; ${PDI_BONE_HEIGHT.classII} to ${PDI_BONE_HEIGHT.classI - 1} = class II; ${PDI_BONE_HEIGHT.classIII} to ${PDI_BONE_HEIGHT.classII - 1} = class III; under ${PDI_BONE_HEIGHT.classIII} (10 or less) = class IV. Whole millimetres are entered so no value falls between two classes.`],
  bands: [
    { when: { gte: PDI_BONE_HEIGHT.classI }, label: PDI_CLASS_WORDS[1], tone: 'normal' },
    { when: { gte: PDI_BONE_HEIGHT.classII, lt: PDI_BONE_HEIGHT.classI }, label: PDI_CLASS_WORDS[2], tone: 'normal' },
    { when: { gte: PDI_BONE_HEIGHT.classIII, lt: PDI_BONE_HEIGHT.classII }, label: PDI_CLASS_WORDS[3], tone: 'low' },
    { when: { lt: PDI_BONE_HEIGHT.classIII }, label: PDI_CLASS_WORDS[4], tone: 'flag' },
  ],
};

const MAX_RIDGE: SelectField = {
  kind: 'select',
  key: 'pdiMaxRidge',
  abbr: 'Max. ridge',
  label: both('Maxillary ridge form', 'شكل الحافة في الفك العلوي'),
  source: PDI_COMPLETE,
  docRules: ['A = class I, B = class II, C = class III, D = class IV (our wording of the four ridge types).'],
  options: pdiOptions([
    ['A', 'Type A: firm ridge that resists both vertical and sideways force, good hamular notch, no tori', 'النوع A: حافة ثابتة تقاوم القوى العمودية والجانبية، ثلمة هاميولار جيدة، بلا تورَي'],
    ['B', 'Type B: no cheek-side vestibule, poor hamular notch, no tori', 'النوع B: لا يوجد دهليز جهة الخد، ثلمة هاميولار ضعيفة، بلا تورَي'],
    ['C', 'Type C: no front vestibule, little support, mobile front ridge', 'النوع C: لا يوجد دهليز أمامي، دعم قليل، حافة أمامية متحركة'],
    ['D', 'Type D: no front or back vestibule, tori, loose redundant tissue', 'النوع D: لا يوجد دهليز أمامي أو خلفي، تورَي، نسيج رخو زائد'],
  ]),
};

const MUSCLE: SelectField = {
  kind: 'select',
  key: 'pdiMuscle',
  abbr: 'Attachments',
  label: both('Mandibular muscle attachments and attached mucosa', 'ارتباطات العضلات والمخاطية المرتبطة في الفك السفلي'),
  source: PDI_COMPLETE,
  docRules: ['Read from the ACP complete-edentulism checklist: type B is “no buccal attached mucosa (22-27) + mentalis muscle”, tooth numbers 22 to 27 in the universal system, that is the lower front region from canine to canine (FDI 43 to 33). Type C adds the lingual side and the genioglossus.', 'A = class I, B = class II, C = class III, D and E = class IV. In the ACP checklist A and B each sit under classes I and II; we take A as I and B as II (the careful reading): please confirm.'],
  options: pdiOptions([
    ['A', 'Type A: enough attached mucosa', 'النوع A: مخاطية مرتبطة كافية'],
    ['B', 'Type B: no attached mucosa on the cheek side in the lower front region (canine to canine), mentalis muscle involved', 'النوع B: لا مخاطية مرتبطة جهة الخد في المنطقة الأمامية السفلية (من الناب إلى الناب)، مع تأثير عضلة الذقن'],
    ['C', 'Type C: no front vestibule on cheek or tongue side, genioglossus and mentalis involved', 'النوع C: لا دهليز أمامي من جهة الخد أو اللسان، مع تأثير العضلتين الذقنية واللسانية'],
    ['D', 'Type D: attached mucosa only at the back', 'النوع D: مخاطية مرتبطة في الخلف فقط'],
    ['E', 'Type E: no attached mucosa, cheek and lip move the tongue-side tissue', 'النوع E: لا مخاطية مرتبطة، والخد والشفة يحركان النسيج'],
  ]),
};

const JAW_RELATION: SelectField = {
  kind: 'select',
  key: 'pdiJaw',
  abbr: 'Jaw relation',
  label: both('Relation of the jaws', 'علاقة الفكين'),
  source: PDI_COMPLETE,
  docRules: ['Class I = class I; Class II or Class III = class III (the checklist places them under classes III and IV; the lower one is used, the other criteria can raise it).'],
  options: pdiOptions([
    ['I', 'Class I jaw relationship', 'علاقة فكية Class I'],
    ['II', 'Class II jaw relationship', 'علاقة فكية Class II'],
    ['III', 'Class III jaw relationship', 'علاقة فكية Class III'],
  ]),
};

const EXTENT: SelectField = {
  kind: 'select',
  key: 'pdiExtent',
  abbr: 'Extent',
  label: both('Where and how much is missing (partial edentulism)', 'موضع وحجم الفقد (فقد جزئي)'),
  source: PDI_PARTIAL,
  docRules: ['The dentist chooses the class; the app does not work it out from the chart.'],
  options: pdiOptions([
    ['I', 'Class I: one arch only, a short span (front upper up to 2 incisors, front lower up to 4 incisors, back up to 2 premolars or a premolar and a molar)', 'Class I: فك واحد فقط، مسافة قصيرة (أمامي علوي حتى قاطعين، أمامي سفلي حتى 4 قواطع، خلفي حتى ضاحكين أو ضاحك وطاحن)'],
    ['II', 'Class II: both arches affected (spans as above), or a canine is missing', 'Class II: الفكان متأثران (بمسافات كما سبق)، أو ناب مفقود'],
    ['III', 'Class III: a back span of more than 3 teeth or 2 molars, or a span of 3 or more teeth joining front and back', 'Class III: مسافة خلفية أكثر من 3 أسنان أو طاحنين، أو مسافة من 3 أسنان فأكثر تصل الأمام بالخلف'],
    ['IV', 'Class IV: the pattern needs a high level of patient cooperation', 'Class IV: النمط يتطلب درجة عالية من تعاون المريض'],
  ]),
};

const ABUTMENTS: SelectField = {
  kind: 'select',
  key: 'pdiAbutments',
  abbr: 'Abutments',
  label: both('Condition of the abutment teeth', 'حالة الأسنان الداعمة'),
  source: PDI_PARTIAL,
  docRules: [
    'Sextant = one sixth of the mouth (three back-teeth segments and the front, per arch).',
    'The ACP document disagrees with itself: its one-page summary puts Class III at “four or more sextants”, but its per-class pages say Class III = abutments in THREE sextants with a fair prognosis and Class IV = FOUR or more sextants with a guarded prognosis. We follow the per-class pages (read in the PDF itself) and ask you to confirm.',
  ],
  options: pdiOptions([
    ['I', 'Class I: no treatment needed before the prosthesis', 'Class I: لا حاجة لعلاج قبل التعويض'],
    ['II', 'Class II: not enough tooth to hold an inlay-type restoration, or one local treatment (gum, root canal, orthodontic) in one or two sextants', 'Class II: بنية سنية غير كافية لترميم داخل التاج، أو علاج موضعي (لثوي أو لبي أو تقويمي) في قطاع أو اثنين'],
    ['III', 'Class III: not enough tooth to hold inlay or crown restorations, or more substantial local treatment, in three sextants; fair outlook', 'Class III: بنية سنية غير كافية لترميمات داخل التاج أو تيجان، أو علاج موضعي أوسع، في ثلاثة قطاعات؛ إنذار مقبول'],
    ['IV', 'Class IV: not enough tooth, or extensive treatment needed, in four or more sextants; guarded outlook', 'Class IV: بنية سنية غير كافية، أو حاجة إلى علاج موسع، في أربعة قطاعات أو أكثر؛ إنذار متحفظ'],
  ]),
};

const OCCLUSION: SelectField = {
  kind: 'select',
  key: 'pdiOcclusion',
  abbr: 'Occlusion',
  label: both('Occlusal scheme', 'مخطط الإطباق'),
  source: PDI_PARTIAL,
  options: pdiOptions([
    ['I', 'Class I: nothing to correct, Class I molar and jaw relationship', 'Class I: لا شيء للتصحيح، علاقة أرحاء وفكين Class I'],
    ['II', 'Class II: a local correction (for example reshaping a premature contact), Class I relationship', 'Class II: تصحيح موضعي (مثل تعديل تماس مبكر)، علاقة Class I'],
    ['III', 'Class III: the whole scheme must be rebuilt at the same vertical dimension, or a Class II relationship', 'Class III: يجب إعادة بناء المخطط كاملًا بنفس البعد العمودي، أو علاقة Class II'],
    ['IV', 'Class IV: the whole scheme must be rebuilt with a change of vertical dimension, or a Class II division 2 or Class III relationship', 'Class IV: يجب إعادة بناء المخطط كاملًا مع تغيير البعد العمودي، أو علاقة Class II division 2 أو Class III'],
  ]),
};

/** What each choice counts as (1 to 4). The tool takes the highest: "a single criterion of a more complex class places the patient in it". */
export const PDI_CLASS_OF = {
  pdiMaxRidge: { A: 1, B: 2, C: 3, D: 4 },
  pdiMuscle: { A: 1, B: 2, C: 3, D: 4, E: 4 },
  pdiJaw: { I: 1, II: 3, III: 3 },
  pdiExtent: { I: 1, II: 2, III: 3, IV: 4 },
  pdiAbutments: { I: 1, II: 2, III: 3, IV: 4 },
  pdiOcclusion: { I: 1, II: 2, III: 3, IV: 4 },
} as const satisfies Record<string, Record<string, 1 | 2 | 3 | 4>>;

const PDI_CRITERIA: { key: keyof typeof PDI_CLASS_OF; label: L10n }[] = [
  { key: 'pdiMaxRidge', label: both('maxillary ridge', 'الحافة العلوية') },
  { key: 'pdiMuscle', label: both('muscle attachments', 'ارتباطات العضلات') },
  { key: 'pdiJaw', label: both('jaw relationship', 'علاقة الفكين') },
  { key: 'pdiExtent', label: both('extent of the missing area', 'حجم منطقة الفقد') },
  { key: 'pdiAbutments', label: both('abutment condition', 'حالة الأسنان الداعمة') },
  { key: 'pdiOcclusion', label: both('occlusion', 'الإطباق') },
];

const PDI_INPUTS: InputRefs = {
  bone: { key: 'pdiBoneHeight', type: 'number', optional: true },
  ...Object.fromEntries(PDI_CRITERIA.map((c) => [c.key, { key: c.key, type: 'choice' as const, optional: true }])),
};

/** The class the most complex criterion gives, and which criteria give it. */
export function pdiWorst(x: Readonly<Record<string, unknown>>): { cls: 1 | 2 | 3 | 4; by: L10n[] } | undefined {
  const claims: { cls: 1 | 2 | 3 | 4; label: L10n }[] = [];
  if (typeof x.bone === 'number') claims.push({ cls: pdiBoneClass(x.bone), label: both(`mandibular bone height ${x.bone} mm`, `ارتفاع عظم الفك السفلي ${x.bone} مم`) });
  for (const c of PDI_CRITERIA) {
    const v = x[c.key];
    const cls = typeof v === 'string' ? (PDI_CLASS_OF[c.key] as Record<string, 1 | 2 | 3 | 4>)[v] : undefined;
    if (cls) claims.push({ cls, label: c.label });
  }
  if (!claims.length) return undefined;
  const cls = Math.max(...claims.map((c) => c.cls)) as 1 | 2 | 3 | 4;
  return { cls, by: claims.filter((c) => c.cls === cls).map((c) => c.label) };
}

const PDI_CLASS: ProposalField = {
  kind: 'proposal',
  key: 'pdiClass',
  abbr: 'PDI class',
  label: both('Complexity class (based on the ACP PDI, not an official ACP form)', 'صنف التعقيد (مبني على ACP PDI، وليس نموذجًا رسميًا من ACP)'),
  source: `${PDI_PARTIAL}; ${PDI_COMPLETE}`,
  docRules: [
    'Proposed as the most complex class given by any criterion that is filled in (the PDI rule: one criterion of a more complex class places the patient in that class). Nothing is guessed for criteria left empty.',
    'The index also has other criteria (pre-prosthetic surgery, limited inter-arch space, tongue, modifiers) that are not in this tool: the dentist can choose a higher class.',
    'When an edentulous upper arch faces a partly toothed lower arch the ACP says to classify each arch with its own system: enter the criteria of one arch at a time or choose the class yourself.',
  ],
  options: [1, 2, 3, 4].map((n) => ({ value: ROMAN[n], label: PDI_CLASS_WORDS[n as 1 | 2 | 3 | 4], ...(n === 4 ? { tone: 'flag' as const } : {}) })),
  inputs: PDI_INPUTS,
  propose: (x) => {
    const w = pdiWorst(x);
    if (!w) return undefined;
    const by = w.by.map((l) => l.en).join(', ');
    const byAr = w.by.map((l) => l.ar).join('، ');
    return { value: ROMAN[w.cls], reason: both(`decided by ${by}`, `حُدد بواسطة ${byAr}`) };
  },
};

/* ---------------------------------------------------------------- residual ridge */

const cawoodOptions = (): SelectField['options'] =>
  pdiOptions([
    ['I', 'I: dentate, the tooth sockets are still there', 'I: ذو أسنان، الأسناخ موجودة'],
    ['II', 'II: just after extraction', 'II: بعد الخلع مباشرة'],
    ['III', 'III: rounded ridge with good height and width', 'III: حافة مستديرة بارتفاع وعرض جيدين'],
    ['IV', 'IV: knife-edge ridge: enough height, not enough width', 'IV: حافة حادة كحد السكين: ارتفاع كافٍ وعرض غير كافٍ'],
    ['V', 'V: flat ridge: low height and width', 'V: حافة مسطحة: ارتفاع وعرض منخفضان'],
    ['VI', 'VI: depressed, cup-shaped ridge with bone loss into the basal bone', 'VI: حافة منخفضة على شكل كأس مع فقد عظمي يصل إلى العظم القاعدي'],
  ]);

const seibertOptions = (): SelectField['options'] =>
  pdiOptions([
    ['none', 'No ridge defect', 'لا يوجد عيب في الحافة'],
    ['I', 'Class I: loss of width (cheek to tongue), normal height', 'Class I: فقد في العرض (من الخد إلى اللسان)، ارتفاع طبيعي'],
    ['II', 'Class II: loss of height, normal width', 'Class II: فقد في الارتفاع، عرض طبيعي'],
    ['III', 'Class III: loss of both width and height', 'Class III: فقد في العرض والارتفاع معًا'],
  ]);

const ridgeField = (key: string, arch: ArchName): SelectField => ({
  kind: 'select',
  key,
  abbr: arch === 'upper' ? 'Ridge U' : 'Ridge L',
  label: arch === 'upper' ? both('Residual ridge class, upper (Cawood & Howell)', 'صنف الحافة المتبقية، علوي (Cawood & Howell)') : both('Residual ridge class, lower (Cawood & Howell)', 'صنف الحافة المتبقية، سفلي (Cawood & Howell)'),
  source: CAWOOD,
  options: cawoodOptions(),
});

const defectField = (key: string, arch: ArchName): SelectField => ({
  kind: 'select',
  key,
  abbr: arch === 'upper' ? 'Defect U' : 'Defect L',
  label: arch === 'upper' ? both('Ridge defect at a missing tooth, upper (Seibert)', 'عيب الحافة في موضع سن مفقود، علوي (Seibert)') : both('Ridge defect at a missing tooth, lower (Seibert)', 'عيب الحافة في موضع سن مفقود، سفلي (Seibert)'),
  source: SEIBERT,
  options: seibertOptions(),
});

/* ---------------------------------------------------------------- schema and review document */

export const PROSTHO_SCHEMA: WidgetSchema = {
  id: 'prosthoDiagnosis',
  version: 1,
  title: both('Prosthodontic diagnosis', 'التشخيص التعويضي'),
  slideTitle: both('Prosthodontic diagnosis', 'التشخيص التعويضي'),
  standard: both('Kennedy classification with Applegate rules; complexity class based on the ACP PDI (not an official ACP form); Cawood & Howell and Seibert ridge classes', 'تصنيف Kennedy مع قواعد Applegate؛ صنف التعقيد مبني على ACP PDI (وليس نموذجًا رسميًا من ACP)؛ تصنيفا Cawood & Howell وSeibert للحافة'),
  sections: [
    {
      id: 'kennedy',
      title: both('Kennedy class (from the tooth chart)', 'Kennedy class (من مخطط الأسنان)'),
      fields: [THIRD_MOLARS, SECOND_MOLARS, EXTRACTIONS_AS, classProposal('upper'), modsProposal('upper'), classProposal('lower'), modsProposal('lower')],
    },
    {
      id: 'complexity',
      title: both('Complexity class (based on the ACP PDI)', 'صنف التعقيد (مبني على ACP PDI)'),
      fields: [BONE_HEIGHT, MAX_RIDGE, MUSCLE, JAW_RELATION, EXTENT, ABUTMENTS, OCCLUSION, PDI_CLASS],
    },
    {
      id: 'ridge',
      title: both('Residual ridge', 'الحافة المتبقية'),
      fields: [ridgeField('ridgeUpper', 'upper'), ridgeField('ridgeLower', 'lower'), defectField('seibertUpper', 'upper'), defectField('seibertLower', 'lower')],
    },
  ],
};

const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'prosthoDiagnosis', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

export const PROSTHO_NORM_ROWS: NormRow[] = [
  ...describeSections('prosthoDiagnosis', PROSTHO_SCHEMA.sections),
  row(
    'pdiMapping',
    'What each choice counts as in the complexity class (the highest decides)',
    '',
    '',
    [
      rule('mandibular bone height ≥ 21 / 16–20 / 11–15 / ≤ 10 mm', 'Class I / II / III / IV'),
      rule('maxillary ridge type A / B / C / D', 'Class I / II / III / IV'),
      rule('muscle attachments type A / B / C / D / E', 'Class I / II / III / IV / IV'),
      rule('jaw relationship Class I / II / III', 'Class I / III / III'),
      rule('extent, abutments, occlusion: class I / II / III / IV chosen', 'the same class'),
    ],
    `${PDI_COMPLETE}; ${PDI_PARTIAL}`,
    [`Label shown with the class: "${PDI_DISCLAIMER}". The wording of every choice is ours; the ACP forms are not reproduced.`],
  ),
];

export const PROSTHO_CONFIRM: { widget: 'prosthoDiagnosis'; item: string; question: string }[] = [
  { widget: 'prosthoDiagnosis', item: 'Kennedy: which teeth count as missing', question: 'Only teeth marked "missing" are edentulous areas. A tooth marked implant or bridge pontic counts as already replaced. A tooth marked "extraction planned" now counts as MISSING by default (Applegate rule 1: classify after the planned extractions); choose "count as present" to classify the mouth as it is today instead. Agree with that default?' },
  { widget: 'prosthoDiagnosis', item: 'Kennedy: second molars not replaced', question: 'A missing second molar that you tick as "will not be replaced" is left out of the class (Applegate rule 4), for example a missing 47 with no plan to replace it no longer makes a free end. A present second molar always counts. Agree?' },
  { widget: 'prosthoDiagnosis', item: 'Kennedy: third molars', question: 'A third molar is ignored (present or missing) unless you tick it as counted (to be replaced or used as an abutment). Agree?' },
  { widget: 'prosthoDiagnosis', item: 'Kennedy: rules', question: 'Class by free ends (two = I, one = II, none = III), Class IV only for one area across the midline with no other area, modifications = other areas (Applegate rules 5 to 8). Agree?' },
  { widget: 'prosthoDiagnosis', item: 'PDI: bone height', question: 'Mandibular bone height: 21 mm or more = I, 16 to 20 = II, 11 to 15 = III, 10 or less = IV (ACP complete-edentulism checklist). Where on the radiograph is it measured in your practice?' },
  { widget: 'prosthoDiagnosis', item: 'PDI: muscle attachments and jaw relationship', question: 'Type B is the lower front region (canine to canine, universal teeth 22 to 27), as the ACP checklist says. The ACP checklist lists types A and B under classes I and II, and jaw Class II and III under classes III and IV. We count A as I, B as II, jaw Class I as I and jaw Class II or III as III. Agree?' },
  { widget: 'prosthoDiagnosis', item: 'PDI: abutment classes (the ACP document disagrees with itself)', question: 'The ACP one-page summary puts abutments in "four or more sextants" under Class III, but its per-class pages say Class III = three sextants with a fair prognosis and Class IV = four or more sextants with a guarded prognosis. The app follows the per-class pages. Agree?' },
  { widget: 'prosthoDiagnosis', item: 'PDI: other criteria', question: 'The index also scores pre-prosthetic surgery, inter-arch space, tongue and modifiers; they are not in this tool. Is that acceptable, or should they be added?' },
  { widget: 'prosthoDiagnosis', item: 'PDI: label and wording', question: 'The class is labelled "Based on the ACP PDI (not an official ACP form)" and all wording is ours. The ACP states no copying terms; do you want written permission from the ACP before release?' },
  { widget: 'prosthoDiagnosis', item: 'Ridge classes', question: 'Cawood & Howell I to VI (jaw ridge shape) and Seibert I to III (defect at a missing tooth) in our own words. Agree with the wording?' },
];

export const PROSTHO_NORM_NOTES: Record<string, string> = {
  'prosthoDiagnosis.pdiBoneHeight': 'Whole millimetres; the ACP list reads "21 or more, 16–20, 11–15, 10 or less".',
  'prosthoDiagnosis.kennedyUpper': 'Verified against the Applegate rules as taught (rules 2, 6, 7 and 8 checked on a secondary source; the 1960 paper itself was not opened).',
};

export const tool: ClinicalTool = schemaTool({
  schema: PROSTHO_SCHEMA,
  norms: { title: 'Prosthodontic diagnosis (`prosthoDiagnosis`)', order: 80, rows: PROSTHO_NORM_ROWS, confirm: PROSTHO_CONFIRM, notes: PROSTHO_NORM_NOTES },
});
