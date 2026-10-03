/**
 * Soft-tissue / oral cancer screening (`softTissueScreen`): the sites examined, what was found, how long it has been there, the usual
 * risk habits and a suggested referral (re-examine, or refer now) that the dentist confirms. The app only reminds and suggests;
 * only a clinician and a biopsy can say what a lesion is.
 *
 * Sources: ADA Council on Scientific Affairs expert panel, Rethman et al. 2010 (J Am Dent Assoc 141:509–520) for the visual and tactile
 * examination of the whole mouth; Lingen et al. 2017 (J Am Dent Assoc 148:712–727) for the evaluation of potentially malignant disorders;
 * NICE guideline NG12, Suspected cancer: recognition and referral (https://www.nice.org.uk/guidance/ng12) for the referral lines
 * (unexplained mouth ulcer for more than 3 weeks, a lump, a red or red-and-white patch, a persistent unexplained neck lump).
 * The checklist and every sentence are the app’s own words.
 */
import { both, type NumberField, type ProposalField, type SelectField, type TextField, type WidgetSchema } from '../schema';
import { describeSections, finding, type NormRow } from '../normsKit';
import type { Inputs } from '../inputs';
import { schemaTool, type ClinicalTool } from '../tool';

const SRC_EXAM = 'ADA expert panel, Rethman et al. 2010 (J Am Dent Assoc 141:509–520): visual and tactile examination of the whole mouth; the list of sites is the app’s own checklist';
const SRC_REFER = 'NICE NG12 Suspected cancer: recognition and referral (2015, updated), oral cancer section; ADA guideline Lingen et al. 2017 (J Am Dent Assoc 148:712–727)';
const rule = (when: string, text: string, status = '', chips: string[] = []) => ({ when, text, status, chips });

/** Weeks beyond which an unexplained mouth ulcer is referred (NICE NG12: more than 3 weeks). */
export const SOFT_TISSUE = { ulcerWeeks: 3, maxWeeks: 520 } as const;

const SITES: SelectField = {
  kind: 'select',
  key: 'sites',
  abbr: 'Sites examined',
  label: both('Sites examined (look and feel)', 'المواضع المفحوصة (نظر ولمس)'),
  multi: true,
  source: SRC_EXAM,
  docRules: ['A checklist only: nothing is flagged or suggested from the sites ticked. Sites not ticked are listed in a quiet prompt.'],
  options: [
    { value: 'lips', label: both('Lips and corners of the mouth', 'الشفتان وزاويتا الفم') },
    { value: 'buccal', label: both('Inside of the cheeks and lips (labial and buccal mucosa)', 'باطن الخدين والشفتين') },
    { value: 'gingiva', label: both('Gums and ridges', 'اللثة والنتوءات السنخية') },
    { value: 'tongueTop', label: both('Top of the tongue', 'ظهر اللسان') },
    { value: 'tongueSides', label: both('Sides and underside of the tongue', 'جانبا اللسان وسطحه السفلي') },
    { value: 'floor', label: both('Floor of the mouth', 'قاع الفم') },
    { value: 'hardPalate', label: both('Hard palate', 'الحنك الصلب') },
    { value: 'softPalate', label: both('Soft palate, tonsil area and back of the throat', 'الحنك اللين ومنطقة اللوزتين وخلف الحلق') },
    { value: 'retromolar', label: both('Behind the last molars (retromolar areas)', 'خلف الأرحاء الأخيرة') },
    { value: 'neck', label: both('Neck: lymph nodes felt', 'الرقبة: جس العقد اللمفاوية') },
  ],
};

