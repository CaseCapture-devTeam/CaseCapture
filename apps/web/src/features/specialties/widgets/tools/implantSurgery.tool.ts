/**
 * The implant surgery record (`implantSurgery`): what was placed and how stable it was, one group per implant. The planning of the site
 * stays in `implantSite`. Brand and lot are free text (never a list of products). Bone quality can be recorded with Misch OR with
 * Lekholm & Zarb. The numbers (torque, ISQ) are described, never used to decide anything.
 */
import { both, type GroupNote, type L10n, type NumberField, type SelectField, type TextField, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, plan, type NormRow } from '../normsKit';
import { schemaTool, type ClinicalTool } from '../tool';
import { implantPages } from '../repeatPages';

const GALLUCCI = 'Gallucci et al. 2018 (Clin Oral Implants Res 29 Suppl 16:106–134): published protocols use a minimum insertion torque of 20 to 45 Ncm and a minimum ISQ of 60 to 65 https://onlinelibrary.wiley.com/doi/10.1111/clr.13298';
const TORQUE_REVIEW = 'Analyzing stability parameters for assessing immediate and early loading of implants (PMC12697411) https://pmc.ncbi.nlm.nih.gov/articles/PMC12697411/';
const ISQ_SOURCE = 'ISQ bands as commonly quoted (under 60 low, 60 to 70 medium, over 70 high); resonance frequency analysis, Sennerby & Meredith 2008 (Periodontol 2000 47:51–66); same bands in PMC12697411';
const MISCH = 'Misch 1990 (Int J Oral Implantol 6:23–31)';
const LEKHOLM = 'Lekholm & Zarb 1985 (in Brånemark, Zarb & Albrektsson, Tissue-Integrated Prostheses, Quintessence, pp. 199–209) https://www.researchgate.net/figure/Grading-system-for-bone-quality-assessment-Lekholm-Zarb-1985-In-1988-Misch-defined_fig3_221917509';

export const SURGERY_NORMS = {
  /** Insertion torque (Ncm): from here on it is at the figure most often used for immediate loading. */
  torqueImmediate: 35,
  /** ISQ bands: under `medium` low, from `medium` to `high` medium, over `high` high. */
  isq: { medium: 60, high: 70 },
} as const;
const N = SURGERY_NORMS;

const TOOTH: ToothPickerField = { kind: 'toothPicker', key: 'tooth', label: both('Implant position (FDI)', 'موضع الزرعة (FDI)'), source: 'FDI two-digit notation' };

const SYSTEM: TextField = { kind: 'text', key: 'system', label: both('Implant system / brand and type', 'نظام الزرعة / الماركة والنوع'), maxLength: 60 };
const LOT: TextField = { kind: 'text', key: 'lot', label: both('Lot / batch number', 'رقم الدفعة (Lot)'), maxLength: 30 };

const DIAMETER: NumberField = { kind: 'number', key: 'diameter', abbr: '⌀', label: both('Implant diameter', 'قطر الزرعة'), unit: 'mm', min: 2.5, max: 7.5, step: 0.1, source: 'Manufacturer range' };
const LENGTH: NumberField = { kind: 'number', key: 'length', abbr: 'Length', label: both('Implant length', 'طول الزرعة'), unit: 'mm', min: 4, max: 21, step: 0.5, source: 'Manufacturer range' };

const TORQUE: NumberField = {
  kind: 'number',
  key: 'torque',
  abbr: 'Torque',
  label: both('Insertion torque', 'عزم الإدخال'),
  unit: 'Ncm',
  min: 1,
  max: 150,
  step: 1,
  decimals: 0,
  source: `${GALLUCCI}; ${TORQUE_REVIEW}`,
  docRules: [`${N.torqueImmediate} Ncm or more is the figure most often used as the lower limit for immediate loading; published protocols range from 20 to 45 Ncm. The app only describes the value; it never decides the loading.`],
  bands: [
    { when: { lt: N.torqueImmediate }, label: both('Under 35 Ncm: below the figure most often used for immediate loading', 'أقل من 35 Ncm: دون الرقم الأكثر استخدامًا للتحميل الفوري') },
    { when: { gte: N.torqueImmediate }, label: both('35 Ncm or more: at or above the figure most often used for immediate loading', '35 Ncm أو أكثر: عند الرقم الأكثر استخدامًا للتحميل الفوري أو فوقه'), tone: 'normal' },
  ],
};

