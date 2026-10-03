/**
 * The implant site record (`implantSite`): every threshold, option and sentence. One group per planned site (see `schemas.ts`).
 * The app describes the numbers; it does not plan the case. Every margin below has a named source, and the ones that are rules of
 * thumb rather than published limits are said so in the review notes ("please confirm").
 */
import { both, type WidgetSchema, type Band, type ComputedField, type GroupNote, type L10n, type NumberField, type SelectField, type ToothPickerField } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { implantPages } from '../repeatPages';

const MISCH_2008 = 'Misch, Contemporary Implant Dentistry, 3rd ed. 2008';
const MISCH_JUDY = 'Misch & Judy 1987 (Int J Oral Implantol 4:7–13)';
const ITI_TIMING = 'Hämmerle, Chen & Wilson 2004 (Int J Oral Maxillofac Implants 19 Suppl:26–28)';
const ITI_LOADING = 'Weber et al. 2009 (Int J Oral Maxillofac Implants 24 Suppl:180–183)';
const BUSER_2004 = 'Buser, Martin & Belser 2004 (Int J Oral Maxillofac Implants 19 Suppl:43–61)';

export const IMPLANT_NORMS = {
  /** Safety distance (mm) from the planned apex to the inferior alveolar nerve canal or the mental foramen. */
  nerveMinDistance: 2,
  /** Distance (mm) from the apex to the sinus or nasal floor below which the apex is at the floor: a convention, not a published limit. */
  floorMinDistance: 1,
  /** Bone (mm) left on EACH side of the implant, (width − diameter) / 2: under `min` is flagged, under `preferred` is called thin. */
  boneEachSide: { min: 1, preferred: 2 },
  /** Space (mm) left beside the implant when it sits in the middle of a gap: (mesio-distal space − diameter) / 2. */
  clearanceToTooth: 1.5,
  /** Space (mm) between two implants. */
  betweenImplants: 3,
  /** Keratinized tissue width (mm) at the site. */
  keratinizedMin: 2,
  /** Bone width (mm): from `adequate` Division A, below `compromised` Division C. */
  width: { adequate: 6, compromised: 2.5 },
  /** Bone height (mm): from `adequate` plenty, below `limited` short implants or augmentation. */
  height: { adequate: 12, limited: 8 },
  /** Implant diameter (mm): narrow below `narrowBelow`, wide from `wideFrom`. */
  diameter: { narrowBelow: 3.5, wideFrom: 5 },
  /** Restorative (inter-occlusal) space needed by restoration type (mm). */
  restorativeSpace: { cement: 8, screw: 6, bridge: 8, overdenture: 12, fullArch: 15 },
} as const;
const N = IMPLANT_NORMS;

/* ---------------------------------------------------------------- bands */

const widthBands: readonly Band[] = [
  { when: { lt: N.width.compromised }, label: both('Division C: ridge too narrow for an implant without augmentation', 'Division C: الحافة ضيقة جدًا لزرعة دون تطعيم'), tone: 'flag', suggest: [problem('Bone & soft tissue', 'Insufficient bone width'), plan('Bone augmentation', 'GBR / bone graft')] },
  { when: { gte: N.width.compromised, lt: N.width.adequate }, label: both('Division B: narrow ridge', 'Division B: حافة ضيقة'), tone: 'low', suggest: [problem('Bone & soft tissue', 'Insufficient bone width')] },
  { when: { gte: N.width.adequate }, label: both('Division A: adequate width', 'Division A: عرض كافٍ'), tone: 'normal' },
];

const heightBands: readonly Band[] = [
  { when: { lt: N.height.limited }, label: both('Low bone height: short implants or augmentation are usually considered', 'ارتفاع عظم منخفض: تُدرس عادةً زرعات قصيرة أو تطعيم'), tone: 'flag', suggest: [problem('Bone & soft tissue', 'Insufficient bone height')] },
  { when: { gte: N.height.limited, lt: N.height.adequate }, label: both('Limited bone height', 'ارتفاع عظم محدود'), tone: 'low' },
  { when: { gte: N.height.adequate }, label: both('Adequate bone height', 'ارتفاع عظم كافٍ'), tone: 'normal' },
];

