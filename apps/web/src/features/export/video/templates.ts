import type { PicKind } from './types';

/**
 * A STORY FOR EVERY SPECIALTY. A cosmetic smile, a root canal and an implant are not told the same way: an orthodontic case opens with the smile, the profile and the bite;
 * a root canal opens with the X-ray; a gum case looks at the gums first. A template says, for one specialty: which parts the film has before the treatment and in what order,
 * which kinds of pictures lead, the words of every chapter title (English and Arabic, warm and plain), and how fast the film goes. The dentist's own templates (and any
 * specialty without a story of its own) use the general one. Pure data, no browser.
 */

/** The parts of the film before the treatment. */
export type Part = 'problem' | 'records' | 'xrayBefore' | 'findings' | 'plan';
/** The parts after the treatment, before the wipe. */
export type EndPart = 'xrayAfter' | 'result';

export interface ChapterWords {
  problem: string;
  /** The first pictures: smile, profile, bite, gums. */
  records: string;
  xrayBefore: string;
  findings: string;
  plan: string;
  /** The title of a treatment page whose stage has no usable name. */
  treatment: string;
  xrayAfter: string;
  result: string;
  wipe: string;
}

export interface StoryTemplate {
  /** The specialty's id. */
  id: string;
  /** What comes between the opening and the treatment, in order. */
  before: readonly Part[];
  /** What comes after the treatment, before the wipe. */
  after: readonly EndPart[];
  /** Which kinds of pictures lead the film's first pictures, in order. */
  lead: readonly PicKind[];
  /** Scene lengths are multiplied by this (below 1 = quicker). */
  pace: number;
  words: { en: ChapterWords; ar: ChapterWords };
}

const GENERAL_EN: ChapterWords = {
  problem: 'Where we started',
  records: 'The pictures',
  xrayBefore: 'The X-rays',
  findings: 'What we found',
  plan: 'The plan',
  treatment: 'The treatment',
  xrayAfter: 'The X-ray after',
  result: 'The result',
  wipe: 'Before and after',
};
const GENERAL_AR: ChapterWords = {
  problem: 'من أين بدأنا',
  records: 'الصور',
  xrayBefore: 'الأشعة',
  findings: 'ما وجدناه',
  plan: 'الخطة',
  treatment: 'العلاج',
  xrayAfter: 'الأشعة بعد العلاج',
  result: 'النتيجة',
  wipe: 'قبل وبعد',
};

const words = (en: Partial<ChapterWords>, ar: Partial<ChapterWords>): StoryTemplate['words'] => ({ en: { ...GENERAL_EN, ...en }, ar: { ...GENERAL_AR, ...ar } });

const T = (t: StoryTemplate): [string, StoryTemplate] => [t.id, t];

