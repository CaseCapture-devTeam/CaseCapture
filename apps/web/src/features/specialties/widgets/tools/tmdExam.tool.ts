/**
 * Jaw joint exam (`tmdExam`): openings, movements, joint sounds, palpation and "consistent with" impressions (DC/TMD examination).
 * The wording is never stronger than "consistent with".
 */
import { both, type Band, type GroupNote, type InputRefs, type Inputs, type L10n, type NumberField, type ProposalField, type SelectField, type SelectOption, type Sug, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { sectionPages } from '../sectionPages';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
/** A TMD diagnosis chip for the plan's "Diagnosis" row. Only the TMD specialty: in the sleep specialty that row holds the sleep apnoea diagnosis. */
const tmdPlan = (text: string): Sug => ({ ...plan('Diagnosis', text), specialties: ['tmd'] });
const row = (widget: NormRow['widget'], key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget, key, measure, unit, normal, rules, source, notes });

/* ============================================================ jaw joint (TMD) exam */

export const TMD = {
  /** Unassisted maximum opening (mm): under `limited` is limited, under `borderline` is borderline. */
  opening: { limited: 35, borderline: 40 },
  /** Assisted opening (mm): under this is the limited-opening criterion of the DC/TMD. */
  assistedLimited: 40,
  /** Lateral and protrusive movements (mm): under these is reduced. Both are the DC/TMD cut-off of 7 mm (Schiffman 2014, Table 2: contralateral and protrusive movements under or at least 7 mm). */
  lateralMin: 7,
  protrusiveMin: 7,
  /** Numeric rating scale for pain. */
  pain: { mildTo: 4, moderateTo: 6 },
} as const;
const T = TMD;
const DCTMD = 'DC/TMD, Schiffman et al. 2014 (J Oral Facial Pain Headache 28:6–27)';

const openingField = (key: string, abbr: string, label: string, ar: string, bands?: Band[]): NumberField => ({ kind: 'number', key, abbr, label: both(label, ar), unit: 'mm', min: 0, max: 80, step: 1, decimals: 0, source: DCTMD, bands });
const PAIN_FREE: NumberField = openingField('painFree', 'Pain-free', 'Pain-free opening', 'الفتح دون ألم');
const MAX_OPEN: NumberField = openingField('maxOpening', 'Max opening', 'Maximum unassisted opening', 'أقصى فتح دون مساعدة', [
  { when: { lt: T.opening.limited }, label: both('Limited opening', 'فتح محدود'), tone: 'flag', suggest: [problem('Examination', 'Limited opening')] },
  { when: { gte: T.opening.limited, lt: T.opening.borderline }, label: both('Borderline: under the 40 mm commonly used', 'حدّي: أقل من 40 مم المستخدمة عادةً'), tone: 'low' },
  { when: { gte: T.opening.borderline }, label: both('Normal opening', 'فتح طبيعي'), tone: 'normal' },
]);
MAX_OPEN.docRules = ['Measured between the incisal edges plus the vertical overlap. The DC/TMD limited-opening criterion uses ASSISTED opening under 40 mm; for unassisted opening 35–40 mm are the commonly used cut-offs.'];
const ASSISTED: NumberField = openingField('assisted', 'Assisted', 'Maximum assisted opening', 'أقصى فتح بمساعدة', [
  { when: { lt: T.assistedLimited }, label: both('Under 40 mm: limited-opening criterion of the DC/TMD', 'أقل من 40 مم: معيار الفتح المحدود في DC/TMD'), tone: 'flag', suggest: [problem('Examination', 'Limited opening')] },
  { when: { gte: T.assistedLimited }, label: both('40 mm or more', '40 مم فأكثر'), tone: 'normal' },
]);
const excursion = (key: string, abbr: string, label: string, ar: string, min: number): NumberField => ({
  kind: 'number',
  key,
  abbr,
  label: both(label, ar),
  unit: 'mm',
  min: 0,
  max: 25,
  step: 1,
  decimals: 0,
  source: `${DCTMD}, Table 2 (the 7 mm contralateral / protrusive line of the disc displacement criteria; not Okeson, whose textbook value was not checked)`,
  docRules: [`The line is the DC/TMD one: a contralateral or protrusive movement under 7 mm is part of the criteria for disc displacement without reduction, and 7 mm or more is the other side of that line (Schiffman 2014, Table 2). It is a criterion line, not a population norm: textbooks quote other averages (about 8 mm lateral is often cited; I did not verify that figure, so it is not used).`],
  bands: [
    { when: { lt: min }, label: both(`Reduced (under ${min} mm)`, `منخفضة (أقل من ${min} مم)`), tone: 'low' },
    { when: { gte: min }, label: both(`${min} mm or more`, `${min} مم فأكثر`), tone: 'normal' },
  ],
});
const LATERAL_R = excursion('lateralR', 'Lateral R', 'Lateral movement to the right', 'الحركة الجانبية لليمين', T.lateralMin);
const LATERAL_L = excursion('lateralL', 'Lateral L', 'Lateral movement to the left', 'الحركة الجانبية لليسار', T.lateralMin);
const PROTRUSIVE = excursion('protrusive', 'Protrusive', 'Protrusive movement', 'الحركة الأمامية', T.protrusiveMin);
const PATTERN: SelectField = {
  kind: 'select',
  key: 'pattern',
  abbr: 'Pattern',
  label: both('Opening pattern', 'نمط الفتح'),
  source: DCTMD,
  docRules: ['Deviation = the jaw moves aside and comes back to the midline; deflection = it moves aside and stays.'],
  options: [
    { value: 'straight', label: both('Straight', 'مستقيم'), tone: 'normal' },
    { value: 'devR', label: both('Deviation to the right', 'انحراف لليمين'), tone: 'flag', suggest: [problem('Examination', 'Deviation on opening')] },
    { value: 'devL', label: both('Deviation to the left', 'انحراف لليسار'), tone: 'flag', suggest: [problem('Examination', 'Deviation on opening')] },
    { value: 'defR', label: both('Deflection to the right', 'انحياز لليمين'), tone: 'flag', suggest: [problem('Examination', 'Deflection on opening')] },
    { value: 'defL', label: both('Deflection to the left', 'انحياز لليسار'), tone: 'flag', suggest: [problem('Examination', 'Deflection on opening')] },
  ],
};
const sound = (key: string, label: string, ar: string): SelectField => ({
  kind: 'select',
  key,
  abbr: key,
  label: both(label, ar),
  source: DCTMD,
  options: [
    { value: 'none', label: both('None', 'لا يوجد'), tone: 'normal' },
    { value: 'click', label: both('Click', 'طقطقة'), tone: 'flag', suggest: [problem('Symptoms', 'Clicking')] },
    { value: 'crepitus', label: both('Crepitus', 'خشخشة'), tone: 'flag', suggest: [problem('Symptoms', 'Crepitus')] },
    { value: 'both', label: both('Click and crepitus', 'طقطقة وخشخشة'), tone: 'flag', suggest: [problem('Symptoms', 'Clicking'), problem('Symptoms', 'Crepitus')] },
  ],
});
const SOUND_R = sound('soundR', 'Joint sounds, right', 'أصوات المفصل، اليمين');
const SOUND_L = sound('soundL', 'Joint sounds, left', 'أصوات المفصل، اليسار');
const sites = (kind: 'muscle' | 'joint'): SelectField['options'] =>
  kind === 'muscle'
    ? [
        { value: 'masseterR', label: both('Masseter right', 'الماضغة اليمنى'), tone: 'flag', suggest: [problem('Examination', 'Masseter tenderness')] },
        { value: 'masseterL', label: both('Masseter left', 'الماضغة اليسرى'), tone: 'flag', suggest: [problem('Examination', 'Masseter tenderness')] },
        { value: 'temporalisR', label: both('Temporalis right', 'الصدغية اليمنى'), tone: 'flag', suggest: [problem('Examination', 'Temporalis tenderness')] },
        { value: 'temporalisL', label: both('Temporalis left', 'الصدغية اليسرى'), tone: 'flag', suggest: [problem('Examination', 'Temporalis tenderness')] },
      ]
    : [
        { value: 'tmjR', label: both('Joint right (lateral pole)', 'المفصل الأيمن (القطب الجانبي)'), tone: 'flag', suggest: [problem('Examination', 'Joint tenderness')] },
        { value: 'tmjL', label: both('Joint left (lateral pole)', 'المفصل الأيسر (القطب الجانبي)'), tone: 'flag', suggest: [problem('Examination', 'Joint tenderness')] },
      ];