const ktBands: readonly Band[] = [
  { when: { lt: N.keratinizedMin }, label: both('Less than 2 mm of keratinized tissue', 'أقل من 2 مم من النسيج المقرن'), tone: 'low', suggest: [problem('Bone & soft tissue', 'Inadequate keratinized tissue')] },
  { when: { gte: N.keratinizedMin }, label: both('2 mm or more of keratinized tissue', '2 مم أو أكثر من النسيج المقرن'), tone: 'normal', suggest: [problem('Bone & soft tissue', 'Adequate keratinized tissue')] },
];

const diameterBands: readonly Band[] = [
  { when: { lt: N.diameter.narrowBelow }, label: both('Narrow-diameter implant', 'زرعة قطر ضيق'), suggest: [plan('Implant system', 'Narrow diameter')] },
  { when: { gte: N.diameter.narrowBelow, lt: N.diameter.wideFrom }, label: both('Standard-diameter implant', 'زرعة قطر قياسي'), suggest: [plan('Implant system', 'Standard diameter')] },
  { when: { gte: N.diameter.wideFrom }, label: both('Wide-diameter implant', 'زرعة قطر واسع'), suggest: [plan('Implant system', 'Wide diameter')] },
];

/* ---------------------------------------------------------------- fields */

const TOOTH: ToothPickerField = {
  kind: 'toothPicker',
  key: 'tooth',
  label: both('Tooth position (FDI)', 'موضع السن (FDI)'),
  source: 'FDI two-digit notation',
};

const BONE_WIDTH: NumberField = {
  kind: 'number',
  key: 'boneWidth',
  abbr: 'Width',
  label: both('Bone width', 'عرض العظم'),
  unit: 'mm',
  min: 0.5,
  max: 20,
  step: 0.5,
  source: MISCH_JUDY,
  docRules: ['Misch & Judy: Division A is more than 6 mm wide, B is 2.5 to 6 mm, C is under 2.5 mm.'],
  bands: widthBands,
};

const BONE_HEIGHT: NumberField = {
  kind: 'number',
  key: 'boneHeight',
  abbr: 'Height',
  label: both('Bone height (crest to nerve canal or sinus floor)', 'ارتفاع العظم (من القمة إلى القناة العصبية أو قاع الجيب)'),
  unit: 'mm',
  min: 1,
  max: 40,
  step: 0.5,
  source: MISCH_2008,
  bands: heightBands,
};

const DENSITY: SelectField = {
  kind: 'select',
  key: 'density',
  abbr: 'Density',
  label: both('Bone density (Misch)', 'كثافة العظم (Misch)'),
  source: 'Misch 1990 (Int J Oral Implantol 6:23–31)',
  docRules: ['D4 (soft bone) is flagged and suggests a delayed / conventional loading chip; D1–D3 are shown without a flag.'],
  options: [
    { value: 'D1', label: both('D1: dense cortical', 'D1: قشري كثيف') },
    { value: 'D2', label: both('D2: thick porous cortical, coarse trabecular', 'D2: قشري سميك مسامي، شعيرات خشنة') },
    { value: 'D3', label: both('D3: thin porous cortical, fine trabecular', 'D3: قشري رقيق مسامي، شعيرات ناعمة') },
    { value: 'D4', label: both('D4: fine trabecular (soft)', 'D4: شعيرات ناعمة (عظم رخو)'), tone: 'flag', suggest: [plan('Loading protocol', 'Delayed / conventional')] },
  ],
};

const KERATINIZED: NumberField = {
  kind: 'number',
  key: 'keratinized',
  abbr: 'KT',
  label: both('Keratinized tissue width', 'عرض النسيج المقرن'),
  unit: 'mm',
  min: 0,
  max: 15,
  step: 0.5,
  source: 'Lin, Chan & Wang 2013 (J Periodontol 84:1755–1767)',
  bands: ktBands,
};

const MD_SPACE: NumberField = {
  kind: 'number',
  key: 'mdSpace',
  abbr: 'M–D',
  label: both('Mesio-distal space', 'المسافة الأنسية الوحشية'),
  unit: 'mm',
  min: 2,
  max: 60,
  step: 0.5,
  source: MISCH_2008,
};

const REST_SPACE: NumberField = {
  kind: 'number',
  key: 'restSpace',
  abbr: 'Rest. space',
  label: both('Inter-occlusal (restorative) space', 'المسافة بين الإطباقية (الترميمية)'),
  unit: 'mm',
  min: 1,
  max: 30,
  step: 0.5,
  source: MISCH_2008,
  docRules: ['Compared with the minimum for the planned restoration type (table in the review notes).'],
};

