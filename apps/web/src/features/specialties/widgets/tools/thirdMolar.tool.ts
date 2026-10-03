/**
 * The third-molar record (`thirdMolar`): one group per tooth. Winter angulation, Pell & Gregory class and position, root form, the
 * relation to the inferior alveolar canal with the seven Rood & Shehab radiographic signs as a tick list, and a difficulty PROPOSAL
 * from the Pederson index that the dentist confirms. The app describes; it never decides on the operation.
 */
import { both, type ComputedField, type GroupNote, type L10n, type ProposalField, type SelectField, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { implantPages } from '../repeatPages';

const WINTER = 'Winter 1926 (Principles of Exodontia as Applied to the Impacted Third Molar, American Medical Books); categories as in https://pmc.ncbi.nlm.nih.gov/articles/PMC11144674/';
const PELL = 'Pell & Gregory 1933 (Dent Digest 39:330–338)';
const PEDERSON = 'Pederson index (Pederson GW, Oral Surgery, Thieme 1988), scoring and bands as listed in https://pmc.ncbi.nlm.nih.gov/articles/PMC5104866/';
const ROOD = 'Rood & Shehab 1990 (Br J Oral Maxillofac Surg 28:20–25) https://www.semanticscholar.org/paper/The-radiological-prediction-of-inferior-alveolar-Rood-Shehab/67228aa544bdeddfacfa1e3e86d6c90dc6a86270';

export const PEDERSON_SCORES = {
  winter: { mesioangular: 1, horizontal: 2, vertical: 3, distoangular: 4 },
  depth: { A: 1, B: 2, C: 3 },
  ramus: { I: 1, II: 2, III: 3 },
  /** Total: 3 to 4 slight, 5 to 6 moderate, 7 to 10 very difficult. */
  bands: { moderateFrom: 5, veryDifficultFrom: 7 },
} as const;
const P = PEDERSON_SCORES;

/** The Pederson total, or undefined when the angulation is not one of the four the index scores (or an entry is missing). */
export function pedersonScore(winter: unknown, ramus: unknown, depth: unknown): number | undefined {
  const w = (P.winter as Record<string, number>)[String(winter)];
  const r = (P.ramus as Record<string, number>)[String(ramus)];
  const d = (P.depth as Record<string, number>)[String(depth)];
  return w && r && d ? w + r + d : undefined;
}

const TOOTH: ToothPickerField = { kind: 'toothPicker', key: 'tooth', label: both('Third molar (FDI)', 'ضرس العقل (FDI)'), source: 'FDI two-digit notation' };

const WINTER_FIELD: SelectField = {
  kind: 'select',
  key: 'winter',
  abbr: 'Winter',
  label: both('Angulation (Winter)', 'الميلان (Winter)'),
  source: WINTER,
  docRules: ['The Pederson index scores the first four only (mesioangular 1, horizontal 2, vertical 3, distoangular 4). Buccoangular, linguoangular and inverted are recorded but not scored.'],
  options: [
    { value: 'mesioangular', label: both('Mesioangular: leaning toward the second molar', 'Mesioangular: مائل نحو الضرس الثاني') },
    { value: 'horizontal', label: both('Horizontal', 'Horizontal: أفقي') },
    { value: 'vertical', label: both('Vertical', 'Vertical: عمودي') },
    { value: 'distoangular', label: both('Distoangular: leaning away from the second molar', 'Distoangular: مائل بعيدًا عن الضرس الثاني') },
    { value: 'buccoangular', label: both('Buccoangular', 'Buccoangular: مائل نحو الخد') },
    { value: 'linguoangular', label: both('Linguoangular', 'Linguoangular: مائل نحو اللسان') },
    { value: 'inverted', label: both('Inverted', 'Inverted: مقلوب') },
  ],
};

const PG_CLASS: SelectField = {
  kind: 'select',
  key: 'pgClass',
  abbr: 'P&G class',
  label: both('Space behind the second molar (Pell & Gregory class)', 'المسافة خلف الضرس الثاني (Pell & Gregory class)'),
  source: PELL,
  options: [
    { value: 'I', label: both('Class I: enough space for the width of the crown', 'Class I: مسافة كافية لعرض التاج') },
    { value: 'II', label: both('Class II: less space than the width of the crown', 'Class II: مسافة أقل من عرض التاج') },
    { value: 'III', label: both('Class III: the tooth lies wholly or mostly in the ramus', 'Class III: السن يقع كليًا أو في معظمه داخل الرامس') },
  ],
};

const PG_POSITION: SelectField = {
  kind: 'select',
  key: 'pgPosition',
  abbr: 'P&G position',
  label: both('Depth (Pell & Gregory position)', 'العمق (Pell & Gregory position)'),
  source: PELL,
  options: [
    { value: 'A', label: both('Position A: highest part at or above the occlusal plane of the second molar', 'Position A: أعلى جزء عند مستوى إطباق الضرس الثاني أو فوقه') },
    { value: 'B', label: both('Position B: between the occlusal plane and the neck of the second molar', 'Position B: بين مستوى الإطباق وعنق الضرس الثاني') },
    { value: 'C', label: both('Position C: below the neck of the second molar', 'Position C: تحت عنق الضرس الثاني') },
  ],
};

const ROOT_FORM: SelectField = {
  kind: 'select',
  key: 'rootForm',
  abbr: 'Roots',
  label: both('Root form', 'شكل الجذور'),
  source: 'Standard record item',
  options: [
    { value: 'fused', label: both('Fused, conical', 'مندمجة، مخروطية') },
    { value: 'straight', label: both('Two or more straight roots', 'جذران أو أكثر مستقيمة') },
    { value: 'divergent', label: both('Divergent roots', 'جذور متباعدة') },
    { value: 'curved', label: both('Curved or hooked roots', 'جذور منحنية أو معقوفة') },
    { value: 'bulbous', label: both('Bulbous roots', 'جذور منتفخة') },
    { value: 'incomplete', label: both('Roots not fully formed', 'جذور غير مكتملة التكوين') },
  ],
};

const PEDERSON_FIELD: ComputedField = {
  kind: 'computed',
  key: 'pederson',
  abbr: 'Pederson',
  label: both('Pederson score', 'درجة Pederson'),
  readOnly: true,
  decimals: 0,
  min: 3,
  max: 10,
  from: [],
  inputs: {
    winter: { key: 'winter', type: 'choice', label: both('Angulation (mesioangular, horizontal, vertical or distoangular)', 'الميلان (mesioangular أو horizontal أو vertical أو distoangular)') },
    ramus: { key: 'pgClass', type: 'choice', label: both('Pell & Gregory class', 'Pell & Gregory class') },
    depth: { key: 'pgPosition', type: 'choice', label: both('Pell & Gregory position', 'Pell & Gregory position') },
  },
  compute: (_v, x) => pedersonScore(x.winter, x.ramus, x.depth),
  source: PEDERSON,
  docRules: ['Angulation: mesioangular 1, horizontal 2, vertical 3, distoangular 4. Depth: A 1, B 2, C 3. Ramus class: I 1, II 2, III 3. The total is 3 to 10.'],
  bands: [
    { when: { lt: P.bands.moderateFrom }, label: both('Slight difficulty (score 3 to 4)', 'صعوبة طفيفة (الدرجة 3 إلى 4)'), tone: 'normal' },
    { when: { gte: P.bands.moderateFrom, lt: P.bands.veryDifficultFrom }, label: both('Moderate difficulty (score 5 to 6)', 'صعوبة متوسطة (الدرجة 5 إلى 6)'), tone: 'high' },
    { when: { gte: P.bands.veryDifficultFrom }, label: both('Very difficult (score 7 to 10)', 'صعوبة شديدة (الدرجة 7 إلى 10)'), tone: 'flag' },
  ],
};

const DIFFICULTY: ProposalField = {
  kind: 'proposal',
  key: 'difficulty',
  abbr: 'Difficulty',
  label: both('Expected difficulty', 'الصعوبة المتوقعة'),
  source: PEDERSON,
  docRules: [
    'Proposed from the Pederson score: 3 to 4 slight, 5 to 6 moderate, 7 to 10 very difficult.',
    'The index looks at the tooth\'s position only. It does not see mouth opening, age, the roots, the canal or the surgeon\'s experience, and it predicts difficulty poorly in some studies (Diniz-Freitas 2007, Br J Oral Maxillofac Surg 45:23–26): the dentist decides.',
  ],
  options: [
    { value: 'slight', label: both('Slight difficulty', 'صعوبة طفيفة'), tone: 'normal' },
    { value: 'moderate', label: both('Moderate difficulty', 'صعوبة متوسطة') },
    { value: 'very', label: both('Very difficult', 'صعوبة شديدة'), tone: 'flag' },
  ],
  inputs: { score: { key: 'pederson', type: 'number', label: both('Pederson score (needs the angulation, the Pell & Gregory class and position; only four angulations are scored)', 'درجة Pederson (تحتاج الميلان وPell & Gregory class وposition؛ تُحتسب أربع زوايا فقط)') } },
  propose: (x) => {
    const s = x.score as number;
    const value = s >= P.bands.veryDifficultFrom ? 'very' : s >= P.bands.moderateFrom ? 'moderate' : 'slight';
    return { value, reason: both(`Pederson score ${s}`, `درجة Pederson ${s}`) };
  },
};

/** The seven radiographic signs: four on the root, three on the canal. */
export const ROOD_SIGNS = [
  { value: 'rootDark', en: 'Darkening of the root', ar: 'اسوداد الجذر' },
  { value: 'rootDeflect', en: 'Deflection of the root', ar: 'انحراف الجذر' },
  { value: 'rootNarrow', en: 'Narrowing of the root', ar: 'ضيق الجذر' },
  { value: 'apexBifid', en: 'Dark and bifid root tip', ar: 'ذروة جذر داكنة ومشقوقة' },
  { value: 'lineBroken', en: 'Break in the white line of the canal', ar: 'انقطاع في الخط الأبيض للقناة' },
  { value: 'canalDiverted', en: 'Diversion of the canal', ar: 'انحراف القناة' },
  { value: 'canalNarrow', en: 'Narrowing of the canal', ar: 'ضيق القناة' },
] as const;

const IAN_SIGNS: SelectField = {
  kind: 'select',
  key: 'ianSigns',
  multi: true,
  abbr: 'Canal signs',
  label: both('Signs on the radiograph of a close relation to the nerve canal (Rood & Shehab)', 'علامات على الأشعة لقرب من القناة العصبية (Rood & Shehab)'),
  source: ROOD,
  docRules: ['Seven signs, four on the root and three on the canal. One or more ticked: a flagged note and the "Proximity to IAN canal" chip; a CBCT is usually considered to confirm contact.'],
  options: ROOD_SIGNS.map((s) => ({ value: s.value, label: both(s.en, s.ar) })),
};

const CHIP_IAN = [problem('Clinical / Radiographic', 'Proximity to IAN canal')];

const IAN_RELATION: SelectField = {
  kind: 'select',
  key: 'ianRelation',
  abbr: 'IAN relation',
  label: both('Relation to the inferior alveolar canal', 'العلاقة بالقناة السنخية السفلية'),
  source: 'Standard record item',
  options: [
    { value: 'separate', label: both('Clearly separate from the canal', 'منفصل بوضوح عن القناة'), tone: 'normal' },
    { value: 'overlap', label: both('Overlaps the canal on the panoramic image (no CBCT)', 'يتراكب مع القناة على البانوراما (دون CBCT)'), suggest: CHIP_IAN },
    { value: 'cbctContact', label: both('Touches the canal on CBCT', 'يلامس القناة على CBCT'), tone: 'flag', suggest: CHIP_IAN },
    { value: 'cbctThrough', label: both('Canal passes through or deeply grooves the roots on CBCT', 'القناة تمر عبر الجذور أو تحفرها بعمق على CBCT'), tone: 'flag', suggest: CHIP_IAN },
  ],
};

export const THIRD_MOLAR_FIELDS = [TOOTH, WINTER_FIELD, PG_CLASS, PG_POSITION, PEDERSON_FIELD, DIFFICULTY, ROOT_FORM, IAN_RELATION, IAN_SIGNS] as const;

export const thirdMolarHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  return both(t ? `Third molar: tooth ${t}` : `Third molar ${index + 1}`, t ? `ضرس العقل: السن ${t}` : `ضرس العقل ${index + 1}`);
};