const FINDINGS: SelectField = {
  kind: 'select',
  key: 'findings',
  abbr: 'Findings',
  label: both('What was found', 'ما وُجد'),
  multi: true,
  source: SRC_EXAM,
  docRules: ['“Nothing abnormal found” is the expected answer; every other answer is flagged.'],
  options: [
    { value: 'none', label: both('Nothing abnormal found', 'لا شيء غير طبيعي'), tone: 'normal' },
    { value: 'white', label: both('White patch that does not wipe off', 'بقعة بيضاء لا تُزال بالمسح'), tone: 'flag' },
    { value: 'red', label: both('Red patch', 'بقعة حمراء'), tone: 'flag' },
    { value: 'mixed', label: both('Mixed red and white patch', 'بقعة حمراء وبيضاء مختلطة'), tone: 'flag' },
    { value: 'ulcer', label: both('Ulcer', 'تقرح'), tone: 'flag' },
    { value: 'lump', label: both('Lump or swelling', 'كتلة أو تورم'), tone: 'flag' },
    { value: 'hard', label: both('Hard (indurated) area', 'منطقة صلبة (متصلبة)'), tone: 'flag' },
    { value: 'pigment', label: both('Dark or pigmented patch', 'بقعة داكنة أو مصطبغة'), tone: 'flag' },
    { value: 'node', label: both('Enlarged or hard neck node', 'عقدة لمفاوية متضخمة أو صلبة في الرقبة'), tone: 'flag' },
    { value: 'numb', label: both('Numbness or unexplained pain', 'خدر أو ألم غير مفسَّر'), tone: 'flag' },
  ],
};

const SITE: TextField = { kind: 'text', key: 'where', abbr: 'Where', label: both('Where (site and size)', 'الموضع (المكان والحجم)'), maxLength: 80, source: 'Standard record item' };

const WEEKS: NumberField = {
  kind: 'number',
  key: 'weeks',
  abbr: 'Weeks',
  label: both('How long it has been there', 'منذ متى وهي موجودة'),
  unit: 'weeks',
  min: 0,
  max: SOFT_TISSUE.maxWeeks,
  step: 1,
  decimals: 0,
  source: SRC_REFER,
  docRules: [`More than ${SOFT_TISSUE.ulcerWeeks} weeks is flagged: an ulcer, a white patch or a pigmented patch with no explanation that lasts longer than that is referred (NICE NG12 for the ulcer; the white and pigmented lines are the app's own, after the ADA guideline).`],
  bands: [{ when: { gt: SOFT_TISSUE.ulcerWeeks }, label: both(`More than ${SOFT_TISSUE.ulcerWeeks} weeks: a lesion with no explanation that has lasted this long should be referred`, `أكثر من ${SOFT_TISSUE.ulcerWeeks} أسابيع: الآفة غير المفسَّرة التي استمرت هذه المدة تُحال`), tone: 'flag' }],
};

const HABITS: SelectField = {
  kind: 'select',
  key: 'habits',
  abbr: 'Habits',
  label: both('Risk habits and history', 'العادات والتاريخ المرضي الخطِرة'),
  multi: true,
  source: SRC_EXAM,
  docRules: ['Shown for the record; they change no suggestion.'],
  options: [
    { value: 'smoking', label: both('Smoking', 'التدخين') },
    { value: 'waterpipe', label: both('Shisha / waterpipe', 'الشيشة / النرجيلة') },
    { value: 'smokeless', label: both('Chewing tobacco or betel quid', 'مضغ التبغ أو التنبول') },
    { value: 'alcohol', label: both('Regular alcohol', 'الكحول بانتظام') },
    { value: 'priorCancer', label: both('Earlier head and neck cancer', 'سرطان سابق في الرأس والرقبة') },
  ],
};

/* ---------------------------------------------------------------- the suggested referral */

const hasOf = (v: unknown, k: string) => Array.isArray(v) && (v as unknown[]).includes(k);