const VITAL_DISTANCE: NumberField = {
  kind: 'number',
  key: 'vitalDistance',
  abbr: 'To structure',
  label: both('Distance from the planned apex to that structure', 'المسافة من ذروة الزرعة المخططة إلى تلك البنية'),
  unit: 'mm',
  min: 0,
  max: 30,
  step: 0.5,
  source: 'Misch 2008; ITI Treatment Guide vol. 1 (Buser, Belser & Wismeijer 2007)',
  docRules: [
    `Nerve canal or mental foramen: under ${N.nerveMinDistance} mm is flagged (2 mm safety zone).`,
    `Sinus or nasal floor: under ${N.floorMinDistance} mm means the apex sits at the floor (a convention, not a published limit).`,
  ],
};

const VITAL_STRUCTURE: SelectField = {
  kind: 'select',
  key: 'vitalStructure',
  abbr: 'Structure',
  label: both('Nearest vital structure', 'أقرب بنية حيوية'),
  options: [
    { value: 'none', label: both('None nearby', 'لا شيء قريب') },
    { value: 'ian', label: both('Inferior alveolar nerve canal', 'قناة العصب السنخي السفلي') },
    { value: 'mental', label: both('Mental foramen', 'الثقب الذقني') },
    { value: 'sinus', label: both('Maxillary sinus floor', 'قاع الجيب الفكي') },
    { value: 'nasal', label: both('Nasal floor', 'قاع الأنف') },
  ],
};

const DIAMETER: NumberField = {
  kind: 'number',
  key: 'diameter',
  abbr: '⌀',
  label: both('Planned implant diameter', 'قطر الزرعة المخططة'),
  unit: 'mm',
  min: 2.5,
  max: 7.5,
  step: 0.1,
  source: 'Klein, Schiegnitz & Al-Nawas 2014 (Int J Oral Maxillofac Implants 29 Suppl:43–54)',
  docRules: [`Narrow below ${N.diameter.narrowBelow} mm, wide from ${N.diameter.wideFrom} mm (the limits vary between authors).`],
  bands: diameterBands,
};

const LENGTH: NumberField = {
  kind: 'number',
  key: 'length',
  abbr: 'Length',
  label: both('Planned implant length', 'طول الزرعة المخططة'),
  unit: 'mm',
  min: 4,
  max: 21,
  step: 0.5,
  source: 'Manufacturer range',
};

const BONE_EACH_SIDE: ComputedField = {
  kind: 'computed',
  key: 'boneEachSide',
  decimals: 2,
  abbr: 'Bone each side',
  label: both('Bone left on each side after placement', 'العظم المتبقي على كل جانب بعد الزرع'),
  unit: 'mm',
  min: -10,
  max: 15,
  readOnly: true,
  from: ['boneWidth', 'diameter'],
  compute: (v) => (v.boneWidth !== undefined && v.diameter !== undefined ? (v.boneWidth - v.diameter) / 2 : undefined),
  source: `Spray et al. 2000 (Ann Periodontol 5:119–128); ${BUSER_2004}`,
  docRules: ['(bone width − implant diameter) ÷ 2, assuming the implant sits in the middle of the ridge.'],
  bands: [
    { when: { lt: N.boneEachSide.min }, label: both('Less than 1 mm of bone left on each side: augmentation is usually needed', 'أقل من 1 مم من العظم على كل جانب: يلزم عادةً تطعيم'), tone: 'flag', suggest: [problem('Bone & soft tissue', 'Insufficient bone width'), plan('Bone augmentation', 'GBR / bone graft')] },
    { when: { gte: N.boneEachSide.min, lt: N.boneEachSide.preferred }, label: both('Thin bone each side (2 mm or more is preferred, mainly in the esthetic zone)', 'عظم رقيق على كل جانب (يُفضَّل 2 مم أو أكثر، خاصة في المنطقة الجمالية)'), tone: 'low' },
    { when: { gte: N.boneEachSide.preferred }, label: both('2 mm or more of bone each side', '2 مم أو أكثر من العظم على كل جانب'), tone: 'normal' },
  ],
};

