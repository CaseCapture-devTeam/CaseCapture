/**
 * Dental trauma record (`pedoTrauma`): one group per injured tooth. The injury types follow the IADT 2020 classification (our own
 * wording); the follow-up schedule is PROPOSED from the IADT 2020 guidelines (permanent teeth, and the separate primary-dentition
 * guideline) and the dentist confirms it. Nothing here is a treatment instruction.
 */
import { both, type GroupNote, type L10n, type DateField, type NumberField, type ProposalField, type RepeatField, type SelectField, type SelectOption, type ToothPickerField, type WidgetSchema } from '../schema';
import { describeSections, finding, problem, type NormRow } from '../normsKit';
import { implantPages } from '../repeatPages';
import { isPrimary } from '../teeth/numbering';
import { schemaTool, type ClinicalTool } from '../tool';

const IADT_FX = 'IADT guidelines 2020, 1. Fractures and luxations (Bourguignon et al., Dent Traumatol 36:314–330, doi 10.1111/edt.12578)';
const IADT_AV = 'IADT guidelines 2020, 2. Avulsion of permanent teeth (Fouad et al., Dent Traumatol 36:331–342, doi 10.1111/edt.12573)';
const IADT_PR = 'IADT guidelines 2020, 3. Injuries in the primary dentition (Day et al., Dent Traumatol 36:343–359, doi 10.1111/edt.12576)';
const IADT_ALL = `${IADT_FX}; ${IADT_AV}; ${IADT_PR}`;

export const TRAUMA = {
  /** Extra-oral dry time (minutes): the IADT 2020 groups of periodontal ligament (PDL) cell viability. */
  dry: { mostLikelyViable: 15, nonViableOver: 60 },
} as const;
const D = TRAUMA;

const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });
const row = (key: string, measure: string, unit: string, normal: string, rules: NormRow['rules'], source: string, notes: string[] = []): NormRow => ({ widget: 'pedoTrauma', key, measure, unit, normal, rules, source, notes });

/* ---------------------------------------------------------------- fields */

const TOOTH: ToothPickerField = { kind: 'toothPicker', key: 'tooth', label: both('Tooth', 'السن'), source: 'FDI two-digit notation' };

