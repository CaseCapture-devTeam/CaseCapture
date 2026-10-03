/**
 * The lesion / cyst record (`lesion`): one group per lesion: site, size, clinical and radiographic features, provisional diagnosis,
 * the biopsy taken and the histopathology result. A record of what was seen and done: no numeric norms, and the app never names a
 * diagnosis by itself (the provisional diagnosis is the dentist's own text).
 */
import { both, type GroupNote, type L10n, type NumberField, type SelectField, type Sug, type TextField, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { implantPages } from '../repeatPages';

const TEXTBOOK = 'Standard descriptors of oral radiology and pathology teaching (White & Pharoah, Oral Radiology; Neville et al., Oral and Maxillofacial Pathology)';

const SITE: TextField = {
  kind: 'text',
  key: 'site',
  abbr: 'Site',
  label: both('Site', 'الموضع'),
  maxLength: 60,
  // Jaw sites only: soft-tissue sites (tongue, floor of mouth, cheek, gingiva, lip) belong to the oral mucosal lesion record.
  suggestions: ['Mandible, body', 'Mandible, angle and ramus', 'Mandible, symphysis', 'Maxilla, anterior', 'Maxilla, posterior', 'Maxillary sinus', 'Palate (bone)'],
};

const TEETH: ToothPickerField = { kind: 'toothPicker', key: 'teeth', many: true, abbr: 'Teeth', label: both('Teeth related to the lesion', 'الأسنان المرتبطة بالآفة'), source: 'FDI two-digit notation' };

const SIZE_LONG: NumberField = { kind: 'number', key: 'sizeLong', abbr: 'Long axis', label: both('Size, longest diameter', 'الحجم، أطول قطر'), unit: 'mm', min: 1, max: 150, step: 1, decimals: 0, source: 'Measured on the radiograph or clinically' };
const SIZE_SHORT: NumberField = { kind: 'number', key: 'sizeShort', abbr: 'Short axis', label: both('Size, shortest diameter', 'الحجم، أقصر قطر'), unit: 'mm', min: 1, max: 150, step: 1, decimals: 0, source: 'Measured on the radiograph or clinically' };

const CLINICAL: SelectField = {
  kind: 'select',
  key: 'clinical',
  multi: true,
  abbr: 'Clinical',
  label: both('Clinical features', 'الموجودات السريرية'),
  source: TEXTBOOK,
  options: [
    { value: 'swelling', label: both('Swelling', 'تورم') },
    { value: 'pain', label: both('Pain', 'ألم') },
    { value: 'paraesthesia', label: both('Altered sensation (paraesthesia or numbness): can go with an aggressive lesion', 'تغير في الإحساس (خدر أو تنميل): قد يرافق آفة عدوانية'), tone: 'flag' },
    { value: 'mobility', label: both('Loose or displaced teeth', 'أسنان متحركة أو مزاحة'), suggest: [problem('Clinical / Radiographic', 'Tooth mobility')] },
    { value: 'expansion', label: both('Bony expansion', 'تمدد عظمي'), suggest: [problem('Clinical / Radiographic', 'Bony expansion')] },
    { value: 'sinus', label: both('Draining sinus or pus', 'ناسور نازّ أو صديد') },
    { value: 'ulcer', label: both('Ulceration', 'تقرح') },
    { value: 'none', label: both('No symptoms (found on a radiograph)', 'بلا أعراض (اكتُشفت على الأشعة)') },
  ],
};

const LOCULARITY: SelectField = {
  kind: 'select',
  key: 'locularity',
  abbr: 'Locularity',
  label: both('Radiograph: one space or several', 'الأشعة: حيّز واحد أم عدة'),
  source: TEXTBOOK,
  options: [
    { value: 'uni', label: both('Unilocular (one space)', 'وحيد الحيز') },
    { value: 'multi', label: both('Multilocular (several spaces)', 'متعدد الحيزات') },
  ],
};

const BORDER: SelectField = {
  kind: 'select',
  key: 'border',
  abbr: 'Border',
  label: both('Radiograph: border', 'الأشعة: الحدود'),
  source: TEXTBOOK,
  options: [
    { value: 'corticated', label: both('Well defined with a thin dense rim', 'محددة جيدًا بحافة كثيفة رقيقة') },
    { value: 'defined', label: both('Well defined without a dense rim', 'محددة جيدًا دون حافة كثيفة') },
    { value: 'ill', label: both('Ill defined or moth-eaten: an aggressive or malignant lesion must be considered', 'غير محددة أو بنمط أكل العث: يجب التفكير بآفة عدوانية أو خبيثة'), tone: 'flag' },
  ],
};

const DENSITY: SelectField = {
  kind: 'select',
  key: 'density',
  abbr: 'Density',
  label: both('Radiograph: inside the lesion', 'الأشعة: داخل الآفة'),
  source: TEXTBOOK,
  options: [
    { value: 'lucent', label: both('Radiolucent (dark)', 'شفاف للأشعة (داكن)'), suggest: [problem('Clinical / Radiographic', 'Radiolucency')] },
    { value: 'opaque', label: both('Radiopaque (white)', 'ظليل للأشعة (أبيض)') },
    { value: 'mixed', label: both('Mixed', 'مختلط') },
  ],
};

const EFFECTS: SelectField = {
  kind: 'select',
  key: 'effects',
  multi: true,
  abbr: 'Effects',
  label: both('Radiograph: effect on neighbouring structures', 'الأشعة: التأثير في البنى المجاورة'),
  source: TEXTBOOK,
  options: [
    { value: 'resorption', label: both('Root resorption: can go with an aggressive lesion', 'امتصاص جذور: قد يرافق آفة عدوانية'), tone: 'flag' },
    { value: 'displacement', label: both('Displaced teeth', 'أسنان مزاحة') },
    { value: 'cortex', label: both('Thinned or expanded cortex', 'قشرة عظمية رقيقة أو ممتدة') },
    { value: 'perforation', label: both('Cortex perforated: can go with an aggressive lesion', 'ثقب في القشرة العظمية: قد يرافق آفة عدوانية'), tone: 'flag' },
    { value: 'crown', label: both('Surrounds the crown of an unerupted tooth', 'يحيط بتاج سن غير بازغ') },
    { value: 'canal', label: both('Displaces the nerve canal or the sinus floor', 'يزيح القناة العصبية أو قاع الجيب') },
  ],
};

const DIAGNOSIS_SUGGEST: readonly string[] = ['Radicular (periapical) cyst', 'Residual cyst', 'Dentigerous cyst', 'Odontogenic keratocyst', 'Ameloblastoma', 'Nasopalatine duct cyst', 'Central giant cell lesion', 'Fibro-osseous lesion'];

/** Chips a typed provisional diagnosis suggests: only for names that are in the specialty's own diagnosis presets. */
export function diagnosisChips(text: string): readonly Sug[] {
  const t = text.toLowerCase();
  const out: Sug[] = [];
  if (/dentigerous|follicular/.test(t)) out.push(problem('Diagnosis', 'Dentigerous cyst'));
  if (/periapical|radicular/.test(t)) out.push(problem('Diagnosis', 'Periapical cyst'));
  return out;
}

const PROVISIONAL: TextField = {
  kind: 'text',
  key: 'provisional',
  abbr: 'Provisional',
  label: both('Provisional diagnosis', 'التشخيص المبدئي'),
  maxLength: 120,
  suggestions: DIAGNOSIS_SUGGEST,
  suggest: diagnosisChips,
  source: 'The dentist\'s own entry; a dentigerous or a periapical (radicular) cyst suggests the matching Diagnosis chip',
};

const BIOPSY: SelectField = {
  kind: 'select',
  key: 'biopsy',
  abbr: 'Biopsy',
  label: both('Biopsy', 'الخزعة'),
  source: 'Standard record item',
  options: [
    { value: 'none', label: both('No biopsy', 'بلا خزعة') },
    { value: 'aspiration', label: both('Needle aspiration', 'سحب بالإبرة') },
    { value: 'incisional', label: both('Incisional biopsy (part of the lesion)', 'خزعة جزئية (جزء من الآفة)'), suggest: [plan('Procedure', 'Biopsy'), plan('Follow-up', 'Histopathology')] },
    { value: 'excisional', label: both('Excisional biopsy (the whole lesion)', 'خزعة استئصالية (الآفة كاملة)'), suggest: [plan('Procedure', 'Biopsy'), plan('Follow-up', 'Histopathology')] },
  ],
};

const HISTO: TextField = { kind: 'text', key: 'histo', abbr: 'Histopathology', label: both('Histopathology result', 'نتيجة الفحص النسيجي'), maxLength: 160 };

export const LESION_FIELDS = [SITE, TEETH, SIZE_LONG, SIZE_SHORT, CLINICAL, LOCULARITY, BORDER, DENSITY, EFFECTS, PROVISIONAL, BIOPSY, HISTO] as const;

export const lesionHeading = (g: Record<string, unknown>, index: number): L10n => {
  const site = typeof g.site === 'string' && g.site.trim() ? g.site.trim() : '';
  return both(site ? `Lesion ${index + 1}: ${site}` : `Lesion ${index + 1}`, site ? `الآفة ${index + 1}: ${site}` : `الآفة ${index + 1}`);
};

export function lesionReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  // Quiet prompt, not a diagnosis: features that can go with an aggressive lesion (textbook descriptors); the dentist decides what they mean.
  const has = (key: string, value: string) => (Array.isArray(g[key]) ? (g[key] as unknown[]).includes(value) : g[key] === value);
  const aggressive: L10n[] = [];
  if (g.border === 'ill') aggressive.push(both('an ill-defined or moth-eaten border', 'حدود غير محددة أو بنمط أكل العث'));
  if (has('clinical', 'paraesthesia')) aggressive.push(both('altered sensation', 'تغير في الإحساس'));
  if (has('effects', 'perforation')) aggressive.push(both('cortical perforation', 'ثقب في القشرة العظمية'));
  if (has('effects', 'resorption')) aggressive.push(both('root resorption', 'امتصاص الجذور'));
  if (aggressive.length) notes.push({ key: 'aggressive', tone: 'info', text: both(`Features that can go with an aggressive lesion: ${aggressive.map((a) => a.en).join(', ')}. A prompt to consider it, not a diagnosis`, `موجودات قد ترافق آفة عدوانية: ${aggressive.map((a) => a.ar).join('، ')}. تنبيه للتفكير بذلك وليس تشخيصًا`) });
  const taken = g.biopsy === 'incisional' || g.biopsy === 'excisional';
  if (taken && (typeof g.histo !== 'string' || !g.histo.trim())) notes.push({ key: 'histo', tone: 'info', text: both('Biopsy taken: the histopathology result is not recorded yet', 'أُخذت خزعة: لم تُسجَّل نتيجة الفحص النسيجي بعد') });
  return notes;
}