const CLEARANCE: ComputedField = {
  kind: 'computed',
  key: 'clearance',
  decimals: 2,
  abbr: 'To adjacent tooth',
  label: both('Space to each adjacent tooth (implant centred)', 'المسافة إلى كل سن مجاور (الزرعة في المنتصف)'),
  unit: 'mm',
  min: -10,
  max: 30,
  readOnly: true,
  from: ['mdSpace', 'diameter'],
  compute: (v) => (v.mdSpace !== undefined && v.diameter !== undefined ? (v.mdSpace - v.diameter) / 2 : undefined),
  source: `${MISCH_2008}; ITI Treatment Guide vol. 1`,
  docRules: ['(mesio-distal space − implant diameter) ÷ 2. Beside another implant the distance to enter below is 3 mm.'],
  bands: [
    { when: { lt: N.clearanceToTooth }, label: both('Less than 1.5 mm to the adjacent tooth', 'أقل من 1.5 مم إلى السن المجاور'), tone: 'flag', suggest: [problem('Findings', 'Adjacent tooth angulation')] },
    { when: { gte: N.clearanceToTooth }, label: both('1.5 mm or more to the adjacent tooth', '1.5 مم أو أكثر إلى السن المجاور'), tone: 'normal' },
  ],
};

const BETWEEN_IMPLANTS: NumberField = {
  kind: 'number',
  key: 'betweenImplants',
  abbr: 'Between implants',
  label: both('Distance to the next implant (if there is one)', 'المسافة إلى الزرعة التالية (إن وُجدت)'),
  unit: 'mm',
  min: 0,
  max: 30,
  step: 0.5,
  source: 'Tarnow, Cho & Wallace 2000 (J Periodontol 71:546–549)',
  bands: [
    { when: { lt: N.betweenImplants }, label: both('Less than 3 mm between implants: the bone and papilla between them are at risk', 'أقل من 3 مم بين الزرعتين: العظم واللحمية بينهما في خطر'), tone: 'flag' },
    { when: { gte: N.betweenImplants }, label: both('3 mm or more between implants', '3 مم أو أكثر بين الزرعتين'), tone: 'normal' },
  ],
};

const LENGTH_MARGIN: ComputedField = {
  kind: 'computed',
  key: 'lengthMargin',
  abbr: 'Bone left below',
  label: both('Bone height minus implant length', 'ارتفاع العظم ناقص طول الزرعة'),
  unit: 'mm',
  min: -30,
  max: 40,
  readOnly: true,
  from: ['boneHeight', 'length'],
  compute: (v) => (v.boneHeight !== undefined && v.length !== undefined ? v.boneHeight - v.length : undefined),
  source: 'Arithmetic on the two entries',
  bands: [{ when: { lt: 0 }, label: both('The implant is longer than the bone available: choose a shorter implant or augment', 'الزرعة أطول من العظم المتاح: اختر زرعة أقصر أو قم بالتطعيم'), tone: 'flag', suggest: [problem('Bone & soft tissue', 'Insufficient bone height')] }],
};

const TIMING: SelectField = {
  kind: 'select',
  key: 'timing',
  abbr: 'Timing',
  label: both('Placement timing (ITI)', 'توقيت الزرع (ITI)'),
  source: ITI_TIMING,
  docRules: ['Type 1 on the day of extraction; type 2 after soft-tissue healing (about 4–8 weeks); type 3 after partial bone healing (about 12–16 weeks); type 4 healed (6 months or more).'],
  options: [
    { value: 'immediate', label: both('Immediate (type 1)', 'فوري (النوع 1)'), suggest: [problem('Edentulous site', 'Immediate (post-extraction)')] },
    { value: 'earlySoft', label: both('Early, soft tissue healed (type 2)', 'مبكر، شفاء النسيج الرخو (النوع 2)') },
    { value: 'earlyBone', label: both('Early, partial bone healing (type 3)', 'مبكر، شفاء عظمي جزئي (النوع 3)') },
    { value: 'delayed', label: both('Delayed, healed site (type 4)', 'متأخر، موضع ملتئم (النوع 4)') },
  ],
};