const MUSCLE_PAIN: SelectField = { kind: 'select', key: 'musclePain', abbr: 'Muscle pain', label: both('Pain on palpation: muscles', 'ألم عند الجس: العضلات'), multi: true, source: DCTMD, options: sites('muscle') };
const MUSCLE_FAMILIAR: SelectField = {
  kind: 'select',
  key: 'muscleFamiliar',
  abbr: 'Familiar (muscle)',
  label: both('Familiar pain on palpation: muscles', 'ألم مألوف للمريض عند الجس: العضلات'),
  multi: true,
  source: DCTMD,
  docRules: ['Familiar pain = the patient recognises it as the pain they come for. It is the examination part of the DC/TMD myalgia criteria.'],
  options: sites('muscle').map((o) => ({ ...o, suggest: [] })),
};
const JOINT_PAIN: SelectField = { kind: 'select', key: 'jointPain', abbr: 'Joint pain', label: both('Pain on palpation: joints', 'ألم عند الجس: المفاصل'), multi: true, source: DCTMD, options: sites('joint') };
const JOINT_FAMILIAR: SelectField = {
  kind: 'select',
  key: 'jointFamiliar',
  abbr: 'Familiar (joint)',
  label: both('Familiar pain on palpation: joints', 'ألم مألوف للمريض عند الجس: المفاصل'),
  multi: true,
  source: DCTMD,
  options: sites('joint').map((o) => ({ ...o, suggest: [] })),
};
const PAIN_SCORE: NumberField = {
  kind: 'number',
  key: 'pain',
  abbr: 'Pain 0–10',
  label: both('Pain now (0–10)', 'الألم الآن (0–10)'),
  min: 0,
  max: 10,
  step: 1,
  decimals: 0,
  source: 'Serlin et al. 1995 (Pain 61:277–284); Boonstra et al. 2014 use 1–3 / 4–7 / 8–10 for chronic musculoskeletal pain',
  bands: [
    { when: { lte: 0 }, label: both('No pain', 'لا ألم'), tone: 'normal' },
    { when: { gte: 1, lte: T.pain.mildTo }, label: both('Mild (1–4)', 'خفيف (1–4)') },
    { when: { gte: T.pain.mildTo + 1, lte: T.pain.moderateTo }, label: both('Moderate (5–6)', 'متوسط (5–6)'), tone: 'high' },
    { when: { gt: T.pain.moderateTo }, label: both('Severe (7–10)', 'شديد (7–10)'), tone: 'flag' },
  ],
};
const HEADACHE: SelectField = {
  kind: 'select',
  key: 'headache',
  abbr: 'Headache',
  label: both('Headache', 'الصداع'),
  source: DCTMD,
  options: [
    { value: 'none', label: both('None', 'لا يوجد'), tone: 'normal' },
    { value: 'temporal', label: both('Temple area', 'منطقة الصدغ'), tone: 'flag', suggest: [problem('Symptoms', 'Headache')] },
    { value: 'other', label: both('Other area', 'منطقة أخرى'), tone: 'flag', suggest: [problem('Symptoms', 'Headache')] },
  ],
};
const PARAFUNCTION: SelectField = {
  kind: 'select',
  key: 'parafunction',
  abbr: 'Parafunction',
  label: both('Parafunction', 'العادات الوظيفية الشاذة'),
  multi: true,
  source: 'Standard record item',
  options: [
    { value: 'bruxism', label: both('Sleep bruxism', 'صرير الأسنان أثناء النوم'), tone: 'flag', suggest: [problem('Contributing factors', 'Bruxism')] },
    { value: 'clenching', label: both('Awake clenching', 'الضغط على الأسنان أثناء اليقظة'), tone: 'flag', suggest: [problem('Contributing factors', 'Clenching')] },
    { value: 'nails', label: both('Nail biting', 'قضم الأظافر') },
    { value: 'gum', label: both('Chewing gum', 'مضغ العلكة') },
  ],
};