/** What to do next from what was found, how long, and the neck. `undefined` when nothing was entered or only “nothing abnormal”. */
export function proposeReferral(x: Inputs): { value: 'none' | 'review' | 'refer'; reason: ReturnType<typeof both> } | undefined {
  const f = x.found;
  if (!Array.isArray(f) || f.length === 0) return undefined;
  const weeks = typeof x.weeks === 'number' ? x.weeks : undefined;
  const long = weeks !== undefined && weeks > SOFT_TISSUE.ulcerWeeks;
  const urgent: { en: string; ar: string }[] = [];
  if (hasOf(f, 'red')) urgent.push(both('a red patch', 'بقعة حمراء'));
  if (hasOf(f, 'mixed')) urgent.push(both('a mixed red and white patch', 'بقعة حمراء وبيضاء مختلطة'));
  if (hasOf(f, 'lump')) urgent.push(both('a lump or swelling', 'كتلة أو تورم'));
  if (hasOf(f, 'hard')) urgent.push(both('a hard area', 'منطقة صلبة'));
  if (hasOf(f, 'node')) urgent.push(both('an enlarged or hard neck node', 'عقدة رقبية متضخمة أو صلبة'));
  if (hasOf(f, 'numb')) urgent.push(both('numbness or unexplained pain', 'خدر أو ألم غير مفسَّر'));
  if (hasOf(f, 'ulcer') && long) urgent.push(both(`an ulcer for more than ${SOFT_TISSUE.ulcerWeeks} weeks`, `تقرح لأكثر من ${SOFT_TISSUE.ulcerWeeks} أسابيع`));
  if (hasOf(f, 'white') && long) urgent.push(both(`a white patch for more than ${SOFT_TISSUE.ulcerWeeks} weeks`, `بقعة بيضاء لأكثر من ${SOFT_TISSUE.ulcerWeeks} أسابيع`));
  // Pigmentation seldom has a cause that goes away: a patch present for more than 3 weeks, or for a time nobody recorded, is referred (a pigmented lesion that is new, changing or unexplained needs assessment).
  if (hasOf(f, 'pigment') && (long || weeks === undefined)) urgent.push(both(long ? `a pigmented patch for more than ${SOFT_TISSUE.ulcerWeeks} weeks` : 'a pigmented patch with no duration recorded (unexplained)', long ? `بقعة مصطبغة لأكثر من ${SOFT_TISSUE.ulcerWeeks} أسابيع` : 'بقعة مصطبغة دون تسجيل مدتها (غير مفسَّرة)'));
  if (urgent.length) return { value: 'refer', reason: both(`${urgent.map((u) => u.en).join(', ')} (NICE NG12 and the ADA guideline: refer for assessment)`, `${urgent.map((u) => u.ar).join('، ')} (NICE NG12 وإرشادات ADA: تُحال للتقييم)`) };
  const watch = ['ulcer', 'white'].filter((k) => hasOf(f, k));
  if (watch.length) return { value: 'review', reason: both('a lesion that may have a local cause: remove the cause, re-examine, and refer if it is still there', 'آفة قد يكون لها سبب موضعي: أزل السبب وأعد الفحص وأحِل إن بقيت') };
  if (hasOf(f, 'pigment')) return { value: 'review', reason: both(`a pigmented patch present for ${SOFT_TISSUE.ulcerWeeks} weeks or less: if a recent injury, bruise or filling explains it, re-examine at ${SOFT_TISSUE.ulcerWeeks} weeks and refer if it is still there`, `بقعة مصطبغة موجودة منذ ${SOFT_TISSUE.ulcerWeeks} أسابيع أو أقل: إن فسّرتها إصابة حديثة أو كدمة أو حشوة فأعد الفحص بعد ${SOFT_TISSUE.ulcerWeeks} أسابيع وأحِل إن بقيت`) };
  if (hasOf(f, 'none')) return { value: 'none', reason: both('nothing abnormal found', 'لا شيء غير طبيعي') };
  return undefined;
}

const REFERRAL: ProposalField = {
  kind: 'proposal',
  key: 'referral',
  abbr: 'Referral',
  label: both('Referral (suggested; you confirm)', 'الإحالة (مقترحة؛ وأنت تؤكدها)'),
  source: SRC_REFER,
  docRules: [
    'Suggested only; the stored value is the dentist’s choice.',
    `REFER NOW: a red patch, a mixed red and white patch, a lump or swelling, a hard area, an enlarged or hard neck node, numbness or unexplained pain, an ulcer, a white patch or a pigmented patch that has lasted more than ${SOFT_TISSUE.ulcerWeeks} weeks (a pigmented patch with no duration recorded is also referred, as unexplained).`,
    'RE-EXAMINE: an ulcer or a white patch (shorter than that): remove any local cause and look again; refer if it is still there. A pigmented patch of 3 weeks or less is re-examined only when a recent cause explains it.',
    'NOTHING ABNORMAL: only when “nothing abnormal found” is the only answer ticked.',
  ],
  options: [
    { value: 'none', label: both('No referral needed', 'لا حاجة للإحالة'), tone: 'normal' },
    { value: 'review', label: both('Re-examine after removing any local cause; refer if it is still there', 'أعد الفحص بعد إزالة أي سبب موضعي؛ وأحِل إن بقيت الآفة') },
    { value: 'refer', label: both('Refer now for assessment (oral medicine, oral surgery or a head and neck team)', 'أحِل الآن للتقييم (طب الفم أو جراحة الفم أو فريق الرأس والرقبة)'), tone: 'flag', suggest: [finding('Oral lesion referred for assessment', true)] },
  ],
  inputs: {
    found: { key: 'findings', type: 'multi', optional: true },
    weeks: { key: 'weeks', type: 'number', optional: true },
  },
  propose: (x) => proposeReferral(x),
};