const LOADING: SelectField = {
  kind: 'select',
  key: 'loading',
  abbr: 'Loading',
  label: both('Loading protocol (ITI)', 'بروتوكول التحميل (ITI)'),
  source: ITI_LOADING,
  docRules: ['Immediate: within a week of placement; early: after a week and before 2 months; conventional: 2 months or later.'],
  options: [
    { value: 'immediate', label: both('Immediate (within 1 week)', 'فوري (خلال أسبوع)'), suggest: [plan('Loading protocol', 'Immediate')] },
    { value: 'early', label: both('Early (1 week to 2 months)', 'مبكر (من أسبوع إلى شهرين)'), suggest: [plan('Loading protocol', 'Early')] },
    { value: 'conventional', label: both('Conventional (after 2 months)', 'تقليدي (بعد شهرين)'), suggest: [plan('Loading protocol', 'Delayed / conventional')] },
  ],
};

const GRAFTING: SelectField = {
  kind: 'select',
  key: 'grafting',
  abbr: 'Grafting',
  label: both('Bone grafting', 'تطعيم العظم'),
  source: 'Standard list of procedures',
  options: [
    { value: 'none', label: both('None', 'لا يوجد') },
    { value: 'gbr', label: both('Guided bone regeneration', 'تجديد العظم الموجَّه (GBR)'), suggest: [plan('Bone augmentation', 'GBR / bone graft')] },
    { value: 'sinusLateral', label: both('Sinus lift, lateral window', 'رفع الجيب، نافذة جانبية'), suggest: [plan('Bone augmentation', 'Sinus lift'), problem('Bone & soft tissue', 'Sinus proximity')] },
    { value: 'sinusCrestal', label: both('Sinus lift, crestal', 'رفع الجيب، عبر القمة'), suggest: [plan('Bone augmentation', 'Sinus lift'), problem('Bone & soft tissue', 'Sinus proximity')] },
    { value: 'socket', label: both('Socket preservation', 'الحفاظ على السنخ'), suggest: [plan('Bone augmentation', 'GBR / bone graft')] },
    { value: 'block', label: both('Block graft', 'طعم كتلي'), suggest: [plan('Bone augmentation', 'GBR / bone graft')] },
  ],
};

const RESTORATION: SelectField = {
  kind: 'select',
  key: 'restoration',
  abbr: 'Restoration',
  label: both('Planned restoration', 'التعويض المخطط'),
  source: 'Standard list of implant restorations',
  options: [
    { value: 'cement', label: both('Single crown, cement-retained', 'تاج مفرد مثبت بالأسمنت'), suggest: [plan('Prosthesis', 'Cement-retained crown')] },
    { value: 'screw', label: both('Single crown, screw-retained', 'تاج مفرد مثبت بالبرغي'), suggest: [plan('Prosthesis', 'Screw-retained crown')] },
    { value: 'bridge', label: both('Fixed bridge', 'جسر ثابت'), suggest: [plan('Prosthesis', 'Implant bridge')] },
    { value: 'overdenture', label: both('Overdenture', 'طقم مغطي (Overdenture)'), suggest: [plan('Prosthesis', 'Overdenture')] },
    { value: 'fullArch', label: both('Full-arch fixed prosthesis', 'تعويض ثابت للقوس الكامل') },
  ],
};

const PROVISIONAL: SelectField = {
  kind: 'select',
  key: 'provisional',
  abbr: 'Provisional',
  label: both('Provisional', 'التعويض المؤقت'),
  source: 'Standard list',
  options: [
    { value: 'none', label: both('None', 'لا يوجد') },
    { value: 'chairside', label: both('Chairside provisional', 'مؤقت في العيادة') },
    { value: 'lab', label: both('Lab-made provisional', 'مؤقت مخبري') },
    { value: 'removable', label: both('Removable (Essix or partial)', 'متحرك (Essix أو جزئي)') },
  ],
};