const traumaChips = [problem('Dental findings', 'Traumatized tooth'), finding('Dental trauma')];
const injury = (value: string, en: string, ar: string): SelectOption => ({ value, label: both(en, ar), tone: 'flag', suggest: traumaChips });
const INJURY: SelectField = {
  kind: 'select',
  key: 'injury',
  abbr: 'Injury',
  label: both('Injury type', 'نوع الإصابة'),
  source: IADT_ALL,
  docRules: ['The thirteen injury types listed here come from the IADT 2020 guidelines, described in our own words (the guidelines also split crown-root fractures into uncomplicated and complicated; here they are one entry, and an alveolar fracture was added because parts 1 and 3 list it). If one tooth has two injuries (a fracture with a luxation), add the tooth twice: the follow-up schedule of the luxation injury then applies, as the guidelines say.'],
  options: [
    injury('infraction', 'Enamel infraction (crack in the enamel, nothing lost)', 'تشقق مينائي (شرخ في المينا دون فقد)'),
    injury('enamel', 'Enamel fracture (enamel only, tooth structure lost)', 'كسر مينائي (مينا فقط مع فقد من بنية السن)'),
    injury('enameldentin', 'Enamel-dentin fracture (pulp not exposed)', 'كسر مينائي عاجي (اللب غير مكشوف)'),
    injury('complicated', 'Complicated crown fracture (pulp exposed)', 'كسر تاجي معقد (اللب مكشوف)'),
    injury('crownroot', 'Crown-root fracture (crown and root, below the gum line)', 'كسر تاجي جذري (التاج والجذر تحت خط اللثة)'),
    injury('root', 'Root fracture', 'كسر جذري'),
    injury('alveolar', 'Alveolar fracture (the bone holding the teeth is broken; several teeth often move together)', 'كسر سنخي (انكسار العظم الحامل للأسنان؛ وغالبًا تتحرك عدة أسنان معًا)'),
    injury('concussion', 'Concussion (tender to touch, not loose, not displaced)', 'رضّ (مؤلم عند اللمس دون تخلخل أو إزاحة)'),
    injury('subluxation', 'Subluxation (loose, not displaced)', 'خلع جزئي (متخلخل دون إزاحة)'),
    injury('extrusion', 'Extrusion (partly out of the socket)', 'بروز (خارج السنخ جزئيًا)'),
    injury('lateral', 'Lateral luxation (displaced sideways)', 'خلع جانبي (مزاح جانبيًا)'),
    injury('intrusion', 'Intrusion (pushed into the bone)', 'انغراز (مدفوع داخل العظم)'),
    injury('avulsion', 'Avulsion (completely out of the socket)', 'اقتلاع (خارج السنخ كليًا)'),
  ],
};
const INJURY_DATE: DateField = { kind: 'date', key: 'injuryDate', abbr: 'Date', label: both('Date of injury', 'تاريخ الإصابة'), source: 'Standard record item' };
const INJURY_TIME: DateField = { kind: 'time', key: 'injuryTime', abbr: 'Time', label: both('Time of injury', 'وقت الإصابة'), source: 'Standard record item' };
const ROOT: SelectField = {
  kind: 'select',
  key: 'rootMaturity',
  abbr: 'Root',
  label: both('Root development', 'نمو الجذر'),
  source: IADT_ALL,
  docRules: ['Open apex (immature) or closed apex (mature) permanent tooth. The IADT avulsion schedule is more frequent for an open apex.'],
  options: [
    { value: 'open', label: both('Immature: open apex', 'غير مكتمل: ذروة مفتوحة') },
    { value: 'closed', label: both('Mature: closed apex', 'مكتمل: ذروة مغلقة') },
  ],
};
const DRY: NumberField = {
  kind: 'number',
  key: 'dryMinutes',
  abbr: 'Dry time',
  label: both('Avulsion: total extra-oral dry time', 'الاقتلاع: مجموع الزمن خارج الفم والجاف'),
  unit: 'min',
  min: 0,
  max: 1440,
  step: 1,
  decimals: 0,
  source: IADT_AV,
  docRules: [
    'IADT 2020: after about 30 minutes dry most PDL cells are non-viable. The three groups: most likely viable (replanted at the place of the accident immediately or within about 15 minutes); may be viable but compromised (kept in a storage medium, total dry time under 60 minutes); likely non-viable (total dry time over 60 minutes, whether or not it was stored in a medium).',
    'The record is for avulsion; leave it empty for other injuries.',
  ],
  bands: [
    { when: { lte: D.dry.mostLikelyViable }, label: both('About 15 minutes or less: the PDL cells are most likely viable if the tooth was replanted at the place of the accident', 'نحو 15 دقيقة أو أقل: خلايا الرباط اللثوي على الأرجح حيّة إن أُعيد زرع السن في مكان الحادث'), tone: 'normal' },
    { when: { gt: D.dry.mostLikelyViable, lt: D.dry.nonViableOver }, label: both('Under 60 minutes: the PDL cells may be viable but compromised when a suitable storage medium was used', 'أقل من 60 دقيقة: قد تكون خلايا الرباط اللثوي حيّة لكن متأثرة إن حُفظ السن في وسط مناسب'), tone: 'high' },
    { when: { gte: D.dry.nonViableOver, lte: D.dry.nonViableOver }, label: both('Exactly 60 minutes: the IADT groups are “under” and “over” 60 minutes; judge this case', 'بالضبط 60 دقيقة: مجموعات IADT هي «أقل من» و«أكثر من» 60 دقيقة؛ قدّر الحالة'), tone: 'high' },
    { when: { gt: D.dry.nonViableOver }, label: both('Over 60 minutes: the PDL cells are likely non-viable', 'أكثر من 60 دقيقة: خلايا الرباط اللثوي على الأرجح غير حيّة'), tone: 'flag' },
  ],
};
const STORAGE: SelectField = {
  kind: 'select',
  key: 'storage',
  abbr: 'Storage',
  label: both('Avulsion: where the tooth was kept', 'الاقتلاع: أين حُفظ السن'),
  source: IADT_AV,
  docRules: ['IADT 2020 lists, in descending order of preference, milk, HBSS, saliva and saline; water is a poor medium but better than leaving the tooth to dry in the air.'],
  options: [
    { value: 'replanted', label: both('Replanted at the place of the accident', 'أُعيد زرعه في مكان الحادث'), tone: 'normal' },
    { value: 'milk', label: both('Milk', 'حليب'), tone: 'normal' },
    { value: 'hbss', label: both('HBSS (tooth-saver solution)', 'محلول HBSS (محلول حفظ الأسنان)'), tone: 'normal' },
    { value: 'saliva', label: both('Saliva', 'لعاب'), tone: 'normal' },
    { value: 'saline', label: both('Saline', 'محلول ملحي'), tone: 'normal' },
    { value: 'water', label: both('Water (a poor medium)', 'ماء (وسط ضعيف)'), tone: 'flag' },
    { value: 'dry', label: both('Kept dry, in the air', 'جاف في الهواء'), tone: 'flag' },
    { value: 'other', label: both('Other', 'أخرى') },
  ],
};
const EMERGENCY: SelectField = {
  kind: 'select',
  key: 'emergency',
  abbr: 'Emergency treatment',
  label: both('Emergency treatment', 'العلاج الإسعافي'),
  multi: true,
  source: IADT_ALL,
  options: [
    { value: 'reposition', label: both('Tooth repositioned', 'إعادة تموضع السن') },
    { value: 'replant', label: both('Tooth replanted', 'إعادة زرع السن') },
    { value: 'splint', label: both('Flexible splint', 'جبيرة مرنة') },
    { value: 'bond', label: both('Fragment bonded back', 'إعادة لصق الجزء المكسور') },
    { value: 'cover', label: both('Dentin covered (glass ionomer or bonded composite)', 'تغطية العاج (زجاج أيونومر أو كومبوزيت لاصق)') },
    { value: 'pulp', label: both('Pulp treated (cap or partial pulpotomy)', 'علاج اللب (تغطية أو بتر لب جزئي)') },
    { value: 'rootCanal', label: both('Root canal treatment started', 'بدء علاج قناة الجذر') },
    { value: 'suture', label: both('Soft tissue sutured', 'خياطة الأنسجة الرخوة') },
    { value: 'antibiotic', label: both('Antibiotic given', 'إعطاء مضاد حيوي') },
    { value: 'tetanus', label: both('Tetanus status checked', 'التحقق من حالة التيتانوس') },
    { value: 'observe', label: both('Observation only', 'مراقبة فقط') },
    { value: 'extract', label: both('Extraction', 'خلع') },
    { value: 'refer', label: both('Referred to a specialist', 'إحالة إلى أخصائي') },
  ],
};
const SPLINT_WEEKS: NumberField = { kind: 'number', key: 'splintWeeks', abbr: 'Splint', label: both('Splint kept for', 'مدة بقاء الجبيرة'), unit: 'weeks', min: 0, max: 26, step: 1, decimals: 0, source: 'Standard record item (IADT 2020 splint times: 2 weeks for avulsion, subluxation, extrusion; 4 weeks for lateral luxation and root fracture, longer for a cervical root fracture)' };