export const STORY_TEMPLATES: Readonly<Record<string, StoryTemplate>> = Object.fromEntries([
  T({
    id: 'general',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra', 'xray'],
    pace: 1,
    words: words({}, {}),
  }),
  T({
    id: 'ortho',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra'],
    pace: 1,
    words: words(
      { problem: 'Where your smile started', records: 'Smile, profile and bite', findings: 'What we noticed', plan: 'The plan to straighten', treatment: 'Step by step', result: 'The new smile' },
      { problem: 'من أين بدأت ابتسامتك', records: 'الابتسامة والجانب والإطباق', findings: 'ما لاحظناه', plan: 'خطة التقويم', treatment: 'خطوة بخطوة', result: 'الابتسامة الجديدة' },
    ),
  }),
  T({
    id: 'aligner',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra'],
    pace: 1,
    words: words(
      { records: 'Smile and bite', findings: 'What we noticed', plan: 'Your clear aligner plan', treatment: 'Aligner by aligner', result: 'The new smile' },
      { records: 'الابتسامة والإطباق', findings: 'ما لاحظناه', plan: 'خطة المصففات الشفافة', treatment: 'مصففة بعد مصففة', result: 'الابتسامة الجديدة' },
    ),
  }),
  T({
    id: 'endo',
    before: ['problem', 'xrayBefore', 'findings', 'plan'],
    after: ['xrayAfter', 'result'],
    lead: ['intra', 'xray'],
    pace: 1,
    words: words(
      { problem: 'The tooth that needed help', records: 'The tooth', xrayBefore: 'The X-ray before', findings: 'What the X-ray showed', plan: 'Saving the tooth', result: 'A healthy tooth again' },
      { problem: 'السن الذي احتاج مساعدة', records: 'السن', xrayBefore: 'الأشعة قبل العلاج', findings: 'ما أظهرته الأشعة', plan: 'خطة إنقاذ السن', result: 'سن سليم من جديد' },
    ),
  }),
  T({
    id: 'perio',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['intra', 'face', 'xray'],
    pace: 1,
    words: words(
      { problem: 'Where your gums started', records: 'Your gums', plan: 'The plan for healthy gums', treatment: 'Step by step', result: 'Healthier gums' },
      { problem: 'من أين بدأت لثتك', records: 'لثتك', plan: 'خطة لثة سليمة', treatment: 'خطوة بخطوة', result: 'لثة أكثر صحة' },
    ),
  }),
  T({
    id: 'prostho',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra'],
    pace: 1,
    words: words(
      { records: 'The teeth and the smile', plan: 'The plan to rebuild', treatment: 'Step by step', result: 'The finished work' },
      { records: 'الأسنان والابتسامة', plan: 'خطة إعادة البناء', treatment: 'خطوة بخطوة', result: 'العمل النهائي' },
    ),
  }),
  T({
    id: 'fullrehab',
    before: ['problem', 'records', 'xrayBefore', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra', 'xray'],
    pace: 1.1,
    words: words(
      { records: 'Smile, face and bite', plan: 'The plan to rebuild the whole mouth', treatment: 'Phase by phase', result: 'The new smile and bite' },
      { records: 'الابتسامة والوجه والإطباق', plan: 'خطة إعادة بناء الفم كله', treatment: 'مرحلة بعد مرحلة', result: 'الابتسامة والإطباق الجديدان' },
    ),
  }),
  T({
    id: 'implant',
    before: ['problem', 'xrayBefore', 'findings', 'plan'],
    after: ['xrayAfter', 'result'],
    lead: ['xray', 'intra'],
    pace: 1,
    words: words(
      { problem: 'The missing tooth', records: 'The area', xrayBefore: 'The scan before', plan: 'The implant plan', treatment: 'Step by step', xrayAfter: 'The scan after', result: 'A new tooth' },
      { problem: 'السن المفقود', records: 'المنطقة', xrayBefore: 'الأشعة قبل الزرع', plan: 'خطة الزرع', treatment: 'خطوة بخطوة', xrayAfter: 'الأشعة بعد الزرع', result: 'سن جديد' },
    ),
  }),
  T({
    id: 'surgery',
    before: ['problem', 'xrayBefore', 'findings', 'plan'],
    after: ['xrayAfter', 'result'],
    lead: ['xray', 'intra', 'face'],
    pace: 1,
    words: words(
      { problem: 'Why surgery', xrayBefore: 'The X-ray before', plan: 'The surgical plan', xrayAfter: 'The X-ray after', result: 'After healing' },
      { problem: 'لماذا الجراحة', xrayBefore: 'الأشعة قبل الجراحة', plan: 'خطة الجراحة', xrayAfter: 'الأشعة بعد الجراحة', result: 'بعد الشفاء' },
    ),
  }),
  T({
    id: 'pedo',
    before: ['problem', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra'],
    pace: 0.9,
    words: words(
      { problem: 'Why we came', plan: 'How we will help', treatment: 'Our visits', result: 'A happy smile' },
      { problem: 'سبب الزيارة', plan: 'كيف سنساعد', treatment: 'زياراتنا', result: 'ابتسامة سعيدة' },
    ),
  }),
  T({
    id: 'cosmetic',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra'],
    pace: 1.1,
    words: words(
      { problem: 'The smile before', records: 'Smile close-ups', findings: 'What we noticed', plan: 'The smile plan', treatment: 'Creating the smile', result: 'The new smile' },
      { problem: 'الابتسامة قبل العلاج', records: 'لقطات قريبة للابتسامة', findings: 'ما لاحظناه', plan: 'خطة الابتسامة', treatment: 'صناعة الابتسامة', result: 'الابتسامة الجديدة' },
    ),
  }),
  T({
    id: 'resto',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['intra', 'xray'],
    pace: 1,
    words: words(
      { problem: 'The tooth before', records: 'The tooth', plan: 'The plan to restore it', treatment: 'Step by step', result: 'The restored tooth' },
      { problem: 'السن قبل العلاج', records: 'السن', plan: 'خطة الترميم', treatment: 'خطوة بخطوة', result: 'السن بعد الترميم' },
    ),
  }),
  T({
    id: 'oralmed',
    before: ['problem', 'records', 'findings', 'plan'],
    after: ['result'],
    lead: ['intra', 'face', 'xray'],
    pace: 1,
    words: words(
      { problem: 'Why you came', treatment: 'Care and follow-up', result: 'At the review' },
      { problem: 'سبب الزيارة', treatment: 'العناية والمتابعة', result: 'عند المراجعة' },
    ),
  }),
  T({
    id: 'tmd',
    before: ['problem', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra'],
    pace: 1,
    words: words(
      { problem: 'The pain and the jaw', plan: 'The plan to ease it', treatment: 'Step by step', result: 'At the review' },
      { problem: 'الألم والفك', plan: 'خطة التخفيف', treatment: 'خطوة بخطوة', result: 'عند المراجعة' },
    ),
  }),
  T({
    id: 'sleep',
    before: ['problem', 'findings', 'plan'],
    after: ['result'],
    lead: ['face', 'intra', 'xray'],
    pace: 1,
    words: words(
      { problem: 'Sleep and snoring', plan: 'The sleep plan', treatment: 'Step by step', result: 'At the review' },
      { problem: 'النوم والشخير', plan: 'خطة النوم', treatment: 'خطوة بخطوة', result: 'عند المراجعة' },
    ),
  }),
]);

/** The ids of the built-in specialties that have a story of their own. */
export const TEMPLATE_IDS: readonly string[] = Object.keys(STORY_TEMPLATES).filter((id) => id !== 'general');

/** The story of a specialty. A specialty with no story of its own (a dentist's own template, an id not known) is told as a general case. */
export function templateFor(specialtyId: string): StoryTemplate {
  return STORY_TEMPLATES[specialtyId] ?? STORY_TEMPLATES.general!;
}
