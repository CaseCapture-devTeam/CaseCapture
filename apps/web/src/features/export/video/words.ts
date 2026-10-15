/**
 * The few fixed words the film itself says, in both languages (the words about the case come from the case: see `input.ts`). The film is made in the app's language.
 * They live here, not in the app's translations, because the film's engine is loaded on its own, only when a video is made.
 */
export interface VideoWords {
  tagline: string;
  problem: string;
  findings: string;
  plan: string;
  steps: string;
  result: string;
  wipe: string;
  before: string;
  after: string;
  done: string;
  /** The tooth chapters of the "whole story" film. */
  tooth: string;
  teeth: string;
  /** "Teeth 14 to 16". */
  to: string;
  /** "Why: …". */
  why: string;
  /** The badge of a picture taken during the treatment. */
  during: string;
  /** A tooth that was only watched. */
  watched: string;
  cta: string;
  whatsapp: string;
  /** The dentist's own hello: "A hello from Dr. Salma" (the name follows), and the plain one when the clinic has no name. */
  helloFrom: string;
  helloPlain: string;
  /** What the cartoon patient and dentist say. */
  castAsk: string;
  castLook: string;
  castThanks: string;
  castDone: string;
}

export const VIDEO_WORDS: Record<'en' | 'ar', VideoWords> = {
  en: {
    tagline: 'A case story',
    problem: 'The problem',
    findings: 'What we found',
    plan: 'The plan',
    steps: 'The steps',
    result: 'The result',
    wipe: 'Before and after',
    before: 'Before',
    after: 'After',
    done: 'Done',
    tooth: 'Tooth',
    teeth: 'Teeth',
    to: 'to',
    why: 'Why',
    during: 'During',
    watched: 'We are keeping an eye on it',
    cta: 'Book a visit',
    whatsapp: 'WhatsApp',
    helloFrom: 'A hello from',
    helloPlain: 'A hello from the clinic',
    castAsk: 'Can you help me with my smile?',
    castLook: 'Of course. Let us take a look.',
    castThanks: 'Thank you, doctor!',
    castDone: 'Here is your new smile.',
  },
  ar: {
    tagline: 'قصة حالة',
    problem: 'المشكلة',
    findings: 'ما وجدناه',
    plan: 'الخطة',
    steps: 'الخطوات',
    result: 'النتيجة',
    wipe: 'قبل وبعد',
    before: 'قبل',
    after: 'بعد',
    done: 'تم',
    tooth: 'السن',
    teeth: 'الأسنان',
    to: 'إلى',
    why: 'السبب',
    during: 'أثناء العلاج',
    watched: 'نتابعه',
    cta: 'احجز زيارتك',
    whatsapp: 'واتساب',
    helloFrom: 'تحية من',
    helloPlain: 'تحية من العيادة',
    castAsk: 'هل تساعدني في ابتسامتي؟',
    castLook: 'بالتأكيد. لنلقِ نظرة.',
    castThanks: 'شكرا يا دكتور!',
    castDone: 'هذه ابتسامتك الجديدة.',
  },
};

/** The line above the cartoon patient at the start ("Dr. Salma's patient"), or '' when the clinic has no name. */
export const castLead = (lang: 'en' | 'ar', name: string): string => (!name.trim() ? '' : lang === 'ar' ? `مريض ${name}` : `${name}'s patient`);
