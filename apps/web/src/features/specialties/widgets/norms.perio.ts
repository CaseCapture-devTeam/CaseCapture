/**
 * Every number and sentence of the periodontal chart (`perioChart`). The chart is a purpose-built form, not a schema widget, so its
 * thresholds are named constants here; `perio/summary.ts` and `perio/staging.ts` read ONLY these, and the review rows at the bottom
 * are written from the same constants (so the document the owner signs off cannot drift from what the app does).
 *
 * The app describes the numbers it was given. It never diagnoses: a stage is offered only when the data honestly supports it, and
 * the grade and the extent are only PROPOSED (see `perio/grade.ts`): the dentist confirms, and only that choice is stored and printed.
 */
import { both, type L10n } from './schema';
import { finding, plan, problem, type NormRow } from './normsKit';

const TONETTI = 'Tonetti, Greenwell & Kornman 2018 (J Periodontol 89 Suppl 1:S159–S172)';
const CHAPPLE = 'Chapple et al. 2018 (J Periodontol 89 Suppl 1:S74–S84)';
const CATON = 'Caton et al. 2018 (J Periodontol 89 Suppl 1:S1–S8)';

export const PERIO_NORMS = {
  /** Deepest probing depth the chart accepts (mm). 0 is accepted. */
  maxPd: 15,
  /** Pocket thresholds (mm). Amber from `watch`, red from `deep`. */
  pd: { watch: 4, deep: 6 },
  /** Bleeding on probing, as a share of probed sites (Chapple 2018). */
  bop: { healthyBelowPct: 10, generalizedAbovePct: 30 },
  /** Gingivitis on an intact periodontium: no site deeper than this (mm). */
  gingivitisMaxPd: 3,
  /** Share of teeth: below = localized, from = generalized (Tonetti 2018). */
  extentGeneralizedFromPct: 30,
  /** Periodontitis case definition at buccal / oral sites: attachment loss of at least `cal` mm with a pocket of at least `pd` mm (deeper than 3) on `teeth` or more teeth. */
  caseDefinition: { teeth: 2, cal: 3, pd: 4 },
  /** Stage by the greatest interdental clinical attachment loss (mm): Stage I 1–2, II 3–4, III from 5. */
  stageByCal: { II: 3, III: 5 },
  /** Complexity factors that lift a stage (Tonetti 2018, Table 4). */
  complexity: { stage3Pd: 6, stage3Furcation: 2, stage4Mobility: 2 },
  /** Teeth lost because of periodontitis (Tonetti 2018, Table 4): 1 to 4 is a Stage III factor, 5 or more a Stage IV factor. */
  toothLoss: { stage3From: 1, stage4From: 5 },
  /**
   * Grade from the radiographic bone loss at the worst tooth (% of the root length) divided by the age in years (Tonetti 2018, Table 5):
   * below `A` = Grade A, from `A` up to and including `C` = Grade B, above `C` = Grade C.
   */
  gradeRatio: { A: 0.25, C: 1.0 },
  /** What the form accepts: a share (%) and a number of teeth. Entry checks, not norms. */
  maxBoneLossPct: 100,
  maxTeethLost: 32,
  /** First molars and incisors (FDI), for the molar / incisor pattern of extent. */
  molarIncisor: { molars: ['16', '26', '36', '46'], incisors: ['11', '12', '21', '22', '31', '32', '41', '42'] },
  /** Diabetes: the HbA1c line between Grade B and Grade C (%), and smoking: cigarettes a day (Tonetti 2018, Table 5). */
  modifierLines: { hba1c: 7.0, cigarettes: 10 },
  /** Recession entered in mm; 0 means "margin at the cemento-enamel junction", which is an answer, not a blank. */
  maxRecession: 15,
  /** Mobility (Miller 1950, as used by Laster et al. 1975) and furcation (Hamp et al. 1975) grades. */
  maxMobility: 3,
  maxFurcation: 3,
} as const;

