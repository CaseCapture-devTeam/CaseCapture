/**
 * Oral lesion record (`oralLesion`): one group per lesion: where it is, what it looks and feels like, how long it has been there, the
 * habits, the provisional diagnosis, the potentially malignant disorder type (WHO Collaborating Centre 2021 list), the biopsy and its
 * histopathology, and a referral flag the app PROPOSES and the dentist confirms. Our own wording; sources in every entry.
 */
import { both, type Inputs, type L10n, type NumberField, type ProposalField, type RepeatField, type SelectField, type SelectOption, type TextField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { implantPages } from '../repeatPages';
import { schemaTool, type ClinicalTool } from '../tool';

export const LESION = {
  /** A lesion present for longer than this many weeks needs follow-up, biopsy or referral. */
  weeks: 3,
} as const;
const W = LESION;

const OPMD_SRC = 'Warnakulasuriya et al. 2021, Oral Dis 27:1862–1880 (WHO Collaborating Centre for Oral Cancer consensus), doi 10.1111/odi.13704';
const NICE = 'NICE NG12 Suspected cancer: recognition and referral, recommendations 1.8.2–1.8.4 (oral cancer)';
const SCULLY = 'Scully, Bagan, Hopper & Epstein 2008, Am J Dent 21:199–209';
const WHO_DYS = 'WHO Classification of Head and Neck Tumours, 5th ed. 2022 (oral epithelial dysplasia: three grades, with a two-grade low / high system in use); see Br Dent J 2022, doi 10.1038/s41415-022-4543-9';

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'oralLesion', key, measure, unit, normal, rules, source, notes });

const opt = (value: string, en: string, ar: string, extra: Partial<SelectOption> = {}): SelectOption => ({ value, label: both(en, ar), ...extra });

