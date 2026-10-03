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

const AAPD = 'AAPD Best Practices: Pulp Therapy for Primary and Immature Permanent Teeth (latest revision 2025, limited to the primary-teeth section; Reference Manual of Pediatric Dentistry, pp. 487–496; https://www.aapd.org/globalassets/media/policies_guidelines/bp_pulptherapy.pdf)';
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
    'Indirect pulp treatment and pulpotomy are for a normal pulp or reversible pulpitis; pulpectomy and LSTR (lesion sterilisation and tissue repair) are for irreversible pulpitis or necrosis of a primary tooth (AAPD 2025). Direct pulp capping is for a non-carious pinpoint exposure (under 1 mm) during preparation or after trauma; the guideline does not describe it for a carious exposure in a primary tooth. The prompts say so; the dentist decides.',
    'LSTR (antibiotic paste in the pulp chamber, usually without instrumenting the canals): the AAPD names it for irreversible pulpitis or necrosis of a primary tooth, and prefers it to pulpectomy when the tooth stays less than 12 months and shows root resorption. Contraindicated with an allergy to the agents, excessive internal or external resorption, a tooth nearing exfoliation, a perforated pulpal floor, or a patient at risk of infective endocarditis. It has no chip of its own because the paediatric specialty has no preset for it.',
    'All pulp therapy is to be done with rubber dam or equally effective isolation (AAPD).',
  ],
  options: [
    therapy('indirect', 'Indirect pulp cap (indirect pulp treatment)', 'تغطية لب غير مباشرة', 'Indirect pulp cap'),
    therapy('direct', 'Direct pulp cap', 'تغطية لب مباشرة'),
    therapy('pulpotomy', 'Pulpotomy', 'بتر اللب', 'Pulpotomy'),
    therapy('pulpectomy', 'Pulpectomy', 'استئصال اللب', 'Pulpectomy'),
    therapy('lstr', 'LSTR (lesion sterilisation and tissue repair)', 'التعقيم وإصلاح النسيج للآفة (LSTR)'),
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
  docRules: [
    'AAPD 2025, in the order of the list below: MTA and formocresol are the medicaments recommended for a tooth expected to be kept 24 months or more. Ferric sulfate, lasers, sodium hypochlorite and tricalcium silicate have CONDITIONAL recommendations. The AAPD recommends AGAINST calcium hydroxide for pulpotomy of a primary tooth: it stays in the list so a case can be recorded truthfully, and a prompt says so (never silently). Electrosurgery is from the older 2014 text and is not on the 2025 list.',
    'The “MTA” entry keeps the stored value used before (calciumSilicate), so saved cases are unchanged.',
  ],
  options: [
    { value: 'calciumSilicate', label: both('MTA (mineral trioxide aggregate)', 'MTA (رُكام ثلاثي أكسيد المعادن)') },
    { value: 'formocresol', label: both('Formocresol', 'الفورموكريزول') },
    { value: 'ferricSulfate', label: both('Ferric sulfate', 'كبريتات الحديديك') },
    { value: 'laser', label: both('Laser', 'الليزر') },
    { value: 'naocl', label: both('Sodium hypochlorite', 'هيبوكلوريت الصوديوم') },
    { value: 'tricalciumSilicate', label: both('Tricalcium silicate (for example Biodentine)', 'سيليكات ثلاثي الكالسيوم (مثل Biodentine)') },
    { value: 'calciumHydroxide', label: both('Calcium hydroxide (AAPD recommends against)', 'هيدروكسيد الكالسيوم (AAPD توصي بعدم استعماله)') },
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
  source: 'AAPD 2025 (for multisurface lesions a stainless steel crown is the restoration of choice after a primary pulpotomy). Zirconia crowns: standard record item',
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
  docRules: ['AAPD: clinical assessment of a pulp-treated tooth generally every six months; radiographs of primary pulpotomies at least yearly; young permanent teeth radiographically at 6 and 12 months. Non-vital treatments (pulpectomy, LSTR) are evaluated clinically and radiographically at least every 12 months (AAPD 2025); a prompt asks when no recall is recorded for them.'],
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
  if (treatment === 'lstr' && vital) {
    notes.push({ key: 'vitalLstr', tone: 'info', text: both('The AAPD uses LSTR for irreversible pulpitis or necrosis of a primary tooth; the pulp is recorded as normal or reversible: confirm the pulp status', 'تستعمل AAPD تقنية LSTR في الالتهاب اللاعكوس أو النخر في السن اللبني؛ واللب مسجل طبيعيًا أو عكوسًا: تأكد من حالة اللب') });
  }
  if (treatment === 'lstr' && tooth && !isPrimary(tooth)) {
    notes.push({ key: 'lstrPrimary', tone: 'info', text: both('The AAPD describes LSTR for primary teeth only', 'تصف AAPD تقنية LSTR للأسنان اللبنية فقط') });
  }
  if (treatment === 'pulpotomy' && g.pulpotomyAgent === 'calciumHydroxide' && !(tooth && !isPrimary(tooth))) {
    notes.push({ key: 'caOHPulpotomy', tone: 'info', text: both('The AAPD recommends against calcium hydroxide for pulpotomy of a primary tooth (MTA and formocresol are recommended; ferric sulfate, lasers, sodium hypochlorite and tricalcium silicate conditionally): confirm the medicament', 'توصي AAPD بعدم استعمال هيدروكسيد الكالسيوم في بتر لب السن اللبني (الموصى به: MTA والفورموكريزول؛ وبشروط: كبريتات الحديديك والليزر وهيبوكلوريت الصوديوم وسيليكات ثلاثي الكالسيوم): تأكد من الدواء') });
  }
  if ((treatment === 'pulpectomy' || treatment === 'lstr') && g.recall === undefined) {
    notes.push({ key: 'recallNonvital', tone: 'info', text: both('Recall not recorded: the AAPD reviews non-vital pulp treatments clinically and radiographically at least every 12 months', 'لم تُسجَّل المراجعة: تراجع AAPD علاجات اللب غير الحي سريريًا وشعاعيًا مرة كل 12 شهرًا على الأقل') });
  }
  if (treatment === 'pulpectomy' && vital) {
    notes.push({ key: 'vitalPulpectomy', tone: 'info', text: both('The AAPD uses pulpectomy for irreversible pulpitis or necrosis; the pulp is recorded as normal or reversible: confirm the pulp status', 'تستعمل AAPD استئصال اللب في الالتهاب اللاعكوس أو النخر؛ واللب مسجل طبيعيًا أو عكوسًا: تأكد من حالة اللب') });
  }
  if (treatment === 'direct' && tooth && isPrimary(tooth) && g.exposure === 'carious') {
    notes.push({ key: 'carious', tone: 'info', text: both('The AAPD describes direct pulp capping of a primary tooth only for a non-carious pinpoint exposure (under 1 mm), not for a carious exposure', 'تصف AAPD التغطية المباشرة للب في السن اللبني فقط عند انكشاف غير نخري بحجم رأس الدبوس (أقل من 1 مم)، وليس عند انكشاف نخري') });
  }
  if (treatment === 'direct' && tooth && isPrimary(tooth) && g.exposure === 'mechanical') {
    notes.push({ key: 'pinpoint', tone: 'info', text: both('Direct pulp capping is for a pinpoint exposure under 1 mm: for a larger exposure the AAPD points to pulpotomy', 'التغطية المباشرة للب لانكشاف بحجم رأس الدبوس أقل من 1 مم؛ وللانكشاف الأكبر تشير AAPD إلى بتر اللب') });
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
        rule('direct pulp cap, primary tooth, carious exposure', 'The AAPD describes direct capping only for a non-carious pinpoint exposure (under 1 mm)', 'info'),
        rule('direct pulp cap, primary tooth, mechanical exposure', 'Reminder: pinpoint exposure under 1 mm only; a larger one points to pulpotomy', 'info'),
        rule('pulpotomy of a primary tooth (or tooth not given) with calcium hydroxide', 'The AAPD recommends against calcium hydroxide for pulpotomy of a primary tooth: confirm the medicament', 'info'),
        rule('LSTR with a normal pulp or reversible pulpitis', 'The AAPD uses LSTR for irreversible pulpitis or necrosis: confirm the pulp status', 'info'),
        rule('LSTR on a permanent tooth', 'The AAPD describes LSTR for primary teeth only', 'info'),
        rule('pulpectomy or LSTR with no recall recorded', 'Non-vital treatments are reviewed at least every 12 months', 'info'),
        rule('pulpectomy without a root filling material, pulpotomy without a medicament', 'Material not recorded', 'info'),
      ], AAPD, ['The prompts never change what is stored or printed; the dentist decides.']),
    ],
    confirm: [
      { item: 'Pulp therapy: guideline revision', question: 'The pulp terms, indications and prompts now follow the 2025 AAPD Best Practices text (the primary-teeth section; I read the published PDF itself). Pulpotomy medicaments are listed as the AAPD ranks them: MTA and formocresol recommended; ferric sulfate, laser, sodium hypochlorite and tricalcium silicate conditional; calcium hydroxide kept so a case can be recorded, with a prompt that the AAPD recommends against it. LSTR was added as a treatment. The 2025 revision did not touch the section on immature permanent teeth, which keeps its older text. Agree with the list and the prompts?' },
      { item: 'Space maintainer and crown types', question: 'The space maintainer types (band and loop, crown and loop, distal shoe, lingual arch, Nance, transpalatal) and the crown types (stainless steel, zirconia, strip crown) are the usual vocabulary, not taken from one guideline. Please add or remove any.' },
      { item: 'Recall', question: 'Recall 6 or 12 months follows the AAPD wording (clinical review about every six months; yearly radiographs of primary pulpotomies; 6 and 12 months for young permanent teeth). Agree?' },
    ],
    notes: {
      'pedoPulp.restoration': 'Stainless steel crown for a multisurface lesion after a primary pulpotomy: AAPD 2025 text. Zirconia crowns are a standard record item with no norm.',
    },
  },
});