/** Teeth that can show a furcation on a periodontal chart: molars and upper premolars (the brief of this chart). */
export const FURCATION_NOTE = 'Molars and upper premolars.';

/* ============================================================ wording the chart and the slides use */

export const PERIO_WORDS = {
  title: both('Periodontal chart', 'مخطط اللثة'),
  stageNeedsData: both('Stage: needs CAL or bone-loss data', 'المرحلة (Stage): تحتاج إلى بيانات فقدان الارتباط (CAL) أو فقدان العظم'),
  gradeNeedsData: both('Grade: needs progression evidence (not derived from this chart)', 'الدرجة (Grade): تحتاج إلى دليل على التقدم (لا تُستنتج من هذا المخطط)'),
  noCaseDefinition: both('The periodontitis case definition is not met on the entered data', 'لا ينطبق تعريف التهاب دواعم السن على البيانات المدخلة'),
  health: both('No pocket deeper than 3 mm and bleeding on fewer than 10% of sites', 'لا جيوب أعمق من 3 مم ونزف في أقل من 10% من المواضع'),
  gingivitisLocalized: both('Localized gingivitis pattern (bleeding on 10–30% of sites, no pocket deeper than 3 mm)', 'نمط التهاب لثة موضعي (نزف في 10–30% من المواضع ولا جيوب أعمق من 3 مم)'),
  gingivitisGeneralized: both('Generalized gingivitis pattern (bleeding on more than 30% of sites, no pocket deeper than 3 mm)', 'نمط التهاب لثة معمم (نزف في أكثر من 30% من المواضع ولا جيوب أعمق من 3 مم)'),
  pocketsNeedCal: both('Pockets of 4 mm or more: the periodontitis case definition needs attachment-level data (enter recession, including 0)', 'جيوب بعمق 4 مم أو أكثر: تعريف التهاب دواعم السن يحتاج إلى مستوى الارتباط (أدخل الانحسار، حتى 0)'),
  caseDefinitionMet: both('Buccal/oral attachment loss of 3 mm or more with pockets deeper than 3 mm on 2 or more teeth', 'فقدان ارتباط شدقي/فموي 3 مم أو أكثر مع جيوب أعمق من 3 مم في سنّين أو أكثر'),
  localized: both('Localized', 'موضعي (Localized)'),
  generalized: both('Generalized', 'معمم (Generalized)'),
} as const;

const P0 = PERIO_NORMS;
const ROMAN = ['', 'I', 'II', 'III', 'IV'] as const;
const joinTeeth = (teeth: readonly string[]) => teeth.join(', ');