export function thirdMolarReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const tooth = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  if (tooth && !/^[1-4]8$/.test(tooth)) notes.push({ key: 'notThird', tone: 'info', text: both('This is not a third molar: Winter, Pell & Gregory and Pederson are described for third molars', 'هذا ليس ضرس عقل: تصنيفات Winter وPell & Gregory وPederson موصوفة لأضراس العقل') });
  if (/^[12]8$/.test(tooth)) notes.push({ key: 'upper', tone: 'info', text: both('Pell & Gregory, Pederson and the canal signs are described for LOWER third molars', 'تصنيف Pell & Gregory وPederson وعلامات القناة موصوفة لأضراس العقل السفلية') });
  const signs = Array.isArray(g.ianSigns) ? g.ianSigns.length : 0;
  if (signs > 0) {
    notes.push({
      key: 'ianSigns',
      tone: 'flag',
      text: both(`${signs} of the 7 radiographic signs of a close relation to the nerve canal ${signs === 1 ? 'is' : 'are'} present: a CBCT is usually considered`, `${signs} من 7 علامات شعاعية لقرب من القناة العصبية موجودة: يُدرس عادةً إجراء CBCT`),
      suggest: CHIP_IAN,
    });
  }
  return notes;
}

const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'thirdMolar', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

export const THIRD_MOLAR_NORM_ROWS: NormRow[] = [
  ...describeSections('thirdMolar', [{ fields: THIRD_MOLAR_FIELDS }]).filter((r) => r.key !== 'tooth'),
  row(
    'ianReview',
    'Rood & Shehab signs ticked (quiet prompt and flagged note)',
    '',
    '',
    [rule('1 or more of the 7 signs', 'Flag: a close relation to the nerve canal is possible; a CBCT is usually considered', 'flag', ['Problem · Clinical / Radiographic: Proximity to IAN canal'])],
    ROOD,
    ['The signs are a warning that the canal may be close, not proof: the app never states that the nerve is touched.'],
  ),
];

