import { z } from 'zod';
import { EXPORT_CATALOG } from './exportCatalog.js';
import { toothOptionTreeSchema, type ToothOptionTree } from './toothOptions.js';
import { DEFAULT_SPECIALTY_ITEMS, DEFAULT_SPECIALTY_ORDER } from './contentDefaults.js';

/**
 * The dental content the owner publishes to every dentist's app: specialties (with their suggestion chips, photo
 * categories, case types ...), which plans may use each export design, and the defaults for new cases.
 *
 * ONE validation is shared by the server (before anything is saved or published) and the app (before anything is
 * cached), so a bad edit can never reach or break a dentist's app. Nothing here is patient data.
 */

// ---------------------------------------------------------------- vocabularies

/** Icons a specialty may use (Lucide names, kebab-case). The web app maps each key to its icon component. */
export const CONTENT_ICONS = [
  'smile',
  'layers',
  'activity',
  'sprout',
  'crown',
  'anchor',
  'scissors',
  'baby',
  'sparkles',
  'brush',
  'microscope',
  'bone',
  'moon',
  'stethoscope',
  'heart-pulse',
  'syringe',
  'pill',
  'shield-check',
  'star',
  'eye',
  'ear',
  'brain',
  'scan',
  'wrench',
  'flask-conical',
  'thermometer',
  'droplets',
  'zap',
  'user',
  'users',
  'clipboard-list',
  'camera',
] as const;
export type ContentIcon = (typeof CONTENT_ICONS)[number];

/**
 * What a photo category holds (the app's PhotoKind without the four fixed categories "profile", "steps", "diagnosis" and
 * "unused", which every specialty always has).
 */
export const CONTENT_PHOTO_KINDS = ['face', 'intra', 'opg', 'ceph', 'rad', 'during', 'final'] as const;
export type ContentPhotoKind = (typeof CONTENT_PHOTO_KINDS)[number];

/** Category ids the app reserves for its own fixed categories. */
export const RESERVED_PHOTO_CAT_IDS = ['profile', 'steps', 'diagnosis', 'unused'] as const;

/** Silhouette drawn in the guided photo checklist. */
export const CONTENT_SHOT_ICONS = [
  'face-front',
  'face-profile',
  'face-smile',
  'face-34',
  'intra-front',
  'intra-right',
  'intra-left',
  'occ-upper',
  'occ-lower',
  'xray-pano',
  'xray-ceph',
  'xray-pa',
  'xray-cbct',
  'tooth',
] as const;
export type ContentShotIcon = (typeof CONTENT_SHOT_ICONS)[number];

/** One clinical tool the owner can switch on for a specialty: its id (the key in a case's `widgets`) and how the console names it. */
export interface WidgetCatalogueEntry {
  id: string;
  name: { en: string; ar: string };
  help: { en: string; ar: string };
  /**
   * Where the tool's form lives. Left out: the Clinical records step. `'plan'`: inside the Treatment plan step (the Clinical step skips
   * it). Known here, without loading the tool's code, so the steps can decide whether the Clinical step exists.
   */
  step?: 'plan';
}

/**
 * THE CATALOGUE of clinical tools the app can show in the "Clinical" step (a widget id the app does not know is ignored). To add a
 * tool, add ONE line here and one file `tools/<id>.tool.ts` in the web app (see features/specialties/widgets/README.md); a test
 * fails when the two disagree. Never rename or remove an id: stored cases and templates refer to it.
 */