/* ============================================================ DC/TMD history, extra examination items and the proposed diagnoses */

const yesNo = (key: string, abbr: string, label: string, ar: string, docRules?: string[]): SelectField => ({
  kind: 'select',
  key,
  abbr,
  label: both(label, ar),
  source: DCTMD,
  ...(docRules ? { docRules } : {}),
  options: [
    { value: 'yes', label: both('Yes', 'نعم') },
    { value: 'no', label: both('No', 'لا') },
  ],
});
const PAIN_LOCATION: SelectField = {
  kind: 'select',
  key: 'painLocation',
  abbr: 'Pain where',
  label: both('Pain in the last 30 days: where', 'الألم في آخر 30 يومًا: أين'),
  multi: true,
  source: DCTMD,
  docRules: ['History part of the pain diagnoses: pain in the jaw, temple, ear or in front of the ear, in the last 30 days (the time frame the DC/TMD validity figures were measured in).'],
  options: [
    { value: 'jaw', label: both('Jaw', 'الفك') },
    { value: 'temple', label: both('Temple', 'الصدغ') },
    { value: 'ear', label: both('Ear', 'الأذن') },
    { value: 'preauricular', label: both('In front of the ear', 'أمام الأذن') },
  ],
};
const PAIN_MODIFIED = yesNo('painModified', 'Pain modified', 'Pain changes with jaw movement, function or habits', 'يتغير الألم مع حركة الفك أو وظيفته أو العادات', ['Required by the DC/TMD for every pain diagnosis (myalgia, arthralgia): pain made better or worse by jaw movement, function or parafunction.']);
const HEADACHE_MODIFIED = yesNo('headacheModified', 'Headache modified', 'Temple headache changes with jaw movement, function or habits', 'يتغير صداع الصدغ مع حركة الفك أو وظيفته أو العادات', ['Used with “Headache: temple area” (existing item). Both are needed for the DC/TMD history of headache attributed to TMD.']);
const NOISE_HISTORY = yesNo('noiseHistory', 'Joint noise', 'Joint noise in the last 30 days, or noticed during the exam', 'أصوات في المفصل في آخر 30 يومًا أو لاحظها المريض أثناء الفحص');
const LOCK_CLOSED: SelectField = {
  kind: 'select',
  key: 'lockClosed',
  abbr: 'Closed lock',
  label: both('Jaw locking with limited opening', 'انقفال الفك مع محدودية الفتح'),
  source: DCTMD,
  docRules: [
    'Intermittent: in the last 30 days the jaw locked with limited opening, even for a moment, and then unlocked (history of disc displacement with reduction with intermittent locking).',
    'Persistent: the jaw locked so the mouth would not open fully and the limit interfered with eating (now or in the past). With a maximum assisted opening of under 40 mm this is the DC/TMD picture of disc displacement without reduction with limited opening; at 40 mm or more, without limited opening.',
    'A history of persistent locking in the closed position with interference in chewing rules out disc displacement with reduction.',
  ],
  options: [
    { value: 'none', label: both('None', 'لا يوجد'), tone: 'normal' },
    { value: 'intermittent', label: both('Locks briefly, then unlocks (last 30 days)', 'ينقفل لحظة ثم ينفك (آخر 30 يومًا)'), tone: 'flag', suggest: [problem('Symptoms', 'Locking')] },
    { value: 'persistent', label: both('Locked: could not open fully and it interfered with eating', 'انقفل: لم يستطع الفتح الكامل وأعاق الأكل'), tone: 'flag', suggest: [problem('Symptoms', 'Locking')] },
  ],
};
const LOCK_SIDE: SelectField = {
  kind: 'select',
  key: 'lockSide',
  abbr: 'Lock side',
  label: both('Side of the closed lock', 'جانب الانقفال'),
  source: 'Used by this app to place a locking diagnosis on a side; the DC/TMD history is not sided',
  help: both('Needed so a locking diagnosis can be proposed for the right or the left joint.', 'مطلوب كي يُقترح تشخيص الانقفال للمفصل الأيمن أو الأيسر.'),
  options: [
    { value: 'right', label: both('Right', 'اليمين') },
    { value: 'left', label: both('Left', 'اليسار') },
    { value: 'both', label: both('Both', 'الجانبان') },
  ],
};
const LOCK_OPEN = yesNo('lockOpen', 'Open lock', 'Locked or caught wide open and could not close without a manoeuvre (last 30 days)', 'انقفل أو علق مفتوحًا بالكامل ولم يستطع الإغلاق دون مناورة (آخر 30 يومًا)', ['The DC/TMD diagnoses subluxation from the history alone (both parts must be true).']);