/** Sentences with numbers in them. Terms like "Stage" stay in English inside the Arabic text (owner decision). */
export const PERIO_TEXT = {
  stageDerived: (n: 1 | 2 | 3, cal: number): L10n =>
    both(`Stage ${ROMAN[n]} (greatest estimated interdental attachment loss ${cal} mm)`, `Stage ${ROMAN[n]} (أكبر فقدان ارتباط بيني مُقدَّر ${cal} مم)`),
  stageAtLeast: (n: 1 | 2 | 3, known: number, of: number): L10n =>
    both(`At least Stage ${ROMAN[n]} (recession entered on ${known} of ${of} teeth, so more loss may be missing)`, `Stage ${ROMAN[n]} على الأقل (الانحسار مُدخل لـ ${known} من ${of} أسنان، وقد يكون فقدان الارتباط أكبر)`),
  extent: (kind: 'localized' | 'generalized', teeth: number, of: number, pct: number): L10n =>
    both(
      `${kind === 'localized' ? 'Localized' : 'Generalized'}: pockets of 4 mm or more on ${teeth} of ${of} teeth (${Math.round(pct)}%)`,
      `${kind === 'localized' ? 'موضعي (Localized)' : 'معمم (Generalized)'}: جيوب 4 مم أو أكثر في ${teeth} من ${of} أسنان (${Math.round(pct)}%)`,
    ),
  factorPd6: (sites: number): L10n => both(`Pockets of 6 mm or more at ${sites} site${sites === 1 ? '' : 's'} (Stage III complexity factor)`, `جيوب 6 مم أو أكثر في ${sites} موضع (عامل تعقيد للمرحلة III)`),
  factorFurcation: (teeth: readonly string[]): L10n => both(`Furcation degree II or III on ${joinTeeth(teeth)} (Stage III complexity factor)`, `إصابة تشعب من الدرجة II أو III في ${joinTeeth(teeth)} (عامل تعقيد للمرحلة III)`),
  factorMobility: (teeth: readonly string[]): L10n =>
    both(
      `Mobility grade 2 or 3 on ${joinTeeth(teeth)} (a Stage IV complexity factor; Stage IV also needs complex rehabilitation, which only you can judge)`,
      `حركة من الدرجة 2 أو 3 في ${joinTeeth(teeth)} (عامل تعقيد للمرحلة IV؛ وتحتاج المرحلة IV أيضًا إلى تأهيل معقد، وهذا تقديرك أنت)`,
    ),
  gradeModifier: (g: 'B' | 'C', reasons: readonly L10n[]): L10n =>
    both(
      `Suggestion: risk modifiers point to at least Grade ${g} (${reasons.map((r) => r.en).join('; ')}). The grade itself comes from progression evidence`,
      `اقتراح: عوامل الخطر تشير إلى Grade ${g} على الأقل (${reasons.map((r) => r.ar).join('؛ ')}). أما الدرجة نفسها فتأتي من دليل التقدم`,
    ),
  factorToothLoss: (n: number): L10n =>
    n >= P0.toothLoss.stage4From
      ? both(`${n} teeth lost to periodontitis (a Stage IV complexity factor; Stage IV also needs complex rehabilitation, which only you can judge)`, `${n} أسنان فُقدت بسبب التهاب دواعم السن (عامل تعقيد للمرحلة IV؛ وتحتاج المرحلة IV أيضًا إلى تأهيل معقد، وهذا تقديرك أنت)`)
      : both(`${n === 1 ? '1 tooth' : `${n} teeth`} lost to periodontitis (Stage III complexity factor)`, `${n} ${n === 1 ? 'سن فُقد' : 'أسنان فُقدت'} بسبب التهاب دواعم السن (عامل تعقيد للمرحلة III)`),
  recessionProgress: (known: number, of: number): L10n => both(`Recession entered on ${known} of ${of} probed teeth`, `الانحسار مُدخل لـ ${known} من ${of} أسنان مفحوصة`),
} as const;

/** Chips the chart offers (texts copy the perio specialty's own presets). */
export const PERIO_CHIPS = {
  dx: 'Diagnosis',
  risk: 'Risk factors',
  clinical: 'Clinical findings',
  planDx: 'Diagnosis',
  planNonSurgical: 'Non-surgical therapy',
  bop: problem('Clinical findings', 'Bleeding on probing'),
  deep: problem('Clinical findings', 'Deep pockets (>5mm)'),
  recession: problem('Clinical findings', 'Gingival recession'),
  furcation: problem('Clinical findings', 'Furcation involvement'),
  mobility: problem('Clinical findings', 'Tooth mobility'),
  gingivitis: problem('Diagnosis', 'Plaque-induced gingivitis'),
  smoking: problem('Risk factors', 'Smoking'),
  diabetes: problem('Risk factors', 'Diabetes'),
  stage: (n: 1 | 2 | 3) => problem('Diagnosis', n === 1 ? 'Periodontitis Stage I' : n === 2 ? 'Stage II' : 'Stage III'),
  grade: (g: 'A' | 'B' | 'C') => problem('Diagnosis', `Grade ${g}`),
  planStage: (extent: 'Localized' | 'Generalized', n: 1 | 2 | 3) => plan('Diagnosis', `${extent} Stage ${'I'.repeat(n)}`),
  srpFull: plan('Non-surgical therapy', 'SRP full mouth'),
  srpQuad: plan('Non-surgical therapy', 'SRP by quadrant'),
  findBop: finding('Generalized bleeding on probing'),
  findDeepLocalized: finding('Localized deep pockets'),
  findDeepGeneralized: finding('Generalized deep pockets'),
  findRecession: finding('Gingival recession'),
  findMobility: finding('Grade II mobility'),
  findFurcation: finding('Furcation involvement'),
} as const;

