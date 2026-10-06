/**
 * Periodontal screening (`bpeScreen`): a code 0–4 for each of the six sextants (Basic Periodontal Examination), furcation (*) and the
 * highest code with the suggested next step. A SCREEN, not a diagnosis. The codes and the guidance follow the British Society of
 * Periodontology (BSP, Basic Periodontal Examination guidelines, January 2019); the sentences are the app's own.
 */
import { both, type ComputedField, type GroupNote, type L10n, type ReadContext, type SelectField, type WidgetSchema } from '../schema';
import { hasRoot, parseToothChart } from '../teeth/model';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';

const BSP = 'British Society of Periodontology, Basic Periodontal Examination (BPE) guidelines, January 2019 (https://www.bsperio.org.uk/assets/downloads/BSP_BPE_Guidelines_2019.pdf); the descriptions are the app’s own words';
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

/** The six sextants of the BPE and the teeth each one covers (third molars only when a first or second molar is missing). */
export const SEXTANTS = [
  { key: 'ur', label: both('Upper right (17–14)', 'العلوي الأيمن (17–14)') },
  { key: 'ua', label: both('Upper front (13–23)', 'العلوي الأمامي (13–23)') },
  { key: 'ul', label: both('Upper left (24–27)', 'العلوي الأيسر (24–27)') },
  { key: 'lr', label: both('Lower right (47–44)', 'السفلي الأيمن (47–44)') },
  { key: 'la', label: both('Lower front (43–33)', 'السفلي الأمامي (43–33)') },
  { key: 'll', label: both('Lower left (34–37)', 'السفلي الأيسر (34–37)') },
] as const;

/** What each code means (own words) and what to do next, after BSP 2019. */
export const BPE_CODES: readonly { code: 0 | 1 | 2 | 3 | 4; meaning: L10n; next: L10n }[] = [
  {
    code: 0,
    meaning: both('0: healthy; pockets under 3.5 mm, no bleeding, no calculus or overhang', '0: سليم؛ جيوب أقل من 3.5 مم دون نزف أو جير أو حواف زائدة'),
    next: both('No periodontal treatment needed. Record the BPE at every routine examination.', 'لا حاجة لعلاج لثوي. سجّل BPE في كل فحص دوري.'),
  },
  {
    code: 1,
    meaning: both('1: bleeding on probing; pockets under 3.5 mm, no calculus or overhang', '1: نزف عند الجس؛ جيوب أقل من 3.5 مم دون جير أو حواف زائدة'),
    next: both('Oral hygiene instruction. Record the BPE at every routine examination.', 'تعليمات العناية بالفم. سجّل BPE في كل فحص دوري.'),
  },
  {
    code: 2,
    meaning: both('2: calculus or an overhanging restoration edge; pockets under 3.5 mm', '2: جير أو حافة حشوة زائدة؛ جيوب أقل من 3.5 مم'),
    next: both('Oral hygiene instruction, and removal of everything that holds plaque: all calculus above and below the gum, overhangs.', 'تعليمات العناية بالفم، وإزالة كل ما يحتجز اللويحة: كل الجير فوق اللثة وتحتها والحواف الزائدة.'),
  },
  {
    code: 3,
    meaning: both('3: pocket 3.5 to 5.5 mm (the black band of the probe is partly hidden)', '3: جيب 3.5 إلى 5.5 مم (الشريط الأسود للمسبار مخفي جزئيًا)'),
    next: both('As for code 2, plus root surface debridement where needed. After this first treatment record a 6-point pocket chart of that sextant. Radiographs of the sextant should be available.', 'كما في الرمز 2، مع تنظيف أسطح الجذور عند الحاجة. بعد هذا العلاج الأول سجّل مخطط جيوب بست نقاط لهذا السدس. ويجب توفر أشعة للسدس.'),
  },
  {
    code: 4,
    meaning: both('4: pocket deeper than 5.5 mm (the black band disappears)', '4: جيب أعمق من 5.5 مم (يختفي الشريط الأسود)'),
    next: both('Oral hygiene instruction and root surface debridement. Record a 6-point pocket chart of the whole mouth, with radiographs, and consider more complex treatment or referral to a specialist.', 'تعليمات العناية بالفم وتنظيف أسطح الجذور. سجّل مخطط جيوب بست نقاط للفم كله مع أشعة، وفكّر في علاج أكثر تعقيدًا أو إحالة إلى أخصائي.'),
  },
];

