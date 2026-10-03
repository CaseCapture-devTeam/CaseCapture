/**
 * Pulp therapy and crown record (`pedoPulp`) of a child's tooth: one group per tooth. The pulp terms and the materials follow the AAPD
 * guideline on pulp therapy (our own wording). The record has no numbers; the prompts only point out where an entry does not fit the
 * guideline, and the dentist decides.
 */
import { both, type GroupNote, type L10n, type RepeatField, type SelectField, type SelectOption, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, plan, problem, type NormRow } from '../normsKit';
import { implantPages } from '../repeatPages';
import { isPrimary } from '../teeth/numbering';
import { schemaTool, type ClinicalTool } from '../tool';

const AAPD = 'AAPD Guideline on Pulp Therapy for Primary and Immature Permanent Teeth (revised 2014; Reference Manual 38(6), pp. 280–288)';
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'pedoPulp', key, measure, unit, normal, rules, source, notes });

const TOOTH: ToothPickerField = { kind: 'toothPicker', key: 'tooth', label: both('Tooth', 'السن'), source: 'FDI two-digit notation' };

const PULP_STATUS: SelectField = {
  kind: 'select',
  key: 'pulpStatus',
  abbr: 'Pulp',
  label: both('Pulp status', 'حالة اللب'),
  source: AAPD,
  docRules: ['The AAPD clinical diagnosis: normal pulp, reversible pulpitis (can heal), irreversible pulpitis (cannot heal), necrotic pulp.'],
  options: [
    { value: 'normal', label: both('Normal pulp', 'لب طبيعي'), tone: 'normal' },
    { value: 'reversible', label: both('Reversible pulpitis', 'التهاب لب عكوس'), suggest: [problem('Dental findings', 'Deep carious lesion')] },
    { value: 'irreversible', label: both('Irreversible pulpitis', 'التهاب لب لا عكوس'), tone: 'flag', suggest: [problem('Dental findings', 'Pulpally involved tooth')] },
    { value: 'necrotic', label: both('Necrotic pulp', 'نخر اللب'), tone: 'flag', suggest: [problem('Dental findings', 'Pulpally involved tooth')] },
  ],
};
const EXPOSURE: SelectField = {
  kind: 'select',
  key: 'exposure',
  abbr: 'Exposure',
  label: both('Pulp exposure', 'انكشاف اللب'),
  source: AAPD,
  options: [
    { value: 'none', label: both('No exposure', 'لا انكشاف'), tone: 'normal' },
    { value: 'mechanical', label: both('Small mechanical exposure', 'انكشاف ميكانيكي صغير') },
    { value: 'traumatic', label: both('Traumatic exposure', 'انكشاف رضّي') },
    { value: 'carious', label: both('Carious exposure', 'انكشاف نخري') },
  ],
};
const therapy = (value: string, en: string, ar: string, chip?: string): SelectOption => ({ value, label: both(en, ar), ...(chip ? { suggest: [plan('Pulp therapy', chip)] } : {}) });
const TREATMENT: SelectField = {
  kind: 'select',
  key: 'treatment',
  abbr: 'Treatment',
  label: both('Treatment', 'العلاج'),
  source: AAPD,
  docRules: [
    'Indirect pulp treatment and pulpotomy are for a normal pulp or reversible pulpitis; pulpectomy is for irreversible pulpitis or necrosis (AAPD). Direct pulp capping is for a small mechanical or traumatic exposure; the guideline does not recommend it for a carious exposure in a primary tooth. The prompts say so; the dentist decides.',
    'All pulp therapy is to be done with rubber dam or equally effective isolation (AAPD).',
  ],
  options: [
    therapy('indirect', 'Indirect pulp cap (indirect pulp treatment)', 'تغطية لب غير مباشرة', 'Indirect pulp cap'),
    therapy('direct', 'Direct pulp cap', 'تغطية لب مباشرة'),
    therapy('pulpotomy', 'Pulpotomy', 'بتر اللب', 'Pulpotomy'),
    therapy('pulpectomy', 'Pulpectomy', 'استئصال اللب', 'Pulpectomy'),
    therapy('crownOnly', 'Crown or restoration only (no pulp therapy)', 'تاج أو ترميم فقط (دون علاج لب)'),
    therapy('spaceMaintainer', 'Space maintainer only', 'حافظ مسافة فقط'),
  ],
};
const ISOLATION: SelectField = {
  kind: 'select',
  key: 'isolation',
  abbr: 'Isolation',
  label: both('Isolation', 'العزل'),
  source: AAPD,
  options: [
    { value: 'rubberDam', label: both('Rubber dam', 'الحاجز المطاطي'), tone: 'normal' },
    { value: 'other', label: both('Other equally effective isolation', 'عزل آخر بفعالية مماثلة') },
    { value: 'none', label: both('No isolation', 'دون عزل'), tone: 'flag' },
  ],
};
const CAP_MATERIAL: SelectField = {
  kind: 'select',
  key: 'capMaterial',
  abbr: 'Cap material',
  label: both('Pulp cap: lining or base material', 'التغطية: مادة البطانة أو القاعدة'),
  source: AAPD,
  docRules: ['AAPD names, for indirect pulp treatment, a dentin bonding agent, resin-modified glass ionomer, calcium hydroxide, zinc oxide–eugenol or glass ionomer; calcium hydroxide should be sealed over with glass ionomer or reinforced zinc oxide–eugenol. For direct capping: MTA or calcium hydroxide.'],
  options: [
    { value: 'calciumSilicate', label: both('Calcium silicate cement (MTA type)', 'إسمنت سيليكات الكالسيوم (نوع MTA)') },
    { value: 'calciumHydroxide', label: both('Calcium hydroxide', 'هيدروكسيد الكالسيوم') },
    { value: 'rmgi', label: both('Resin-modified glass ionomer', 'زجاج أيونومر معدّل بالراتنج') },
    { value: 'glassIonomer', label: both('Glass ionomer', 'زجاج أيونومر') },
    { value: 'bonding', label: both('Dentin bonding agent', 'مادة لاصقة للعاج') },
    { value: 'zoe', label: both('Reinforced zinc oxide–eugenol', 'أكسيد الزنك واليوجينول المقوّى') },
  ],
};
const PULPOTOMY_AGENT: SelectField = {
  kind: 'select',
  key: 'pulpotomyAgent',
  abbr: 'Pulpotomy agent',
  label: both('Pulpotomy: medicament on the radicular pulp', 'بتر اللب: الدواء على اللب الجذري'),
  source: AAPD,
  docRules: ['AAPD (2014 text): formocresol or ferric sulfate are the long-term clinically successful medicaments; sodium hypochlorite had comparable results; calcium hydroxide less long-term success; MTA performed equal to or better than formocresol or ferric sulfate; electrosurgery has also shown success. Please check against the current AAPD revision.'],
  options: [
    { value: 'calciumSilicate', label: both('Calcium silicate cement (MTA type)', 'إسمنت سيليكات الكالسيوم (نوع MTA)') },
    { value: 'formocresol', label: both('Formocresol', 'الفورموكريزول') },
    { value: 'ferricSulfate', label: both('Ferric sulfate', 'كبريتات الحديديك') },
    { value: 'naocl', label: both('Sodium hypochlorite', 'هيبوكلوريت الصوديوم') },
    { value: 'calciumHydroxide', label: both('Calcium hydroxide', 'هيدروكسيد الكالسيوم') },
    { value: 'electrosurgery', label: both('Electrosurgery (no medicament)', 'الجراحة الكهربائية (دون دواء)') },
  ],
};
const OBTURATION: SelectField = {
  kind: 'select',
  key: 'obturation',
  abbr: 'Obturation',
  label: both('Pulpectomy: root filling material', 'استئصال اللب: مادة حشو الجذر'),
  source: AAPD,
  docRules: ['AAPD: a resorbable material fills the canals of a primary tooth: non-reinforced zinc oxide–eugenol, an iodoform-based paste, or an iodoform and calcium hydroxide paste. A radiograph right after a pulpectomy documents the fill.'],
  options: [
    { value: 'zoe', label: both('Non-reinforced zinc oxide–eugenol', 'أكسيد الزنك واليوجينول غير المقوّى') },
    { value: 'iodoform', label: both('Iodoform-based paste', 'معجون يودوفورم') },
    { value: 'iodoformCaOH', label: both('Iodoform and calcium hydroxide paste', 'معجون يودوفورم وهيدروكسيد الكالسيوم') },
    { value: 'other', label: both('Other', 'أخرى') },
  ],
};
const restoration = (value: string, en: string, ar: string, chip: string | undefined): SelectOption => ({ value, label: both(en, ar), ...(chip ? { suggest: [plan('Restorative', chip)] } : {}) });
const RESTORATION: SelectField = {
  kind: 'select',
  key: 'restoration',
  abbr: 'Restoration',
  label: both('Final restoration or crown', 'الترميم النهائي أو التاج'),
  source: 'AAPD (2014 text: a stainless steel crown is the most effective long-term restoration after a primary pulpotomy). Zirconia crowns: standard record item',
  options: [
    restoration('ssc', 'Stainless steel crown', 'تاج من الفولاذ المقاوم للصدأ', 'Stainless steel crown'),
    restoration('zirconia', 'Zirconia crown', 'تاج زركونيا', undefined),
    restoration('composite', 'Composite restoration', 'حشوة كومبوزيت', 'Composite'),
    restoration('glassIonomer', 'Glass ionomer restoration', 'حشوة زجاج أيونومر', 'GIC'),
    restoration('strip', 'Strip crown', 'تاج شريطي', 'Strip crown'),
  ],
};
const spacer = (value: string, en: string, ar: string, chip?: string): SelectOption => ({ value, label: both(en, ar), ...(chip ? { suggest: [plan('Space management', chip)] } : {}) });
const SPACE_MAINTAINER: SelectField = {
  kind: 'select',
  key: 'spaceMaintainer',
  abbr: 'Space maintainer',
  label: both('Space maintainer', 'حافظ المسافة'),
  source: 'Standard record item (types in common use)',
  options: [
    spacer('bandLoop', 'Band and loop', 'حلقة وعروة', 'Band & loop'),
    spacer('crownLoop', 'Crown and loop', 'تاج وعروة'),
    spacer('distalShoe', 'Distal shoe', 'حذاء وحشي', 'Distal shoe'),
    spacer('lingualArch', 'Lingual holding arch', 'قوس لساني حافظ', 'Lingual arch'),
    spacer('nance', 'Nance arch', 'قوس نانس'),
    spacer('tpa', 'Transpalatal arch', 'قوس عبر الحنك'),
  ],
};
const RECALL: SelectField = {
  kind: 'select',
  key: 'recall',
  abbr: 'Recall',
  label: both('Recall', 'المراجعة'),
  source: AAPD,
  docRules: ['AAPD: clinical assessment of a pulp-treated tooth generally every six months; radiographs of primary pulpotomies at least yearly; young permanent teeth radiographically at 6 and 12 months.'],
  options: [
    { value: '6m', label: both('6 months', '6 أشهر') },
    { value: '12m', label: both('12 months', '12 شهرًا') },
  ],
};
/* ---------------------------------------------------------------- prompts */

