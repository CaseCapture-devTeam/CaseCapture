/**
 * Jaw joint exam (`tmdExam`): openings, movements, joint sounds, palpation and "consistent with" impressions (DC/TMD examination).
 * The wording is never stronger than "consistent with".
 */
import { both, type Band, type GroupNote, type NumberField, type SelectField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (widget: NormRow['widget'], key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget, key, measure, unit, normal, rules, source, notes });

/* ============================================================ jaw joint (TMD) exam */

export const TMD = {
  /** Unassisted maximum opening (mm): under `limited` is limited, under `borderline` is borderline. */
  opening: { limited: 35, borderline: 40 },
  /** Assisted opening (mm): under this is the limited-opening criterion of the DC/TMD. */
  assistedLimited: 40,
  /** Lateral and protrusive movements (mm): under these is reduced. */
  lateralMin: 7,
  protrusiveMin: 6,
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
  source: 'Okeson, Management of Temporomandibular Disorders and Occlusion, 8th ed. 2019',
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
      suggest: [problem('Diagnosis (DC/TMD)', 'Myalgia'), plan('Diagnosis', 'Myalgia')],
    });
  }
  if (list('jointFamiliar').length) {
    notes.push({
      key: 'arthralgia',
      tone: 'flag',
      label,
      text: both('Arthralgia (DC/TMD): familiar pain on palpation of the lateral pole. The history criterion, joint pain modified by movement or function, must also be met', 'ألم مفصلي (DC/TMD): ألم مألوف عند جس القطب الجانبي. ويجب أيضًا تحقق معيار القصة: ألم المفصل يتأثر بالحركة أو الوظيفة'),
      suggest: [problem('Diagnosis (DC/TMD)', 'Arthralgia'), plan('Diagnosis', 'Arthralgia')],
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
  sections: [
    { id: 'movement', title: both('Movement', 'الحركة'), fields: [PAIN_FREE, MAX_OPEN, ASSISTED, LATERAL_R, LATERAL_L, PROTRUSIVE, PATTERN] },
    { id: 'sounds', title: both('Joint sounds', 'أصوات المفصل'), fields: [SOUND_R, SOUND_L] },
    { id: 'palpation', title: both('Palpation', 'الجس'), fields: [MUSCLE_PAIN, MUSCLE_FAMILIAR, JOINT_PAIN, JOINT_FAMILIAR] },
    { id: 'history', title: both('Pain and habits', 'الألم والعادات'), fields: [PAIN_SCORE, HEADACHE, PARAFUNCTION] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: TMD_SCHEMA,
  norms: {
    title: 'Jaw joint exam (`tmdExam`)',
    order: 100,
    rows: [
      ...describeSections('tmdExam', TMD_SCHEMA.sections),
      row('tmdExam', 'impressions', 'Impressions (“consistent with …”)', '', '', [
        rule('familiar pain on a masseter or temporalis', 'Consistent with myalgia (examination part of the DC/TMD criteria)', 'flag', ['Problem · Diagnosis (DC/TMD): Myalgia', 'Plan · Diagnosis: Myalgia']),
        rule('familiar pain on a joint’s lateral pole', 'Consistent with arthralgia', 'flag', ['Problem · Diagnosis (DC/TMD): Arthralgia', 'Plan · Diagnosis: Arthralgia']),
        rule(`assisted opening < ${TMD.assistedLimited} mm`, 'The limited-opening criterion of disc displacement without reduction', 'flag'),
      ], DCTMD, ['The wording is never stronger than “consistent with”; the history criteria of the DC/TMD are the dentist’s to confirm and are said so in the sentence.']),
    ],
    confirm: [
      { item: 'Opening and movement limits', question: 'Unassisted opening under 35 mm limited, 35–40 borderline; assisted under 40 mm (DC/TMD); lateral under 7 mm and protrusive under 6 mm reduced. Agree?' },
      { item: 'Pain bands', question: 'Pain 1–4 mild, 5–6 moderate, 7–10 severe (Serlin 1995). Agree?' },
    ],
    notes: {
      'tmdExam.maxOpening': 'Please confirm 35 / 40 mm for unassisted opening.',
    },
  },
});