const SITE: SelectField = {
  kind: 'select',
  key: 'site',
  abbr: 'Site',
  label: both('Site', 'الموقع'),
  source: 'Standard record item',
  options: [
    opt('buccal', 'Buccal mucosa', 'مخاطية الخد', { suggest: [problem('Site', 'Buccal mucosa')] }),
    opt('labial', 'Labial mucosa', 'مخاطية الشفة', { suggest: [problem('Site', 'Lip')] }),
    opt('vermilion', 'Lip (vermilion)', 'الشفة (الحمرة)', { suggest: [problem('Site', 'Lip')] }),
    opt('dorsalTongue', 'Tongue, top', 'اللسان، الظهر'),
    opt('lateralTongue', 'Tongue, side', 'اللسان، الحافة الجانبية', { suggest: [problem('Site', 'Lateral tongue')] }),
    opt('ventralTongue', 'Tongue, underside', 'اللسان، السطح السفلي'),
    opt('floor', 'Floor of the mouth', 'قاع الفم', { suggest: [problem('Site', 'Floor of mouth')] }),
    opt('hardPalate', 'Hard palate', 'الحنك الصلب', { suggest: [problem('Site', 'Palate')] }),
    opt('softPalate', 'Soft palate', 'الحنك الرخو', { suggest: [problem('Site', 'Palate')] }),
    opt('gingiva', 'Gingiva or alveolar ridge', 'اللثة أو الحافة السنخية', { suggest: [problem('Site', 'Gingiva')] }),
    opt('retromolar', 'Retromolar area', 'منطقة خلف الرحى', { suggest: [problem('Site', 'Retromolar area')] }),
  ],
};
const SIDE: SelectField = {
  kind: 'select',
  key: 'side',
  abbr: 'Side',
  label: both('Side', 'الجهة'),
  source: 'Standard record item',
  options: [opt('right', 'Right', 'اليمين'), opt('left', 'Left', 'اليسار'), opt('midline', 'Midline', 'الخط الوسطي'), opt('both', 'Both sides', 'الجانبان')],
};
const SIZE: NumberField = { kind: 'number', key: 'sizeMm', abbr: 'Size', label: both('Largest diameter', 'أكبر قطر'), unit: 'mm', min: 0.5, max: 150, step: 0.5, source: 'Standard record item' };
const SIZE2: NumberField = { kind: 'number', key: 'sizeMm2', abbr: 'Size 2', label: both('Second diameter', 'القطر الثاني'), unit: 'mm', min: 0.5, max: 150, step: 0.5, source: 'Standard record item' };
const COUNT: NumberField = { kind: 'number', key: 'count', abbr: 'Number', label: both('Number of lesions', 'عدد الآفات'), min: 1, max: 99, step: 1, decimals: 0, source: 'Standard record item' };
const COLOUR: SelectField = {
  kind: 'select',
  key: 'colour',
  abbr: 'Colour',
  label: both('Colour', 'اللون'),
  multi: true,
  source: `Standard record item; ${NICE} (a red or red and white patch)`,
  options: [
    opt('white', 'White', 'أبيض', { suggest: [problem('Lesion description', 'White lesion')] }),
    opt('red', 'Red', 'أحمر', { tone: 'flag', suggest: [problem('Lesion description', 'Red lesion')] }),
    opt('mixed', 'Mixed red and white', 'مختلط أحمر وأبيض', { tone: 'flag', suggest: [problem('Lesion description', 'Red lesion')] }),
    opt('pigmented', 'Brown, blue or black', 'بني أو أزرق أو أسود', { suggest: [problem('Lesion description', 'Pigmented')] }),
    opt('yellow', 'Yellow', 'أصفر'),
    opt('normal', 'Same colour as the mucosa', 'بلون المخاطية نفسه'),
  ],
};
const SURFACE: SelectField = {
  kind: 'select',
  key: 'surface',
  abbr: 'Surface',
  label: both('Surface', 'السطح'),
  multi: true,
  source: 'Standard record item',
  options: [
    opt('smooth', 'Smooth', 'أملس'),
    opt('rough', 'Rough or granular', 'خشن أو حبيبي'),
    opt('verrucous', 'Wart-like (verrucous)', 'شبيه بالثؤلول'),
    opt('nodular', 'Nodular', 'عقيدي'),
    opt('ulcer', 'Ulcer (surface broken, a crater)', 'قرحة (السطح متقرح)', { suggest: [problem('Lesion description', 'Ulcer')] }),
    opt('erosion', 'Erosion (shallow loss of surface)', 'تآكل (فقد سطحي)'),
    opt('blister', 'Blister', 'حويصلة أو فقاعة', { suggest: [problem('Lesion description', 'Vesiculobullous')] }),
    opt('crust', 'Crusted', 'مقشر'),
  ],
};
const BORDER: SelectField = {
  kind: 'select',
  key: 'border',
  abbr: 'Border',
  label: both('Border', 'الحدود'),
  source: 'Standard record item',
  options: [
    opt('well', 'Well defined', 'محددة جيدًا', { tone: 'normal', suggest: [problem('Lesion description', 'Well-defined')] }),
    opt('ill', 'Ill defined', 'غير محددة', { suggest: [problem('Lesion description', 'Ill-defined')] }),
    opt('raised', 'Raised or rolled edge', 'حافة مرتفعة أو ملتفة'),
    opt('irregular', 'Irregular', 'غير منتظمة'),
  ],
};
const CONSISTENCY: SelectField = {
  kind: 'select',
  key: 'consistency',
  abbr: 'Feel',
  label: both('Feel on palpation', 'الملمس عند الجس'),
  source: `${SCULLY}: induration (a firm infiltration under the mucosa) is a classic sign of oral carcinoma`,
  options: [
    opt('soft', 'Soft', 'لين', { tone: 'normal' }),
    opt('firm', 'Firm', 'متماسك'),
    opt('indurated', 'Indurated (hard, infiltrating)', 'متصلب (قاسٍ ومتسلل)', { tone: 'flag', suggest: [problem('Lesion description', 'Indurated')] }),
    opt('fluctuant', 'Fluctuant (fluid under it)', 'متموج (سائل تحته)'),
  ],
};
const DURATION: NumberField = {
  kind: 'number',
  key: 'durationWeeks',
  abbr: 'Duration',
  label: both('How long it has been there', 'منذ متى موجودة'),
  unit: 'weeks',
  min: 0,
  max: 1560,
  step: 1,
  decimals: 0,
  source: `${NICE}; ${SCULLY}`,
  docRules: ['A lesion that has not healed within 3 weeks needs a malignancy or other serious disorder excluded, and a biopsy may be indicated (Scully 2008); NICE NG12 advises considering a suspected cancer pathway referral for unexplained ulceration of the mouth lasting more than 3 weeks.'],
  bands: [
    { when: { lte: W.weeks }, label: both('3 weeks or less', '3 أسابيع أو أقل'), tone: 'normal' },
    { when: { gt: W.weeks }, label: both('More than 3 weeks: a lesion that has not healed needs follow-up, biopsy or referral', 'أكثر من 3 أسابيع: الآفة التي لم تلتئم تحتاج متابعة أو خزعة أو إحالة'), tone: 'high' },
  ],
};
const PAIN: NumberField = { kind: 'number', key: 'pain', abbr: 'Pain', label: both('Pain (0–10)', 'الألم (0–10)'), min: 0, max: 10, step: 1, decimals: 0, source: 'Numeric rating scale: Serlin et al. 1995 (Pain 61:277–284); no limit is applied here' };
const HABITS: SelectField = {
  kind: 'select',
  key: 'habits',
  abbr: 'Habits',
  label: both('Related habits', 'العادات المرتبطة'),
  multi: true,
  source: 'Standard record item (risk habits for oral cancer and potentially malignant disorders)',
  options: [
    opt('smoking', 'Smoked tobacco', 'تدخين التبغ', { suggest: [problem('Risk factors', 'Smoking')] }),
    opt('smokeless', 'Smokeless tobacco', 'تبغ غير مدخَّن'),
    opt('alcohol', 'Alcohol', 'الكحول', { suggest: [problem('Risk factors', 'Alcohol')] }),
    opt('betel', 'Betel quid or areca nut', 'مضغ البان أو الأريكا', { suggest: [problem('Risk factors', 'Betel / areca')] }),
    opt('none', 'None', 'لا يوجد', { tone: 'normal' }),
  ],
};
const DIAGNOSIS: TextField = {
  kind: 'text',
  key: 'provisionalDx',
  abbr: 'Provisional diagnosis',
  label: both('Provisional diagnosis', 'التشخيص المبدئي'),
  maxLength: 80,
  suggestions: ['Leukoplakia', 'Erythroplakia', 'Oral lichen planus', 'Candidiasis', 'Aphthous ulcer', 'Traumatic ulcer', 'Mucocele', 'Fibroma', 'Squamous cell carcinoma, to be ruled out'],
  source: 'Standard record item (the dentist’s own words)',
};
const OPMD: SelectField = {
  kind: 'select',
  key: 'opmdType',
  abbr: 'OPMD',
  label: both('Potentially malignant disorder', 'اضطراب محتمل التحول الخبيث'),
  source: OPMD_SRC,
  docRules: [
    'The list of oral potentially malignant disorders (OPMD) of the 2021 WHO Collaborating Centre consensus: leukoplakia, proliferative verrucous leukoplakia, erythroplakia, oral lichen planus, oral submucous fibrosis, palatal lesions in reverse smokers, lupus erythematosus and dyskeratosis congenita (kept from 2005), with oral lichenoid lesions and chronic graft-versus-host disease added in 2021 (read in the published abstract). Actinic cheilitis (keratosis) is on the list as quoted by later reviews; I confirmed it in a review that cites the report, not in the report itself.',
    'The consensus found too little evidence to list chronic hyperplastic candidosis and oral exophytic verrucous hyperplasia, and moved epidermolysis bullosa to the “limited evidence” group: none of these is offered as a type.',
  ],
  options: [
    opt('none', 'Not a potentially malignant disorder', 'ليست اضطرابًا محتمل التحول الخبيث', { tone: 'normal' }),
    opt('leukoplakia', 'Leukoplakia', 'ابيضاض (Leukoplakia)', { tone: 'flag', suggest: [problem('Differential diagnosis', 'Leukoplakia'), plan('Working diagnosis', 'Leukoplakia')] }),
    opt('pvl', 'Proliferative verrucous leukoplakia', 'ابيضاض ثؤلولي متكاثر', { tone: 'flag', suggest: [problem('Differential diagnosis', 'Leukoplakia')] }),
    opt('erythroplakia', 'Erythroplakia', 'احمرار (Erythroplakia)', { tone: 'flag' }),
    opt('olp', 'Oral lichen planus', 'الحزاز المسطح الفموي', { tone: 'flag', suggest: [problem('Differential diagnosis', 'Lichen planus'), plan('Working diagnosis', 'Oral lichen planus')] }),
    opt('oll', 'Oral lichenoid lesion', 'آفة حزازية فموية', { tone: 'flag' }),
    opt('osmf', 'Oral submucous fibrosis', 'التليف تحت المخاطية الفموي', { tone: 'flag' }),
    opt('actinic', 'Actinic cheilitis (actinic keratosis of the lip)', 'التهاب الشفة الشعاعي (التقرن الشعاعي للشفة)', { tone: 'flag' }),
    opt('reverseSmoking', 'Palatal lesion in a reverse smoker', 'آفة حنكية عند مدخّن بالمقلوب', { tone: 'flag' }),
    opt('lupus', 'Lupus erythematosus (discoid)', 'الذئبة الحمامية (القرصية)', { tone: 'flag' }),
    opt('dyskeratosis', 'Dyskeratosis congenita', 'خلل التقرن الخلقي', { tone: 'flag' }),
    opt('gvhd', 'Chronic graft-versus-host disease', 'مرض الطعم ضد المضيف المزمن', { tone: 'flag' }),
    opt('unsure', 'Not decided yet', 'لم يُحدَّد بعد'),
  ],
};
const BIOPSY: SelectField = {
  kind: 'select',
  key: 'biopsy',
  abbr: 'Biopsy',
  label: both('Biopsy', 'الخزعة'),
  source: 'Standard record item',
  options: [
    opt('none', 'None', 'لا يوجد'),
    opt('planned', 'Planned', 'مخطط لها'),
    opt('incisional', 'Incisional', 'استئصالية جزئية', { suggest: [plan('Investigation', 'Incisional biopsy')] }),
    opt('excisional', 'Excisional', 'استئصالية كاملة', { suggest: [plan('Investigation', 'Excisional biopsy')] }),
  ],
};
const HISTOLOGY: SelectField = {
  kind: 'select',
  key: 'histology',
  abbr: 'Histology',
  label: both('Histopathology', 'الفحص النسيجي'),
  source: WHO_DYS,
  docRules: ['Dysplasia is offered in both systems: the three grades (mild, moderate, severe) and the two-grade system (low-grade, high-grade). The dentist enters what the pathology report says.'],
  options: [
    opt('pending', 'Result awaited', 'النتيجة قيد الانتظار'),
    opt('noDysplasia', 'No dysplasia', 'لا خلل تنسج', { tone: 'normal' }),
    opt('mild', 'Mild dysplasia', 'خلل تنسج خفيف'),
    opt('moderate', 'Moderate dysplasia', 'خلل تنسج متوسط'),
    opt('severe', 'Severe dysplasia', 'خلل تنسج شديد', { tone: 'flag' }),
    opt('lowGrade', 'Low-grade dysplasia (two-grade system)', 'خلل تنسج منخفض الدرجة (نظام درجتين)'),
    opt('highGrade', 'High-grade dysplasia (two-grade system)', 'خلل تنسج عالي الدرجة (نظام درجتين)', { tone: 'flag' }),
    opt('carcinoma', 'Invasive squamous cell carcinoma', 'سرطان الخلايا الحرشفية الغازي', { tone: 'flag' }),
    opt('other', 'Other finding', 'نتيجة أخرى'),
  ],
};