export const WIDGET_CATALOGUE = [
  { id: 'teeth', name: { en: 'Tooth chart', ar: 'مخطط الأسنان' }, help: { en: 'Mark teeth and their conditions.', ar: 'تحديد الأسنان وحالاتها.' } },
  { id: 'canals', name: { en: 'Root canals', ar: 'قنوات الجذور' }, help: { en: 'Record canals and working lengths.', ar: 'تسجيل القنوات وأطوال العمل.' } },
  { id: 'perioChart', name: { en: 'Gum chart', ar: 'مخطط اللثة' }, help: { en: 'Pocket depths and gum findings.', ar: 'أعماق الجيوب وموجودات اللثة.' } },
  { id: 'shade', name: { en: 'Shade guide', ar: 'دليل درجات اللون' }, help: { en: 'Pick tooth shades.', ar: 'اختيار درجات لون الأسنان.' } },
  { id: 'medicalRisk', name: { en: 'Medical risk', ar: 'المخاطر الطبية' }, help: { en: 'Medical history risk flags.', ar: 'علامات المخاطر في التاريخ الطبي.' } },
  { id: 'pedoRisk', name: { en: 'Children’s risk', ar: 'مخاطر الأطفال' }, help: { en: 'Caries and behaviour risk for children.', ar: 'مخاطر النخر والسلوك عند الأطفال.' } },
  { id: 'smileDesign', name: { en: 'Smile design', ar: 'تصميم الابتسامة' }, help: { en: 'Smile analysis measurements.', ar: 'قياسات تحليل الابتسامة.' } },
  { id: 'implantSite', name: { en: 'Implant site', ar: 'موضع الزرعة' }, help: { en: 'Bone and site assessment.', ar: 'تقييم العظم وموضع الزرعة.' } },
  { id: 'tmdExam', name: { en: 'Jaw joint exam', ar: 'فحص المفصل الفكي' }, help: { en: 'Jaw joint and muscle examination.', ar: 'فحص المفصل الفكي والعضلات.' } },
  { id: 'sleepScreen', name: { en: 'Sleep screening', ar: 'فحص النوم' }, help: { en: 'Sleep apnoea risk factors, sleep study and oral appliance record.', ar: 'عوامل خطر انقطاع النفس، دراسة النوم وسجل الجهاز الفموي.' } },
  { id: 'pedoTrauma', name: { en: 'Dental trauma', ar: 'إصابات الأسنان' }, help: { en: 'Injury type, avulsion details and follow-up for each injured tooth.', ar: 'نوع الإصابة وتفاصيل الاقتلاع والمتابعة لكل سن مصاب.' } },
  { id: 'pedoPulp', name: { en: 'Pulp therapy and crowns', ar: 'علاج اللب والتيجان' }, help: { en: 'Pulp therapy, crown and space maintainer for each child’s tooth.', ar: 'علاج اللب والتاج وحافظ المسافة لكل سن عند الطفل.' } },
  { id: 'faceAnalysis', name: { en: 'Facial analysis', ar: 'تحليل الوجه' }, help: { en: 'Incisal plane, facial thirds, profile, lips and smile.', ar: 'المستوى القاطع وثلاثات الوجه والجانب والشفتان والابتسامة.' } },
  { id: 'oralLesion', name: { en: 'Oral mucosal lesion record', ar: 'سجل آفة الغشاء المخاطي للفم' }, help: { en: 'Soft-tissue (mucosal) lesion: look, type, biopsy result and a referral proposal. For jaw-bone lesions and cysts use the jaw lesion record.', ar: 'آفة في الأنسجة الرخوة (الغشاء المخاطي): الشكل والنوع ونتيجة الخزعة واقتراح الإحالة. لآفات عظم الفك والأكياس استخدم سجل آفة / كيس الفك.' } },
  { id: 'orthoAnalysis', name: { en: 'Orthodontic analysis', ar: 'تحليل التقويم' }, help: { en: 'Bite and alignment analysis.', ar: 'تحليل الإطباق والاصطفاف.' } },
  { id: 'ceph', name: { en: 'Cephalometric tracing', ar: 'تتبّع الأشعة السيفالومترية' }, help: { en: 'Cephalometric measurements.', ar: 'القياسات السيفالومترية.' } },
  { id: 'caseComplexity', name: { en: 'Case complexity', ar: 'تعقيد الحالة' }, help: { en: 'A complexity total based on the ABO Discrepancy Index.', ar: 'مجموع تعقيد مبني على مؤشر ABO للتباين.' } },
  { id: 'alignerPlan', name: { en: 'Aligner plan', ar: 'خطة المصففات' }, help: { en: 'Aligner count, IPR, attachments, elastics and refinements.', ar: 'عدد المصففات، التفريز، المرفقات، المطاطات وجولات التحسين.' } },
  { id: 'cariesRecord', name: { en: 'Caries record', ar: 'سجل التسوس' }, help: { en: 'Decay by tooth: surfaces, ICDAS code, depth, plan.', ar: 'التسوس حسب السن: الأسطح ورمز ICDAS والعمق والخطة.' } },
  { id: 'cariesRisk', name: { en: 'Caries risk (adults)', ar: 'خطر التسوس (البالغين)' }, help: { en: 'Signs, risk and protective factors; DMFT.', ar: 'العلامات وعوامل الخطر والعوامل الواقية؛ وDMFT.' } },
  { id: 'bpeScreen', name: { en: 'Gum screening (BPE)', ar: 'فحص اللثة السريع (BPE)' }, help: { en: 'A code for each sextant and the next step.', ar: 'رمز لكل سدس والخطوة التالية.' } },
  { id: 'softTissueScreen', name: { en: 'Oral cancer screening', ar: 'فحص سرطان الفم' }, help: { en: 'Sites examined, findings and referral.', ar: 'المواضع المفحوصة والموجودات والإحالة.' } },
  { id: 'prosthoDiagnosis', name: { en: 'Prosthodontic diagnosis', ar: 'التشخيص التعويضي' }, help: { en: 'Kennedy class, complexity class and ridge class.', ar: 'صنف Kennedy وصنف التعقيد وصنف الحافة.' } },
  { id: 'abutmentEval', name: { en: 'Abutment evaluation', ar: 'تقييم الأسنان الداعمة' }, help: { en: 'Crown-root ratio, mobility, ferrule and abutment grade.', ar: 'نسبة التاج إلى الجذر والحركة والطوق وتقييم السن الداعم.' } },
  { id: 'implantRisk', name: { en: 'Implant esthetic risk', ar: 'المخاطر الجمالية للزرعة' }, help: { en: 'Twelve esthetic risk factors and the complexity class.', ar: 'اثنا عشر عامل خطورة جمالية وصنف التعقيد.' } },
  { id: 'implantSurgery', name: { en: 'Implant surgery record', ar: 'سجل جراحة الزرعة' }, help: { en: 'Torque, ISQ, brand, lot and bone quality per implant.', ar: 'عزم الإدخال وISQ والماركة والدفعة وجودة العظم لكل زرعة.' } },
  { id: 'thirdMolar', name: { en: 'Third molar record', ar: 'سجل ضرس العقل' }, help: { en: 'Winter, Pell & Gregory, nerve signs and difficulty.', ar: 'Winter وPell & Gregory وعلامات العصب والصعوبة.' } },
  { id: 'lesion', name: { en: 'Jaw lesion / cyst record', ar: 'سجل آفة / كيس الفك' }, help: { en: 'Bone lesion or cyst of the jaws: site, size, radiographic features, biopsy and histopathology. For mouth-lining (mucosal) lesions use the oral mucosal lesion record.', ar: 'آفة عظمية أو كيس في الفكين: الموضع والحجم والموجودات الشعاعية والخزعة والفحص النسيجي. لآفات بطانة الفم (المخاطية) استخدم سجل آفة الغشاء المخاطي للفم.' } },
  { id: 'teethPlan', name: { en: 'Treatment plan chart', ar: 'مخطط خطة العلاج' }, help: { en: 'Plan what to do on each tooth, on the tooth chart, inside the Treatment plan step.', ar: 'خطط لما سيُجرى على كل سن على مخطط الأسنان، داخل خطوة خطة العلاج.' }, step: 'plan' },
] as const satisfies readonly WidgetCatalogueEntry[];

export type KnownWidgetId = (typeof WIDGET_CATALOGUE)[number]['id'];

/** Every tool id of the catalogue. */
export const KNOWN_WIDGET_IDS: readonly KnownWidgetId[] = WIDGET_CATALOGUE.map((w) => w.id);

/** The tools whose form sits inside the Treatment plan step instead of the Clinical records step. */
export const PLAN_STEP_WIDGET_IDS: readonly string[] = WIDGET_CATALOGUE.filter((w) => 'step' in w && w.step === 'plan').map((w) => w.id);

/** Does this tool live in the Treatment plan step (so the Clinical step leaves it out)? Unknown ids: no. */
export const isPlanStepWidget = (id: string): boolean => PLAN_STEP_WIDGET_IDS.includes(id);

