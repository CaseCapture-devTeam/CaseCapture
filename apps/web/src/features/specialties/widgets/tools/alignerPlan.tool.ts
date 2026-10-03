/**
 * Aligner plan (`alignerPlan`): the plan of a clear-aligner case, whichever maker's system it is (no brand names): the arches treated,
 * how many aligners and how long each is worn, the interproximal reduction (IPR) contact by contact with a total for each arch, the teeth
 * that carry attachments, elastics and other auxiliaries, and refinements. A record of the dentist's plan, so it carries no norms: the
 * only calculations are the IPR totals and the length of treatment, and no limit is applied to an IPR amount.
 */
import {
  both,
  formatNumber,
  groupHasContent,
  interpret,
  pick,
  readingTable,
  type ComputedField,
  type Field,
  type GroupNote,
  type GroupReading,
  type Lang,
  type L10n,
  type NumberField,
  type ReadContext,
  type RepeatField,
  type SelectField,
  type TextField,
  type ToothPickerField,
  type WidgetCell,
  type WidgetSchema,
} from '../schema';
import { describeSections } from '../normsKit';
import { schemaTool, type ClinicalTool, type WidgetPage } from '../tool';
import { isUpper } from '../teeth/numbering';

/* ---------------------------------------------------------------- IPR contacts (pure, tested) */

export type ContactIssue = 'count' | 'arch' | 'neighbours';

/** Two teeth are neighbours when they sit side by side in one quadrant, or are the two central incisors across the midline. */
export function areNeighbours(a: string, b: string): boolean {
  const qa = Number(a[0]);
  const qb = Number(b[0]);
  const pa = Number(a[1]);
  const pb = Number(b[1]);
  if (qa === qb) return Math.abs(pa - pb) === 1;
  const midline = [
    [1, 2],
    [3, 4],
    [5, 6],
    [7, 8],
  ];
  return pa === 1 && pb === 1 && midline.some(([x, y]) => (qa === x && qb === y) || (qa === y && qb === x));
}

/** What is wrong with a chosen contact (two teeth, both in one arch, side by side); `undefined` when it is fine. */
export function contactIssue(teeth: readonly string[]): ContactIssue | undefined {
  if (teeth.length !== 2) return 'count';
  if (isUpper(teeth[0]) !== isUpper(teeth[1])) return 'arch';
  return areNeighbours(teeth[0], teeth[1]) ? undefined : 'neighbours';
}