const plainSites = (kind: 'muscle' | 'joint'): SelectOption[] => sites(kind).map((o) => ({ value: o.value, label: o.label }));
const MUSCLE_SPREAD: SelectField = {
  kind: 'select',
  key: 'muscleSpread',
  abbr: 'Spreads',
  label: both('Pain spreads beyond the palpated spot but stays inside the same muscle', 'ينتشر الألم خارج موضع الجس لكن داخل العضلة نفسها'),
  multi: true,
  source: DCTMD,
  docRules: ['Found with 5 seconds of palpation (1 kg). Together with familiar pain this is “myofascial pain”; if nothing spreads it is “local myalgia”.'],
  options: plainSites('muscle'),
};
const MUSCLE_REFERRAL: SelectField = {
  kind: 'select',
  key: 'muscleReferral',
  abbr: 'Referred',
  label: both('Pain felt outside the muscle (referred)', 'ألم يُحَسّ خارج العضلة (محوَّل)'),
  multi: true,
  source: DCTMD,
  docRules: ['Pain at a site beyond the boundary of the palpated muscle: “myofascial pain with referral”. Spreading pain may also be present.'],
  options: plainSites('muscle'),
};
const FAMILIAR_MOVE: SelectField = {
  kind: 'select',
  key: 'familiarOnMove',
  abbr: 'Familiar (movement)',
  label: both('Familiar pain on jaw movement: where the patient points', 'ألم مألوف عند حركة الفك: حيث يشير المريض'),
  multi: true,
  source: DCTMD,
  docRules: ['Muscles: maximum unassisted or assisted opening. Joints: opening, lateral or protrusive movement. The patient confirms that the pain is in this structure and that it is the pain they come for.'],
  options: [...plainSites('muscle'), ...plainSites('joint')],
};
const HEADACHE_FAMILIAR: SelectField = {
  kind: 'select',
  key: 'headacheFamiliar',
  abbr: 'Familiar headache',
  label: both('Familiar temple headache on palpation or jaw movement', 'صداع صدغي مألوف عند الجس أو حركة الفك'),
  multi: true,
  source: DCTMD,
  options: plainSites('muscle').filter((o) => o.value.startsWith('temporalis')),
};
const SUPPLEMENTAL: SelectField = {
  kind: 'select',
  key: 'suppPain',
  abbr: 'Extra sites',
  label: both('Pain on palpation: extra sites', 'ألم عند الجس: مواضع إضافية'),
  multi: true,
  source: DCTMD,
  docRules: ['Supplemental sites. The DC/TMD does not require them for any diagnosis (poor reliability, tender in many people without TMD); they are recorded when the case calls for it and never feed a proposed diagnosis.'],
  options: [
    { value: 'posteriorMandR', label: both('Posterior mandibular region, right', 'المنطقة الفكية الخلفية، اليمين') },
    { value: 'posteriorMandL', label: both('Posterior mandibular region, left', 'المنطقة الفكية الخلفية، اليسار') },
    { value: 'submandibularR', label: both('Submandibular region, right', 'المنطقة تحت الفك، اليمين') },
    { value: 'submandibularL', label: both('Submandibular region, left', 'المنطقة تحت الفك، اليسار') },
    { value: 'lateralPterygoidR', label: both('Lateral pterygoid area, right', 'منطقة الجناحية الوحشية، اليمين') },
    { value: 'lateralPterygoidL', label: both('Lateral pterygoid area, left', 'منطقة الجناحية الوحشية، اليسار') },
    { value: 'temporalisTendonR', label: both('Temporalis tendon, right', 'وتر الصدغية، اليمين') },
    { value: 'temporalisTendonL', label: both('Temporalis tendon, left', 'وتر الصدغية، اليسار') },
  ],
};
const clickMoves = (s: 'R' | 'L'): SelectField => ({
  kind: 'select',
  key: `clickMoves${s}`,
  abbr: `Click ${s}`,
  label: both(`Click felt on palpation during, ${s === 'R' ? 'right' : 'left'} joint`, `طقطقة محسوسة بالجس أثناء، المفصل ${s === 'R' ? 'الأيمن' : 'الأيسر'}`),
  multi: true,
  source: DCTMD,
  docRules: ['Disc displacement with reduction (examination): a click on both opening and closing, OR a click on opening or closing together with a click on lateral or protrusive movement, felt on palpation in at least one of three repetitions.'],
  options: [
    { value: 'open', label: both('Opening', 'الفتح') },
    { value: 'close', label: both('Closing', 'الإغلاق') },
    { value: 'lateral', label: both('Lateral movement', 'الحركة الجانبية') },
    { value: 'protrusive', label: both('Protrusion', 'الحركة الأمامية') },
  ],
});

/** The DC/TMD click pattern: opening AND closing, or opening-or-closing AND lateral-or-protrusive. */
export const clickPattern = (moves: readonly string[]): boolean => {
  const has = (m: string) => moves.includes(m);
  return (has('open') && has('close')) || ((has('open') || has('close')) && (has('lateral') || has('protrusive')));
};

type Side = 'R' | 'L';
type Dx = { value: string; reason: L10n } | undefined;
const list = (x: Inputs, k: string): string[] => (Array.isArray(x[k]) ? (x[k] as string[]) : []);
const str = (x: Inputs, k: string): string | undefined => (typeof x[k] === 'string' ? (x[k] as string) : undefined);
const sideWord = (s: Side) => (s === 'R' ? { en: 'right', ar: 'الأيمن' } : { en: 'left', ar: 'الأيسر' });
const muscles = (s: Side) => [`masseter${s}`, `temporalis${s}`];

/** The history part of every pain diagnosis: pain in the jaw, temple or ear region that changes with jaw use. */
export const painHistory = (x: Inputs): boolean => list(x, 'painLocation').length > 0 && str(x, 'painModified') === 'yes';

export function proposeMuscle(x: Inputs, s: Side): Dx {
  if (!painHistory(x)) return undefined;
  const palp = muscles(s).filter((m) => list(x, 'muscleFamiliar').includes(m));
  const move = muscles(s).filter((m) => list(x, 'familiarOnMove').includes(m));
  const w = sideWord(s);
  if (palp.length) {
    if (palp.some((m) => list(x, 'muscleReferral').includes(m))) {
      return { value: 'myofascialReferral', reason: both(`${w.en} masseter or temporalis: familiar pain on palpation that is felt outside the muscle, and pain that changes with jaw use`, `الماضغة أو الصدغية ${w.ar}: ألم مألوف عند الجس يُحَسّ خارج العضلة، وألم يتغير مع استعمال الفك`) };
    }
    if (palp.some((m) => list(x, 'muscleSpread').includes(m))) {
      return { value: 'myofascialPain', reason: both(`${w.en} masseter or temporalis: familiar pain on palpation that spreads inside the muscle, and pain that changes with jaw use`, `الماضغة أو الصدغية ${w.ar}: ألم مألوف عند الجس ينتشر داخل العضلة، وألم يتغير مع استعمال الفك`) };
    }
    return { value: 'localMyalgia', reason: both(`${w.en} masseter or temporalis: familiar pain on palpation, no spreading or referral recorded (confirm that the 5-second palpation was done), and pain that changes with jaw use`, `الماضغة أو الصدغية ${w.ar}: ألم مألوف عند الجس دون انتشار أو تحويل مسجل (تأكد من إجراء الجس 5 ثوانٍ)، وألم يتغير مع استعمال الفك`) };
  }
  if (move.length) return { value: 'myalgia', reason: both(`${w.en} masseter or temporalis: familiar pain on opening, and pain that changes with jaw use (the type needs palpation)`, `الماضغة أو الصدغية ${w.ar}: ألم مألوف عند الفتح، وألم يتغير مع استعمال الفك (تحديد النوع يحتاج إلى الجس)`) };
  return undefined;
}