const ISQ: NumberField = {
  kind: 'number',
  key: 'isq',
  abbr: 'ISQ',
  label: both('ISQ (lowest reading)', 'ISQ (أدنى قراءة)'),
  min: 1,
  max: 100,
  step: 1,
  decimals: 0,
  source: ISQ_SOURCE,
  docRules: [`Under ${N.isq.medium} = low stability, ${N.isq.medium} to ${N.isq.high} = medium, over ${N.isq.high} = high. Low stability suggests the "Delayed / conventional" loading chip. Exactly ${N.isq.high} counts as medium here; sources word the boundary differently (high “above 70” versus “70 or more”), so it is listed for the owner to confirm.`],
  bands: [
    { when: { lt: N.isq.medium }, label: both('ISQ under 60: low stability', 'ISQ أقل من 60: ثبات منخفض'), tone: 'flag', suggest: [plan('Loading protocol', 'Delayed / conventional')] },
    { when: { gte: N.isq.medium, lte: N.isq.high }, label: both('ISQ 60 to 70: medium stability', 'ISQ من 60 إلى 70: ثبات متوسط') },
    { when: { gt: N.isq.high }, label: both('ISQ over 70: high stability', 'ISQ أكثر من 70: ثبات عالٍ'), tone: 'normal' },
  ],
};

const HEALING: SelectField = {
  kind: 'select',
  key: 'healing',
  abbr: 'Healing',
  label: both('Healing', 'الالتئام'),
  source: 'Standard record item (one-stage or two-stage protocol)',
  options: [
    { value: 'cap', label: both('Healing cap placed (one stage, not covered)', 'غطاء التئام (مرحلة واحدة، غير مغطى)') },
    { value: 'cover', label: both('Cover screw, flap closed (two stages, covered)', 'برغي تغطية مع إغلاق الشريحة (مرحلتان، مغطى)') },
  ],
};

const MISCH_QUALITY: SelectField = {
  kind: 'select',
  key: 'misch',
  abbr: 'Misch',
  label: both('Bone density found (Misch)', 'كثافة العظم (Misch)'),
  source: MISCH,
  docRules: ['Use Misch OR Lekholm & Zarb below, whichever you work with (both can be filled). D4 suggests the "Delayed / conventional" loading chip, as in the site plan.'],
  options: [
    { value: 'D1', label: both('D1: dense cortical', 'D1: قشري كثيف') },
    { value: 'D2', label: both('D2: thick porous cortical, coarse trabecular', 'D2: قشري سميك مسامي، شعيرات خشنة') },
    { value: 'D3', label: both('D3: thin porous cortical, fine trabecular', 'D3: قشري رقيق مسامي، شعيرات ناعمة') },
    { value: 'D4', label: both('D4: fine trabecular (soft)', 'D4: شعيرات ناعمة (عظم رخو)'), tone: 'flag', suggest: [plan('Loading protocol', 'Delayed / conventional')] },
  ],
};

const LZ_QUALITY: SelectField = {
  kind: 'select',
  key: 'lz',
  abbr: 'L&Z',
  label: both('Bone quality found (Lekholm & Zarb)', 'جودة العظم (Lekholm & Zarb)'),
  source: LEKHOLM,
  docRules: ['An alternative to Misch. Quality 4 suggests the "Delayed / conventional" loading chip.'],
  options: [
    { value: '1', label: both('Quality 1: almost all compact (homogeneous) bone', 'الجودة 1: عظم مضغوط متجانس تقريبًا') },
    { value: '2', label: both('Quality 2: thick compact layer around dense trabecular bone', 'الجودة 2: طبقة مضغوطة سميكة حول عظم إسفنجي كثيف') },
    { value: '3', label: both('Quality 3: thin compact layer around dense trabecular bone', 'الجودة 3: طبقة مضغوطة رقيقة حول عظم إسفنجي كثيف') },
    { value: '4', label: both('Quality 4: thin compact layer around low-density trabecular bone', 'الجودة 4: طبقة مضغوطة رقيقة حول عظم إسفنجي منخفض الكثافة'), tone: 'flag', suggest: [plan('Loading protocol', 'Delayed / conventional')] },
  ],
};

