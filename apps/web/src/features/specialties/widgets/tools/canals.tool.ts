/**
 * The endodontic record (`canals`): one group per tooth, one nested group per canal. Terminology is the AAE consensus list; the
 * only numbers are a sanity range for the working length (a check on typing, not a norm). Every sentence the record shows is here.
 */
import { both, type WidgetSchema, type GroupNote, type L10n, type NumberField, type QuickAdd, type SelectField, type TextField, type ToothPickerField } from '../schema';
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

export const CANAL_FIELDS = [NAME, REF_POINT, WORKING_LENGTH, MAF, TAPER, SYSTEM, IRRIGATION, MEDICAMENT, OBTURATION, SEALER] as const;
export const TOOTH_FIELDS = [TOOTH, PULPAL, PERIAPICAL, RUBBER_DAM, VISITS, RESTORATION, RECALL] as const;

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
  norms: { title: 'Root canal record (`canals`)', order: 50, rows: CANAL_NORM_ROWS, confirm: CANAL_CONFIRM, notes: CANAL_NORM_NOTES },
});