export function proposeArthralgia(x: Inputs, s: Side): Dx {
  if (!painHistory(x)) return undefined;
  const joint = `tmj${s}`;
  if (!list(x, 'jointFamiliar').includes(joint) && !list(x, 'familiarOnMove').includes(joint)) return undefined;
  const w = sideWord(s);
  return { value: 'arthralgia', reason: both(`${w.en} joint: familiar pain at the lateral pole on palpation or on jaw movement, and pain that changes with jaw use`, `المفصل ${w.ar}: ألم مألوف في القطب الجانبي عند الجس أو حركة الفك، وألم يتغير مع استعمال الفك`) };
}

export function proposeDisc(x: Inputs, s: Side): Dx {
  const w = sideWord(s);
  const lock = str(x, 'lockClosed');
  if (lock === 'persistent') {
    const lockSide = str(x, 'lockSide');
    const mine = lockSide === 'both' || lockSide === (s === 'R' ? 'right' : 'left');
    const assisted = typeof x.assisted === 'number' ? x.assisted : undefined;
    if (!mine || assisted === undefined) return undefined;
    return assisted < T.assistedLimited
      ? { value: 'ddwoLimited', reason: both(`${w.en} joint: history of a persistent lock that interfered with eating, and assisted opening of ${assisted} mm (under ${T.assistedLimited} mm)`, `المفصل ${w.ar}: قصة انقفال مستمر أعاق الأكل، وفتح بمساعدة ${assisted} مم (أقل من ${T.assistedLimited} مم)`) }
      : { value: 'ddwoNoLimit', reason: both(`${w.en} joint: history of a persistent lock that interfered with eating, and assisted opening of ${assisted} mm (${T.assistedLimited} mm or more)`, `المفصل ${w.ar}: قصة انقفال مستمر أعاق الأكل، وفتح بمساعدة ${assisted} مم (${T.assistedLimited} مم أو أكثر)`) };
  }
  if (str(x, 'noiseHistory') !== 'yes' || !clickPattern(list(x, `clickMoves${s}`))) return undefined;
  return lock === 'intermittent'
    ? { value: 'ddrIl', reason: both(`${w.en} joint: joint noise in the history, the DC/TMD click pattern on examination, and a history of brief locking that unlocks`, `المفصل ${w.ar}: أصوات في القصة، ونمط الطقطقة وفق DC/TMD عند الفحص، وقصة انقفال لحظي ينفك`) }
    : { value: 'ddr', reason: both(`${w.en} joint: joint noise in the history, the DC/TMD click pattern on examination, and no history of persistent locking`, `المفصل ${w.ar}: أصوات في القصة، ونمط الطقطقة وفق DC/TMD عند الفحص، ولا قصة انقفال مستمر`) };
}

export function proposeDjd(x: Inputs, s: Side): Dx {
  const sound = str(x, `sound${s}`);
  if (str(x, 'noiseHistory') !== 'yes' || (sound !== 'crepitus' && sound !== 'both')) return undefined;
  const w = sideWord(s);
  return { value: 'djd', reason: both(`${w.en} joint: joint noise in the history and crepitus on examination. Without imaging this is a screening result only (sensitivity 0.55, specificity 0.61); CT is the reference`, `المفصل ${w.ar}: أصوات في القصة وخشخشة عند الفحص. دون تصوير هذه نتيجة فرز فقط (حساسية 0.55، نوعية 0.61)؛ والمرجع هو الأشعة المقطعية`) };
}

export function proposeSubluxation(x: Inputs): Dx {
  if (str(x, 'lockOpen') !== 'yes') return undefined;
  return { value: 'subluxation', reason: both('History of the jaw locking or catching wide open and not closing without a manoeuvre by the patient (history alone: sensitivity 0.98, specificity 1.00)', 'قصة انقفال الفك أو تعلقه مفتوحًا بالكامل وعدم إغلاقه دون مناورة من المريض (بالقصة وحدها: حساسية 0.98، نوعية 1.00)') };
}

export function proposeHeadache(x: Inputs): Dx {
  if (str(x, 'headache') !== 'temporal' || str(x, 'headacheModified') !== 'yes' || list(x, 'headacheFamiliar').length === 0) return undefined;
  const painTmd = (['R', 'L'] as const).some((s) => proposeMuscle(x, s) || proposeArthralgia(x, s));
  if (!painTmd) return undefined;
  return { value: 'headache', reason: both('Temple headache that changes with jaw use, familiar headache on palpation or movement, and a pain-related TMD (myalgia or arthralgia) is proposed. The headache must not be better explained by another headache diagnosis', 'صداع صدغي يتغير مع استعمال الفك، وصداع مألوف عند الجس أو الحركة، ويُقترح اضطراب مفصلي فكي مؤلم (ألم عضلي أو مفصلي). ويجب ألا يُفسَّر الصداع بتشخيص صداع آخر') };
}

const DX_NOTE = 'PROPOSED by the app from the DC/TMD criteria; the dentist confirms, changes or leaves it. The app never stores a diagnosis the dentist did not choose.';
const ref = (key: string, type: 'choice' | 'multi' | 'number') => [key, { key, type, optional: true as const }] as const;
const DX_INPUTS: InputRefs = Object.fromEntries([
  ref('painLocation', 'multi'), ref('painModified', 'choice'), ref('headache', 'choice'), ref('headacheModified', 'choice'), ref('headacheFamiliar', 'multi'),
  ref('muscleFamiliar', 'multi'), ref('muscleSpread', 'multi'), ref('muscleReferral', 'multi'), ref('jointFamiliar', 'multi'), ref('familiarOnMove', 'multi'),
  ref('noiseHistory', 'choice'), ref('lockClosed', 'choice'), ref('lockSide', 'choice'), ref('lockOpen', 'choice'),
  ref('clickMovesR', 'multi'), ref('clickMovesL', 'multi'), ref('soundR', 'choice'), ref('soundL', 'choice'), ref('assisted', 'number'),
]);