/** The lists the form offers for the optional grade modifiers (Tonetti 2018, Table 5). */
export const PERIO_MODIFIERS = {
  smoking: [
    { value: 'none', label: both('Non-smoker', 'غير مدخن'), grade: undefined },
    { value: 'light', label: both('Smoker, under 10 a day', 'مدخن، أقل من 10 يوميًا'), grade: 'B' as const },
    { value: 'heavy', label: both('Smoker, 10 or more a day', 'مدخن، 10 فأكثر يوميًا'), grade: 'C' as const },
  ],
  diabetes: [
    { value: 'none', label: both('No diabetes', 'لا يوجد سكري'), grade: undefined },
    { value: 'controlled', label: both('Diabetes, HbA1c under 7.0%', 'سكري، HbA1c أقل من 7.0%'), grade: 'B' as const },
    { value: 'uncontrolled', label: both('Diabetes, HbA1c 7.0% or more', 'سكري، HbA1c 7.0% فأكثر'), grade: 'C' as const },
  ],
} as const;

/** The options a dentist confirms the grade and the extent with (the app only suggests one of them). */
export const GRADE_OPTIONS = [
  { value: 'A', label: both('Grade A: slow progression', 'Grade A: تقدم بطيء'), tone: 'normal' as const },
  { value: 'B', label: both('Grade B: moderate progression', 'Grade B: تقدم متوسط') },
  { value: 'C', label: both('Grade C: rapid progression', 'Grade C: تقدم سريع'), tone: 'flag' as const },
] as const;
export const EXTENT_OPTIONS = [
  { value: 'localized', label: both('Localized (fewer than 30% of teeth)', 'موضعي (أقل من 30% من الأسنان)') },
  { value: 'generalized', label: both('Generalized (30% of teeth or more)', 'معمم (30% من الأسنان أو أكثر)'), tone: 'flag' as const },
  { value: 'molarIncisor', label: both('Molar / incisor pattern', 'نمط الأرحاء / القواطع') },
] as const;

/** Grade modifiers can only raise a grade; this is the wording of the reading and who it belongs to. */
export const MODIFIER_WORDS = {
  smokingLight: both('smoking under 10 a day (Grade B modifier)', 'التدخين أقل من 10 يوميًا (معدِّل للدرجة B)'),
  smokingHeavy: both('smoking 10 or more a day (Grade C modifier)', 'التدخين 10 فأكثر يوميًا (معدِّل للدرجة C)'),
  diabetesControlled: both('diabetes with HbA1c under 7.0% (Grade B modifier)', 'سكري مع HbA1c أقل من 7.0% (معدِّل للدرجة B)'),
  diabetesUncontrolled: both('diabetes with HbA1c 7.0% or more (Grade C modifier)', 'سكري مع HbA1c 7.0% فأكثر (معدِّل للدرجة C)'),
} satisfies Record<string, L10n>;

/* ============================================================ the review rows */

const P = PERIO_NORMS;
const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'perioChart', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