/* ---------------------------------------------------------------- the referral proposal */

const list = (x: Inputs, k: string): string[] => (Array.isArray(x[k]) ? (x[k] as string[]) : []);
const REFERRAL_INPUTS = {
  colour: { key: 'colour', type: 'multi', optional: true },
  surface: { key: 'surface', type: 'multi', optional: true },
  consistency: { key: 'consistency', type: 'choice', optional: true },
  durationWeeks: { key: 'durationWeeks', type: 'number', optional: true },
  histology: { key: 'histology', type: 'choice', optional: true },
  opmdType: { key: 'opmdType', type: 'choice', optional: true },
} as const;

/** What would make the lesion urgent, in the reader's language. */
export function urgentReasons(x: Inputs): L10n[] {
  const out: L10n[] = [];
  const colour = list(x, 'colour');
  const weeks = typeof x.durationWeeks === 'number' ? x.durationWeeks : undefined;
  if (colour.includes('red') || colour.includes('mixed')) out.push(both('a red or mixed red and white patch (NICE NG12: possible erythroplakia or erythroleukoplakia)', 'بقعة حمراء أو مختلطة حمراء وبيضاء (NICE NG12: احتمال احمرار أو ابيضاض احمراري)'));
  // The type the dentist chose counts whatever the colour ticks say: an erythroplakia is red by definition and carries the highest malignant-transformation risk of the list.
  if (x.opmdType === 'erythroplakia') out.push(both('the type chosen is erythroplakia (a red patch that cannot be called anything else; WHO Collaborating Centre 2021, NICE NG12)', 'النوع المختار هو الاحمرار (Erythroplakia): بقعة حمراء لا يمكن تسميتها بغير ذلك (WHO Collaborating Centre 2021، NICE NG12)'));
  if (list(x, 'surface').includes('ulcer') && weeks !== undefined && weeks > W.weeks) out.push(both('an ulcer present for more than 3 weeks (NICE NG12)', 'قرحة موجودة منذ أكثر من 3 أسابيع (NICE NG12)'));
  if (x.consistency === 'indurated') out.push(both('induration (a firm infiltration under the mucosa; Scully 2008)', 'تصلب (تسلل قاسٍ تحت المخاطية؛ Scully 2008)'));
  if (x.histology === 'severe' || x.histology === 'highGrade' || x.histology === 'carcinoma') out.push(both('histopathology reports severe or high-grade dysplasia, or carcinoma', 'الفحص النسيجي يُظهر خلل تنسج شديدًا أو عالي الدرجة أو سرطانًا'));
  return out;
}
const joinReasons = (rs: L10n[]): L10n => both(rs.map((r) => r.en).join('; '), rs.map((r) => r.ar).join('؛ '));