/* ---------------------------------------------------------------- follow-up schedules (proposed) */

type Sched = { en: string; ar: string };
/** Follow-up schedules of the IADT 2020 guidelines. Permanent teeth: parts 1 and 2. Primary teeth: part 3. */
export const FOLLOW_UP = {
  none: { en: 'No follow-up needed for an isolated injury of this kind', ar: 'لا حاجة لمتابعة لإصابة معزولة من هذا النوع' },
  permEnamel: { en: '6–8 weeks, 1 year', ar: '6–8 أسابيع، سنة' },
  permComplicated: { en: '6–8 weeks, 3 months, 6 months, 1 year', ar: '6–8 أسابيع، 3 أشهر، 6 أشهر، سنة' },
  permCrownRoot: { en: '1 week, 6–8 weeks, 3 months, 6 months, 1 year, then yearly for at least 5 years', ar: 'أسبوع، 6–8 أسابيع، 3 أشهر، 6 أشهر، سنة، ثم سنويًا لمدة 5 سنوات على الأقل' },
  permRoot: { en: '4 weeks, 6–8 weeks, 4 months, 6 months, 1 year, then yearly for at least 5 years', ar: '4 أسابيع، 6–8 أسابيع، 4 أشهر، 6 أشهر، سنة، ثم سنويًا لمدة 5 سنوات على الأقل' },
  permConcussion: { en: '4 weeks, 1 year', ar: '4 أسابيع، سنة' },
  permSubluxation: { en: '2 weeks, 12 weeks, 6 months, 1 year', ar: 'أسبوعان، 12 أسبوعًا، 6 أشهر، سنة' },
  permLuxation: { en: '2 weeks, 4 weeks, 8 weeks, 12 weeks, 6 months, 1 year, then yearly for at least 5 years', ar: 'أسبوعان، 4 أسابيع، 8 أسابيع، 12 أسبوعًا، 6 أشهر، سنة، ثم سنويًا لمدة 5 سنوات على الأقل' },
  permAvulsion: { en: '2 weeks, 4 weeks, 3 months, 6 months, 1 year, then yearly for at least 5 years', ar: 'أسبوعان، 4 أسابيع، 3 أشهر، 6 أشهر، سنة، ثم سنويًا لمدة 5 سنوات على الأقل' },
  permAvulsionOpen: { en: '2 weeks, then 1, 2, 3 and 6 months, 1 year, then yearly for at least 5 years (open apex: more often)', ar: 'أسبوعان، ثم 1 و2 و3 و6 أشهر، سنة، ثم سنويًا لمدة 5 سنوات على الأقل (ذروة مفتوحة: بوتيرة أكبر)' },
  primEnamelDentin: { en: 'Primary tooth: 6–8 weeks', ar: 'سن لبني: 6–8 أسابيع' },
  primSoft: { en: 'Primary tooth: 1 week, 6–8 weeks', ar: 'سن لبني: أسبوع، 6–8 أسابيع' },
  primYear: { en: 'Primary tooth: 1 week, 6–8 weeks, 1 year', ar: 'سن لبني: أسبوع، 6–8 أسابيع، سنة' },
  primLuxation: { en: 'Primary tooth: 1 week, 6–8 weeks, 6 months, 1 year', ar: 'سن لبني: أسبوع، 6–8 أسابيع، 6 أشهر، سنة' },
  primIntrusion: { en: 'Primary tooth: 1 week, 6–8 weeks, 6 months, 1 year; for a severe intrusion also at 6 years of age (to watch the permanent tooth erupt)', ar: 'سن لبني: أسبوع، 6–8 أسابيع، 6 أشهر، سنة؛ وفي الانغراز الشديد أيضًا عند عمر 6 سنوات (لمتابعة بزوغ السن الدائم)' },
  primAlveolar: { en: 'Primary tooth: 1 week, 4 weeks (splint removal), 8 weeks, 1 year, and again at 6 years of age for the permanent teeth', ar: 'سن لبني: أسبوع، 4 أسابيع (إزالة الجبيرة)، 8 أسابيع، سنة، ثم عند عمر 6 سنوات للأسنان الدائمة' },
  permAlveolar: { en: '4 weeks (splint removal), 6–8 weeks, 4 months, 6 months, 1 year, then yearly for at least 5 years', ar: '4 أسابيع (إزالة الجبيرة)، 6–8 أسابيع، 4 أشهر، 6 أشهر، سنة، ثم سنويًا لمدة 5 سنوات على الأقل' },
  primAvulsion: { en: 'Primary tooth: 6–8 weeks, and again at 6 years of age for the permanent tooth', ar: 'سن لبني: 6–8 أسابيع، ثم عند عمر 6 سنوات للسن الدائم' },
} as const satisfies Record<string, Sched>;
export type FollowUpId = keyof typeof FOLLOW_UP;

