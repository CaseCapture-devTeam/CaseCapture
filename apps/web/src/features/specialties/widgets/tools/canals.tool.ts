/**
 * The endodontic record (`canals`): one group per tooth, one nested group per canal. Terminology is the AAE consensus list; the
 * only numbers are a sanity range for the working length (a check on typing, not a norm). Every sentence the record shows is here.
 */
import { both, type WidgetSchema, type GroupNote, type L10n, type NumberField, type ProposalField, type QuickAdd, type SelectField, type TextField, type ToothPickerField } from '../schema';
import { proposeOutcome, proposePeriapical, proposePulpal, testsDisagree } from '../endo/diagnosis';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { isPrimary, isUpper, isValidFdi, positionOf, toothType } from '../teeth/numbering';
import { schemaTool, type ClinicalTool } from '../tool';
import { canalPages } from '../repeatPages';

const AAE = 'AAE Consensus Conference Recommended Diagnostic Terminology, Glickman 2009 (J Endod 35:1619)';

export const CANAL_NORMS = {
  /** What can be stored at all (mm): outside this the entry is refused as a typing slip. */
  workingLength: { min: 5, max: 35 },
  /** The usual range (mm). Outside it the entry is kept but marked "please re-check". */
  usualWorkingLength: { low: 8, high: 30 },
  /** ISO file sizes run from 6 to 140. */
  maf: { min: 6, max: 140 },
  maxVisits: 6,
} as const;

/* ---------------------------------------------------------------- canal names by tooth */

/** Canal names offered for a tooth. They are only offers: the dentist can add a canal under any name. */
export function canalPresets(fdi: string): string[] {
  if (!isValidFdi(fdi)) return [];
  const pos = positionOf(fdi);
  const upper = isUpper(fdi);
  if (isPrimary(fdi)) return pos >= 4 ? (upper ? ['MB', 'DB', 'P'] : ['MB', 'ML', 'D']) : ['Main'];
  switch (toothType(fdi)) {
    case 'incisor':
      return upper ? ['Main'] : ['Main', 'L'];
    case 'canine':
      return ['Main'];
    case 'premolar':
      return upper ? (pos === 4 ? ['B', 'P'] : ['Main', 'B', 'P']) : ['Main', 'L'];
    case 'molar':
      return upper ? ['MB1', 'MB2', 'DB', 'P'] : ['MB', 'ML', 'D', 'DB', 'DL'];
  }
}

/** Quick-add choices for a tooth group: its presets that are not recorded yet. */
export function canalQuickAdd(parent: Record<string, unknown>): readonly QuickAdd[] {
  const tooth = Array.isArray(parent.tooth) && typeof parent.tooth[0] === 'string' ? parent.tooth[0] : '';
  const used = new Set((Array.isArray(parent.canals) ? parent.canals : []).map((c) => String((c as Record<string, unknown>).name ?? '').trim().toLowerCase()));
  return canalPresets(tooth)
    .filter((n) => !used.has(n.toLowerCase()))
    .map((n) => ({ label: n, values: { name: n } }));
}

/* ---------------------------------------------------------------- fields */

const TOOTH: ToothPickerField = { kind: 'toothPicker', key: 'tooth', label: both('Tooth', 'السن'), source: 'FDI two-digit notation' };

const PULPAL: SelectField = {
  kind: 'select',
  key: 'pulpal',
  abbr: 'Pulpal',
  label: both('Pulpal diagnosis', 'تشخيص اللب'),
  hidden: true, // the first version of the form; `pulpalDx` replaced it and reads this value while it has none of its own
  source: AAE,
  options: [
    { value: 'normal', label: both('Normal pulp', 'لب طبيعي'), tone: 'normal' },
    { value: 'reversible', label: both('Reversible pulpitis', 'التهاب لب عكوس'), suggest: [problem('Pulpal diagnosis', 'Reversible pulpitis')] },
    { value: 'sip', label: both('Symptomatic irreversible pulpitis', 'التهاب لب لا عكوس مع أعراض'), suggest: [problem('Pulpal diagnosis', 'Symptomatic irreversible pulpitis')] },
    { value: 'aip', label: both('Asymptomatic irreversible pulpitis', 'التهاب لب لا عكوس دون أعراض'), suggest: [problem('Pulpal diagnosis', 'Asymptomatic irreversible pulpitis')] },
    { value: 'necrosis', label: both('Pulp necrosis', 'نخر اللب'), suggest: [problem('Pulpal diagnosis', 'Pulp necrosis')] },
    { value: 'treated', label: both('Previously treated', 'معالج سابقًا'), suggest: [problem('Pulpal diagnosis', 'Previously treated'), plan('Technique', 'Non-surgical retreatment')] },
    { value: 'initiated', label: both('Previously initiated therapy', 'علاج بدأ سابقًا'), suggest: [problem('Pulpal diagnosis', 'Previously initiated')] },
  ],
};