/**
 * The twelve tools the app had BEFORE the clinical-records work. A published document saved before it recorded which tools the
 * owner had seen (`seenWidgets`) is read as having seen exactly these, so every tool added since reaches dentists once (see
 * `withNewDefaultTools`). Never edit this list: it is a historical fact, not the catalogue.
 */
export const ORIGINAL_WIDGET_IDS: readonly string[] = [
  'teeth',
  'canals',
  'perioChart',
  'shade',
  'medicalRisk',
  'pedoRisk',
  'smileDesign',
  'implantSite',
  'tmdExam',
  'sleepScreen',
  'orthoAnalysis',
  'ceph',
];

/** The kinds of export design a plan can be given access to (keys of `exportAccess`). */
export const EXPORT_ACCESS_KINDS = ['themes', 'designs', 'webStyles', 'fonts', 'motions', 'arranges', 'backgrounds', 'exportStyles'] as const;
export type ExportAccessKind = (typeof EXPORT_ACCESS_KINDS)[number];

/** Limits the editor should show as counters. */
export const CONTENT_LIMITS = {
  text: 120,
  chip: 80,
  note: 300,
  listItems: 200,
  caseTypes: { min: 1, max: 12 },
  problemColumns: { min: 0, max: 6 },
  stepColumns: { min: 1, max: 6 },
  planRows: { min: 0, max: 15 },
  photoCats: { min: 1, max: 12 },
  shots: { max: 40 },
  /** Tools one specialty may list. The catalogue holds well under this; the limit only stops a runaway document. */
  widgets: { max: 60 },
  planCodes: { max: 50 },
  /** Tool ids a document may record as seen. The catalogue holds well under this; the limit only stops a runaway document. */
  seenWidgets: { max: 200 },
} as const;

// ---------------------------------------------------------------- building blocks

const T = CONTENT_LIMITS.text;
const C = CONTENT_LIMITS.chip;
const L = CONTENT_LIMITS.listItems;

const text = (max: number = T) => z.string('invalid_type').trim().min(1, 'required').max(max, 'too_long');
/** May be empty (a problem-list column with no name is a free-typing column). */
const maybeText = (max: number = T) => z.string('invalid_type').trim().max(max, 'too_long');
const list = (item: z.ZodType<string>, max: number = L, min = 0) => z.array(item, 'invalid_type').min(min, 'too_few').max(max, 'too_many');
const bilingual = (max: number = T) => z.strictObject({ en: text(max), ar: text(max) });

export const CONTENT_SPECIALTY_ID_RE = /^[a-z][a-z0-9_-]{1,40}$/;
const PHOTO_CAT_ID_RE = /^[a-z][a-z0-9_-]{0,30}$/;
const WIDGET_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,40}$/;
const PLAN_CODE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * A problem-list column. `neutral` is optional (a document saved before it existed lacks it, and then a built-in column gets the built-in list when read):
 * the presets that describe a normal state ("Straight profile") rather than something to treat, which the app lists as a finding, not a problem.
 */
const problemColumnSchema = z.strictObject({
  label: maybeText(),
  presets: list(text(C)),
  neutral: list(text(C)).optional(),
});
const stepColumnSchema = z.strictObject({
  label: text(),
  presets: list(text(C)),
});
const planRowSchema = z.strictObject({ label: text(), presets: list(text(C)), why: list(text(C)) });

export const specialtyContentSchema = z.strictObject({
  id: z.string('invalid_type').regex(CONTENT_SPECIALTY_ID_RE, 'invalid_format'),
  enabled: z.boolean('invalid_type'),
  builtIn: z.boolean('invalid_type'),
  name: bilingual(),
  desc: bilingual(),
  icon: z.enum(CONTENT_ICONS, 'invalid_value'),
  titles: z.strictObject({ problem: text(), steps: text(), plan: text() }),
  caseTypes: list(text(), CONTENT_LIMITS.caseTypes.max, CONTENT_LIMITS.caseTypes.min),
  problem: z.array(problemColumnSchema, 'invalid_type').max(CONTENT_LIMITS.problemColumns.max, 'too_many'),
  steps: z
    .array(stepColumnSchema, 'invalid_type')
    .min(CONTENT_LIMITS.stepColumns.min, 'too_few')
    .max(CONTENT_LIMITS.stepColumns.max, 'too_many'),
  plan: z.array(planRowSchema, 'invalid_type').max(CONTENT_LIMITS.planRows.max, 'too_many'),
  findings: list(text()),
  cc: list(text()),
  photoCats: z
    .array(
      z.strictObject({
        id: z.string('invalid_type').regex(PHOTO_CAT_ID_RE, 'invalid_format'),
        label: text(),
        kind: z.enum(CONTENT_PHOTO_KINDS, 'invalid_value'),
      }),
      'invalid_type',
    )
    .min(CONTENT_LIMITS.photoCats.min, 'too_few')
    .max(CONTENT_LIMITS.photoCats.max, 'too_many'),
  shots: z
    .array(
      z.strictObject({
        label: text(),
        cat: z.string('invalid_type').regex(PHOTO_CAT_ID_RE, 'invalid_format'),
        icon: z.enum(CONTENT_SHOT_ICONS, 'invalid_value'),
      }),
      'invalid_type',
    )
    .max(CONTENT_LIMITS.shots.max, 'too_many'),
  widgets: list(z.string('invalid_type').regex(WIDGET_ID_RE, 'invalid_format'), CONTENT_LIMITS.widgets.max),
});
export type SpecialtyContent = z.infer<typeof specialtyContentSchema>;
export type ContentColumn = SpecialtyContent['problem'][number];
export type ContentPlanRow = SpecialtyContent['plan'][number];
export type ContentPhotoCat = SpecialtyContent['photoCats'][number];
export type ContentShot = SpecialtyContent['shots'][number];

/** Which plans may use an option: every plan, or exactly these plan codes ('trial' is the free trial). */
const accessSchema = z.union(
  [
    z.literal('all'),
    z.array(z.string('invalid_type').regex(PLAN_CODE_RE, 'invalid_format'), 'invalid_type').max(CONTENT_LIMITS.planCodes.max, 'too_many'),
  ],
  'invalid_value',
);
export type ContentAccess = z.infer<typeof accessSchema>;
const accessMap = z.record(z.string('invalid_type'), accessSchema, 'invalid_type');