export function proposeReferral(x: Inputs): { value: string; reason: L10n } | undefined {
  const urgent = urgentReasons(x);
  if (urgent.length) return { value: 'urgent', reason: joinReasons(urgent) };
  const weeks = typeof x.durationWeeks === 'number' ? x.durationWeeks : undefined;
  const slow: L10n[] = [];
  if (weeks !== undefined && weeks > W.weeks) slow.push(both('present for more than 3 weeks (Scully 2008)', 'موجودة منذ أكثر من 3 أسابيع (Scully 2008)'));
  if (typeof x.opmdType === 'string' && x.opmdType !== 'none' && x.opmdType !== 'unsure') slow.push(both('a potentially malignant disorder type is chosen (WHO Collaborating Centre 2021)', 'اختير نوع اضطراب محتمل التحول الخبيث (WHO Collaborating Centre 2021)'));
  if (x.histology === 'mild' || x.histology === 'moderate' || x.histology === 'lowGrade') slow.push(both('dysplasia is reported', 'يُذكر خلل تنسج'));
  if (slow.length) return { value: 'specialist', reason: joinReasons(slow) };
  return undefined;
}
const REFERRAL: ProposalField = {
  kind: 'proposal',
  key: 'referral',
  abbr: 'Referral',
  label: both('Referral flag', 'علامة الإحالة'),
  source: `${NICE}; ${SCULLY}; ${OPMD_SRC}`,
  docRules: [
    'PROPOSED by the app; the dentist confirms, changes or leaves it. The app proposes nothing when no trigger is present and never proposes “no flag”.',
    'Urgent: a red or mixed red and white patch; the potentially malignant disorder type “erythroplakia” (whatever the colour ticks say); an ulcer present for more than 3 weeks; induration; or histopathology of severe or high-grade dysplasia or carcinoma. The first two follow NICE NG12 1.8.2–1.8.4 (a lump is also in NICE; the app has no “lump” entry, so a lump is for the dentist to flag). Induration follows Scully et al. 2008. The histology trigger is ours.',
    'Specialist opinion or biopsy: any lesion present for more than 3 weeks (Scully 2008), a potentially malignant disorder type chosen, or mild, moderate or low-grade dysplasia reported.',
    'These are screening prompts written in our own words; they are not a diagnosis and never replace the dentist’s judgement.',
  ],
  options: [
    opt('none', 'No referral flag', 'لا علامة إحالة', { tone: 'normal' }),
    opt('specialist', 'Specialist opinion or biopsy', 'رأي أخصائي أو خزعة', { suggest: [plan('Management', 'Specialist referral')] }),
    opt('urgent', 'Urgent referral (possible cancer)', 'إحالة عاجلة (احتمال سرطان)', { tone: 'flag', suggest: [plan('Management', 'Specialist referral')] }),
  ],
  inputs: REFERRAL_INPUTS,
  propose: (x) => proposeReferral(x),
};