const NONE = (en: string, ar: string): SelectOption => ({ value: 'none', label: both(en, ar), tone: 'normal' });
const dxOption = (value: string, en: string, ar: string, chip: string): SelectOption => ({ value, label: both(en, ar), suggest: [problem('Diagnosis (DC/TMD)', chip), tmdPlan(chip)] });
const MUSCLE_OPTIONS: SelectOption[] = [
  NONE('No muscle pain diagnosis', 'لا تشخيص ألم عضلي'),
  dxOption('myalgia', 'Myalgia', 'ألم عضلي', 'Myalgia'),
  dxOption('localMyalgia', 'Local myalgia', 'ألم عضلي موضعي', 'Local myalgia'),
  dxOption('myofascialPain', 'Myofascial pain', 'ألم عضلي ليفي', 'Myofascial pain'),
  dxOption('myofascialReferral', 'Myofascial pain with referral', 'ألم عضلي ليفي مع تحويل', 'Myofascial pain with referral'),
];
const ARTHRALGIA_OPTIONS: SelectOption[] = [NONE('No arthralgia', 'لا ألم مفصلي'), dxOption('arthralgia', 'Arthralgia', 'ألم مفصلي', 'Arthralgia')];
const DISC_OPTIONS: SelectOption[] = [
  NONE('No disc displacement diagnosis', 'لا تشخيص انزياح قرص'),
  dxOption('ddr', 'Disc displacement with reduction', 'انزياح القرص مع ارتداد', 'Disc displacement with reduction'),
  dxOption('ddrIl', 'Disc displacement with reduction, with intermittent locking', 'انزياح القرص مع ارتداد وانقفال متقطع', 'Disc displacement with reduction and intermittent locking'),
  dxOption('ddwoLimited', 'Disc displacement without reduction, with limited opening', 'انزياح القرص دون ارتداد مع محدودية الفتح', 'Disc displacement without reduction'),
  dxOption('ddwoNoLimit', 'Disc displacement without reduction, without limited opening', 'انزياح القرص دون ارتداد دون محدودية الفتح', 'Disc displacement without reduction'),
];
const DJD_OPTIONS: SelectOption[] = [NONE('No degenerative joint disease', 'لا مرض مفصلي تنكسي'), dxOption('djd', 'Degenerative joint disease', 'مرض المفصل التنكسي', 'Degenerative joint disease')];

const proposalField = (key: string, label: string, ar: string, options: SelectOption[], propose: ProposalField['propose'], docRules: string[]): ProposalField => ({
  kind: 'proposal',
  key,
  abbr: label,
  label: both(label, ar),
  source: DCTMD,
  docRules: [DX_NOTE, ...docRules],
  options,
  inputs: DX_INPUTS,
  propose,
});
const bySide = (prefix: string, label: string, ar: string, options: SelectOption[], fn: (x: Inputs, s: Side) => Dx, docRules: string[]): ProposalField[] =>
  (['R', 'L'] as const).map((s) => proposalField(`${prefix}${s}`, `${label}, ${sideWord(s).en}`, `${ar}، ${sideWord(s).ar}`, options, (x) => fn(x, s), docRules));

const DX_FIELDS: ProposalField[] = [
  ...bySide('dxMuscle', 'Muscle pain diagnosis (DC/TMD)', 'تشخيص الألم العضلي (DC/TMD)', MUSCLE_OPTIONS, proposeMuscle, [
    'Needs: pain in the jaw, temple or ear that changes with jaw use (history), and familiar pain in the masseter or temporalis of this side on palpation or opening (examination).',
    'The type follows the 5-second palpation: nothing beyond the spot = local myalgia; spreading inside the muscle = myofascial pain; felt outside the muscle = myofascial pain with referral; familiar pain on opening only = myalgia (type not specified).',
    'The DC/TMD also requires that the pain is not better explained by another pain diagnosis: that judgement is the dentist’s.',
  ]),
  ...bySide('dxArthralgia', 'Joint pain diagnosis (DC/TMD)', 'تشخيص ألم المفصل (DC/TMD)', ARTHRALGIA_OPTIONS, proposeArthralgia, [
    'Needs: pain in the jaw, temple or ear that changes with jaw use (history), and familiar pain in the joint of this side on palpation of the lateral pole or on opening, lateral or protrusive movement (examination).',
  ]),
  ...bySide('dxDisc', 'Disc displacement diagnosis (DC/TMD)', 'تشخيص انزياح القرص (DC/TMD)', DISC_OPTIONS, proposeDisc, [
    'Disc displacement with reduction: joint noise in the history and the click pattern on examination. The DC/TMD (Table 3) says a history of prior locking in the closed position coupled with interference in mastication precludes this diagnosis; the app then proposes “without reduction” instead (when the side and the assisted opening are recorded) and otherwise proposes nothing. Without imaging: sensitivity 0.34, specificity 0.92 (imaging is the reference).',
    'With intermittent locking: the same, plus brief locking that unlocks in the last 30 days. Without imaging: sensitivity 0.38, specificity 0.98.',
    `Without reduction: history of a persistent lock that interfered with eating, plus assisted opening under ${T.assistedLimited} mm (with limited opening; sensitivity 0.80, specificity 0.97) or ${T.assistedLimited} mm or more (without limited opening; sensitivity 0.54, specificity 0.79). The side comes from “Side of the closed lock”.`,
  ]),
  ...bySide('dxDjd', 'Degenerative joint disease (DC/TMD)', 'مرض المفصل التنكسي (DC/TMD)', DJD_OPTIONS, proposeDjd, [
    'Needs: joint noise in the history and crepitus on examination (the sound entered for that joint). Without imaging: sensitivity 0.55, specificity 0.61, so this is a screening result; the DC/TMD reference is CT (cysts, erosion, generalised sclerosis or osteophytes).',
  ]),
  proposalField('dxSubluxation', 'Subluxation (DC/TMD)', 'خلع جزئي (DC/TMD)', [NONE('No subluxation', 'لا خلع جزئي'), dxOption('subluxation', 'Subluxation', 'خلع جزئي', 'Subluxation')], (x) => proposeSubluxation(x), [
    'From the history alone: the jaw locked or caught wide open in the last 30 days, and it could not be closed without a manoeuvre by the patient. No examination finding is required.',
  ]),
  proposalField('dxHeadache', 'Headache attributed to TMD (DC/TMD)', 'صداع منسوب إلى TMD (DC/TMD)', [NONE('No headache attributed to TMD', 'لا صداع منسوب إلى TMD'), dxOption('headache', 'Headache attributed to TMD', 'صداع منسوب إلى TMD', 'Headache attributed to TMD')], (x) => proposeHeadache(x), [
    'Needs: headache of any type in the temple that changes with jaw use (history); familiar temple headache on palpation of the temporalis or on jaw movement (examination); and a pain-related TMD (myalgia or arthralgia) proposed or diagnosed. The headache must not be better explained by another headache diagnosis.',
  ]),
];