const PERIAPICAL: SelectField = {
  kind: 'select',
  key: 'periapical',
  abbr: 'Periapical',
  label: both('Periapical diagnosis', 'تشخيص ما حول الذروة'),
  hidden: true, // the first version of the form; `periapicalDx` replaced it and reads this value while it has none of its own
  source: AAE,
  options: [
    { value: 'normal', label: both('Normal apical tissues', 'أنسجة ذروية طبيعية'), tone: 'normal', suggest: [problem('Periapical diagnosis', 'Normal apical tissues')] },
    { value: 'sap', label: both('Symptomatic apical periodontitis', 'التهاب ذروي مع أعراض'), suggest: [problem('Periapical diagnosis', 'Symptomatic apical periodontitis')] },
    { value: 'aap', label: both('Asymptomatic apical periodontitis', 'التهاب ذروي دون أعراض'), suggest: [problem('Periapical diagnosis', 'Asymptomatic apical periodontitis')] },
    { value: 'aaa', label: both('Acute apical abscess', 'خراج ذروي حاد'), suggest: [problem('Periapical diagnosis', 'Acute apical abscess')] },
    { value: 'caa', label: both('Chronic apical abscess', 'خراج ذروي مزمن'), suggest: [problem('Periapical diagnosis', 'Chronic apical abscess')] },
    { value: 'osteitis', label: both('Condensing osteitis', 'التهاب عظم متكثف'), suggest: [problem('Periapical diagnosis', 'Condensing osteitis')] },
  ],
};

const RUBBER_DAM: SelectField = {
  kind: 'select',
  key: 'rubberDam',
  abbr: 'Rubber dam',
  label: both('Rubber dam', 'الحاجز المطاطي'),
  source: 'Standard record item',
  options: [
    { value: 'yes', label: both('Used', 'مستخدم') },
    { value: 'no', label: both('Not used', 'غير مستخدم') },
  ],
};

const VISITS: NumberField = {
  kind: 'number',
  key: 'visits',
  abbr: 'Visits',
  label: both('Number of visits', 'عدد الزيارات'),
  min: 1,
  max: CANAL_NORMS.maxVisits,
  step: 1,
  decimals: 0,
  source: 'Standard record item',
  bands: [
    { when: { lte: 1 }, label: both('Single visit', 'زيارة واحدة'), suggest: [plan('Technique', 'Single visit')] },
    { when: { gt: 1 }, label: both('Multiple visits', 'عدة زيارات'), suggest: [plan('Technique', 'Multiple visits')] },
  ],
};

const RESTORATION: SelectField = {
  kind: 'select',
  key: 'restoration',
  abbr: 'Restoration',
  label: both('Final restoration', 'الترميم النهائي'),
  source: 'Standard record item',
  options: [
    { value: 'composite', label: both('Direct composite', 'حشوة كومبوزيت مباشرة'), suggest: [plan('Final restoration', 'Composite')] },
    { value: 'onlay', label: both('Onlay', 'أونلاي'), suggest: [plan('Final restoration', 'Onlay')] },
    { value: 'crown', label: both('Full crown', 'تاج كامل'), suggest: [plan('Final restoration', 'Full crown')] },
    { value: 'postCore', label: both('Post, core and crown', 'وتد وبناء وتاج'), suggest: [plan('Final restoration', 'Post & core + crown')] },
  ],
};

const RECALL: SelectField = {
  kind: 'select',
  key: 'recall',
  abbr: 'Recall',
  label: both('Recall', 'المراجعة'),
  source: 'Standard record item',
  options: [
    { value: '3m', label: both('3 months', '3 أشهر') },
    { value: '6m', label: both('6 months', '6 أشهر') },
    { value: '12m', label: both('12 months', '12 شهرًا') },
  ],
};

const NAME: TextField = { kind: 'text', key: 'name', label: both('Canal', 'القناة'), maxLength: 12, suggestions: ['Main', 'MB1', 'MB2', 'DB', 'P', 'MB', 'ML', 'D', 'DL', 'B', 'L'] };
const REF_POINT: TextField = { kind: 'text', key: 'refPoint', label: both('Reference point', 'نقطة المرجع'), maxLength: 30, suggestions: ['Incisal edge', 'Buccal cusp tip', 'Mesiobuccal cusp tip', 'Palatal cusp tip', 'Mesial marginal ridge'] };

const WORKING_LENGTH: NumberField = {
  kind: 'number',
  key: 'wl',
  abbr: 'WL',
  label: both('Working length', 'طول العمل'),
  unit: 'mm',
  min: CANAL_NORMS.workingLength.min,
  max: CANAL_NORMS.workingLength.max,
  step: 0.5,
  norm: { low: CANAL_NORMS.usualWorkingLength.low, high: CANAL_NORMS.usualWorkingLength.high },
  source: 'Sanity range, not a clinical norm (average tooth lengths in Wheeler’s Dental Anatomy are about 19–27 mm)',
  docRules: [`Values outside ${CANAL_NORMS.workingLength.min}–${CANAL_NORMS.workingLength.max} mm are refused as typing slips; values outside ${CANAL_NORMS.usualWorkingLength.low}–${CANAL_NORMS.usualWorkingLength.high} mm are kept and marked "please re-check".`],
  bands: [
    { at: 'low', label: both('Unusually short: please re-check the measurement', 'قصير على غير المعتاد: يُرجى إعادة القياس') },
    { at: 'high', label: both('Unusually long: please re-check the measurement', 'طويل على غير المعتاد: يُرجى إعادة القياس') },
  ],
};

const MAF: NumberField = {
  kind: 'number',
  key: 'maf',
  abbr: 'MAF',
  label: both('Master apical file (ISO size)', 'مبرد الذروة الرئيسي (مقاس ISO)'),
  min: CANAL_NORMS.maf.min,
  max: CANAL_NORMS.maf.max,
  step: 5,
  decimals: 0,
  source: 'ISO 3630-1 file sizes (6 to 140)',
};

