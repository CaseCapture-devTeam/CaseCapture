import type { Milestone, PageLang } from './content';

/**
 * The FIXED words of the patient page itself (not the dentist's lines, not the app): English and Arabic, warm and simple. They are plain text
 * here, not i18next keys, because the page is built into a standalone document that has no app around it. Arabic: simple Modern Standard,
 * noun phrases rather than gendered verbs, Western digits. The app's own words for the dialog live in `i18n.ts`.
 */

export interface PageWords {
  docTitle: string;
  title: string;
  intro: string;
  hello: (name: string) => string;
  situation: string;
  before: string;
  during: string;
  after: string;
  found: string;
  plan: string;
  progress: string;
  /** "3 of 8 steps done". */
  stepsDone: (done: number, total: number) => string;
  milestone: Record<Milestone, string>;
  stage: { done: string; current: string; todo: string };
  step: { done: string; now: string; next: string };
  /** The stage's owner: "with Dr. Sara". */
  with: (owner: string) => string;
  nextVisit: string;
  ask: string;
  askHint: string;
  /** The message the "I have a question" button starts: short, and nothing about the patient. */
  askText: string;
  private: string;
  madeWith: string;
  /** Words only a screen reader hears. */
  photoGroup: string;
}

const en: PageWords = {
  docTitle: 'Your treatment journey',
  title: 'Your treatment journey',
  intro: 'Here is where you are, what we found and what comes next.',
  hello: (name) => `Hello ${name}`,
  situation: 'Your situation',
  before: 'Before',
  during: 'During treatment',
  after: 'After',
  found: 'What we found',
  plan: 'Your plan',
  progress: 'Your progress',
  stepsDone: (done, total) => `${done} of ${total} ${total === 1 ? 'step' : 'steps'} done`,
  milestone: {
    ready: 'Your plan is ready. We will tick off each step as we go.',
    started: 'Your treatment has started, and we are moving step by step.',
    half: 'Halfway there. Thank you for your patience.',
    almost: 'Almost done. Just a few steps left.',
    complete: 'Treatment complete. Congratulations!',
  },
  stage: { done: 'Done', current: 'Now', todo: 'Next' },
  step: { done: 'Done', now: 'Now', next: 'Next' },
  with: (owner) => `with ${owner}`,
  nextVisit: 'Your next visit',
  ask: 'I have a question',
  askHint: 'Tap to message the clinic on WhatsApp.',
  askText: 'Hello, I have a question about my treatment.',
  private: 'This page is private: only people with this link can open it.',
  madeWith: 'Made with CaseCapture',
  photoGroup: 'Photos',
};

const ar: PageWords = {
  docTitle: 'رحلة علاجك',
  title: 'رحلة علاجك',
  intro: 'هنا تجد أين وصلت، وما وجدناه، وما الذي يأتي بعد ذلك.',
  hello: (name) => `أهلًا ${name}`,
  situation: 'حالتك',
  before: 'قبل',
  during: 'أثناء العلاج',
  after: 'بعد',
  found: 'ما وجدناه',
  plan: 'خطتك',
  progress: 'تقدّمك',
  // The count is written after the label, so no noun has to agree with the number.
  stepsDone: (done, total) => `الخطوات المنجزة: ${done} من ${total}`,
  milestone: {
    ready: 'خطتك جاهزة، وسنضع علامة على كل خطوة أولًا بأول.',
    started: 'بدأ علاجك، ونتقدّم خطوة بعد خطوة.',
    half: 'وصلنا إلى منتصف الطريق. شكرًا لصبرك.',
    almost: 'اقتربنا من النهاية، وبقيت خطوات قليلة.',
    complete: 'اكتمل العلاج. نهنئك!',
  },
  stage: { done: 'اكتملت', current: 'الآن', todo: 'لاحقًا' },
  step: { done: 'تمّت', now: 'الآن', next: 'التالية' },
  with: (owner) => `مع ${owner}`,
  nextVisit: 'موعد زيارتك القادمة',
  ask: 'عندي سؤال',
  askHint: 'اضغط لمراسلة العيادة على واتساب.',
  askText: 'السلام عليكم، عندي سؤال عن علاجي.',
  private: 'هذه الصفحة خاصة: لا يفتحها إلا من لديه هذا الرابط.',
  madeWith: 'صُنع بواسطة CaseCapture',
  photoGroup: 'الصور',
};

export const pageWords = (lang: PageLang): PageWords => (lang === 'ar' ? ar : en);