const exportAccessSchema = z.strictObject({
  themes: accessMap,
  designs: accessMap,
  webStyles: accessMap,
  fonts: accessMap,
  motions: accessMap,
  arranges: accessMap,
  backgrounds: accessMap,
  /** The one-tap export styles. Optional in stored documents: ones saved before the styles existed simply lack it (= open to all). */
  exportStyles: accessMap.default({}),
});
export type ExportAccess = z.infer<typeof exportAccessSchema>;

const exportDefaultsSchema = z.strictObject({
  theme: z.string('invalid_type'),
  design: z.string('invalid_type'),
  istyle: z.string('invalid_type'),
  motion: z.string('invalid_type'),
  ifont: z.string('invalid_type'),
  arrange: z.string('invalid_type'),
  bgfx: z.string('invalid_type'),
  transition: z.string('invalid_type'),
  lang: z.enum(['en', 'ar'], 'invalid_value'),
  /** Printed on every slide / page for plans that have a watermark. */
  watermarkText: bilingual(C),
});
export type ExportDefaults = z.infer<typeof exportDefaultsSchema>;

/** The three sections an editor changes. */
const bodyShape = {
  specialties: z.strictObject({
    /** Ids in the order dentists see them. Must list every item exactly once. */
    order: z.array(z.string('invalid_type'), 'invalid_type').max(L, 'too_many'),
    items: z.record(z.string('invalid_type'), specialtyContentSchema, 'invalid_type'),
  }),
  exportAccess: exportAccessSchema,
  exportDefaults: exportDefaultsSchema,
  /**
   * The tooth-chart option trees the owner published (findings and plan, with their sub-options, marks and first-shown order). Optional and
   * additive: a document without it means the tree built into the app. See toothOptions.ts.
   */
  toothOptions: toothOptionTreeSchema.optional(),
};

const metaShape = {
  /** 0 = nothing published yet (the built-in content). */
  version: z.number('invalid_type').int('invalid_type').min(0, 'invalid_value'),
  /** ISO time the version was published; null for a draft or the built-in content. */
  publishedAt: z.string('invalid_type').nullable(),
  note: z.string('invalid_type').max(CONTENT_LIMITS.note, 'too_long'),
  /**
   * The tool ids the owner had been offered when this document was published (a snapshot of the catalogue, stamped by the server).
   * Optional and additive: a document without it is read as having seen only the original twelve tools (ORIGINAL_WIDGET_IDS).
   */
  seenWidgets: z
    .array(z.string('invalid_type').regex(WIDGET_ID_RE, 'invalid_format'), 'invalid_type')
    .max(CONTENT_LIMITS.seenWidgets.max, 'too_many')
    .optional(),
  /**
   * How far the order of the tools in this document has been brought up to the app's default order (see `TOOL_ORDER_REVISIONS`). Optional
   * and additive: a document without it is read as rev 0, so a change of the default order reaches it once. The console editor stamps it
   * when it loads a document, so any order the owner chooses after that stays his own.
   */
  orderRev: z.number('invalid_type').int('invalid_type').min(0, 'invalid_value').max(1000, 'invalid_value').optional(),
};

// ---------------------------------------------------------------- cross-checks (duplicates, references, known ids)

const lc = (s: string) => s.trim().toLowerCase();

type Ctx = z.RefinementCtx;
const add = (ctx: Ctx, path: (string | number)[], code: string) => ctx.addIssue({ code: 'custom', message: code, path });

/** Flag the second and later copies of a value (case-insensitive). Empty values are ignored. */
function noDuplicates(ctx: Ctx, basePath: (string | number)[], values: readonly string[]): void {
  const seen = new Set<string>();
  values.forEach((v, i) => {
    const k = lc(v);
    if (!k) return;
    if (seen.has(k)) add(ctx, [...basePath, i], 'duplicate');
    seen.add(k);
  });
}

function checkSpecialty(sp: SpecialtyContent, path: (string | number)[], ctx: Ctx): void {
  noDuplicates(ctx, [...path, 'caseTypes'], sp.caseTypes);
  noDuplicates(ctx, [...path, 'findings'], sp.findings);
  noDuplicates(ctx, [...path, 'cc'], sp.cc);
  noDuplicates(ctx, [...path, 'widgets'], sp.widgets);
  noDuplicates(
    ctx,
    [...path, 'problem'],
    sp.problem.map((c) => c.label),
  );
  noDuplicates(
    ctx,
    [...path, 'steps'],
    sp.steps.map((c) => c.label),
  );
  noDuplicates(
    ctx,
    [...path, 'plan'],
    sp.plan.map((r) => r.label),
  );
  sp.problem.forEach((c, i) => noDuplicates(ctx, [...path, 'problem', i, 'presets'], c.presets));
  sp.problem.forEach((c, i) => {
    // a "finding, not a problem" mark belongs to a chip the column really offers, once
    noDuplicates(ctx, [...path, 'problem', i, 'neutral'], c.neutral ?? []);
    const offered = new Set(c.presets.map(lc));
    (c.neutral ?? []).forEach((n, j) => {
      if (!offered.has(lc(n))) add(ctx, [...path, 'problem', i, 'neutral', j], 'unknown_ref');
    });
  });
  sp.steps.forEach((c, i) => noDuplicates(ctx, [...path, 'steps', i, 'presets'], c.presets));
  sp.plan.forEach((r, i) => {
    noDuplicates(ctx, [...path, 'plan', i, 'presets'], r.presets);
    noDuplicates(ctx, [...path, 'plan', i, 'why'], r.why);
  });
  // Duplicate category ids are reported on the row itself (not on a made-up "id" path segment).
  const seen = new Set<string>();
  sp.photoCats.forEach((c, i) => {
    if ((RESERVED_PHOTO_CAT_IDS as readonly string[]).includes(c.id)) add(ctx, [...path, 'photoCats', i, 'id'], 'reserved');
    const k = lc(c.id);
    if (seen.has(k)) add(ctx, [...path, 'photoCats', i, 'id'], 'duplicate');
    seen.add(k);
  });
  noDuplicates(
    ctx,
    [...path, 'photoCats'],
    sp.photoCats.map((c) => c.label),
  );
  noDuplicates(
    ctx,
    [...path, 'shots'],
    sp.shots.map((s) => s.label),
  );
  const cats = new Set(sp.photoCats.map((c) => c.id));
  sp.shots.forEach((s, i) => {
    if (!cats.has(s.cat)) add(ctx, [...path, 'shots', i, 'cat'], 'unknown_ref');
  });
}