/** The schedule the IADT 2020 guidelines give for this injury, tooth and (for avulsion) root development. `undefined` when there is not enough to say. */
export function followUpFor(injuryType: string | undefined, tooth: string | undefined, apex: string | undefined): { id: FollowUpId; reason: L10n } | undefined {
  if (!injuryType || !tooth) return undefined;
  const primary = isPrimary(tooth);
  const pick = (id: FollowUpId, en: string, ar: string) => ({ id, reason: both(en, ar) });
  if (primary) {
    switch (injuryType) {
      case 'infraction':
      case 'enamel':
        return pick('none', 'Primary tooth, enamel only: the IADT 2020 primary-dentition guideline recommends no follow-up', 'سن لبني، مينا فقط: لا توصي إرشادات IADT 2020 للأسنان اللبنية بمتابعة');
      case 'enameldentin':
        return pick('primEnamelDentin', 'Primary tooth: clinical review at 6–8 weeks (IADT 2020, part 3)', 'سن لبني: مراجعة سريرية عند 6–8 أسابيع (IADT 2020، الجزء 3)');
      case 'concussion':
      case 'subluxation':
        return pick('primSoft', 'Primary tooth: clinical reviews at 1 week and 6–8 weeks (IADT 2020, part 3)', 'سن لبني: مراجعات سريرية عند أسبوع و6–8 أسابيع (IADT 2020، الجزء 3)');
      case 'complicated':
      case 'crownroot':
      case 'root':
      case 'extrusion':
        return pick('primYear', 'Primary tooth: clinical reviews at 1 week, 6–8 weeks and 1 year (IADT 2020, part 3)', 'سن لبني: مراجعات سريرية عند أسبوع و6–8 أسابيع وسنة (IADT 2020، الجزء 3)');
      case 'intrusion':
        return pick('primIntrusion', 'Primary tooth, intrusion: clinical reviews at 1 week, 6–8 weeks, 6 months and 1 year, and for a severe intrusion again at 6 years of age (IADT 2020, part 3)', 'سن لبني، انغراز: مراجعات سريرية عند أسبوع و6–8 أسابيع و6 أشهر وسنة، وفي الانغراز الشديد أيضًا عند عمر 6 سنوات (IADT 2020، الجزء 3)');
      case 'alveolar':
        return pick('primAlveolar', 'Primary tooth, alveolar fracture: clinical reviews at 1 week, 4 weeks (splint removal), 8 weeks and 1 year, radiographs at 4 weeks and 1 year, and again at 6 years of age (IADT 2020, part 3)', 'سن لبني، كسر سنخي: مراجعات سريرية عند أسبوع و4 أسابيع (إزالة الجبيرة) و8 أسابيع وسنة، وأشعة عند 4 أسابيع وسنة، ثم عند عمر 6 سنوات (IADT 2020، الجزء 3)');
      case 'lateral':
        return pick('primLuxation', 'Primary tooth: clinical reviews at 1 week, 6–8 weeks, 6 months and 1 year (IADT 2020, part 3)', 'سن لبني: مراجعات سريرية عند أسبوع و6–8 أسابيع و6 أشهر وسنة (IADT 2020، الجزء 3)');
      case 'avulsion':
        return pick('primAvulsion', 'Primary tooth: review at 6–8 weeks and at 6 years of age (IADT 2020, part 3). An avulsed primary tooth is not replanted', 'سن لبني: مراجعة عند 6–8 أسابيع وعند عمر 6 سنوات (IADT 2020، الجزء 3). لا يُعاد زرع السن اللبني المقتلع');
    }
    return undefined;
  }
  switch (injuryType) {
    case 'infraction':
      return pick('none', 'Enamel infraction on its own: no follow-up is needed if it is certain that there is no other injury (IADT 2020)', 'تشقق مينائي وحده: لا حاجة لمتابعة إن كان مؤكدًا عدم وجود إصابة أخرى (IADT 2020)');
    case 'enamel':
    case 'enameldentin':
      return pick('permEnamel', 'Permanent tooth, crown fracture without pulp exposure: clinical and radiographic review at 6–8 weeks and 1 year (IADT 2020)', 'سن دائم، كسر تاجي دون كشف اللب: مراجعة سريرية وشعاعية عند 6–8 أسابيع وسنة (IADT 2020)');
    case 'complicated':
      return pick('permComplicated', 'Permanent tooth, complicated crown fracture: reviews at 6–8 weeks, 3 months, 6 months and 1 year (IADT 2020)', 'سن دائم، كسر تاجي معقد: مراجعات عند 6–8 أسابيع و3 أشهر و6 أشهر وسنة (IADT 2020)');
    case 'crownroot':
      return pick('permCrownRoot', 'Permanent tooth, crown-root fracture: reviews at 1 week, 6–8 weeks, 3 months, 6 months, 1 year, then yearly for at least 5 years (IADT 2020)', 'سن دائم، كسر تاجي جذري: مراجعات عند أسبوع و6–8 أسابيع و3 أشهر و6 أشهر وسنة، ثم سنويًا لمدة 5 سنوات على الأقل (IADT 2020)');
    case 'root':
      return pick('permRoot', 'Permanent tooth, root fracture: reviews at 4 weeks (splint off for a mid-root or apical fracture), 6–8 weeks, 4 months (splint off for a cervical fracture), 6 months, 1 year, then yearly for at least 5 years (IADT 2020)', 'سن دائم، كسر جذري: مراجعات عند 4 أسابيع (إزالة الجبيرة في كسر منتصف الجذر أو الذروي) و6–8 أسابيع و4 أشهر (إزالة الجبيرة في الكسر الرقبي) و6 أشهر وسنة، ثم سنويًا لمدة 5 سنوات على الأقل (IADT 2020)');
    case 'alveolar':
      return pick('permAlveolar', 'Permanent tooth, alveolar fracture: clinical and radiographic reviews at 4 weeks (splint removal), 6–8 weeks, 4 months, 6 months, 1 year, then yearly for at least 5 years (IADT 2020)', 'سن دائم، كسر سنخي: مراجعات سريرية وشعاعية عند 4 أسابيع (إزالة الجبيرة) و6–8 أسابيع و4 أشهر و6 أشهر وسنة، ثم سنويًا لمدة 5 سنوات على الأقل (IADT 2020)');
    case 'concussion':
      return pick('permConcussion', 'Permanent tooth, concussion: reviews at 4 weeks and 1 year (IADT 2020)', 'سن دائم، رضّ: مراجعات عند 4 أسابيع وسنة (IADT 2020)');
    case 'subluxation':
      return pick('permSubluxation', 'Permanent tooth, subluxation: reviews at 2 weeks (splint off, if one was used), 12 weeks, 6 months and 1 year (IADT 2020)', 'سن دائم، خلع جزئي: مراجعات عند أسبوعين (إزالة الجبيرة إن وُجدت) و12 أسبوعًا و6 أشهر وسنة (IADT 2020)');
    case 'extrusion':
    case 'lateral':
    case 'intrusion':
      return pick('permLuxation', 'Permanent tooth, luxation injury: reviews at 2, 4, 8 and 12 weeks, 6 months, 1 year, then yearly for at least 5 years (IADT 2020)', 'سن دائم، إصابة خلع: مراجعات عند 2 و4 و8 و12 أسبوعًا و6 أشهر وسنة، ثم سنويًا لمدة 5 سنوات على الأقل (IADT 2020)');
    case 'avulsion':
      return apex === 'closed'
        ? pick('permAvulsion', 'Permanent tooth, avulsion, closed apex: reviews at 2 weeks, 4 weeks, 3 months, 6 months, 1 year, then yearly for at least 5 years (IADT 2020)', 'سن دائم، اقتلاع، ذروة مغلقة: مراجعات عند أسبوعين و4 أسابيع و3 أشهر و6 أشهر وسنة، ثم سنويًا لمدة 5 سنوات على الأقل (IADT 2020)')
        : pick(
            'permAvulsionOpen',
            apex === 'open'
              ? 'Permanent tooth, avulsion, open apex: reviews at 2 weeks, then 1, 2, 3 and 6 months, 1 year, then yearly for at least 5 years (IADT 2020)'
              : 'Root development is not recorded, so the more frequent open-apex schedule is shown (a closed apex is reviewed at 2 weeks, 4 weeks, 3 months, 6 months, 1 year, then yearly)',
            apex === 'open'
              ? 'سن دائم، اقتلاع، ذروة مفتوحة: مراجعات عند أسبوعين، ثم 1 و2 و3 و6 أشهر وسنة، ثم سنويًا لمدة 5 سنوات على الأقل (IADT 2020)'
              : 'نمو الجذر غير مسجل، لذا يُعرض الجدول الأكثر تواترًا للذروة المفتوحة (الذروة المغلقة: أسبوعان و4 أسابيع و3 أشهر و6 أشهر وسنة ثم سنويًا)',
          );
  }
  return undefined;
}