const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'lesion', key, measure, unit, normal, rules, source, notes });
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

export const LESION_NORM_ROWS: NormRow[] = [
  ...describeSections('lesion', [{ fields: LESION_FIELDS }]).filter((r) => r.key !== 'teeth'),
  row(
    'prompts',
    'Quiet prompts and chips of the record',
    '',
    '',
    [
      rule('ill-defined border, altered sensation, cortical perforation or root resorption ticked', 'Flag on the entry, and a form-only prompt: features that can go with an aggressive lesion (not a diagnosis)', 'flag'),
      rule('incisional or excisional biopsy and no result typed', 'Form-only reminder: the histopathology result is not recorded yet', 'info'),
      rule('provisional diagnosis contains "dentigerous" or "follicular"', 'Chip: Diagnosis · Dentigerous cyst', '', ['Problem · Diagnosis: Dentigerous cyst']),
      rule('provisional diagnosis contains "periapical" or "radicular"', 'Chip: Diagnosis · Periapical cyst', '', ['Problem · Diagnosis: Periapical cyst']),
    ],
    'Convention of this app',
    [],
  ),
];

export const LESION_CONFIRM: { widget: 'lesion'; item: string; question: string }[] = [
  { widget: 'lesion', item: 'Flags for aggressive features', question: 'Altered sensation, a perforated cortex, root resorption and an ill-defined border are now flagged, with a quiet prompt, as features that can go with an aggressive lesion. They are prompts to consider it, never a diagnosis (benign lesions also resorb roots, for example). Agree with these four, or should some be left unflagged?' },
  { widget: 'lesion', item: 'Clinical and radiographic descriptors', question: 'Locularity, border (an ill-defined or moth-eaten border is flagged), inside density, effects on neighbouring structures, and the clinical feature list are the usual teaching terms; the lists could not be matched to one named source. Please check them.' },
  { widget: 'lesion', item: 'Provisional diagnosis suggestions', question: 'Eight typed-in suggestions (radicular, residual, dentigerous, odontogenic keratocyst, ameloblastoma, nasopalatine duct cyst, central giant cell lesion, fibro-osseous lesion). Mucocele and fibroma were removed, and the soft-tissue sites (tongue, floor of mouth, cheek, gingiva, lip) too: they belong to the oral mucosal lesion record, this one is for jaw lesions and cysts. Anything to add or remove? The app never fills the diagnosis itself.' },
  { widget: 'lesion', item: 'Biopsy types', question: 'No biopsy, needle aspiration, incisional, excisional. Incisional and excisional suggest the plan chips "Biopsy" and "Histopathology". Agree?' },
];