type ContentBody = { [K in Exclude<keyof typeof bodyShape, 'toothOptions'>]: z.infer<(typeof bodyShape)[K]> } & { seenWidgets?: string[] | undefined; toothOptions?: ToothOptionTree | undefined };

function refineBody(doc: ContentBody, ctx: Ctx): void {
  if (doc.seenWidgets) noDuplicates(ctx, ['seenWidgets'], doc.seenWidgets);
  // ---- specialties
  const { order, items } = doc.specialties;
  const keys = Object.keys(items);
  const inOrder = new Set<string>();
  order.forEach((id, i) => {
    if (!(id in items)) add(ctx, ['specialties', 'order', i], 'unknown_ref');
    else if (inOrder.has(id)) add(ctx, ['specialties', 'order', i], 'duplicate');
    inOrder.add(id);
  });
  for (const k of keys) if (!inOrder.has(k)) add(ctx, ['specialties', 'order'], 'order_mismatch');
  for (const k of keys) {
    const sp = items[k]!;
    if (sp.id !== k) add(ctx, ['specialties', 'items', k, 'id'], 'id_mismatch');
    checkSpecialty(sp, ['specialties', 'items', k], ctx);
  }
  if (keys.length > 0 && !keys.some((k) => items[k]!.enabled)) add(ctx, ['specialties', 'order'], 'no_enabled_specialty');
  if (keys.length === 0) add(ctx, ['specialties', 'order'], 'no_enabled_specialty');

  // ---- export access: only ids the app really has; no repeated plan codes
  for (const kind of EXPORT_ACCESS_KINDS) {
    const known = EXPORT_CATALOG[kind] as Record<string, string>;
    for (const [id, access] of Object.entries(doc.exportAccess[kind] ?? {})) {
      if (!(id in known)) add(ctx, ['exportAccess', kind, id], 'unknown_id');
      else if (access !== 'all') noDuplicates(ctx, ['exportAccess', kind, id], access);
    }
  }

  // ---- defaults must be designs that exist
  const d = doc.exportDefaults;
  const check = (field: keyof ExportDefaults, catalog: Record<string, string>) => {
    if (!((d[field] as string) in catalog)) add(ctx, ['exportDefaults', field], 'unknown_id');
  };
  check('theme', EXPORT_CATALOG.themes);
  check('design', EXPORT_CATALOG.designs);
  check('istyle', EXPORT_CATALOG.webStyles);
  check('motion', EXPORT_CATALOG.motions);
  check('ifont', EXPORT_CATALOG.fonts);
  check('arrange', EXPORT_CATALOG.arranges);
  check('bgfx', EXPORT_CATALOG.backgrounds);
  check('transition', EXPORT_CATALOG.transitions);
  const wm = d.watermarkText;
  if (wm.en.length > C || wm.ar.length > C) add(ctx, ['exportDefaults', 'watermarkText'], 'too_long');
}

/** A published (or built-in) content document. */
export const contentDocSchema = z.strictObject({ ...bodyShape, ...metaShape }).superRefine(refineBody);
export type ContentDoc = z.infer<typeof contentDocSchema>;

/**
 * What an editor sends when saving a draft: the three sections; the version fields are optional here because the
 * server always sets them itself.
 */
export const contentDraftInputSchema = z
  .strictObject({
    ...bodyShape,
    version: metaShape.version.optional(),
    publishedAt: metaShape.publishedAt.optional(),
    note: metaShape.note.optional(),
    seenWidgets: metaShape.seenWidgets,
    orderRev: metaShape.orderRev,
  })
  .superRefine(refineBody);

/** Response of GET /v1/content (the published document as dentists' apps receive it). */
export interface ContentResponse {
  version: number;
  doc: ContentDoc;
}

// ---------------------------------------------------------------- validation with path-coded issues

export const CONTENT_ISSUE_CODES = [
  'required',
  'too_long',
  'too_many',
  'too_few',
  'duplicate',
  'unknown_key',
  'unknown_ref',
  'unknown_id',
  'invalid_type',
  'invalid_format',
  'invalid_value',
  'reserved',
  'id_mismatch',
  'order_mismatch',
  'no_enabled_specialty',
] as const;
export type ContentIssueCode = (typeof CONTENT_ISSUE_CODES)[number];

export interface ContentIssue {
  /** Dotted path into the document, e.g. `specialties.items.ortho.problem.2.presets.5`. */
  path: string;
  code: ContentIssueCode;
  /** English sentence for the editor to show (the code is what to translate). */
  message: string;
}

const MESSAGES: Record<ContentIssueCode, string> = {
  required: 'This cannot be empty.',
  too_long: 'This is too long.',
  too_many: 'There are too many items in this list.',
  too_few: 'There are too few items in this list.',
  duplicate: 'This appears twice in the same list.',
  unknown_key: 'This field is not allowed.',
  unknown_ref: 'This refers to something that does not exist.',
  unknown_id: 'This is not a design the app has.',
  invalid_type: 'This has the wrong type.',
  invalid_format: 'This is not written in an allowed way.',
  invalid_value: 'This is not an allowed value.',
  reserved: 'This id is reserved by the app.',
  id_mismatch: 'The id does not match its key.',
  order_mismatch: 'Every specialty must appear exactly once in the order.',
  no_enabled_specialty: 'At least one specialty must be enabled.',
};

export const describeContentIssue = (code: ContentIssueCode): string => MESSAGES[code];

/** The checks of the tooth-option tree (toothOptions.ts) say which rule broke; the console has a sentence for each of these codes. */
const TOOTH_OPTION_CODES: Record<string, ContentIssueCode> = {
  tooth_options_invalid: 'invalid_value',
  tooth_options_too_long: 'too_long',
  tooth_options_too_many: 'too_many',
  tooth_options_id_invalid: 'invalid_format',
  tooth_options_duplicate: 'duplicate',
  tooth_options_too_deep: 'invalid_value',
  tooth_options_child_id: 'invalid_format',
  tooth_options_shape_invalid: 'invalid_value',
  tooth_options_builtin_missing: 'required',
  tooth_options_first_unknown: 'unknown_ref',
};