const FOLLOW_OPTIONS: SelectOption[] = (Object.keys(FOLLOW_UP) as FollowUpId[]).map((id) => ({ value: id, label: both(FOLLOW_UP[id].en, FOLLOW_UP[id].ar) }));
const FOLLOW_UP_FIELD: ProposalField = {
  kind: 'proposal',
  key: 'followUp',
  abbr: 'Follow-up',
  label: both('Follow-up schedule', 'جدول المتابعة'),
  source: IADT_ALL,
  docRules: [
    'PROPOSED by the app from the IADT 2020 follow-up tables; the dentist confirms it or picks another. Each follow-up should include the history, a clinical and radiographic examination and pulp sensibility testing, and photographs are recommended (IADT 2020).',
    'When a tooth has a fracture and a luxation, the more frequent luxation schedule applies (IADT 2020): add the tooth twice and confirm the luxation schedule.',
  ],
  options: FOLLOW_OPTIONS,
  inputs: {
    injury: { key: 'injury', type: 'choice' },
    tooth: { key: 'tooth', type: 'teeth' },
    apex: { key: 'rootMaturity', type: 'choice', optional: true },
  },
  propose: (x) => {
    const p = followUpFor(typeof x.injury === 'string' ? x.injury : undefined, Array.isArray(x.tooth) ? (x.tooth[0] as string | undefined) : undefined, typeof x.apex === 'string' ? x.apex : undefined);
    return p ? { value: p.id, reason: p.reason } : undefined;
  },
};