export const SURGERY_FIELDS = [TOOTH, SYSTEM, LOT, DIAMETER, LENGTH, TORQUE, ISQ, HEALING, MISCH_QUALITY, LZ_QUALITY] as const;

export const surgeryHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  return both(t ? `Implant: tooth ${t}` : `Implant ${index + 1}`, t ? `زرعة: السن ${t}` : `الزرعة ${index + 1}`);
};

/** A quiet prompt for the form only: what a written record of an implant needs for traceability. */
export function surgeryReview(g: Record<string, unknown>): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const placed = ['system', 'diameter', 'length', 'torque', 'isq'].some((k) => g[k] !== undefined);
  if (placed && (typeof g.lot !== 'string' || !g.lot.trim())) notes.push({ key: 'lot', tone: 'info', text: both('Lot number not recorded: it is needed to trace the implant', 'لم يُسجَّل رقم الدفعة: يلزم لتتبع الزرعة') });
  return notes;
}

export const SURGERY_NORM_ROWS: NormRow[] = describeSections('implantSurgery', [{ fields: SURGERY_FIELDS }]).filter((r) => r.key !== 'tooth');

export const SURGERY_CONFIRM: { widget: 'implantSurgery'; item: string; question: string }[] = [
  { widget: 'implantSurgery', item: 'Insertion torque', question: 'Marked "low" under 35 Ncm, the figure most often used as the limit for immediate loading (protocols range from 20 to 45 Ncm). Keep 35, or use your own figure?' },
  { widget: 'implantSurgery', item: 'ISQ bands', question: 'Under 60 low (suggests delayed loading), 60 to 70 medium, over 70 high. The bands are the commonly quoted ones (the Osstell scale, as a web search result states it: high stability above 70, medium 60 to 69, low under 60; its own page could not be opened here). That wording leaves exactly 70 unassigned: the app counts 70 as medium (“60 to 70”), a source that says “70 or more is high” would count it as high. Which do you want for exactly 70?' },
  { widget: 'implantSurgery', item: 'Bone quality scales', question: 'Misch D1 to D4 and Lekholm & Zarb quality 1 to 4 (wording ours); D4 and quality 4 suggest delayed loading. Agree?' },
];

export const SURGERY_NORM_NOTES: Record<string, string> = {
  'implantSurgery.torque': 'No published single limit: the 35 Ncm figure is the one most often quoted for immediate loading.',
  'implantSurgery.isq': 'ISQ depends on the implant system and the device: always read it in that context.',
};

/** A list of placed implants, one group each (its fields are declared above). */
export const IMPLANT_SURGERY_SCHEMA: WidgetSchema = {
  id: 'implantSurgery',
  version: 1,
  title: both('Implant surgery record', 'سجل جراحة الزرعة'),
  slideTitle: both('Implant surgery record', 'سجل جراحة الزرعة'),
  standard: both('Insertion torque and ISQ as commonly used for loading decisions; bone quality by Misch or Lekholm & Zarb', 'عزم الإدخال وISQ كما يُستخدمان عادةً لقرارات التحميل؛ جودة العظم حسب Misch أو Lekholm & Zarb'),
  sections: [
    {
      id: 'implants',
      title: both('Placed implants', 'الزرعات المزروعة'),
      fields: [{ kind: 'repeat', key: 'implants', label: both('Placed implants', 'الزرعات المزروعة'), itemLabel: both('Implant', 'زرعة'), max: 16, heading: surgeryHeading, review: (g) => surgeryReview(g), fields: SURGERY_FIELDS }],
    },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: IMPLANT_SURGERY_SCHEMA,
  pages: implantPages,
  norms: { title: 'Implant surgery record (`implantSurgery`)', order: 100, rows: SURGERY_NORM_ROWS, confirm: SURGERY_CONFIRM, notes: SURGERY_NORM_NOTES },
});