/** Quiet reviews of the numbers that need two entries and a choice. Flagged ones are drawn on the slide; the others are for the dentist. */
export function implantReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const structure = g.vitalStructure;
  const dist = typeof g.vitalDistance === 'number' ? g.vitalDistance : undefined;
  if (structure && structure !== 'none' && dist === undefined) {
    notes.push({ key: 'vitalMissing', tone: 'info', text: both('Distance to the nearest structure not recorded: confirm', 'لم تُسجَّل المسافة إلى أقرب بنية: يُرجى التأكد') });
  }
  if (dist !== undefined && (structure === 'ian' || structure === 'mental') && dist < N.nerveMinDistance) {
    notes.push({
      key: 'nerve',
      tone: 'flag',
      text: both(`Less than ${N.nerveMinDistance} mm from the ${structure === 'ian' ? 'nerve canal' : 'mental foramen'}: keep a 2 mm safety zone`, `أقل من ${N.nerveMinDistance} مم من ${structure === 'ian' ? 'القناة العصبية' : 'الثقب الذقني'}: حافظ على مسافة أمان 2 مم`),
      suggest: [problem('Bone & soft tissue', 'IAN canal proximity')],
    });
  }
  if (dist !== undefined && (structure === 'sinus' || structure === 'nasal') && dist < N.floorMinDistance) {
    notes.push({
      key: 'floor',
      tone: 'flag',
      text: both(`The apex reaches the ${structure === 'sinus' ? 'sinus' : 'nasal'} floor: a sinus lift or a shorter implant is usually considered`, `الذروة تصل إلى قاع ${structure === 'sinus' ? 'الجيب' : 'الأنف'}: تُدرس عادةً عملية رفع جيب أو زرعة أقصر`),
      suggest: structure === 'sinus' ? [problem('Bone & soft tissue', 'Sinus proximity'), plan('Bone augmentation', 'Sinus lift')] : [],
    });
  }
  const need = typeof g.restoration === 'string' ? (N.restorativeSpace as Record<string, number>)[g.restoration] : undefined;
  const space = typeof g.restSpace === 'number' ? g.restSpace : undefined;
  if (need !== undefined && space !== undefined && space < need) {
    notes.push({
      key: 'restSpace',
      tone: 'flag',
      text: both(`Restorative space ${space} mm is less than the ${need} mm usually needed for this restoration`, `المسافة الترميمية ${space} مم أقل من ${need} مم المطلوبة عادةً لهذا التعويض`),
      suggest: [problem('Findings', 'Reduced inter-arch space')],
    });
  }
  return notes;
}

export const IMPLANT_SITE_FIELDS = [
  TOOTH,
  BONE_WIDTH,
  BONE_HEIGHT,
  DENSITY,
  KERATINIZED,
  MD_SPACE,
  REST_SPACE,
  VITAL_STRUCTURE,
  VITAL_DISTANCE,
  DIAMETER,
  LENGTH,
  BONE_EACH_SIDE,
  CLEARANCE,
  BETWEEN_IMPLANTS,
  LENGTH_MARGIN,
  TIMING,
  LOADING,
  GRAFTING,
  RESTORATION,
  PROVISIONAL,
] as const;

export const IMPLANT_ITEM: L10n = both('Site', 'موضع');
export const IMPLANT_TITLE: L10n = both('Implant sites', 'مواضع الزرعات');

/** The heading of a site: its number and, when chosen, its tooth. */
export const implantHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  return both(`Site ${index + 1}${t ? ` — tooth ${t}` : ''}`, `الموضع ${index + 1}${t ? ` — السن ${t}` : ''}`);
};

/* ---------------------------------------------------------------- the review document */

const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'implantSite', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

const RS = N.restorativeSpace;

export const IMPLANT_NORM_ROWS: NormRow[] = [
  ...describeSections('implantSite', [{ fields: IMPLANT_SITE_FIELDS }]).filter((r) => r.key !== 'tooth'),
  row(
    'vitalReview',
    'Distance to a vital structure (needs the structure chosen)',
    'mm',
    '',
    [
      rule(`nerve canal or mental foramen, < ${N.nerveMinDistance}`, 'Flag: keep a 2 mm safety zone', 'flag', ['Problem · Bone & soft tissue: IAN canal proximity']),
      rule(`sinus or nasal floor, < ${N.floorMinDistance}`, 'Flag: the apex reaches the floor', 'flag', ['Problem · Bone & soft tissue: Sinus proximity (sinus only)', 'Plan · Bone augmentation: Sinus lift (sinus only)']),
    ],
    'Misch 2008; ITI Treatment Guide vol. 1 (Buser, Belser & Wismeijer 2007)',
    ['Please confirm the 2 mm nerve safety zone. The sinus-floor limit is a convention of this app (no published limit): please confirm or change it.'],
  ),
  row(
    'restSpaceReview',
    'Restorative space needed by restoration type',
    'mm',
    '',
    [
      rule(`cement-retained crown, < ${RS.cement}`, 'Flag: less than the usual minimum', 'flag', ['Problem · Findings: Reduced inter-arch space']),
      rule(`screw-retained crown, < ${RS.screw}`, 'Flag', 'flag', ['Problem · Findings: Reduced inter-arch space']),
      rule(`fixed bridge, < ${RS.bridge}`, 'Flag', 'flag', ['Problem · Findings: Reduced inter-arch space']),
      rule(`overdenture, < ${RS.overdenture}`, 'Flag', 'flag', ['Problem · Findings: Reduced inter-arch space']),
      rule(`full-arch fixed, < ${RS.fullArch}`, 'Flag', 'flag', ['Problem · Findings: Reduced inter-arch space']),
    ],
    MISCH_2008,
    ['These are generic textbook minimums; each implant maker publishes its own. Please confirm the five values.'],
  ),
];