const TAPER: SelectField = {
  kind: 'select',
  key: 'taper',
  abbr: 'Taper',
  label: both('Taper', 'الميلان (Taper)'),
  source: 'Standard record item',
  options: [
    { value: '02', label: both('.02', '.02') },
    { value: '04', label: both('.04', '.04') },
    { value: '06', label: both('.06', '.06') },
    { value: '08', label: both('.08', '.08') },
    { value: '10', label: both('.10', '.10') },
    { value: 'var', label: both('Variable', 'متغير') },
  ],
};

const SYSTEM: TextField = {
  kind: 'text',
  key: 'system',
  label: both('Technique / file system', 'التقنية / نظام المبارد'),
  maxLength: 40,
  suggestions: ['ProTaper Gold', 'ProTaper Next', 'WaveOne Gold', 'Reciproc Blue', 'HyFlex EDM', 'Vortex Blue', 'Hand K-files'],
};

const IRRIGATION: SelectField = {
  kind: 'select',
  key: 'irrigation',
  abbr: 'Irrigation',
  label: both('Irrigation', 'الغسول'),
  multi: true,
  source: 'Standard record item',
  options: [
    { value: 'naocl', label: both('NaOCl', 'هيبوكلوريت الصوديوم') },
    { value: 'edta', label: both('EDTA', 'EDTA') },
    { value: 'chx', label: both('Chlorhexidine (final rinse)', 'كلورهيكسيدين (غسول نهائي)'), suggest: [plan('Irrigation protocol', 'Chlorhexidine final rinse')] },
    { value: 'saline', label: both('Saline', 'محلول ملحي') },
    { value: 'activation', label: both('Ultrasonic activation', 'تنشيط بالموجات فوق الصوتية'), suggest: [plan('Irrigation protocol', 'Ultrasonic activation')] },
  ],
};

const MEDICAMENT: SelectField = {
  kind: 'select',
  key: 'medicament',
  abbr: 'Medicament',
  label: both('Intracanal medicament', 'الدواء داخل القناة'),
  source: 'Standard record item',
  options: [
    { value: 'none', label: both('None', 'لا يوجد') },
    { value: 'caoh', label: both('Calcium hydroxide', 'هيدروكسيد الكالسيوم') },
    { value: 'chx', label: both('Chlorhexidine gel', 'جل كلورهيكسيدين') },
    { value: 'abx', label: both('Antibiotic paste', 'معجون مضاد حيوي') },
  ],
};

const OBTURATION: SelectField = {
  kind: 'select',
  key: 'obturation',
  abbr: 'Obturation',
  label: both('Obturation technique', 'تقنية الحشو'),
  source: 'Standard record item',
  options: [
    { value: 'lateral', label: both('Cold lateral compaction', 'تكثيف جانبي بارد'), },
    { value: 'warm', label: both('Warm vertical compaction', 'تكثيف عمودي دافئ') },
    { value: 'cwave', label: both('Continuous wave', 'الموجة المستمرة') },
    { value: 'single', label: both('Single cone with bioceramic sealer', 'مخروط واحد مع سيلر حيوي سيراميكي') },
    { value: 'carrier', label: both('Carrier-based', 'قائم على الحامل') },
  ],
};

const SEALER: TextField = { kind: 'text', key: 'sealer', label: both('Sealer', 'السيلر'), maxLength: 40, suggestions: ['AH Plus', 'Bioceramic sealer', 'Zinc oxide–eugenol', 'Epiphany'] };

/* ---------------------------------------------------------------- diagnostic tests, PAI and outcome (added after the first release: keys only added) */

const TESTS_SRC = 'Pulp sensibility tests compared with a control tooth: Jafarzadeh & Abbott 2010 (Int Endod J 43:738–762 and 43:945–958); responses worded for the AAE terminology (Glickman 2009)';