/** "Consistent with …" impressions from the examination part of the DC/TMD criteria. The history part is the dentist's to confirm. */
export function tmdReview(d: Record<string, unknown>): readonly GroupNote[] {
  const list = (k: string) => (Array.isArray(d[k]) ? (d[k] as string[]) : []);
  const notes: GroupNote[] = [];
  const label = both('Consistent with', 'يتوافق مع');
  if (list('muscleFamiliar').length) {
    notes.push({
      key: 'myalgia',
      tone: 'flag',
      label,
      text: both('Myalgia (DC/TMD): familiar pain on palpation of a masseter or temporalis. The history criterion, pain modified by jaw movement or function, must also be met', 'ألم عضلي (DC/TMD): ألم مألوف عند جس الماضغة أو الصدغية. ويجب أيضًا تحقق معيار القصة: ألم يتأثر بحركة الفك أو وظيفته'),
      suggest: [problem('Diagnosis (DC/TMD)', 'Myalgia'), tmdPlan('Myalgia')],
    });
  }
  if (list('jointFamiliar').length) {
    notes.push({
      key: 'arthralgia',
      tone: 'flag',
      label,
      text: both('Arthralgia (DC/TMD): familiar pain on palpation of the lateral pole. The history criterion, joint pain modified by movement or function, must also be met', 'ألم مفصلي (DC/TMD): ألم مألوف عند جس القطب الجانبي. ويجب أيضًا تحقق معيار القصة: ألم المفصل يتأثر بالحركة أو الوظيفة'),
      suggest: [problem('Diagnosis (DC/TMD)', 'Arthralgia'), tmdPlan('Arthralgia')],
    });
  }
  const assisted = typeof d.assisted === 'number' ? d.assisted : undefined;
  if (assisted !== undefined && assisted < T.assistedLimited) {
    notes.push({
      key: 'limited',
      tone: 'flag',
      label,
      text: both('The limited-opening criterion of disc displacement without reduction (DC/TMD); it also needs a history of the jaw locking', 'معيار الفتح المحدود في انزياح القرص دون ارتداد (DC/TMD)؛ ويحتاج أيضًا إلى قصة انقفال الفك'),
    });
  }
  return notes;
}