function codeOf(issue: z.core.$ZodIssue): ContentIssueCode {
  switch (issue.code) {
    case 'custom':
      return (CONTENT_ISSUE_CODES as readonly string[]).includes(issue.message) ? (issue.message as ContentIssueCode) : (TOOTH_OPTION_CODES[issue.message] ?? 'invalid_value');
    case 'unrecognized_keys':
      return 'unknown_key';
    case 'too_big':
      return issue.origin === 'array' ? 'too_many' : issue.origin === 'string' ? 'too_long' : 'invalid_value';
    case 'too_small':
      return issue.origin === 'array' ? 'too_few' : issue.origin === 'string' ? 'required' : 'invalid_value';
    case 'invalid_type':
      return 'invalid_type';
    case 'invalid_format':
      return 'invalid_format';
    default: {
      const m = issue.message;
      return (CONTENT_ISSUE_CODES as readonly string[]).includes(m) ? (m as ContentIssueCode) : 'invalid_value';
    }
  }
}

function toIssues(error: z.ZodError): ContentIssue[] {
  const out: ContentIssue[] = [];
  const seen = new Set<string>();
  const push = (path: PropertyKey[], code: ContentIssueCode) => {
    const p = path.map(String).join('.');
    const key = `${p}|${code}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ path: p, code, message: MESSAGES[code] });
  };
  for (const issue of error.issues) {
    // Prefer the specific message a field declared ('too_long', 'required' ...) over the generic zod code.
    const declared = (CONTENT_ISSUE_CODES as readonly string[]).includes(issue.message) ? (issue.message as ContentIssueCode) : null;
    if (issue.code === 'unrecognized_keys') {
      for (const k of issue.keys) push([...issue.path, k], 'unknown_key');
    } else {
      push(issue.path, declared ?? codeOf(issue));
    }
  }
  return out;
}

export type ParseContentResult = { ok: true; doc: ContentDoc; issues: [] } | { ok: false; issues: ContentIssue[] };

/** Validate a document (a published one; version fields are required). On success the trimmed, normalised document is returned. */
export function parseContent(input: unknown): ParseContentResult {
  const r = contentDocSchema.safeParse(input);
  return r.success ? { ok: true, doc: r.data as ContentDoc, issues: [] } : { ok: false, issues: toIssues(r.error) };
}

/** Validate what an editor sends as a draft (version fields optional; they are normalised: version, publishedAt, note filled in). */
export function parseContentDraft(input: unknown, fallbackVersion = 0): ParseContentResult {
  const r = contentDraftInputSchema.safeParse(input);
  if (!r.success) return { ok: false, issues: toIssues(r.error) };
  const d = r.data;
  const doc: ContentDoc = {
    version: d.version ?? fallbackVersion,
    publishedAt: d.publishedAt ?? null,
    note: d.note ?? '',
    specialties: d.specialties,
    exportAccess: d.exportAccess,
    exportDefaults: d.exportDefaults,
    ...(d.seenWidgets ? { seenWidgets: d.seenWidgets } : {}),
    ...(d.orderRev !== undefined ? { orderRev: d.orderRev } : {}),
    ...(d.toothOptions ? { toothOptions: d.toothOptions } : {}),
  };
  return { ok: true, doc, issues: [] };
}

/** All problems in a document, path-coded; an empty list means it is valid. */
export function validateContent(input: unknown): ContentIssue[] {
  return parseContent(input).issues;
}

// ---------------------------------------------------------------- helpers for the app and the editor

/**
 * May a dentist on `planCode` use this export design? A design (or a whole section) the document does not mention is
 * open to everyone, and so is a missing document (the app before its first download).
 */
export function contentAllows(
  doc: Pick<ContentDoc, 'exportAccess'> | null | undefined,
  kind: ExportAccessKind,
  id: string,
  planCode: string,
): boolean {
  const access = doc?.exportAccess?.[kind]?.[id];
  if (access === undefined || access === 'all') return true;
  return access.includes(planCode);
}

/** The specialties dentists see: enabled ones, in the published order. */
export function enabledSpecialties(doc: Pick<ContentDoc, 'specialties'>): SpecialtyContent[] {
  const { order, items } = doc.specialties;
  return order.map((id) => items[id]).filter((s): s is SpecialtyContent => !!s && s.enabled);
}

// ---------------------------------------------------------------- rolling new tools out to published content

/**
 * The tools this document has "seen": the snapshot stamped when it was published, or - for a document that has none - the original
 * twelve. A tool that is not in this set was added to the app after the owner last published.
 */
export function seenToolIds(doc: Pick<ContentDoc, 'seenWidgets'>): Set<string> {
  return new Set(doc.seenWidgets ?? ORIGINAL_WIDGET_IDS);
}

/** True when the document has already seen every tool of the catalogue (nothing new can be rolled out to it). */
export function seenWholeCatalogue(doc: Pick<ContentDoc, 'seenWidgets'>): boolean {
  const seen = seenToolIds(doc);
  return WIDGET_CATALOGUE.every((w) => seen.has(w.id));
}

/** Does `draft` record tools as seen that the published version has not? Then publishing it is a change even if the content looks the same. */
export function recordsNewSeen(draft: Pick<ContentDoc, 'seenWidgets'>, published: Pick<ContentDoc, 'seenWidgets'>): boolean {
  const before = seenToolIds(published);
  for (const id of seenToolIds(draft)) if (!before.has(id)) return true;
  return false;
}

/** The document with its seen snapshot set to the whole catalogue (plus anything it already listed). The server does this when it publishes. */
export function stampSeenWidgets<T extends Pick<ContentDoc, 'seenWidgets'>>(doc: T): T {
  const all = new Set<string>([...(doc.seenWidgets ?? ORIGINAL_WIDGET_IDS), ...KNOWN_WIDGET_IDS]);
  return { ...doc, seenWidgets: [...all] };
}

/**
 * The default tools of each BUILT-IN specialty that the document has never seen and that its specialty does not list: the ones the app
 * added after the owner published. A tool the owner removed is not here as long as it was seen (every publish records the whole
 * catalogue as seen). Custom specialties (not built in) and ones the app has no default for are never touched.
 * Result: specialty id -> tool ids, only for specialties that gain something.
 */
export function newDefaultTools(doc: Pick<ContentDoc, 'specialties' | 'seenWidgets'>): Record<string, string[]> {
  const seen = seenToolIds(doc);
  const known = new Set<string>(KNOWN_WIDGET_IDS);
  const out: Record<string, string[]> = {};
  for (const [id, item] of Object.entries(doc.specialties.items)) {
    const defaults = DEFAULT_SPECIALTY_ITEMS[id];
    if (!item.builtIn || !defaults) continue;
    const have = new Set(item.widgets);
    const room = Math.max(0, CONTENT_LIMITS.widgets.max - item.widgets.length);
    const gain = defaults.widgets.filter((w) => known.has(w) && !seen.has(w) && !have.has(w)).slice(0, room);
    if (gain.length > 0) out[id] = gain;
  }
  return out;
}

export interface RolloutResult<T> {
  doc: T;
  /** Specialty id -> the tool ids that were added to it (empty when nothing was). */
  added: Record<string, string[]>;
  /** Built-in specialties the document did not have at all and that were added whole (see `withNewBuiltInSpecialties`). */
  specialtiesAdded: string[];
}

/**
 * The built-in specialties of the app that a published document does not hold at all: the app gained them after the owner last published (the
 * 15th, Full-mouth rehabilitation, is the first). A built-in specialty can be switched off in the console but never deleted, so one that is
 * missing from both `items` and `order` was never seen by the owner. Ids in the app's own order.
 */
export function newBuiltInSpecialties(doc: Pick<ContentDoc, 'specialties'>): string[] {
  const { items, order } = doc.specialties;
  return DEFAULT_SPECIALTY_ORDER.filter((id) => !Object.hasOwn(items, id) && !order.includes(id) && Object.hasOwn(DEFAULT_SPECIALTY_ITEMS, id));
}

/**
 * Add the built-in specialties the document lacks, enabled and complete, each right after the specialty that comes before it in the app's own
 * order (at the start when none of those is in the document). The owner's order of the others is kept. When nothing is missing the SAME document
 * is returned. Pure; the input is never changed.
 */
export function withNewBuiltInSpecialties<T extends Pick<ContentDoc, 'specialties'>>(doc: T): { doc: T; added: string[] } {
  const added = newBuiltInSpecialties(doc);
  if (added.length === 0) return { doc, added };
  const items = { ...doc.specialties.items };
  const order = [...doc.specialties.order];
  for (const id of added) {
    items[id] = structuredClone(DEFAULT_SPECIALTY_ITEMS[id]!);
    let at = 0;
    for (let i = DEFAULT_SPECIALTY_ORDER.indexOf(id) - 1; i >= 0; i--) {
      const before = order.indexOf(DEFAULT_SPECIALTY_ORDER[i]!);
      if (before >= 0) {
        at = before + 1;
        break;
      }
    }
    order.splice(at, 0, id);
  }
  return { doc: { ...doc, specialties: { ...doc.specialties, order, items } }, added };
}

/**
 * Apply `newDefaultTools`: append the new default tools to the built-in specialties of a published document and record the whole
 * catalogue as seen (so a tool the owner then removes and publishes is not added again). Built-in specialties the document does not hold at
 * all are added first (`withNewBuiltInSpecialties`). When nothing is new the SAME document object is returned untouched. Pure; the input is
 * never changed.
 */
export function withNewDefaultTools<T extends Pick<ContentDoc, 'specialties' | 'seenWidgets'>>(source: T): RolloutResult<T> {
  // A built-in specialty the document lacks comes first, whole, with its default tools (so none of them is "added" a second time below).
  const whole = withNewBuiltInSpecialties(source);
  const doc = whole.doc;
  const added = newDefaultTools(doc);
  const ids = Object.keys(added);
  if (ids.length === 0) return { doc, added, specialtiesAdded: whole.added };
  const items = { ...doc.specialties.items };
  for (const id of ids) items[id] = { ...items[id]!, widgets: [...items[id]!.widgets, ...added[id]!] };
  return { doc: stampSeenWidgets({ ...doc, specialties: { ...doc.specialties, items } }), added, specialtiesAdded: whole.added };
}

/**
 * Changes of the app's DEFAULT order of tools in a built-in specialty. Each reaches a published document once: when the document's
 * `orderRev` is below `rev` and its tools still stand in the old order ( `before` immediately followed by `tool` ), the two swap places so that
 * `tool` comes first. A document that already has the order the owner wants (or one that was stamped since) is left alone.
 * Append a new line for a new change; never edit a line that has shipped.
 */
export const TOOL_ORDER_REVISIONS: readonly { rev: number; specialty: string; tool: string; before: string }[] = [
  // Orthodontics: the cephalogram comes first, so the orthodontic analysis can fill its skeletal rows from it.
  { rev: 1, specialty: 'ortho', tool: 'ceph', before: 'orthoAnalysis' },
];

/** The newest revision of the table: what a document is stamped with once it is up to date. */
export const CURRENT_ORDER_REV: number = Math.max(0, ...TOOL_ORDER_REVISIONS.map((r) => r.rev));

/**
 * Apply `TOOL_ORDER_REVISIONS` to a document and stamp it with `orderRev`. A swap happens only for the BUILT-IN specialty named in the table,
 * only when `orderRev` is below the revision, and only when the two tools stand next to each other in the old order. When the document is
 * already up to date the SAME object is returned. Pure; the input is never changed.
 */
export function withToolOrder<T extends Pick<ContentDoc, 'specialties'> & { orderRev?: number | undefined }>(doc: T): T {
  const have = doc.orderRev ?? 0;
  if (have >= CURRENT_ORDER_REV) return doc;
  let items = doc.specialties.items;
  for (const step of TOOL_ORDER_REVISIONS) {
    if (step.rev <= have) continue;
    const item = Object.hasOwn(items, step.specialty) ? items[step.specialty] : undefined;
    if (!item?.builtIn || item.id !== step.specialty) continue;
    const at = item.widgets.indexOf(step.before);
    if (at < 0 || item.widgets[at + 1] !== step.tool) continue;
    const widgets = [...item.widgets];
    widgets[at] = step.tool;
    widgets[at + 1] = step.before;
    items = { ...items, [step.specialty]: { ...item, widgets } };
  }
  return { ...doc, specialties: items === doc.specialties.items ? doc.specialties : { ...doc.specialties, items }, orderRev: CURRENT_ORDER_REV };
}

/** The top-level keys of a content document. */
const DOC_KEYS: ReadonlySet<string> = new Set([...Object.keys(bodyShape), ...Object.keys(metaShape)]);

/**
 * A document as the dentist's app reads it: any top-level key this version of the app does not know is left out first, so a newer
 * document (one carrying a key added after this app was built) is still read instead of being turned away by the strict check.
 */
export function readablePublished(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k]) => DOC_KEYS.has(k)));
}

/** A valid, mostly empty specialty for the editor's "New specialty" button. */
export function newSpecialtyContent(id: string): SpecialtyContent {
  return {
    id,
    enabled: false,
    builtIn: false,
    name: { en: 'New specialty', ar: 'تخصص جديد' },
    desc: { en: 'Describe this specialty', ar: 'صف هذا التخصص' },
    icon: 'stethoscope',
    titles: { problem: 'Problem list', steps: 'Treatment steps', plan: 'Treatment plan' },
    caseTypes: ['New case'],
    problem: [],
    steps: [{ label: 'Treatment', presets: [] }],
    plan: [],
    findings: [],
    cc: [],
    photoCats: [
      { id: 'extraoral', label: 'Extraoral', kind: 'face' },
      { id: 'intraoral', label: 'Intraoral', kind: 'intra' },
    ],
    shots: [],
    widgets: [],
  };
}

export interface ContentDiffSummary {
  specialtiesAdded: number;
  specialtiesRemoved: number;
  specialtiesChanged: number;
  /** Ids of the specialties counted above (so the audit trail and the editor can name them). */
  added: string[];
  removed: string[];
  changed: string[];
  orderChanged: boolean;
  accessChanged: boolean;
  defaultsChanged: boolean;
  /** The tooth-chart options (the published tree) changed. */
  toothOptionsChanged: boolean;
}

/** Key order never matters when comparing. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** A compact "what changed" between two documents (used for the audit trail and the publish screen). */
export function diffContent(
  before: Pick<ContentDoc, 'specialties' | 'exportAccess' | 'exportDefaults' | 'toothOptions'>,
  after: Pick<ContentDoc, 'specialties' | 'exportAccess' | 'exportDefaults' | 'toothOptions'>,
): ContentDiffSummary {
  const b = before.specialties.items;
  const a = after.specialties.items;
  const added = Object.keys(a).filter((k) => !(k in b));
  const removed = Object.keys(b).filter((k) => !(k in a));
  const changed = Object.keys(a).filter((k) => k in b && stable(a[k]) !== stable(b[k]));
  return {
    specialtiesAdded: added.length,
    specialtiesRemoved: removed.length,
    specialtiesChanged: changed.length,
    added,
    removed,
    changed,
    orderChanged: stable(before.specialties.order) !== stable(after.specialties.order),
    accessChanged: stable(before.exportAccess) !== stable(after.exportAccess),
    defaultsChanged: stable(before.exportDefaults) !== stable(after.exportDefaults),
    toothOptionsChanged: stable(before.toothOptions ?? null) !== stable(after.toothOptions ?? null),
  };
}

/** Same content (ignoring version, time and note)? */
export function sameContent(
  x: Pick<ContentDoc, 'specialties' | 'exportAccess' | 'exportDefaults' | 'toothOptions'>,
  y: Pick<ContentDoc, 'specialties' | 'exportAccess' | 'exportDefaults' | 'toothOptions'>,
): boolean {
  return (
    stable({ s: x.specialties, a: x.exportAccess, d: x.exportDefaults, t: x.toothOptions ?? null }) ===
    stable({ s: y.specialties, a: y.exportAccess, d: y.exportDefaults, t: y.toothOptions ?? null })
  );
}

// ---------------------------------------------------------------- API shapes (Owner Console)

export interface ContentDraftResponse {
  doc: ContentDoc;
  /** Where `doc` came from: an unpublished draft, the latest published version, or the built-in content. */
  source: 'draft' | 'published' | 'builtin';
  /** The latest published version (0 = nothing published yet). */
  publishedVersion: number;
  /** True when the draft differs from the published content (there is something to publish). */
  dirty: boolean;
  updatedAt: string | null;
  updatedBy: { id: string; name: string } | null;
}

export interface ContentVersionRow {
  version: number;
  note: string;
  publishedBy: { id: string; name: string } | null;
  publishedAt: string;
  /** Set when this version was made by rolling back to an earlier one. */
  isRollbackOf: number | null;
}

export const publishContentSchema = z.strictObject({
  note: z.string('note_invalid').trim().max(CONTENT_LIMITS.note, 'note_invalid').default(''),
});
export const rollbackContentSchema = z.strictObject({
  version: z.number('version_invalid').int('version_invalid').min(1, 'version_invalid'),
  note: z.string('note_invalid').trim().max(CONTENT_LIMITS.note, 'note_invalid').optional(),
});

// ---------------------------------------------------------------- the built-in content

/** What every new case starts with, and the line printed on watermarked exports, until the owner changes them. */
export const BUILTIN_EXPORT_DEFAULTS: ExportDefaults = {
  theme: 'teal',
  design: 'cards',
  istyle: 'aurora',
  motion: 'flow',
  ifont: 'auto',
  arrange: 'cards',
  bgfx: 'plain',
  transition: 'fade',
  lang: 'en',
  watermarkText: { en: 'Made with CaseCapture', ar: 'صُنع بواسطة CaseCapture' },
};

/**
 * The content as it is built into the app (version 0): every specialty enabled, every design open to every plan.
 * The server serves this until the owner publishes something, and the app falls back to it offline on first run.
 * Returns a fresh copy each time, so callers may edit it.
 */
export function defaultContentDoc(): ContentDoc {
  const exportAccess = Object.fromEntries(
    EXPORT_ACCESS_KINDS.map((kind) => [kind, Object.fromEntries(Object.keys(EXPORT_CATALOG[kind]).map((id) => [id, 'all' as const]))]),
  ) as ExportAccess;
  return structuredClone({
    version: 0,
    publishedAt: null,
    note: '',
    specialties: { order: DEFAULT_SPECIALTY_ORDER, items: DEFAULT_SPECIALTY_ITEMS },
    exportAccess,
    exportDefaults: BUILTIN_EXPORT_DEFAULTS,
  });
}