const CONTROL_TOOTH: ToothPickerField = {
  kind: 'toothPicker',
  key: 'controlTooth',
  label: both('Control tooth (a healthy tooth of the same type)', 'السن الشاهد (سن سليم من النوع نفسه)'),
  source: TESTS_SRC,
};
const CONTROL_RESPONSE: SelectField = {
  kind: 'select',
  key: 'controlResponse',
  abbr: 'Control',
  label: both('Control tooth, same tests', 'السن الشاهد، الاختبارات نفسها'),
  source: TESTS_SRC,
  docRules: ['“Did not respond” is flagged and stops the app from suggesting a pulpal diagnosis (the pulp tests cannot be trusted when the control tooth does not respond).'],
  options: [
    { value: 'normal', label: both('Responded normally', 'استجاب بشكل طبيعي'), tone: 'normal' },
    { value: 'none', label: both('Did not respond: the pulp tests cannot be relied on', 'لم يستجب: لا يمكن الاعتماد على اختبارات اللب'), tone: 'flag' },
  ],
};
const SPONTANEOUS: SelectField = {
  kind: 'select',
  key: 'spontaneous',
  abbr: 'Spontaneous pain',
  label: both('Pain without a stimulus (spontaneous or waking at night)', 'ألم دون منبه (تلقائي أو يوقظ من النوم)'),
  source: 'AAE terminology, Glickman 2009 (spontaneous pain is a descriptor of symptomatic irreversible pulpitis and of acute apical abscess)',
  options: [
    { value: 'no', label: both('No', 'لا'), tone: 'normal' },
    { value: 'yes', label: both('Yes', 'نعم'), tone: 'flag' },
  ],
};
const THERMAL_OPTIONS: SelectField['options'] = [
  { value: 'normal', label: both('Normal: brief, like the control tooth', 'طبيعية: قصيرة مثل السن الشاهد'), tone: 'normal' },
  { value: 'exaggerated', label: both('Exaggerated: stronger than the control, eases at once when the stimulus is removed', 'مبالغ فيها: أقوى من السن الشاهد وتهدأ فور إزالة المنبه'), tone: 'flag' },
  { value: 'lingering', label: both('Lingering: the pain stays after the stimulus is removed', 'ممتدة: يبقى الألم بعد إزالة المنبه'), tone: 'flag' },
  { value: 'none', label: both('No response', 'لا استجابة'), tone: 'flag' },
  { value: 'unreliable', label: both('Not reliable (crown, calcified canal, anxious patient, recent trauma…)', 'غير موثوقة (تاج، قناة متكلسة، مريض قلق، رضح حديث…)') },
];
const thermal = (key: string, abbr: string, label: L10n, rules: string): SelectField => ({ kind: 'select', key, abbr, label, source: TESTS_SRC, docRules: [rules], options: THERMAL_OPTIONS });
const COLD = thermal('coldTest', 'Cold', both('Cold test', 'اختبار البرودة'), 'Normal gives no flag, and “not reliable” is left out of the readings; exaggerated, lingering and no response are flagged. They feed the suggested pulpal diagnosis (below).');
const HEAT = thermal('heatTest', 'Heat', both('Heat test (optional)', 'اختبار الحرارة (اختياري)'), 'Same answers as the cold test. Optional.');
const EPT: SelectField = {
  kind: 'select',
  key: 'eptTest',
  abbr: 'EPT',
  label: both('Electric pulp test', 'اختبار اللب الكهربائي'),
  source: TESTS_SRC,
  docRules: ['An electric pulp test says only whether the nerve fibres respond, not whether the pulp is healthy.'],
  options: [
    { value: 'normal', label: both('Responds, like the control tooth', 'يستجيب مثل السن الشاهد'), tone: 'normal' },
    { value: 'none', label: both('No response', 'لا استجابة'), tone: 'flag' },
    { value: 'unreliable', label: both('Not reliable (crown, calcified canal, recent trauma…)', 'غير موثوق (تاج، قناة متكلسة، رضح حديث…)') },
  ],
};
const PERCUSSION: SelectField = {
  kind: 'select',
  key: 'percussion',
  abbr: 'Percussion',
  label: both('Percussion', 'القرع'),
  source: 'AAE terminology, Glickman 2009 (normal apical tissues are not sensitive to percussion or palpation)',
  options: [
    { value: 'normal', label: both('Not tender', 'غير مؤلم'), tone: 'normal' },
    { value: 'tender', label: both('Tender', 'مؤلم'), tone: 'flag', suggest: [problem('Clinical / Radiographic', 'Tender to percussion')] },
  ],
};
const PALPATION: SelectField = {
  kind: 'select',
  key: 'palpation',
  abbr: 'Palpation',
  label: both('Palpation over the root', 'الجس فوق الجذر'),
  source: 'AAE terminology, Glickman 2009',
  options: [
    { value: 'normal', label: both('Not tender', 'غير مؤلم'), tone: 'normal' },
    { value: 'tender', label: both('Tender', 'مؤلم'), tone: 'flag' },
  ],
};
const BITE: SelectField = {
  kind: 'select',
  key: 'biteTest',
  abbr: 'Bite',
  label: both('Biting test', 'اختبار العض'),
  source: 'AAE terminology, Glickman 2009 (a painful response to biting)',
  options: [
    { value: 'normal', label: both('No pain', 'لا ألم'), tone: 'normal' },
    { value: 'painful', label: both('Pain on biting or on release', 'ألم عند العض أو عند تحرير العض'), tone: 'flag' },
  ],
};
const SOFT_TISSUE: SelectField = {
  kind: 'select',
  key: 'softTissue',
  abbr: 'Soft tissue',
  label: both('Swelling or sinus tract', 'تورم أو مسلك ناسور'),
  source: 'AAE terminology, Glickman 2009 (swelling: acute apical abscess; sinus tract: chronic apical abscess)',
  options: [
    { value: 'none', label: both('None', 'لا يوجد'), tone: 'normal' },
    { value: 'swelling', label: both('Swelling', 'تورم'), tone: 'flag', suggest: [problem('Clinical / Radiographic', 'Swelling')] },
    { value: 'sinus', label: both('Sinus tract', 'مسلك ناسور'), tone: 'flag', suggest: [problem('Clinical / Radiographic', 'Sinus tract')] },
  ],
};
const PROBING: NumberField = {
  kind: 'number',
  key: 'probing',
  abbr: 'Probing',
  label: both('Deepest probing depth around the tooth', 'أعمق عمق جس حول السن'),
  unit: 'mm',
  min: 0,
  max: 15,
  step: 1,
  decimals: 0,
  norm: { low: 0, high: 3 },
  source: 'Tonetti, Greenwell & Kornman 2018 (J Periodontol 89 Suppl 1:S159–S172): a pocket is deeper than 3 mm; endodontic–periodontal lesions: Herrera et al. 2018 (J Clin Periodontol 45 Suppl 20:S78–S94)',
  docRules: ['Above 3 mm the reading says to probe all around the tooth. The words about a crack or root fracture remind what an isolated narrow pocket can mean; they are not a diagnosis.'],
  bands: [{ at: 'high', label: both('Deeper than 3 mm: probe all around; one isolated narrow pocket may mean a crack, a root fracture or a combined endodontic–periodontal lesion', 'أعمق من 3 مم: افحص حول السن كله؛ جيب ضيق معزول قد يعني شرخًا أو كسر جذر أو آفة لبية لثوية مشتركة'), tone: 'flag' }],
};
const MOBILITY: SelectField = {
  kind: 'select',
  key: 'mobility',
  abbr: 'Mobility',
  label: both('Mobility', 'الحركة'),
  source: 'Miller 1950; Laster, Laudenbach & Stoller 1975 (J Periodontol 46:603–607)',
  options: [
    { value: '0', label: both('0: none', '0: لا توجد'), tone: 'normal' },
    { value: '1', label: both('1: just more than normal', '1: أكثر من الطبيعي بقليل') },
    { value: '2', label: both('2: moves sideways up to about 1 mm', '2: يتحرك جانبيًا حتى نحو 1 مم'), tone: 'flag' },
    { value: '3', label: both('3: moves more than 1 mm, or up and down', '3: يتحرك أكثر من 1 مم أو عموديًا'), tone: 'flag' },
  ],
};