const NOTES: TextField = { kind: 'text', key: 'notes', abbr: 'Notes', label: both('Notes', 'ملاحظات'), maxLength: 120, source: 'Standard record item' };

/** A quiet prompt listing the sites not ticked, once something has been ticked. */
const review: WidgetSchema['review'] = (d) => {
  const sites = Array.isArray(d.sites) ? (d.sites as string[]) : [];
  if (!sites.length) return [];
  const missing = SITES.options.filter((o) => !sites.includes(o.value));
  return missing.length
    ? [{ key: 'notExamined', tone: 'info', text: both(`Not ticked: ${missing.map((m) => m.label.en.split(' (')[0]).join('; ')}`, `لم تُحدَّد: ${missing.map((m) => m.label.ar.split(' (')[0]).join('؛ ')}`) }]
    : [];
};

export const SOFT_TISSUE_SCHEMA: WidgetSchema = {
  id: 'softTissueScreen',
  version: 1,
  title: both('Oral cancer screening', 'فحص سرطان الفم'),
  slideTitle: both('Soft-tissue and oral cancer screening', 'فحص الأنسجة الرخوة وسرطان الفم'),
  standard: both('Own checklist, after the ADA expert panel (2010) and NICE NG12 referral lines', 'قائمة فحص مستقلة، استنادًا إلى لجنة خبراء ADA (2010) وخطوط الإحالة في NICE NG12'),
  review,
  sections: [
    { id: 'exam', title: both('Examination', 'الفحص'), fields: [SITES, FINDINGS, SITE, WEEKS, HABITS] },
    { id: 'result', title: both('Referral', 'الإحالة'), fields: [REFERRAL, NOTES] },
  ],
};

export const tool: ClinicalTool = schemaTool({
  schema: SOFT_TISSUE_SCHEMA,
  norms: {
    title: 'Oral cancer screening (`softTissueScreen`)',
    order: 120,
    rows: [
      ...describeSections('softTissueScreen', SOFT_TISSUE_SCHEMA.sections),
      {
        widget: 'softTissueScreen',
        key: 'prompts',
        measure: 'Prompt about sites not examined',
        unit: '',
        normal: '',
        rules: [rule('some sites ticked, others not', 'Not ticked: …', 'info')],
        source: SRC_EXAM,
        notes: ['Shown in the form only, never on a slide.'],
      } satisfies NormRow,
    ],
    confirm: [
      { item: 'Referral rules', question: `Refer now: a red patch, a mixed red and white patch, a lump, a hard area, a hard neck node, numbness or unexplained pain, or an ulcer / white / pigmented patch lasting more than ${SOFT_TISSUE.ulcerWeeks} weeks (a pigmented patch with no duration recorded is treated as unexplained and referred too). Re-examine: an ulcer or white patch that may have a local cause, or a pigmented patch of 3 weeks or less with a recent cause. These follow NICE NG12 (UK) and the ADA guideline; a clinic in your country may use other lines. Agree?` },
      { item: 'Own-words checklist', question: 'The ten sites, the ten findings and the five risk habits are the app’s own checklist (no form is copied). Anything to add (for example betel quid habits are included; sun exposure of the lips is not)?' },
      { item: 'Licence and wording', question: 'The ADA and NICE documents are cited, not copied. NICE’s guideline is published under its own terms; please confirm a citation is enough.' },
    ],
  },
});