export const TMD_SCHEMA: WidgetSchema = {
  id: 'tmdExam',
  version: 1,
  title: both('Jaw joint exam', 'فحص المفصل الفكي'),
  slideTitle: both('Jaw joint and muscle examination', 'فحص المفصل الفكي والعضلات'),
  standard: both('DC/TMD examination (Schiffman et al. 2014)', 'فحص DC/TMD (Schiffman وزملاؤه 2014)'),
  review: tmdReview,
  // tmdReview applies the DC/TMD limited-opening criterion to the assisted opening
  fixedReads: ['assisted', 'maxOpening'],
  sections: [
    { id: 'movement', title: both('Movement', 'الحركة'), fields: [PAIN_FREE, MAX_OPEN, ASSISTED, LATERAL_R, LATERAL_L, PROTRUSIVE, PATTERN] },
    { id: 'sounds', title: both('Joint sounds', 'أصوات المفصل'), fields: [SOUND_R, SOUND_L, clickMoves('R'), clickMoves('L')] },
    { id: 'palpation', title: both('Palpation', 'الجس'), fields: [MUSCLE_PAIN, MUSCLE_FAMILIAR, MUSCLE_SPREAD, MUSCLE_REFERRAL, JOINT_PAIN, JOINT_FAMILIAR, FAMILIAR_MOVE, HEADACHE_FAMILIAR, SUPPLEMENTAL] },
    { id: 'history', title: both('Pain and habits', 'الألم والعادات'), fields: [PAIN_SCORE, HEADACHE, PARAFUNCTION] },
    { id: 'dchistory', title: both('DC/TMD history', 'قصة DC/TMD'), fields: [PAIN_LOCATION, PAIN_MODIFIED, HEADACHE_MODIFIED, NOISE_HISTORY, LOCK_CLOSED, LOCK_SIDE, LOCK_OPEN] },
    { id: 'dxRight', title: both('Proposed diagnosis, right (the dentist confirms)', 'التشخيص المقترح، اليمين (يؤكده الطبيب)'), fields: DX_FIELDS.filter((f) => f.key.endsWith('R')) },
    { id: 'dxLeft', title: both('Proposed diagnosis, left (the dentist confirms)', 'التشخيص المقترح، اليسار (يؤكده الطبيب)'), fields: DX_FIELDS.filter((f) => f.key.endsWith('L')) },
    { id: 'dxOther', title: both('Proposed diagnosis, other', 'التشخيص المقترح، أخرى'), fields: DX_FIELDS.filter((f) => !/[RL]$/.test(f.key)) },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: TMD_SCHEMA,
  pages: sectionPages,
  norms: {
    title: 'Jaw joint exam (`tmdExam`)',
    order: 170,
    rows: [
      ...describeSections('tmdExam', TMD_SCHEMA.sections),
      row('tmdExam', 'impressions', 'Impressions (“consistent with …”)', '', '', [
        rule('familiar pain on a masseter or temporalis', 'Consistent with myalgia (examination part of the DC/TMD criteria)', 'flag', ['Problem · Diagnosis (DC/TMD): Myalgia', 'Plan · Diagnosis: Myalgia']),
        rule('familiar pain on a joint’s lateral pole', 'Consistent with arthralgia', 'flag', ['Problem · Diagnosis (DC/TMD): Arthralgia', 'Plan · Diagnosis: Arthralgia']),
        rule(`assisted opening < ${TMD.assistedLimited} mm`, 'The limited-opening criterion of disc displacement without reduction', 'flag'),
      ], DCTMD, ['The wording is never stronger than “consistent with”; the history criteria of the DC/TMD are the dentist’s to confirm and are said so in the sentence.']),
      row('tmdExam', 'dxDecisionRules', 'Proposed diagnoses: the decision rules (the dentist confirms every one)', '', '', [
        rule('pain history (jaw, temple, ear or in front of the ear, in the last 30 days) AND pain that changes with jaw use; familiar pain in a masseter or temporalis of the side on palpation, no spreading or referral recorded', 'Proposes local myalgia', '', ['Problem · Diagnosis (DC/TMD): Local myalgia', 'Plan · Diagnosis: Local myalgia']),
        rule('the same, with pain spreading inside the palpated muscle', 'Proposes myofascial pain', '', ['Problem · Diagnosis (DC/TMD): Myofascial pain', 'Plan · Diagnosis: Myofascial pain']),
        rule('the same, with pain felt outside the palpated muscle', 'Proposes myofascial pain with referral', '', ['Problem · Diagnosis (DC/TMD): Myofascial pain with referral', 'Plan · Diagnosis: Myofascial pain with referral']),
        rule('pain history as above; familiar pain in a masseter or temporalis on opening only (not on palpation)', 'Proposes myalgia (type not specified)', '', ['Problem · Diagnosis (DC/TMD): Myalgia', 'Plan · Diagnosis: Myalgia']),
        rule('pain history as above; familiar pain in the joint of the side on lateral pole palpation or on jaw movement', 'Proposes arthralgia', '', ['Problem · Diagnosis (DC/TMD): Arthralgia', 'Plan · Diagnosis: Arthralgia']),
        rule('joint noise in the history; click on opening AND closing, OR on opening or closing plus lateral or protrusive movement; no history of persistent locking (the DC/TMD says such a lock “precludes” this diagnosis)', 'Proposes disc displacement with reduction', '', ['Problem · Diagnosis (DC/TMD): Disc displacement with reduction', 'Plan · Diagnosis: Disc displacement with reduction']),
        rule('the same, with a history of brief locking that unlocks', 'Proposes disc displacement with reduction with intermittent locking', '', ['Problem · Diagnosis (DC/TMD): Disc displacement with reduction and intermittent locking']),
        rule(`persistent lock that interfered with eating, on the stated side, assisted opening < ${TMD.assistedLimited} mm`, 'Proposes disc displacement without reduction with limited opening', '', ['Problem · Diagnosis (DC/TMD): Disc displacement without reduction']),
        rule(`the same, assisted opening ≥ ${TMD.assistedLimited} mm`, 'Proposes disc displacement without reduction without limited opening', '', ['Problem · Diagnosis (DC/TMD): Disc displacement without reduction']),
        rule('joint noise in the history and crepitus on examination', 'Proposes degenerative joint disease (screening only without imaging)', '', ['Problem · Diagnosis (DC/TMD): Degenerative joint disease']),
        rule('open lock in the last 30 days that needed a manoeuvre', 'Proposes subluxation', '', ['Problem · Diagnosis (DC/TMD): Subluxation']),
        rule('headache in the temple that changes with jaw use, familiar temple headache on palpation or movement, and a myalgia or arthralgia proposed', 'Proposes headache attributed to TMD', '', ['Problem · Diagnosis (DC/TMD): Headache attributed to TMD']),
      ], DCTMD, [
        'The app proposes nothing when a criterion is missing; it never proposes “no diagnosis”. The dentist can pick any option.',
        'The criteria are those of Schiffman et al. 2014, Tables 2 and 3 (INfORM / IADR), summarised here in our own words. The DC/TMD history is not recorded by side, so the history is shared by both sides; a locking diagnosis is placed by “Side of the closed lock”.',
        'The history time frame is the last 30 days, as in the DC/TMD. “Not better explained by another pain diagnosis” is the dentist’s judgement.',
      ]),
    ],
    confirm: [
      { item: 'Opening and movement limits', question: 'Unassisted opening under 35 mm limited, 35–40 borderline; assisted under 40 mm (DC/TMD); lateral and protrusive under 7 mm reduced (the DC/TMD line of Schiffman 2014, Table 2; the earlier 6 mm protrusive limit, cited to Okeson, was not verified and is gone). Agree?' },
      { item: 'Pain bands', question: 'Pain 1–4 mild, 5–6 moderate, 7–10 severe (Serlin 1995). Agree?' },
      { item: 'DC/TMD decision rules', question: 'The app proposes the Axis I diagnoses (myalgia and its types, arthralgia, headache attributed to TMD, disc displacement with and without reduction, degenerative joint disease, subluxation) from the history and examination items, following the published DC/TMD criteria (Schiffman 2014, Tables 2 and 3). The dentist always confirms. Do you agree with every rule in the table “Proposed diagnoses: the decision rules”?' },
      { item: 'DC/TMD wording and licence', question: 'The items are in our own words, not the official DC/TMD questionnaire text. INfORM says the DC/TMD may be reproduced and translated without permission if the wording is not changed, but the journal copy of the article carries a Quintessence copyright notice. Keep our own words (recommended), or use the official English and Arabic text?' },
      { item: 'DC/TMD history not by side', question: 'The DC/TMD history questions are not asked per side, so the pain history is shared by the right and left proposals. Is that acceptable?' },
      { item: 'Degenerative joint disease without imaging', question: 'Without imaging the DC/TMD criteria for degenerative joint disease have sensitivity 0.55 and specificity 0.61. The app proposes it only as a screening result. Keep it?' },
    ],
    notes: {
      'tmdExam.maxOpening': 'Please confirm 35 / 40 mm for unassisted opening.',
      'tmdExam.lockSide': 'Our own item (not in the DC/TMD): it lets a locking diagnosis be proposed for the right or the left joint.',
      'tmdExam.painLocation': 'The DC/TMD time frame is the last 30 days; the validity figures were measured with it.',
      'tmdExam.suppPain': 'Supplemental palpation sites named in the DC/TMD examination form; not required for any diagnosis.',
    },
  },
});