const PAI_SRC = 'Ørstavik, Kerekes & Eriksen 1986 (Endod Dent Traumatol 2:20–34), Periapical Index scores 1–5; the descriptions are in the app’s own words and the reference radiographs are not reproduced';
const paiOptions = (flagDisease: boolean): SelectField['options'] => [
  { value: '1', label: both('PAI 1: normal periapical bone', 'PAI 1: عظم حول الذروة طبيعي'), tone: 'normal' },
  { value: '2', label: both('PAI 2: small changes in the bone pattern', 'PAI 2: تغيرات صغيرة في نمط العظم'), tone: 'normal' },
  { value: '3', label: both('PAI 3: bone changes with some loss of mineral', 'PAI 3: تغيرات في العظم مع فقد بعض المعادن'), ...(flagDisease ? { tone: 'flag' as const } : {}) },
  { value: '4', label: both('PAI 4: clear radiolucency around the apex', 'PAI 4: شفافية واضحة حول الذروة'), ...(flagDisease ? { tone: 'flag' as const } : {}) },
  { value: '5', label: both('PAI 5: severe, with signs of an acute flare-up', 'PAI 5: شديد مع علامات تفاقم حاد'), ...(flagDisease ? { tone: 'flag' as const } : {}) },
];
const PAI_PRE: SelectField = {
  kind: 'select',
  key: 'paiPre',
  abbr: 'PAI before',
  label: both('Periapical index before treatment (PAI)', 'المؤشر حول الذروة قبل العلاج (PAI)'),
  source: PAI_SRC,
  docRules: ['PAI 1–2 count as healthy, 3–5 as disease (Ørstavik 1986). Before treatment the disease scores are not flagged: they are the reason for the treatment.'],
  options: paiOptions(false),
};
const PAI_RECALL: SelectField = {
  kind: 'select',
  key: 'paiRecall',
  abbr: 'PAI at review',
  label: both('Periapical index at the review (PAI)', 'المؤشر حول الذروة عند المراجعة (PAI)'),
  source: PAI_SRC,
  docRules: ['At a review the disease scores (3–5) are flagged.'],
  options: paiOptions(true),
};
const RECALL_MONTHS: NumberField = {
  kind: 'number',
  key: 'recallMonths',
  abbr: 'Months',
  label: both('Months since treatment at this review', 'الأشهر منذ العلاج عند هذه المراجعة'),
  unit: 'months',
  min: 0,
  max: 240,
  step: 1,
  decimals: 0,
  source: 'Standard record item',
};
const RECALL_SYMPTOMS: SelectField = {
  kind: 'select',
  key: 'recallSymptoms',
  abbr: 'Symptoms',
  label: both('Symptoms at the review', 'الأعراض عند المراجعة'),
  source: 'Standard record item',
  docRules: ['When symptoms are present the app does not suggest “healed”: only the dentist can call the outcome.'],
  options: [
    { value: 'none', label: both('None', 'لا توجد'), tone: 'normal' },
    { value: 'present', label: both('Present', 'موجودة'), tone: 'flag' },
  ],
};

const DX_SRC = `${AAE}; the suggestion is the app’s reading of the tests and the dentist always confirms`;