export const LESION_NORM_NOTES: Record<string, string> = {
  'lesion.border': 'An ill-defined or moth-eaten border is drawn as a flag, as a prompt to consider an aggressive lesion; it is not a diagnosis.',
  'lesion.clinical': 'Altered sensation is flagged like the border: a prompt, not a diagnosis.',
  'lesion.effects': 'Root resorption and a perforated cortex are flagged like the border: prompts, not diagnoses.',
};

/** A list of lesions, one group each (its fields are declared above). */
export const LESION_SCHEMA: WidgetSchema = {
  id: 'lesion',
  version: 1,
  title: both('Jaw lesion / cyst record', 'سجل آفة / كيس الفك'),
  slideTitle: both('Jaw lesion / cyst record', 'سجل آفة / كيس الفك'),
  standard: both('Standard clinical and radiographic descriptors, biopsy type and histopathology result', 'الأوصاف السريرية والشعاعية المعتادة، ونوع الخزعة ونتيجة الفحص النسيجي'),
  sections: [
    {
      id: 'lesions',
      title: both('Lesions', 'الآفات'),
      fields: [{ kind: 'repeat', key: 'lesions', label: both('Lesions', 'الآفات'), itemLabel: both('Lesion', 'آفة'), max: 8, heading: lesionHeading, review: (g) => lesionReview(g), fields: LESION_FIELDS }],
    },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: LESION_SCHEMA,
  pages: implantPages,
  norms: { title: 'Jaw lesion / cyst record (`lesion`)', order: 115, rows: LESION_NORM_ROWS, confirm: LESION_CONFIRM, notes: LESION_NORM_NOTES },
});