const sextantField = (key: string, label: L10n): SelectField => ({
  kind: 'select',
  key,
  abbr: key.toUpperCase(),
  label,
  source: BSP,
  docRules: ['Record the highest code found in the sextant. A sextant needs at least 2 teeth to be recorded; leave it empty when it has fewer. Third molars are left out unless a first or second molar is missing.', 'This is the adult BPE. Under 18 the BSP gives a separate, simplified method in its own document; and the BPE is not used around implants (4 or 6-point pocket charting is used there). A quiet prompt says so when the case shows it.'],
  options: BPE_CODES.map((c) => ({ value: String(c.code), label: c.meaning, tone: c.code === 0 ? ('normal' as const) : c.code >= 3 ? ('flag' as const) : undefined })),
});

const FURCATION: SelectField = {
  kind: 'select',
  key: 'furcation',
  abbr: '*',
  label: both('Sextants with a furcation involvement (*)', 'أسداس فيها إصابة تشعب (*)'),
  multi: true,
  source: BSP,
  docRules: ['The probe enters the furcation of a multi-rooted tooth: write the code and the asterisk (for example 3*). Flagged: treat according to the sextant’s code and think about more complex treatment or a specialist.'],
  options: SEXTANTS.map((s) => ({ value: s.key, label: s.label, tone: 'flag' as const })),
};

const highestOf = (v: Record<string, number | undefined>): number | undefined => {
  const codes = SEXTANTS.map((s) => v[s.key]).filter((c): c is number => typeof c === 'number');
  return codes.length ? Math.max(...codes) : undefined;
};

const HIGHEST: ComputedField = {
  kind: 'computed',
  key: 'highest',
  abbr: 'Highest',
  label: both('Highest code and the suggested next step', 'أعلى رمز والخطوة التالية المقترحة'),
  min: 0,
  max: 4,
  decimals: 0,
  readOnly: true,
  from: SEXTANTS.map((s) => s.key),
  inputs: Object.fromEntries(SEXTANTS.map((s) => [s.key, { key: s.key, type: 'choice' as const, optional: true }])),
  // The six sextants are choices: read their codes through the typed inputs.
  compute: (_v, x) => highestOf(Object.fromEntries(SEXTANTS.map((s) => [s.key, typeof x[s.key] === 'string' ? Number(x[s.key]) : undefined]))),
  source: BSP,
  docRules: ['The highest of the six sextant codes. Screening only: it says what examination to do next, not what the diagnosis is.'],
  bands: [
    { when: { lt: 1 }, label: BPE_CODES[0].next, tone: 'normal' },
    { when: { gte: 1, lt: 2 }, label: BPE_CODES[1].next, tone: 'high', suggest: [problem('Findings', 'Gingivitis')] },
    { when: { gte: 2, lt: 3 }, label: BPE_CODES[2].next, tone: 'high', suggest: [problem('Findings', 'Calculus')] },
    { when: { gte: 3, lt: 4 }, label: BPE_CODES[3].next, tone: 'flag', suggest: [plan('Diagnosis', 'Periodontal disease')] },
    { when: { gte: 4 }, label: BPE_CODES[4].next, tone: 'flag', suggest: [plan('Diagnosis', 'Periodontal disease')] },
  ],
};

/**
 * Quiet prompts (form only, never on a slide), both from the BSP 2019 guidance (read in the PDF):
 *  - under 18 the BSP has a separate, simplified document for younger patients: this form is the adult BPE;
 *  - the BPE should not be used around implants (4 or 6-point pocket charting is used there).
 */
