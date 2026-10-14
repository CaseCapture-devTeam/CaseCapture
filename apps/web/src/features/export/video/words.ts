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
  cta: string;
  whatsapp: string;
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
    cta: 'Book a visit',
    whatsapp: 'WhatsApp',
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
    cta: 'احجز زيارتك',
    whatsapp: 'واتساب',
  },
};