export const THIRD_MOLAR_CONFIRM: { widget: 'thirdMolar'; item: string; question: string }[] = [
  { widget: 'thirdMolar', item: 'Pederson score and bands', question: 'Angulation 1 to 4 (mesioangular, horizontal, vertical, distoangular), depth A to C = 1 to 3, ramus class I to III = 1 to 3. Total 3 to 4 slight, 5 to 6 moderate, 7 to 10 very difficult. Some published tables list 7 in both of the upper bands; we use 7 to 10 for very difficult. Agree, or prefer a modified scale?' },
  { widget: 'thirdMolar', item: 'Difficulty is only a proposal', question: 'The Pederson index is known to predict difficulty only roughly. The app proposes and you confirm: is that how you want it shown?' },
  { widget: 'thirdMolar', item: 'Rood & Shehab signs', question: 'Seven signs (darkening, deflection and narrowing of the root, dark bifid tip; break in the white line, diversion and narrowing of the canal). Any one sign raises a flagged note and the "Proximity to IAN canal" chip. Agree with "any one sign"?' },
  { widget: 'thirdMolar', item: 'Winter and Pell & Gregory wording', question: 'Seven Winter angulations (the last three are not scored by Pederson), Pell & Gregory class I to III and position A to C, in our own words. Agree with the wording?' },
];