export function bpeReview(_data: Record<string, unknown>, ctx?: ReadContext): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const age = ctx?.patient?.ageYears;
  if (age !== undefined && age < 18) {
    notes.push({
      key: 'under18',
      tone: 'info',
      text: both(
        'Under 18 the BSP uses a separate, simplified BPE (its own document for younger patients): this form is the adult BPE, so read the codes with that in mind',
        'دون 18 سنة تعتمد BSP فحص BPE مبسطًا ومستقلًا (في وثيقة خاصة بالمرضى الأصغر سنًا): هذا النموذج هو BPE للبالغين، فاقرأ الرموز بناءً على ذلك',
      ),
    });
  }
  const chart = ctx?.external?.('teeth', 'chart');
  if (chart && typeof chart === 'object' && Object.values(parseToothChart(chart).teeth).some((t) => hasRoot(t.status, 'implant'))) {
    notes.push({
      key: 'implants',
      tone: 'info',
      text: both(
        'The BSP says the BPE is not used around implants: probe an implant with a 4 or 6-point pocket chart instead, and leave it out of the sextant code',
        'تقول BSP إن BPE لا يُستعمل حول الزرعات: افحص الزرعة بمخطط جيوب بأربع أو ست نقاط، واتركها خارج رمز السدس',
      ),
    });
  }
  return notes;
}

export const BPE_SCHEMA: WidgetSchema = {
  id: 'bpeScreen',
  version: 1,
  title: both('Gum screening (BPE)', 'فحص اللثة السريع (BPE)'),
  slideTitle: both('Periodontal screening (BPE)', 'فحص اللثة السريع (BPE)'),
  standard: both('BSP Basic Periodontal Examination 2019, in the app’s own words (adult BPE; a separate simplified BPE applies under 18; not used around implants)', 'الفحص اللثوي الأساسي BPE من BSP 2019 بصياغة مستقلة (BPE للبالغين؛ ويُطبَّق BPE مبسط ومستقل دون 18 سنة؛ ولا يُستعمل حول الزرعات)'),
  review: bpeReview,
  // the code bands are the published BPE treatment guidance
  fixedReads: ['highest'],
  sections: [
    { id: 'sextants', title: both('Code of each sextant', 'رمز كل سدس'), fields: SEXTANTS.map((s) => sextantField(s.key, s.label)) },
    { id: 'result', title: both('Result', 'النتيجة'), fields: [FURCATION, HIGHEST] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: BPE_SCHEMA,
  norms: {
    title: 'Periodontal screening (`bpeScreen`)',
    order: 55,
    rows: [
      ...describeSections('bpeScreen', BPE_SCHEMA.sections),
      {
        widget: 'bpeScreen',
        key: 'codes',
        measure: 'What each BPE code means and the next step',
        unit: '',
        normal: '',
        rules: BPE_CODES.map((c) => rule(`code ${c.code}`, `${c.meaning.en} → ${c.next.en}`, c.code === 0 ? 'normal' : c.code >= 3 ? 'flag' : '', c.code === 1 ? ['Problem · Findings: Gingivitis'] : c.code === 2 ? ['Problem · Findings: Calculus'] : c.code >= 3 ? ['Plan · Diagnosis: Periodontal disease'] : [])),
        source: BSP,
        notes: ['The BSP says the BPE is for screening and must not be used to diagnose or to monitor the response to treatment. Two caveats from the same BSP 2019 text: the BPE is not used around implants (4 or 6-point pocket charting is), and younger patients (under 18) have a separate BSP document, so this adult form carries a quiet prompt for them. The chip “Periodontal disease” for codes 3 and 4 is only a working label until the 6-point chart is done.'],
      } satisfies NormRow,
    ],
    confirm: [
      { item: 'BPE wording and next steps', question: 'Each code (0 to 4 and *) is described in the app’s own words with the next step of the BSP 2019 guidance (record at every routine exam for 0–2; 6-point chart of the sextant for 3; of the whole mouth for 4; consider referral for 4 and *). The BSP text is copyrighted and was not copied. Agree with the wording?' },
      { item: 'BPE under 18 and around implants', question: 'The BSP 2019 text says younger patients (under 18) follow a separate BSP document and that the BPE is not used around implants (4 or 6-point charting instead). This form is the adult BPE: it shows a quiet prompt for a patient under 18 and when the tooth chart has an implant. Should the form instead switch to a simplified under-18 version (I have not read that BSP document)?' },
      { item: 'BPE chips', question: 'Code 1 suggests “Gingivitis”, code 2 “Calculus”, codes 3–4 the plan “Periodontal disease”. The BSP says BPE is a screen, not a diagnosis: should codes 3–4 offer a chip at all?' },
    ],
  },
});