/* ---------------------------------------------------------------- reviews of a tooth group */

const LUXATIONS = new Set(['concussion', 'subluxation', 'extrusion', 'lateral', 'intrusion', 'avulsion']);
export function traumaReview(g: Record<string, unknown>, siblings: readonly Record<string, unknown>[] = []): readonly GroupNote[] {
  const notes: GroupNote[] = [];
  const tooth = Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '';
  const kind = typeof g.injury === 'string' ? g.injury : '';
  const emergency = Array.isArray(g.emergency) ? (g.emergency as string[]) : [];
  if (kind === 'avulsion') {
    if (g.dryMinutes === undefined) notes.push({ key: 'dry', tone: 'info', text: both('Extra-oral dry time is not recorded: the IADT groups an avulsed tooth by it', 'الزمن الجاف خارج الفم غير مسجل: تصنّف IADT السن المقتلع وفقه') });
    if (tooth && !isPrimary(tooth) && g.rootMaturity === undefined) notes.push({ key: 'apex', tone: 'info', text: both('Root development is not recorded: it decides the avulsion follow-up', 'نمو الجذر غير مسجل: وهو يحدد متابعة الاقتلاع') });
    if (tooth && isPrimary(tooth) && emergency.includes('replant')) {
      notes.push({ key: 'primaryReplant', tone: 'flag', label: both('Check', 'للتأكد'), text: both('An avulsed primary tooth is not replanted (IADT 2020, part 3): check the tooth number and the entry', 'لا يُعاد زرع السن اللبني المقتلع (IADT 2020، الجزء 3): تحقق من رقم السن والإدخال') });
    }
  }
  const sameTooth = siblings.filter((s) => s !== g && Array.isArray(s.tooth) && s.tooth[0] === tooth && tooth);
  if (kind && sameTooth.length) {
    const other = sameTooth.map((s) => (typeof s.injury === 'string' ? s.injury : '')).filter(Boolean);
    if ([kind, ...other].some((k) => LUXATIONS.has(k))) notes.push({ key: 'combined', tone: 'info', text: both('This tooth has more than one injury recorded: the more frequent follow-up of the luxation injury applies (IADT 2020)', 'لهذا السن أكثر من إصابة مسجلة: تنطبق المتابعة الأكثر تواترًا لإصابة الخلع (IADT 2020)') });
  }
  return notes;
}