/** The arch of a valid contact. */
export function contactArch(teeth: readonly string[]): 'upper' | 'lower' | undefined {
  return contactIssue(teeth) ? undefined : isUpper(teeth[0]) ? 'upper' : 'lower';
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export interface IprTotals {
  upper: number;
  lower: number;
  /** Contacts that count (two neighbouring teeth in one arch, with an amount). */
  contacts: number;
  /** Contacts with an amount that could not be placed in an arch (not two neighbouring teeth in one arch). */
  unplaced: number;
}

/** The IPR of each arch: the sum of the amounts of its valid contacts, in millimetres. */
export function iprTotals(groups: readonly Record<string, unknown>[]): IprTotals {
  const out: IprTotals = { upper: 0, lower: 0, contacts: 0, unplaced: 0 };
  for (const g of groups) {
    const amount = typeof g.amount === 'number' ? g.amount : undefined;
    if (amount === undefined) continue;
    const teeth = Array.isArray(g.teeth) ? (g.teeth as string[]) : [];
    const arch = contactArch(teeth);
    if (!arch) {
      out.unplaced++;
      continue;
    }
    out[arch] += amount;
    out.contacts++;
  }
  out.upper = round2(out.upper);
  out.lower = round2(out.lower);
  return out;
}

/** Months of treatment: the longer arch's aligners, each worn the days given (a month is 30.4375 days). */
export function treatmentMonths(upper: number | undefined, lower: number | undefined, daysPerAligner: number | undefined): number | undefined {
  const n = Math.max(upper ?? 0, lower ?? 0);
  return n > 0 && daysPerAligner !== undefined && daysPerAligner > 0 ? (n * daysPerAligner) / 30.4375 : undefined;
}

/* ---------------------------------------------------------------- fields */

const SOURCE_PLAN = 'Record of the dentist’s own plan (no published norm); written without any maker’s forms or names';

const ARCHES: SelectField = {
  kind: 'select',
  key: 'arches',
  abbr: 'Arches',
  label: both('Arches treated', 'القوسان المعالجان'),
  source: SOURCE_PLAN,
  options: [
    { value: 'both', label: both('Upper and lower', 'العلوي والسفلي') },
    { value: 'upper', label: both('Upper only', 'العلوي فقط') },
    { value: 'lower', label: both('Lower only', 'السفلي فقط') },
  ],
};

const aligners = (key: string, abbr: string, en: string, ar: string): NumberField => ({
  kind: 'number',
  key,
  abbr,
  label: both(en, ar),
  min: 1,
  max: 150,
  step: 1,
  decimals: 0,
});
const UPPER_ALIGNERS = aligners('upperAligners', 'Upper n', 'Number of aligners, upper', 'عدد المصففات، العلوي');
const LOWER_ALIGNERS = aligners('lowerAligners', 'Lower n', 'Number of aligners, lower', 'عدد المصففات، السفلي');

const DAYS: NumberField = {
  kind: 'number',
  key: 'daysPerAligner',
  abbr: 'Days each',
  label: both('Days each aligner is worn', 'عدد الأيام لكل مصفف'),
  unit: 'days',
  min: 1,
  max: 60,
  step: 1,
  decimals: 0,
};

const HOURS: NumberField = {
  kind: 'number',
  key: 'hoursPerDay',
  abbr: 'Hours/day',
  label: both('Hours of wear each day', 'ساعات الارتداء يومياً'),
  unit: 'h',
  min: 1,
  max: 24,
  step: 1,
  decimals: 0,
};

const MONTHS: ComputedField = {
  kind: 'computed',
  key: 'durationMonths',
  abbr: 'Duration',
  label: both('Length of this series of aligners', 'مدة هذه السلسلة من المصففات'),
  unit: 'months',
  min: 0,
  max: 200,
  step: 0.1,
  from: ['upperAligners', 'lowerAligners', 'daysPerAligner'],
  readOnly: true,
  compute: (v) => treatmentMonths(v.upperAligners, v.lowerAligners, v.daysPerAligner),
  source: 'Arithmetic: the larger number of aligners × days each ÷ 30.4375 days a month',
  docRules: ['Worked out; never typed. Refinements are not included.'],
};

const ATTACHMENTS: ToothPickerField = {
  kind: 'toothPicker',
  key: 'attachments',
  abbr: 'Attachments',
  label: both('Teeth with attachments', 'الأسنان ذات المرفقات (Attachments)'),
  many: true,
};

const ATTACHMENT_NOTE: TextField = {
  kind: 'text',
  key: 'attachmentNote',
  abbr: 'Attachment note',
  label: both('Attachment note (shape, protocol)', 'ملاحظة المرفقات (الشكل، البروتوكول)'),
  maxLength: 200,
};

const AUXILIARIES: SelectField = {
  kind: 'select',
  key: 'auxiliaries',
  abbr: 'Auxiliaries',
  label: both('Elastics and auxiliaries', 'المطاطات والملحقات'),
  multi: true,
  source: SOURCE_PLAN,
  options: [
    { value: 'elasticII', label: both('Class II elastics', 'مطاطات Class II') },
    { value: 'elasticIII', label: both('Class III elastics', 'مطاطات Class III') },
    { value: 'elasticVertical', label: both('Vertical elastics', 'مطاطات عمودية') },
    { value: 'elasticCross', label: both('Cross elastics', 'مطاطات متقاطعة') },
    { value: 'buttons', label: both('Bonded buttons', 'أزرار ملصوقة (Buttons)') },
    { value: 'cutouts', label: both('Cut-outs in the aligner for elastics', 'فتحات في المصفف للمطاطات') },
    { value: 'tad', label: both('Temporary anchorage devices (mini-screws)', 'أجهزة تثبيت مؤقتة (Mini-screws)') },
    { value: 'expansion', label: both('Palatal expansion before or with the aligners', 'توسيع الحنك قبل المصففات أو معها') },
  ],
};

const AUX_NOTE: TextField = {
  kind: 'text',
  key: 'auxNote',
  abbr: 'Auxiliary note',
  label: both('Elastics note (teeth, stages, wear)', 'ملاحظة المطاطات (الأسنان، المراحل، الارتداء)'),
  maxLength: 200,
};

const IPR_TEETH: ToothPickerField = {
  kind: 'toothPicker',
  key: 'teeth',
  abbr: 'Contact',
  label: both('Contact between two neighbouring teeth', 'نقطة التماس بين سنين متجاورين'),
  many: true,
};

const IPR_AMOUNT: NumberField = {
  kind: 'number',
  key: 'amount',
  abbr: 'IPR',
  label: both('Amount removed (mm, both surfaces together)', 'الكمية المزالة (مم، السطحان معاً)'),
  unit: 'mm',
  min: 0.05,
  max: 2,
  step: 0.05,
  decimals: 2,
  source: 'Entry check only (0.05 to 2 mm); no clinical limit is applied to an amount',
};

const IPR_STAGE: NumberField = {
  kind: 'number',
  key: 'stage',
  abbr: 'At aligner',
  label: both('Done at aligner number', 'تُنفَّذ عند المصفف رقم'),
  min: 0,
  max: 150,
  step: 1,
  decimals: 0,
};

/** Quiet checks of one contact: it must be two neighbouring teeth of one arch, with an amount. Wrong teeth are flagged. */
export function contactReview(g: Record<string, unknown>): readonly GroupNote[] {
  const teeth = Array.isArray(g.teeth) ? (g.teeth as string[]) : [];
  const notes: GroupNote[] = [];
  if (teeth.length) {
    const issue = contactIssue(teeth);
    if (issue === 'count') notes.push({ key: 'count', tone: 'info', text: both('Choose the two teeth of the contact.', 'اختر السنين المكوّنين لنقطة التماس.') });
    if (issue === 'arch') notes.push({ key: 'arch', tone: 'flag', text: both('These two teeth are in different arches: this amount is not counted.', 'السنان في قوسين مختلفين: لا تُحسب هذه الكمية.') });
    if (issue === 'neighbours') notes.push({ key: 'neighbours', tone: 'flag', text: both('These two teeth are not neighbours: this amount is not counted.', 'السنان غير متجاورين: لا تُحسب هذه الكمية.') });
  }
  if (teeth.length && g.amount === undefined) notes.push({ key: 'amount', tone: 'info', text: both('Amount not recorded.', 'لم تُسجَّل الكمية.') });
  return notes;
}

const iprHeading = (g: Record<string, unknown>, index: number): L10n => {
  const t = Array.isArray(g.teeth) ? (g.teeth as string[]).join('–') : '';
  return both(`Contact ${index + 1}${t ? ` — ${t}` : ''}`, `نقطة التماس ${index + 1}${t ? ` — ${t}` : ''}`);
};

const IPR: RepeatField = {
  kind: 'repeat',
  key: 'ipr',
  label: both('Interproximal reduction (IPR)', 'التفريز بين السنّي (IPR)'),
  itemLabel: both('Contact', 'نقطة تماس'),
  max: 30,
  heading: iprHeading,
  review: (g) => contactReview(g),
  fields: [IPR_TEETH, IPR_AMOUNT, IPR_STAGE],
};

const refinementHeading = (_g: Record<string, unknown>, index: number): L10n => both(`Refinement ${index + 1}`, `التحسين ${index + 1}`);

const REFINEMENTS: RepeatField = {
  kind: 'repeat',
  key: 'refinements',
  label: both('Refinements', 'جولات التحسين (Refinements)'),
  itemLabel: both('Refinement', 'جولة تحسين'),
  max: 6,
  heading: refinementHeading,
  fields: [
    {
      kind: 'select',
      key: 'reason',
      abbr: 'Reason',
      label: both('Reason', 'السبب'),
      multi: true,
      source: SOURCE_PLAN,
      options: [
        { value: 'tracking', label: both('Aligner not tracking', 'المصفف لا يتتبع الحركة') },
        { value: 'rotation', label: both('Rotations', 'دورانات') },
        { value: 'bite', label: both('Bite (overbite or overjet)', 'العضة (العميقة أو البروز)') },
        { value: 'midline', label: both('Midline', 'الخط الوسطي') },
        { value: 'gaps', label: both('Residual spaces', 'فراغات متبقية') },
        { value: 'fit', label: both('Fit of the aligner', 'ملاءمة المصفف') },
        { value: 'other', label: both('Other', 'أخرى') },
      ],
    },
    { kind: 'number', key: 'aligners', abbr: 'Extra aligners', label: both('Extra aligners', 'مصففات إضافية'), min: 1, max: 100, step: 1, decimals: 0 },
    { kind: 'text', key: 'note', abbr: 'Note', label: both('Note', 'ملاحظة'), maxLength: 200 },
  ],
};

/** The total IPR of each arch, as one labelled line of the record (printed in the table too). */
export function alignerReview(data: Record<string, unknown>): readonly GroupNote[] {
  const t = iprTotals(Array.isArray(data.ipr) ? (data.ipr as Record<string, unknown>[]) : []);
  if (!t.contacts && !t.unplaced) return [];
  const mm = (n: number, l: Lang) => formatNumber(n, 2, 'mm', l);
  const extra = t.unplaced ? { en: ` (${t.unplaced} not counted: check the teeth)`, ar: ` (${t.unplaced} غير محسوبة: راجع الأسنان)` } : { en: '', ar: '' };
  return [
    {
      key: 'iprTotal',
      tone: 'info',
      label: both('IPR total', 'مجموع IPR'),
      text: both(`Upper ${mm(t.upper, 'en')} · Lower ${mm(t.lower, 'en')} · ${t.contacts} contacts${extra.en}`, `العلوي ${mm(t.upper, 'ar')} · السفلي ${mm(t.lower, 'ar')} · ${t.contacts} نقاط تماس${extra.ar}`),
    },
  ];
}

export const ALIGNER_SECTIONS = [
  { id: 'plan', title: both('Plan and wear', 'الخطة والارتداء'), fields: [ARCHES, UPPER_ALIGNERS, LOWER_ALIGNERS, DAYS, HOURS, MONTHS] },
  { id: 'attach', title: both('Attachments, elastics and auxiliaries', 'المرفقات والمطاطات والملحقات'), fields: [ATTACHMENTS, ATTACHMENT_NOTE, AUXILIARIES, AUX_NOTE] },
  { id: 'ipr', title: both('Interproximal reduction', 'التفريز بين السنّي'), fields: [IPR] },
  { id: 'refine', title: both('Refinements', 'جولات التحسين'), fields: [REFINEMENTS] },
] as const;

export const ALIGNER_SCHEMA: WidgetSchema = {
  id: 'alignerPlan',
  version: 1,
  title: both('Aligner plan', 'خطة المصففات'),
  slideTitle: both('Aligner plan', 'خطة المصففات'),
  standard: both('A record of the dentist’s own plan; it applies no clinical limits.', 'سجل لخطة الطبيب نفسه؛ ولا يطبّق أي حدود سريرية.'),
  sections: ALIGNER_SECTIONS,
  review: alignerReview,
};

/* ---------------------------------------------------------------- slides */

const TABLE = {
  contact: both('Contact', 'نقطة التماس'),
  arch: both('Arch', 'القوس'),
  amount: both('IPR (mm)', 'IPR (مم)'),
  stage: both('At aligner', 'عند المصفف'),
  refinement: both('Refinement', 'التحسين'),
  reason: both('Reason', 'السبب'),
  extra: both('Extra aligners', 'مصففات إضافية'),
  note: both('Note', 'ملاحظة'),
};

const ROWS_PER_PAGE = 12;

const archWord = (arch: 'upper' | 'lower' | undefined, lang: Lang): string => (arch === 'upper' ? (lang === 'ar' ? 'علوي' : 'Upper') : arch === 'lower' ? (lang === 'ar' ? 'سفلي' : 'Lower') : '');

const chunk = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** The slides: the plan itself, then the IPR contacts (a short table, several slides when there are many), then the refinements. */
export function alignerPages(schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext): WidgetPage[] {
  const reading = interpret(schema, data, rc);
  const plain: Field[] = schema.sections.flatMap((s) => [...s.fields]).filter((f) => f.kind !== 'repeat');
  const pages: WidgetPage[] = [];

  const summary = readingTable(plain, reading, lang, reading.notes);
  if (summary.rows.length) pages.push({ table: summary });

  const contacts = (reading.groups.ipr ?? []).filter(groupHasContent);
  if (contacts.length) {
    const rows: WidgetCell[][] = contacts.map((g: GroupReading) => {
      const teeth = Array.isArray(g.values.teeth) ? (g.values.teeth as string[]) : [];
      const bad = teeth.length > 0 && contactIssue(teeth) !== undefined;
      const amount = g.fields.amount;
      const stage = g.fields.stage;
      return [
        { text: teeth.join('–'), flag: bad },
        archWord(contactArch(teeth), lang),
        amount?.filled ? pick(amount.display, lang) : '',
        stage?.filled ? pick(stage.display, lang) : '',
      ];
    });
    const parts = chunk(rows, ROWS_PER_PAGE);
    const head = [pick(TABLE.contact, lang), pick(TABLE.arch, lang), pick(TABLE.amount, lang), pick(TABLE.stage, lang)];
    const t = iprTotals(contacts.map((g) => g.values));
    const mm = (n: number) => formatNumber(n, 2, 'mm', lang);
    const note = t.contacts ? (lang === 'ar' ? `مجموع IPR — العلوي ${mm(t.upper)} · السفلي ${mm(t.lower)}` : `IPR total — upper ${mm(t.upper)} · lower ${mm(t.lower)}`) : undefined;
    parts.forEach((part, i) => {
      pages.push({
        suffix: parts.length > 1 ? `${lang === 'ar' ? 'التفريز بين السنّي' : 'IPR'} ${i + 1}/${parts.length}` : lang === 'ar' ? 'التفريز بين السنّي' : 'IPR',
        table: { head, rows: part, colW: [3, 2, 2.5, 2.5] },
        note: i === parts.length - 1 ? note : undefined,
      });
    });
  }

  const refinements = (reading.groups.refinements ?? []).filter(groupHasContent);
  if (refinements.length) {
    const rows: WidgetCell[][] = refinements.map((g) => [
      pick(g.heading, lang),
      g.fields.reason?.filled ? pick(g.fields.reason.display, lang) : '',
      g.fields.aligners?.filled ? pick(g.fields.aligners.display, lang) : '',
      g.fields.note?.filled ? pick(g.fields.note.display, lang) : '',
    ]);
    pages.push({
      suffix: lang === 'ar' ? 'جولات التحسين' : 'Refinements',
      table: { head: [pick(TABLE.refinement, lang), pick(TABLE.reason, lang), pick(TABLE.extra, lang), pick(TABLE.note, lang)], rows, colW: [2, 4, 1.8, 4] },
    });
  }
  return pages;
}

export const tool: ClinicalTool = schemaTool({
  schema: ALIGNER_SCHEMA,
  pages: alignerPages,
  norms: {
    title: 'Aligner plan (`alignerPlan`)',
    order: 30,
    intro: 'The aligner plan is a record of the dentist’s own plan, in neutral wording (no maker’s names or forms). It has no norms: the only calculations are the IPR totals of each arch and the length of the series.',
    rows: describeSections('alignerPlan', ALIGNER_SECTIONS),
    confirm: [
      { item: 'IPR limit per contact', question: 'No limit is applied to an IPR amount (only an entry check of 0.05 to 2 mm). Trade articles quote about 0.3 to 0.5 mm per contact, but no primary source was found, so none is used. Do you want a warning above a value you choose?' },
      { item: 'IPR total', question: 'The total of each arch is the sum of the amounts of contacts that are two neighbouring teeth of that arch (an amount on teeth that are not neighbours, or are in different arches, is flagged and not counted). Agree?' },
      { item: 'Length of the series', question: 'Months = the larger number of aligners × days each ÷ 30.4375. Refinements are not included. Agree?' },
      { item: 'Elastics and auxiliaries list', question: 'Class II, Class III, vertical and cross elastics; bonded buttons; cut-outs; temporary anchorage devices; palatal expansion. Anything to add or remove?' },
    ],
    notes: {
      durationMonths: 'Plain arithmetic: no published norm.',
      amount: 'Entered per contact (both surfaces together). The review warns only when the two teeth are not neighbours of one arch.',
    },
  },
});