/* ---------------------------------------------------------------- the list */

const siteLabel = (g: Record<string, unknown>): L10n | undefined => SITE.options.find((o) => o.value === g.site)?.label;
export const lesionHeading = (g: Record<string, unknown>, index: number): L10n => {
  const s = siteLabel(g);
  return both(`Lesion ${index + 1}${s ? `: ${s.en}` : ''}`, `الآفة ${index + 1}${s ? `: ${s.ar}` : ''}`);
};

const LESIONS: RepeatField = {
  kind: 'repeat',
  key: 'lesions',
  label: both('Lesions', 'الآفات'),
  itemLabel: both('Lesion', 'آفة'),
  max: 10,
  heading: lesionHeading,
  fields: [SITE, SIDE, SIZE, SIZE2, COUNT, COLOUR, SURFACE, BORDER, CONSISTENCY, DURATION, PAIN, HABITS, DIAGNOSIS, OPMD, BIOPSY, HISTOLOGY, REFERRAL],
};

export const LESION_SCHEMA: WidgetSchema = {
  id: 'oralLesion',
  version: 1,
  title: both('Oral mucosal lesion record', 'سجل آفة الغشاء المخاطي للفم'),
  slideTitle: both('Oral mucosal lesion record', 'سجل آفة الغشاء المخاطي للفم'),
  standard: both('WHO Collaborating Centre 2021 (potentially malignant disorders), NICE NG12 and Scully 2008 (referral triggers)', 'WHO Collaborating Centre 2021 (الاضطرابات المحتملة التحول الخبيث) وNICE NG12 وScully 2008 (محفزات الإحالة)'),
  sections: [{ id: 'lesions', title: both('Lesions', 'الآفات'), fields: [LESIONS] }],
};