export const THIRD_MOLAR_NORM_NOTES: Record<string, string> = {
  'thirdMolar.pederson': 'The published tables differ slightly: some give "5 to 7 moderate, 7 to 10 very difficult" (7 twice). Please confirm 7.',
  'thirdMolar.ianSigns': 'The Rood & Shehab paper itself was not opened; the seven signs were checked on two secondary sources (a review and a summary of the paper).',
};

/** A list of third molars, one group each (its fields are declared above). */
export const THIRD_MOLAR_SCHEMA: WidgetSchema = {
  id: 'thirdMolar',
  version: 1,
  title: both('Third molar record', 'سجل ضرس العقل'),
  slideTitle: both('Third molar assessment', 'تقييم ضرس العقل'),
  standard: both('Winter, Pell & Gregory, the Pederson index and the Rood & Shehab radiographic signs', 'تصنيف Winter وPell & Gregory ومؤشر Pederson وعلامات Rood & Shehab الشعاعية'),
  sections: [
    {
      id: 'molars',
      title: both('Third molars', 'أضراس العقل'),
      fields: [{ kind: 'repeat', key: 'molars', label: both('Third molars', 'أضراس العقل'), itemLabel: both('Third molar', 'ضرس عقل'), max: 4, heading: thirdMolarHeading, review: (g) => thirdMolarReview(g), fields: THIRD_MOLAR_FIELDS }],
    },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: THIRD_MOLAR_SCHEMA,
  pages: implantPages,
  norms: { title: 'Third molar record (`thirdMolar`)', order: 320, rows: THIRD_MOLAR_NORM_ROWS, confirm: THIRD_MOLAR_CONFIRM, notes: THIRD_MOLAR_NORM_NOTES },
});