export function pulpReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const tooth = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  const status = typeof g.pulpStatus === 'string' ? g.pulpStatus : '';
  const treatment = typeof g.treatment === 'string' ? g.treatment : '';
  const vital = status === 'normal' || status === 'reversible';
  const diseased = status === 'irreversible' || status === 'necrotic';
  if ((treatment === 'indirect' || treatment === 'pulpotomy') && diseased) {
    notes.push({ key: 'needsPulpectomy', tone: 'info', text: both('The AAPD uses indirect pulp treatment and pulpotomy for a normal pulp or reversible pulpitis; irreversible pulpitis or necrosis calls for pulpectomy (or extraction): confirm the pulp status', 'تستعمل AAPD المعالجة غير المباشرة وبتر اللب للب الطبيعي أو الالتهاب العكوس؛ أما الالتهاب اللاعكوس أو النخر فيستدعي استئصال اللب (أو الخلع): تأكد من حالة اللب') });
  }
  if (treatment === 'pulpectomy' && vital) {
    notes.push({ key: 'vitalPulpectomy', tone: 'info', text: both('The AAPD uses pulpectomy for irreversible pulpitis or necrosis; the pulp is recorded as normal or reversible: confirm the pulp status', 'تستعمل AAPD استئصال اللب في الالتهاب اللاعكوس أو النخر؛ واللب مسجل طبيعيًا أو عكوسًا: تأكد من حالة اللب') });
  }
  if (treatment === 'direct' && tooth && isPrimary(tooth) && g.exposure === 'carious') {
    notes.push({ key: 'carious', tone: 'info', text: both('The AAPD does not recommend direct pulp capping of a carious exposure in a primary tooth', 'لا توصي AAPD بالتغطية المباشرة للب عند انكشاف نخري في سن لبني') });
  }
  if (treatment === 'pulpectomy' && g.obturation === undefined) {
    notes.push({ key: 'obturation', tone: 'info', text: both('Root filling material not recorded for the pulpectomy', 'لم تُسجَّل مادة حشو الجذر لاستئصال اللب') });
  }
  if (treatment === 'pulpotomy' && g.pulpotomyAgent === undefined) {
    notes.push({ key: 'agent', tone: 'info', text: both('Pulpotomy medicament not recorded', 'لم يُسجَّل دواء بتر اللب') });
  }
  return notes;
}