const toothOf = (g: Record<string, unknown>): string => (Array.isArray(g.tooth) && typeof g.tooth[0] === 'string' ? g.tooth[0] : '');
export const traumaHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = toothOf(g);
  const k = INJURY.options.find((o) => o.value === g.injury);
  return both(`${t ? `Tooth ${t}` : `Tooth ${index + 1}`}${k ? `: ${k.label.en.split(' (')[0]}` : ''}`, `${t ? `السن ${t}` : `السن ${index + 1}`}${k ? `: ${k.label.ar.split(' (')[0]}` : ''}`);
};

const TEETH: RepeatField = {
  kind: 'repeat',
  key: 'teeth',
  label: both('Injured teeth', 'الأسنان المصابة'),
  itemLabel: both('Tooth', 'سن'),
  max: 12,
  heading: traumaHeading,
  review: traumaReview,
  fields: [TOOTH, INJURY, INJURY_DATE, INJURY_TIME, ROOT, DRY, STORAGE, EMERGENCY, SPLINT_WEEKS, FOLLOW_UP_FIELD],
};

export const TRAUMA_SCHEMA: WidgetSchema = {
  id: 'pedoTrauma',
  version: 1,
  title: both('Dental trauma', 'إصابات الأسنان'),
  slideTitle: both('Dental trauma record', 'سجل إصابات الأسنان'),
  standard: both('IADT 2020 guidelines (fractures and luxations, avulsion, primary dentition)', 'إرشادات IADT لعام 2020 (الكسور والخلع، الاقتلاع، الأسنان اللبنية)'),
  sections: [{ id: 'teeth', title: both('Injured teeth', 'الأسنان المصابة'), fields: [TEETH] }],
};