const PULPAL_DX: ProposalField = {
  kind: 'proposal',
  key: 'pulpalDx',
  abbr: 'Pulpal',
  label: both('Pulpal diagnosis', 'تشخيص اللب'),
  legacyKey: 'pulpal',
  source: DX_SRC,
  docRules: [
    'This is the one diagnosis control. A case saved before the tests were added keeps its old pulpal diagnosis (stored under `pulpal`, now hidden): it shows here as the dentist’s own choice and is printed from here.',
    'Suggested only; the stored value is the dentist’s choice. If the control tooth did not respond, or the readable tests disagree (some respond, some do not), nothing is suggested.',
    'Order of the rules: every readable test gives no response → pulp necrosis (the reason says whether the control tooth was normal); a lingering response, or pain without a stimulus → symptomatic irreversible pulpitis; an exaggerated response that stops at once → reversible pulpitis; all normal → normal pulp.',
    'A tooth the tooth chart marks as root canal treated is proposed as “previously treated” (AAE) and never as pulp necrosis: the pulp was removed, so “no response” means nothing.',
    'Never suggested: asymptomatic irreversible pulpitis, previously initiated (they come from the history and the radiograph, not from the tests); “previously treated” only from the tooth chart.',
  ],
  options: PULPAL.options,
  inputs: {
    cold: { key: 'coldTest', type: 'choice', optional: true },
    heat: { key: 'heatTest', type: 'choice', optional: true },
    ept: { key: 'eptTest', type: 'choice', optional: true },
    spont: { key: 'spontaneous', type: 'choice', optional: true },
    control: { key: 'controlResponse', type: 'choice', optional: true },
    tooth: { key: 'tooth', type: 'teeth', optional: true },
    chart: { tool: 'teeth', key: 'chart', type: 'toothChart', optional: true },
  },
  propose: (x) => proposePulpal(x),
};
const PERIAPICAL_DX: ProposalField = {
  kind: 'proposal',
  key: 'periapicalDx',
  abbr: 'Periapical',
  label: both('Periapical diagnosis', 'تشخيص ما حول الذروة'),
  legacyKey: 'periapical',
  source: DX_SRC,
  docRules: [
    'This is the one diagnosis control. A case saved before the tests were added keeps its old periapical diagnosis (stored under `periapical`, now hidden): it shows here as the dentist’s own choice and is printed from here.',
    'Suggested only; the stored value is the dentist’s choice.',
    'Order of the rules: a sinus tract → chronic apical abscess; swelling with pain or tenderness → acute apical abscess; swelling with neither → nothing proposed (never “asymptomatic apical periodontitis” beside a swelling); tender to percussion, palpation or biting → symptomatic apical periodontitis; PAI 3 or more with no tenderness → asymptomatic apical periodontitis; not tender, PAI 2 or less (if given), no swelling → normal apical tissues.',
    'Never suggested: condensing osteitis (a radiographic judgement).',
  ],
  options: PERIAPICAL.options,
  inputs: {
    percussion: { key: 'percussion', type: 'choice', optional: true },
    palpation: { key: 'palpation', type: 'choice', optional: true },
    bite: { key: 'biteTest', type: 'choice', optional: true },
    soft: { key: 'softTissue', type: 'choice', optional: true },
    spont: { key: 'spontaneous', type: 'choice', optional: true },
    pai: { key: 'paiPre', type: 'choice', optional: true },
  },
  propose: (x) => proposePeriapical(x),
};
const OUTCOME: ProposalField = {
  kind: 'proposal',
  key: 'outcome',
  abbr: 'Outcome',
  label: both('Outcome at the review', 'النتيجة عند المراجعة'),
  source: 'Ørstavik 1986 (PAI 1–2 healthy, 3–5 disease); healed / healing / not healed as used by Friedman & Mor 2004 (J Calif Dent Assoc 32:493–503); the rules are the app’s reading',
  docRules: [
    'Suggested only. PAI 2 or less at the review → healed (not suggested when symptoms are present). PAI 3 or more: lower than before treatment → healing; not lower, or no disease before treatment → not healed. With no PAI before treatment and a PAI of 3 or more, nothing is suggested.',
  ],
  options: [
    { value: 'healed', label: both('Healed', 'التأم'), tone: 'normal' },
    { value: 'healing', label: both('Healing', 'قيد الالتئام') },
    { value: 'notHealed', label: both('Not healed', 'لم يلتئم'), tone: 'flag' },
  ],
  inputs: {
    pre: { key: 'paiPre', type: 'choice', optional: true },
    post: { key: 'paiRecall', type: 'choice', optional: true },
    symptoms: { key: 'recallSymptoms', type: 'choice', optional: true },
  },
  propose: (x) => proposeOutcome(x),
};

export const CANAL_FIELDS = [NAME, REF_POINT, WORKING_LENGTH, MAF, TAPER, SYSTEM, IRRIGATION, MEDICAMENT, OBTURATION, SEALER] as const;
export const TOOTH_FIELDS = [
  TOOTH,
  CONTROL_TOOTH,
  CONTROL_RESPONSE,
  SPONTANEOUS,
  COLD,
  HEAT,
  EPT,
  PERCUSSION,
  PALPATION,
  BITE,
  SOFT_TISSUE,
  PROBING,
  MOBILITY,
  PAI_PRE,
  PULPAL_DX,
  PERIAPICAL_DX,
  PULPAL,
  PERIAPICAL,
  RUBBER_DAM,
  VISITS,
  RESTORATION,
  RECALL,
  PAI_RECALL,
  RECALL_MONTHS,
  RECALL_SYMPTOMS,
  OUTCOME,
] as const;

/* ---------------------------------------------------------------- reviews of a tooth group */

const canalsOf = (g: Record<string, unknown>): Record<string, unknown>[] => (Array.isArray(g.canals) ? (g.canals as Record<string, unknown>[]) : []);
const nameOf = (c: Record<string, unknown>) => (typeof c.name === 'string' ? c.name.trim() : '');

/** A file system the technique chips can recognise. */
export const ROTARY = /protaper|hyflex|vortex|k3|twisted|rotary|\bni?ti\b/i;
export const RECIPROCATING = /waveone|reciproc/i;