const toothOf = (g: Record<string, unknown>): string => (Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '');
export const pulpHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = toothOf(g);
  const k = TREATMENT.options.find((o) => o.value === g.treatment);
  return both(`${t ? `Tooth ${t}` : `Tooth ${index + 1}`}${k ? `: ${k.label.en.split(' (')[0]}` : ''}`, `${t ? `السن ${t}` : `السن ${index + 1}`}${k ? `: ${k.label.ar}` : ''}`);
};

const TEETH: RepeatField = {
  kind: 'repeat',
  key: 'teeth',
  label: both('Treated teeth', 'الأسنان المعالجة'),
  itemLabel: both('Tooth', 'سن'),
  max: 16,
  heading: pulpHeading,
  review: (g) => pulpReview(g),
  fields: [TOOTH, PULP_STATUS, EXPOSURE, TREATMENT, ISOLATION, CAP_MATERIAL, PULPOTOMY_AGENT, OBTURATION, RESTORATION, SPACE_MAINTAINER, RECALL],
};

export const PULP_SCHEMA: WidgetSchema = {
  id: 'pedoPulp',
  version: 1,
  title: both('Pulp therapy and crowns', 'علاج اللب والتيجان'),
  slideTitle: both('Pulp therapy, crown and space maintainer record', 'سجل علاج اللب والتيجان وحافظ المسافة'),
  standard: both('AAPD pulp therapy guideline (terms and materials)', 'إرشادات AAPD لعلاج اللب (المصطلحات والمواد)'),
  sections: [{ id: 'teeth', title: both('Treated teeth', 'الأسنان المعالجة'), fields: [TEETH] }],
};