export const tool: ClinicalTool = schemaTool({
  schema: TRAUMA_SCHEMA,
  pages: implantPages,
  norms: {
    title: 'Dental trauma (`pedoTrauma`)',
    order: 145,
    rows: [
      ...describeSections('pedoTrauma', TRAUMA_SCHEMA.sections),
      row('followUpSchedule', 'Follow-up schedule proposed (IADT 2020)', '', '', [
        rule('permanent tooth, enamel fracture or enamel-dentin fracture', '6–8 weeks, 1 year', ''),
        rule('permanent tooth, complicated crown fracture', '6–8 weeks, 3 months, 6 months, 1 year', ''),
        rule('permanent tooth, crown-root fracture', '1 week, 6–8 weeks, 3 months, 6 months, 1 year, then yearly for at least 5 years', ''),
        rule('permanent tooth, root fracture', '4 weeks, 6–8 weeks, 4 months, 6 months, 1 year, then yearly for at least 5 years', ''),
        rule('permanent tooth, alveolar fracture', '4 weeks (splint removal), 6–8 weeks, 4 months, 6 months, 1 year, then yearly for at least 5 years', ''),
        rule('permanent tooth, concussion', '4 weeks, 1 year', ''),
        rule('permanent tooth, subluxation', '2 weeks, 12 weeks, 6 months, 1 year', ''),
        rule('permanent tooth, extrusion, lateral luxation or intrusion', '2, 4, 8 and 12 weeks, 6 months, 1 year, then yearly for at least 5 years', ''),
        rule('permanent tooth, avulsion, closed apex', '2 weeks, 4 weeks, 3 months, 6 months, 1 year, then yearly for at least 5 years', ''),
        rule('permanent tooth, avulsion, open apex (also shown when root development is not recorded)', '2 weeks, 1, 2, 3 and 6 months, 1 year, then yearly for at least 5 years', ''),
        rule('permanent tooth, enamel infraction alone', 'No follow-up needed if it is certain that there is no other injury', ''),
        rule('primary tooth, enamel fracture or infraction', 'No follow-up', ''),
        rule('primary tooth, enamel-dentin fracture', '6–8 weeks', ''),
        rule('primary tooth, concussion or subluxation', '1 week, 6–8 weeks', ''),
        rule('primary tooth, complicated crown fracture, crown-root fracture, root fracture or extrusion', '1 week, 6–8 weeks, 1 year', ''),
        rule('primary tooth, lateral luxation', '1 week, 6–8 weeks, 6 months, 1 year', ''),
        rule('primary tooth, intrusion', '1 week, 6–8 weeks, 6 months, 1 year; for a severe intrusion also at 6 years of age', ''),
        rule('primary tooth, alveolar fracture', '1 week, 4 weeks (splint removal), 8 weeks, 1 year, and at 6 years of age', ''),
        rule('primary tooth, avulsion', '6–8 weeks, and again at 6 years of age (not replanted)', ''),
      ], IADT_ALL, [
        'PROPOSED by the app; the dentist confirms. Taken from the follow-up columns of the IADT 2020 treatment tables (permanent teeth: the accepted-manuscript text of parts 1 and 2; primary teeth: part 3). For a primary root fracture the guideline gives a splinted option with extra reviews at 4 and 8 weeks; the app shows the unsplinted schedule.',
        'A tooth with a fracture and a luxation uses the luxation schedule: add the tooth twice.',
      ]),
      row('prompts', 'Prompts', '', '', [
        rule('avulsion without a dry time', 'Extra-oral dry time is not recorded', 'info'),
        rule('permanent tooth, avulsion, root development not recorded', 'Root development is not recorded', 'info'),
        rule('primary tooth avulsion with “tooth replanted”', 'An avulsed primary tooth is not replanted: check the entry', 'flag'),
        rule('the same tooth listed twice, one a luxation-type injury', 'The more frequent luxation schedule applies', 'info'),
      ], IADT_ALL, ['Prompts marked info appear only in the form; the flagged one is also on the slide.']),
    ],
    confirm: [
      { item: 'Trauma follow-up schedules', question: 'The follow-up schedule the app proposes for each injury type (see the table “Follow-up schedule proposed”), taken from the IADT 2020 guidelines. The dentist confirms each one. Agree with every row? (The permanent-teeth rows were read from the accepted manuscripts of the guidelines, not the final journal print: please check against the print.)' },
      { item: 'Avulsion: dry time groups', question: 'Dry time: about 15 minutes or less (replanted at the site) most likely viable; under 60 minutes viable but compromised when a medium was used; over 60 minutes likely non-viable (IADT 2020). Agree?' },
      { item: 'Injury names (Arabic)', question: 'Please check the Arabic names of the thirteen injury types (alveolar fracture is new).' },
    ],
    notes: {
      'pedoTrauma.dryMinutes': 'IADT 2020 (Fouad et al.): 30 minutes dry and most PDL cells are non-viable; the three viability groups are used for the bands.',
      'pedoTrauma.splintWeeks': 'Recorded only; no limit is applied.',
    },
  },
});