export function canalReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const tooth = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  const canals = canalsOf(g);
  if (tooth && canals.length === 0) notes.push({ key: 'noCanals', tone: 'info', text: both('No canals recorded for this tooth yet', 'لم تُسجَّل قنوات لهذا السن بعد') });
  if ((tooth === '16' || tooth === '26') && canals.length > 0 && !canals.some((c) => /mb2/i.test(nameOf(c)))) {
    notes.push({ key: 'mb2', tone: 'info', text: both('MB2 not recorded for an upper first molar: confirm', 'لم تُسجَّل القناة MB2 للرحى العلوية الأولى: يُرجى التأكد') });
  }
  const noWl = canals.filter((c) => nameOf(c) && c.wl === undefined).map(nameOf);
  if (noWl.length) notes.push({ key: 'wl', tone: 'info', text: both(`Working length not recorded for ${noWl.join(', ')}`, `لم يُسجَّل طول العمل لـ ${noWl.join('، ')}`) });
  // Quiet prompts about the tests (the form only; never written on a slide).
  const pick = (k: string) => (typeof g[k] === 'string' ? (g[k] as string) : undefined);
  const testAnswers = { cold: pick('coldTest'), heat: pick('heatTest'), ept: pick('eptTest') };
  const anyTest = Object.values(testAnswers).some((v) => v !== undefined && v !== 'unreliable');
  if (pick('controlResponse') === 'none') {
    notes.push({ key: 'controlNone', tone: 'info', text: both('The control tooth did not respond: the pulp test results cannot be relied on, so no pulpal diagnosis is suggested', 'السن الشاهد لم يستجب: لا يمكن الاعتماد على نتائج اختبارات اللب، لذا لا يُقترح تشخيص للب') });
  } else if (anyTest && pick('controlResponse') === undefined) {
    notes.push({ key: 'noControl', tone: 'info', text: both('Pulp tests entered without a control tooth: record the control tooth’s response to the same tests', 'أُدخلت اختبارات اللب دون سن شاهد: سجّل استجابة السن الشاهد للاختبارات نفسها') });
  }
  if (testsDisagree({ cold: testAnswers.cold, heat: testAnswers.heat, ept: testAnswers.ept })) {
    notes.push({ key: 'testsDisagree', tone: 'info', text: both('The pulp tests disagree (some respond, some do not): repeat them before deciding; no pulpal diagnosis is suggested', 'اختبارات اللب غير متفقة (بعضها يستجيب وبعضها لا): كرّرها قبل القرار؛ ولا يُقترح تشخيص للب') });
  }
  if (pick('recallSymptoms') === 'present' && (pick('paiRecall') === '1' || pick('paiRecall') === '2')) {
    notes.push({ key: 'symptoms', tone: 'info', text: both('Symptoms at the review: the outcome is yours to call', 'أعراض عند المراجعة: النتيجة قرارك أنت') });
  }
  // Suggestions that need the whole tooth: the irrigation pair, and the file system family.
  const irrigants = new Set(canals.flatMap((c) => (Array.isArray(c.irrigation) ? (c.irrigation as string[]) : [])));
  const systems = canals.map((c) => (typeof c.system === 'string' ? c.system : '')).join(' ');
  const suggest = [
    ...(irrigants.has('naocl') && irrigants.has('edta') ? [plan('Irrigation protocol', 'NaOCl + EDTA')] : []),
    ...(ROTARY.test(systems) ? [plan('Technique', 'Rotary NiTi')] : []),
    ...(RECIPROCATING.test(systems) ? [plan('Technique', 'Reciprocating')] : []),
  ];
  if (suggest.length) notes.push({ key: 'protocol', tone: 'info', suggest });
  return notes;
}

export const canalHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  return both(t ? `Tooth ${t}` : `Tooth ${index + 1}`, t ? `السن ${t}` : `السن ${index + 1}`);
};
export const canalItemHeading = (g: Record<string, unknown>, index: number): L10n => {
  const n = nameOf(g);
  return both(n ? `Canal ${n}` : `Canal ${index + 1}`, n ? `القناة ${n}` : `القناة ${index + 1}`);
};

export const CANAL_TOOTH_ITEM: L10n = both('Tooth', 'سن');
export const CANAL_ITEM: L10n = both('Canal', 'قناة');

/* ---------------------------------------------------------------- the review document */

const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'canals', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