export const tool: ClinicalTool = schemaTool({
  schema: LESION_SCHEMA,
  pages: implantPages,
  norms: {
    title: 'Oral mucosal lesion record (`oralLesion`)',
    order: 125,
    rows: [
      ...describeSections('oralLesion', LESION_SCHEMA.sections),
      row('referralRules', 'Referral flag proposed: the rules (the dentist confirms)', '', '', [
        rule('colour red, or mixed red and white', 'Urgent referral proposed', 'flag', ['Plan · Management: Specialist referral']),
        rule(`surface “ulcer” and duration > ${W.weeks} weeks`, 'Urgent referral proposed', 'flag', ['Plan · Management: Specialist referral']),
        rule('potentially malignant disorder type “erythroplakia” (any colour)', 'Urgent referral proposed', 'flag', ['Plan · Management: Specialist referral']),
        rule('feel “indurated”', 'Urgent referral proposed', 'flag', ['Plan · Management: Specialist referral']),
        rule('histopathology severe dysplasia, high-grade dysplasia or carcinoma', 'Urgent referral proposed', 'flag', ['Plan · Management: Specialist referral']),
        rule(`duration > ${W.weeks} weeks (no urgent trigger)`, 'Specialist opinion or biopsy proposed', '', ['Plan · Management: Specialist referral']),
        rule('a potentially malignant disorder type chosen (not “not decided”)', 'Specialist opinion or biopsy proposed', '', ['Plan · Management: Specialist referral']),
        rule('histopathology mild, moderate or low-grade dysplasia', 'Specialist opinion or biopsy proposed', '', ['Plan · Management: Specialist referral']),
      ], `${NICE}; ${SCULLY}; ${OPMD_SRC}`, ['The app proposes nothing when none of these is present. It never stores a flag the dentist did not choose.']),
    ],
    confirm: [
      { item: 'Referral flag rules', question: 'The app proposes an URGENT referral for a red or mixed red-white patch, an ulcer present for more than 3 weeks, induration, or histology of severe / high-grade dysplasia or carcinoma; and a SPECIALIST OPINION or biopsy for any lesion present more than 3 weeks, a potentially malignant disorder type, or mild / moderate / low-grade dysplasia. The dentist confirms. Agree with every trigger? (NICE is a UK guideline; the histology trigger and the “specialist opinion” level are ours.)' },
      { item: 'Proliferative verrucous leukoplakia', question: 'Proliferative verrucous leukoplakia carries a very high risk of cancer, but the app proposes only a SPECIALIST OPINION for it (like any chosen type), not an urgent referral. Should it propose the URGENT referral, or stay with the specialist opinion? Erythroplakia already proposes the urgent one.' },
      { item: 'Potentially malignant disorder list', question: 'The list follows the 2021 WHO Collaborating Centre consensus (leukoplakia, proliferative verrucous leukoplakia, erythroplakia, oral lichen planus, oral lichenoid lesion, oral submucous fibrosis, actinic cheilitis, palatal lesions in reverse smokers, lupus erythematosus, dyskeratosis congenita, chronic graft-versus-host disease). I read the abstract of the report and a review that cites it, not the full report. Please check the list.' },
      { item: 'Dysplasia grading', question: 'Offer the three grades (mild / moderate / severe) AND the two-grade system (low-grade / high-grade), as now, or only one of them?' },
      { item: 'Duration limit', question: 'More than 3 weeks is the limit for “has not healed” (NICE NG12 for ulcers, Scully 2008 for any lesion). Agree?' },
      { item: 'Arabic names', question: 'Please check the Arabic names of the lesion terms and of the disorders.' },
    ],
    notes: {
      'oralLesion.opmdType': 'Actinic cheilitis is confirmed only through a review that quotes the 2021 list.',
      'oralLesion.pain': 'Recorded only: no limit is applied.',
    },
  },
});