export const PERIO_NORM_ROWS: NormRow[] = [
  row(
    'pd',
    'Probing depth (6 sites per tooth)',
    'mm',
    '1 to 3',
    [
      rule(`≥ ${P.pd.deep}`, 'Drawn red (deep pocket)', 'flag', ['Problem · Clinical findings: Deep pockets (>5mm)']),
      rule(`≥ ${P.pd.watch} and < ${P.pd.deep}`, 'Drawn amber (pocket)', 'high'),
      rule(`≤ ${P.pd.watch - 1}`, 'Not coloured', 'normal'),
    ],
    TONETTI,
    [`Whole millimetres, 0 to ${P.maxPd}. 4 mm is the "pocketing deeper than 3 mm" of the case definition; 6 mm is the Stage III complexity factor.`],
  ),
  row(
    'bop',
    'Bleeding on probing (share of probed sites)',
    '%',
    `below ${P.bop.healthyBelowPct}`,
    [
      rule(`< ${P.bop.healthyBelowPct}`, 'Within the range of a healthy gingiva', 'normal'),
      rule(`≥ ${P.bop.healthyBelowPct} and ≤ ${P.bop.generalizedAbovePct}`, 'Localized pattern', 'high', ['Problem · Clinical findings: Bleeding on probing']),
      rule(`> ${P.bop.generalizedAbovePct}`, 'Generalized pattern', 'flag', ['Problem · Clinical findings: Bleeding on probing', 'Findings: Generalized bleeding on probing']),
    ],
    CHAPPLE,
    ['Counted only at sites that have a probing depth. The gingivitis wording is used only when no site is deeper than 3 mm.'],
  ),
  row(
    'gingivitis',
    'Gingivitis pattern on an intact periodontium',
    '',
    `no site deeper than ${P.gingivitisMaxPd} mm`,
    [
      rule(`bleeding < ${P.bop.healthyBelowPct}%`, PERIO_WORDS.health.en, 'normal'),
      rule(`bleeding ${P.bop.healthyBelowPct}–${P.bop.generalizedAbovePct}%`, PERIO_WORDS.gingivitisLocalized.en, 'high', ['Problem · Diagnosis: Plaque-induced gingivitis']),
      rule(`bleeding > ${P.bop.generalizedAbovePct}%`, PERIO_WORDS.gingivitisGeneralized.en, 'high', ['Problem · Diagnosis: Plaque-induced gingivitis']),
    ],
    CHAPPLE,
    ['Offered only when every probed site is 3 mm or less. With a deeper site the chart does not use the gingivitis wording.'],
  ),
  row(
    'extent',
    'Extent of pockets of 4 mm or more (share of probed teeth)',
    '%',
    '',
    [
      rule(`< ${P.extentGeneralizedFromPct}`, PERIO_WORDS.localized.en, 'high', ['Plan · Non-surgical therapy: SRP by quadrant']),
      rule(`≥ ${P.extentGeneralizedFromPct}`, PERIO_WORDS.generalized.en, 'flag', ['Plan · Non-surgical therapy: SRP full mouth']),
    ],
    TONETTI,
    ['Tonetti defines extent by the share of teeth involved. This chart counts teeth with a pocket of 4 mm or more (a proxy: involvement strictly means attachment loss). The wording says so.', 'Please confirm that SRP chips may be offered from this extent rule.'],
  ),
  row(
    'caseDefinition',
    'Periodontitis case definition (buccal / oral sites)',
    '',
    '',
    [
      rule(`attachment loss ≥ ${P.caseDefinition.cal} mm with a pocket ≥ ${P.caseDefinition.pd} mm on ≥ ${P.caseDefinition.teeth} teeth`, PERIO_WORDS.caseDefinitionMet.en, 'flag'),
      rule('pockets ≥ 4 mm but recession not entered', PERIO_WORDS.pocketsNeedCal.en, ''),
    ],
    TONETTI,
    [
      'Attachment loss at a buccal or oral site = probing depth + recession entered for that surface. A surface with no recession entered is unknown, never assumed to be 0. The definition also requires that the loss is not due to non-periodontal causes; only the dentist can judge that.',
    ],
  ),
  row(
    'stage',
    'Stage (by greatest interdental attachment loss)',
    'mm',
    '',
    [
      rule(`1 to ${P.stageByCal.II - 1}`, 'Stage I', '', ['Problem · Diagnosis: Periodontitis Stage I']),
      rule(`${P.stageByCal.II} to ${P.stageByCal.III - 1}`, 'Stage II', '', ['Problem · Diagnosis: Stage II']),
      rule(`≥ ${P.stageByCal.III}`, 'Stage III (Stage IV also needs complexity factors for complex rehabilitation, which this chart cannot judge)', '', ['Problem · Diagnosis: Stage III']),
      rule(`pocket ≥ ${P.complexity.stage3Pd} mm, or furcation grade ≥ ${P.complexity.stage3Furcation}`, 'Lifts the stage to at least III (complexity factors)', ''),
      rule(`mobility grade ≥ ${P.complexity.stage4Mobility}`, 'Listed as a Stage IV complexity factor; never sets Stage IV by itself', ''),
      rule(`teeth lost to periodontitis ${P.toothLoss.stage3From} to ${P.toothLoss.stage4From - 1}`, 'Lifts the stage to at least III (complexity factor)', ''),
      rule(`teeth lost to periodontitis ≥ ${P.toothLoss.stage4From}`, 'Listed as a Stage IV complexity factor; never sets Stage IV by itself', ''),
    ],
    TONETTI,
    [
      'The stage is offered ONLY when recession (0 or more) is entered on both surfaces of every probed tooth. The attachment loss of an interdental site is estimated as its probing depth + the recession entered for that surface (a mid-surface recession stands in for the interdental one). If recession is missing the chart says "Stage: needs CAL or bone-loss data" and lists the complexity factors it found, without choosing a stage. If recession is partial it shows "at least Stage X" as text only, with no chip.',
      'The number of teeth lost to periodontitis is typed in by the dentist (the tooth chart cannot say why a tooth is missing). Tonetti 2018 Table 4: no tooth loss for Stages I and II, up to 4 teeth for Stage III, 5 or more for Stage IV.',
      'Not evaluated, because the chart cannot know them: the stage by radiographic bone loss, vertical bone loss, ridge defects, bite collapse and the number of remaining teeth.',
      'Please confirm the CAL-from-recession approximation is acceptable.',
    ],
  ),
  row(
    'grade',
    'Grade (suggested; the dentist confirms)',
    '',
    '',
    [
      rule(`bone loss % ÷ age below ${P.gradeRatio.A}`, 'Suggests Grade A (slow progression)', 'normal', ['Problem · Diagnosis: Grade A (after the dentist confirms)']),
      rule(`bone loss % ÷ age from ${P.gradeRatio.A} to ${P.gradeRatio.C.toFixed(1)}`, 'Suggests Grade B (moderate progression)', '', ['Problem · Diagnosis: Grade B (after the dentist confirms)']),
      rule(`bone loss % ÷ age above ${P.gradeRatio.C.toFixed(1)}`, 'Suggests Grade C (rapid progression)', 'flag', ['Problem · Diagnosis: Grade C (after the dentist confirms)']),
      rule(`smoking under ${P.modifierLines.cigarettes} a day, or diabetes with HbA1c under ${P.modifierLines.hba1c.toFixed(1)}%`, 'Modifier: at least Grade B', ''),
      rule(`smoking ${P.modifierLines.cigarettes} or more a day, or diabetes with HbA1c ${P.modifierLines.hba1c.toFixed(1)}% or more`, 'Modifier: Grade C', 'flag'),
      rule('no bone loss or no patient age', 'No suggestion: the form names what is missing', ''),
    ],
    TONETTI,
    [
      'The suggestion is the higher of two grades: the one the ratio gives and the one the modifiers give (modifiers can only raise a grade). The ratio is compared unrounded: 0.25 exactly is Grade B, 1.0 exactly is Grade B, above 1.0 is Grade C. The age is the one on the case.',
      'Smoking and diabetes come from the chart’s own optional selectors when set (they know the number of cigarettes). When not set they are read from the case’s Medical risk record: a smoker there counts as at least Grade B (the number of cigarettes is not recorded there), diabetes with an HbA1c counts as B below 7.0% and C from 7.0%, diabetes without an HbA1c counts as at least B.',
      'The direct evidence of progression (attachment loss over 5 years: none = A, under 2 mm = B, 2 mm or more = C) and the case phenotype (biofilm against destruction) are not in the chart, so they stay with the dentist: choose another grade if they say so.',
      'Only the grade the dentist confirms is stored, printed on the slide and turned into a chip. Until then the older text suggestion from the modifiers (once the case is staged) is shown.',
      'The research notes had one source quoting 0.5 instead of 1.0 for the upper limit of Grade B; two independent summaries of the Tonetti table give 0.25 and 1.0, which is what is used here. The primary paper itself could not be opened (HTTP 403).',
    ],
  ),
  row(
    'boneLoss',
    'Radiographic bone loss at the worst tooth (% of the root length)',
    '%',
    '',
    [],
    TONETTI,
    [`Whole numbers 0 to ${P.maxBoneLossPct}, typed by the dentist from the radiograph. It only feeds the grade (bone loss ÷ age) and is printed as entered. No norm: it is a measurement.`],
  ),
  row(
    'teethLost',
    'Teeth lost because of periodontitis',
    'teeth',
    '',
    [rule(`${P.toothLoss.stage3From} to ${P.toothLoss.stage4From - 1}`, 'Stage III complexity factor', ''), rule(`≥ ${P.toothLoss.stage4From}`, 'Stage IV complexity factor (listed; never sets Stage IV)', 'flag')],
    TONETTI,
    [`Whole numbers 0 to ${P.maxTeethLost}, typed by the dentist.`],
  ),
  row(
    'extentPattern',
    'Extent and distribution (suggested; the dentist confirms)',
    '',
    '',
    [
      rule(`only first molars and incisors have a pocket of ${P.pd.watch} mm or more, at least one of each`, 'Suggests the molar / incisor pattern', ''),
      rule(`pocket teeth below ${P.extentGeneralizedFromPct}% of the probed teeth`, 'Suggests localized', ''),
      rule(`pocket teeth from ${P.extentGeneralizedFromPct}% of the probed teeth`, 'Suggests generalized', 'flag'),
    ],
    TONETTI,
    ['“Teeth involved” is counted as teeth with a pocket of 4 mm or more (a stand-in; strictly it means attachment loss). The confirmed extent replaces the chart’s own count in the plan chip “Localized / Generalized Stage …”; a molar / incisor pattern has no plan chip.'],
  ),
  row(
    'plaquePct',
    'Full-mouth plaque score (teeth with plaque as a share of the teeth on the chart)',
    '%',
    '',
    [],
    'O’Leary, Drake & Naylor 1972 (J Periodontol 43:38), simplified to one mark per tooth',
    ['Shown as a percentage once at least one tooth is marked (a chart with no mark cannot be told from “not assessed”). No band is applied: the commonly quoted targets (for example 20% or less) could not be verified, so the owner is asked.'],
  ),
  row(
    'recession',
    'Recession (buccal and lingual / palatal, per tooth)',
    'mm',
    '',
    [rule('≥ 1', 'Gingival recession', '', ['Problem · Clinical findings: Gingival recession', 'Findings: Gingival recession'])],
    CATON,
    [`Optional, whole millimetres 0 to ${P.maxRecession}; one value per tooth and surface. A margin coronal to the cemento-enamel junction cannot be entered.`],
  ),
  row(
    'mobility',
    'Tooth mobility (grade 0–3)',
    'grade',
    '0',
    [
      rule('≥ 1', 'Tooth mobility', '', ['Problem · Clinical findings: Tooth mobility']),
      rule('≥ 2', 'Grade II or III mobility', 'flag', ['Findings: Grade II mobility']),
    ],
    'Miller 1950; Laster, Laudenbach & Stoller 1975 (J Periodontol 46:603–607)',
    ['0 none; 1 first distinguishable movement; 2 crown moves up to about 1 mm sideways; 3 more than about 1 mm sideways or can be pressed down.'],
  ),
  row(
    'furcation',
    'Furcation involvement (degree 0–III)',
    'degree',
    '0',
    [rule('≥ I', 'Furcation involvement', '', ['Problem · Clinical findings: Furcation involvement', 'Findings: Furcation involvement']), rule('≥ II', 'Degree II or III (Stage III complexity factor)', 'flag')],
    'Hamp, Nyman & Lindhe 1975 (J Clin Periodontol 2:126–135)',
    ['I horizontal loss under 3 mm; II 3 mm or more but not through; III through-and-through. ' + FURCATION_NOTE],
  ),
  row(
    'plaque',
    'Plaque (present / absent per tooth)',
    '',
    '',
    [],
    'O’Leary, Drake & Naylor 1972 (J Periodontol 43:38), simplified to one mark per tooth',
    ['Optional. Shown as a count; it changes no wording or chip.'],
  ),
];