export const IMPLANT_CONFIRM: { widget: 'implantSite'; item: string; question: string }[] = [
  { widget: 'implantSite', item: 'Nerve safety zone', question: '2 mm from the apex to the nerve canal or mental foramen. Agree?' },
  { widget: 'implantSite', item: 'Sinus / nasal floor', question: 'The apex counts as “at the floor” under 1 mm. This is a convention of the app, not a published limit. Keep or change?' },
  { widget: 'implantSite', item: 'Bone left each side', question: 'Flag under 1 mm, call “thin” under 2 mm (width minus diameter, divided by 2). Agree?' },
  { widget: 'implantSite', item: 'Space to adjacent tooth / between implants', question: '1.5 mm to a tooth and 3 mm between implants. Agree?' },
  { widget: 'implantSite', item: 'Bone width and height limits', question: 'Width: 6 mm and 2.5 mm (Misch & Judy). Height: 12 mm and 8 mm. Agree?' },
  { widget: 'implantSite', item: 'Keratinized tissue', question: 'Under 2 mm is marked low. Agree?' },
  { widget: 'implantSite', item: 'Implant diameter groups', question: 'Narrow under 3.5 mm, wide from 5 mm. Agree?' },
  { widget: 'implantSite', item: 'Restorative space minimums', question: 'Cement-retained crown 8 mm, screw-retained 6 mm, fixed bridge 8 mm, overdenture 12 mm, full-arch fixed 15 mm. Agree?' },
];

export const IMPLANT_NORM_NOTES: Record<string, string> = {
  'implantSite.boneWidth': 'Misch & Judy divisions are the commonly taught ones; please confirm 6 mm and 2.5 mm.',
  'implantSite.boneHeight': 'The 12 mm and 8 mm limits are commonly quoted rules of thumb (not a single published standard). Please confirm.',
  'implantSite.boneEachSide': 'Under 1 mm is flagged; under 2 mm is called "thin" (Buser et al. 2004 recommend a facial wall of at least 2 mm in the esthetic zone). Please confirm both.',
  'implantSite.clearance': 'The 1.5 mm limit from the adjacent tooth is the commonly taught one. Please confirm.',
  'implantSite.betweenImplants': 'Tarnow et al. found the papilla fills best at 3 mm or more between implants. Please confirm.',
  'implantSite.keratinized': 'There is no consensus on a minimum; 2 mm is the figure most often cited. Please confirm.',
  'implantSite.diameter': 'Narrow / standard / wide limits differ between authors (for example narrow under 3.75 mm). Please confirm 3.5 mm and 5 mm.',
};

/** A list of planned sites, one group each (its fields are declared above). */
export const IMPLANT_SCHEMA: WidgetSchema = {
  id: 'implantSite',
  version: 1,
  title: both('Implant site', 'موضع الزرعة'),
  slideTitle: both('Implant site plan', 'خطة مواضع الزرعات'),
  standard: both('Misch bone divisions and density, ITI timing and loading consensus, and the safety margins named in each entry', 'تصنيف Misch لحجم العظم وكثافته، وإجماع ITI للتوقيت والتحميل، وهوامش الأمان المذكورة في كل بند'),
  sections: [
    {
      id: 'sites',
      title: IMPLANT_TITLE,
      fields: [
        { kind: 'repeat', key: 'sites', label: IMPLANT_TITLE, itemLabel: IMPLANT_ITEM, max: 16, heading: implantHeading, review: (g) => implantReview(g), fields: IMPLANT_SITE_FIELDS },
      ],
    },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: IMPLANT_SCHEMA,
  pages: implantPages,
  norms: { title: 'Implant site record (`implantSite`)', order: 90, rows: IMPLANT_NORM_ROWS, confirm: IMPLANT_CONFIRM, notes: IMPLANT_NORM_NOTES },
});