export const tool: ClinicalTool = schemaTool({
  schema: PULP_SCHEMA,
  pages: implantPages,
  norms: {
    title: 'Pulp therapy and crowns (`pedoPulp`)',
    order: 150,
    rows: [
      ...describeSections('pedoPulp', PULP_SCHEMA.sections),
      row('prompts', 'Prompts (quiet reminders, only in the form)', '', '', [
        rule('indirect pulp cap or pulpotomy with irreversible pulpitis or a necrotic pulp', 'The AAPD uses these for a normal pulp or reversible pulpitis: confirm the pulp status', 'info'),
        rule('pulpectomy with a normal pulp or reversible pulpitis', 'The AAPD uses pulpectomy for irreversible pulpitis or necrosis: confirm the pulp status', 'info'),
        rule('direct pulp cap, primary tooth, carious exposure', 'The AAPD does not recommend direct capping of a carious exposure in a primary tooth', 'info'),
        rule('pulpectomy without a root filling material, pulpotomy without a medicament', 'Material not recorded', 'info'),
      ], AAPD, ['The prompts never change what is stored or printed; the dentist decides.']),
    ],
    confirm: [
      { item: 'Pulp therapy: guideline revision', question: 'The pulp terms, the indications and the material lists were read from the 2014 text of the AAPD pulp therapy guideline. AAPD has revised its guidance since (newer text on calcium silicate cements and other pulpotomy agents). Please check the material lists and the three prompts against the current revision, and tell me what to change.' },
      { item: 'Space maintainer and crown types', question: 'The space maintainer types (band and loop, crown and loop, distal shoe, lingual arch, Nance, transpalatal) and the crown types (stainless steel, zirconia, strip crown) are the usual vocabulary, not taken from one guideline. Please add or remove any.' },
      { item: 'Recall', question: 'Recall 6 or 12 months follows the AAPD wording (clinical review about every six months; yearly radiographs of primary pulpotomies; 6 and 12 months for young permanent teeth). Agree?' },
    ],
    notes: {
      'pedoPulp.restoration': 'Stainless steel crown after a primary pulpotomy: AAPD 2014 text. Zirconia crowns are a standard record item with no norm.',
    },
  },
});