export const PERIO_NORM_NOTES: Record<string, string> = {};

export const PERIO_CONFIRM: { widget: 'perioChart'; item: string; question: string }[] = [
  { widget: 'perioChart', item: 'Stage from recession', question: 'The attachment loss of an interdental site is estimated as probing depth + the recession entered for that surface. Is that acceptable, given the stage is only offered when recession is entered on both sides of every probed tooth?' },
  { widget: 'perioChart', item: 'Extent of pockets', question: 'Localized / generalized (30% of teeth) is applied to teeth with a pocket of 4 mm or more, as a stand-in for “teeth involved”. Agree?' },
  { widget: 'perioChart', item: 'SRP chips', question: 'SRP by quadrant / full mouth is suggested from that extent as soon as a pocket of 4 mm or more exists. Should it wait for the periodontitis case definition?' },
  { widget: 'perioChart', item: 'Grade from bone loss and age', question: 'Grade A below 0.25, Grade B from 0.25 up to and including 1.0, Grade C above 1.0 (percentage of bone loss at the worst tooth divided by age), raised by smoking (under 10 a day = B, 10 or more = C) and HbA1c (under 7.0% = B, 7.0% or more = C). The app only suggests; you confirm. Agree with the suggestion, and with using “smoker” or “diabetes” from the Medical risk record as at least Grade B when the number of cigarettes or the HbA1c is missing?' },
  { widget: 'perioChart', item: 'Extent and molar / incisor pattern', question: 'Localized below 30% of teeth, generalized from 30%, molar / incisor pattern when only first molars and incisors (at least one of each) are involved, with “involved” counted as a pocket of 4 mm or more. Agree?' },
  { widget: 'perioChart', item: 'Teeth lost to periodontitis', question: '1 to 4 teeth lifts the stage to at least III; 5 or more is listed as a Stage IV factor but never sets Stage IV. Agree?' },
  { widget: 'perioChart', item: 'Plaque score band', question: 'The full-mouth plaque score is shown as a percentage without a band. Do you want a target line (for example 20% or less)? The commonly quoted figures could not be verified.' },

  { widget: 'perioChart', item: 'Recession chip', question: 'Any recession of 1 mm or more suggests the “Gingival recession” chip. Should the threshold be higher (for example 2 mm)?' },
  { widget: 'perioChart', item: 'Teeth on the chart', question: 'Third molars are left off unless switched on; missing teeth, bridge pontics and implants are skipped (taken from the tooth chart). Agree?' },
];