export const CANAL_NORM_ROWS: NormRow[] = [
  ...describeSections('canals', [{ fields: [...TOOTH_FIELDS.filter((f) => f.key !== 'tooth'), ...CANAL_FIELDS] }]),
  row(
    'canalPresets',
    'Canal names offered for a tooth',
    '',
    '',
    [
      rule('upper incisors, canines', 'Main', ''),
      rule('lower incisors', 'Main, L', ''),
      rule('upper first premolar', 'B, P', ''),
      rule('upper second premolar', 'Main, B, P', ''),
      rule('lower premolars', 'Main, L', ''),
      rule('upper molars', 'MB1, MB2, DB, P', ''),
      rule('lower molars', 'MB, ML, D (DB, DL as the alternative)', ''),
      rule('primary molars', 'upper MB, DB, P · lower MB, ML, D', ''),
    ],
    'Vertucci 1984 (Oral Surg Oral Med Oral Pathol 58:589–599); Cleghorn, Christie & Dong 2006 (J Endod 32:813–821)',
    ['These are the usual canal names, offered as quick buttons. Any canal can be added under any name. Please confirm the lists.'],
  ),
  row(
    'completeness',
    'Completeness prompts (quiet reminders, never flags)',
    '',
    '',
    [
      rule('upper first molar with canals but no MB2', 'MB2 not recorded for an upper first molar: confirm', 'info'),
      rule('tooth chosen, no canal added', 'No canals recorded for this tooth yet', 'info'),
      rule('a named canal without a working length', 'Working length not recorded for …', 'info'),
    ],
    'Cleghorn, Christie & Dong 2006 (J Endod 32:813–821): MB2 is found in more than half of upper first molars in published series',
    ['Prompts are shown in the form only; they are never written on the slides or the web page.'],
  ),
  row(
    'testPrompts',
    'Prompts about the diagnostic tests (quiet reminders)',
    '',
    '',
    [
      rule('a pulp test entered, no control tooth response', 'Pulp tests entered without a control tooth: record the control tooth’s response', 'info'),
      rule('the control tooth did not respond', 'The pulp test results cannot be relied on, so no pulpal diagnosis is suggested', 'info'),
      rule('some pulp tests respond, some do not', 'The pulp tests disagree: repeat them; no pulpal diagnosis is suggested', 'info'),
      rule('symptoms at the review with PAI 1–2', 'The outcome is yours to call', 'info'),
    ],
    'Jafarzadeh & Abbott 2010 (Int Endod J 43:738–762): sensibility tests are compared with a control tooth, and both false positives and false negatives occur',
    ['Prompts are shown in the form only; they are never written on the slides or the web page.'],
  ),
  row(
    'technique',
    'Technique chips read from the file system text',
    '',
    '',
    [
      rule('ProTaper, HyFlex, Vortex, K3, "rotary" …', 'Plan · Technique: Rotary NiTi', ''),
      rule('WaveOne, Reciproc', 'Plan · Technique: Reciprocating', ''),
      rule('NaOCl and EDTA both used', 'Plan · Irrigation protocol: NaOCl + EDTA', ''),
    ],
    'Naming convention of the endo specialty presets',
    [],
  ),
];

export const CANAL_CONFIRM: { widget: 'canals'; item: string; question: string }[] = [
  { widget: 'canals', item: 'Working length check', question: 'Usual range 8–30 mm (stored 5–35 mm); outside it the entry is marked “please re-check”. Suitable for your cases, including primary teeth?' },
  { widget: 'canals', item: 'Canal name lists', question: 'The quick-add canal names per tooth type (for example MB1, MB2, DB, P for upper molars). Agree?' },
  { widget: 'canals', item: 'Suggested pulpal diagnosis', question: 'From the tests: no response to every readable test → pulp necrosis; lingering response or pain without a stimulus → symptomatic irreversible pulpitis; exaggerated response that stops at once → reversible pulpitis; all normal → normal pulp. Nothing is suggested when the control tooth did not respond or the tests disagree. Agree with these rules and with the wording of the five responses?' },
  { widget: 'canals', item: 'Suggested periapical diagnosis', question: 'Sinus tract → chronic apical abscess; swelling with pain or tenderness → acute apical abscess; tender to percussion, palpation or biting → symptomatic apical periodontitis; PAI 3 or more and not tender → asymptomatic apical periodontitis; not tender and PAI 2 or less → normal. Agree?' },
  { widget: 'canals', item: 'Probing depth around the tooth', question: 'Deeper than 3 mm is flagged with a reminder about cracks, root fractures and endodontic–periodontal lesions. Agree with the 3 mm line and the wording? (Herrera 2018 was confirmed to exist, but its text was not read for this sentence.)' },
  { widget: 'canals', item: 'PAI wording', question: 'The five Periapical Index scores are described in the app’s own words (the original reference radiographs are not copied). Are the descriptions clear enough, and is 3 or more the right line for “disease”?' },
  { widget: 'canals', item: 'Outcome at the review', question: 'PAI 2 or less → healed; PAI 3 or more and lower than before → healing; not lower than before, or disease with none before → not healed; no “healed” suggestion when symptoms are present. Should an early review (for example under 12 months) be treated differently?' },
];

export const CANAL_NORM_NOTES: Record<string, string> = {
  'canals.wl': 'The range 8–30 mm is a typing sanity check (stored range 5–35 mm), not a norm. Please confirm it suits your cases (primary teeth are short).',
};

/** A list of teeth, each with a list of canals (its fields are declared above). */
export const CANALS_SCHEMA: WidgetSchema = {
  id: 'canals',
  version: 1,
  title: both('Root canals', 'قنوات الجذور'),
  slideTitle: both('Root canal treatment record', 'سجل علاج قنوات الجذور'),
  standard: both('AAE diagnostic terminology; canal names follow Vertucci and the usual teaching', 'مصطلحات AAE التشخيصية؛ وأسماء القنوات حسب Vertucci والتدريس المعتاد'),
  sections: [
    {
      id: 'teeth',
      title: both('Treated teeth', 'الأسنان المعالجة'),
      fields: [
        {
          kind: 'repeat',
          key: 'teeth',
          label: both('Treated teeth', 'الأسنان المعالجة'),
          itemLabel: CANAL_TOOTH_ITEM,
          max: 16,
          heading: canalHeading,
          review: (g) => canalReview(g),
          fields: [
            ...TOOTH_FIELDS,
            {
              kind: 'repeat',
              key: 'canals',
              label: both('Canals', 'القنوات'),
              itemLabel: CANAL_ITEM,
              max: 8,
              heading: canalItemHeading,
              quickAdd: canalQuickAdd,
              fields: CANAL_FIELDS,
            },
          ],
        },
      ],
    },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: CANALS_SCHEMA,
  pages: canalPages,
  norms: { title: 'Root canal record (`canals`)', order: 40, rows: CANAL_NORM_ROWS, confirm: CANAL_CONFIRM, notes: CANAL_NORM_NOTES },
});
