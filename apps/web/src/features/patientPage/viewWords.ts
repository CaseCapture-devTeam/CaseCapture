/**
 * The words of the page a patient opens BEFORE their own page appears (loading, a broken link, a dead link...). The viewer cannot know the page's
 * language until it has decrypted it, so every state is written in Arabic AND English on the same screen, Arabic first. Plain text, not the app's
 * translations: the patient is not using the app, and the app's language is the dentist's.
 */

export interface ViewState {
  ar: { title: string; body?: string };
  en: { title: string; body?: string };
}

export const VIEW_WORDS = {
  /** The tab's name: never a person's name. */
  docTitle: 'رحلة علاجك · Your treatment journey',
  frame: 'رحلة علاجك · Your treatment journey',
  retry: { ar: 'حاول مرة أخرى', en: 'Try again' },
  loading: {
    ar: { title: 'جارٍ فتح صفحتك…' },
    en: { title: 'Opening your page…' },
  },
  noKey: {
    ar: { title: 'الرابط غير مكتمل', body: 'افتح الرابط الكامل الذي أرسله لك طبيبك.' },
    en: { title: 'This link is incomplete', body: 'Open the full link your dentist sent you.' },
  },
  gone: {
    ar: { title: 'هذه الصفحة لم تعد متاحة', body: 'اطلب من طبيبك رابطًا جديدًا.' },
    en: { title: 'This page is no longer available', body: 'Ask your dentist for a new link.' },
  },
  noCrypto: {
    ar: { title: 'لا يستطيع هذا المتصفح فتح الصفحة', body: 'جرّب فتح الرابط في Chrome أو Safari، أو حدّث المتصفح.' },
    en: { title: 'This browser cannot open the page', body: 'Try the link in Chrome or Safari, or update your browser.' },
  },
  badKey: {
    ar: { title: 'تعذّر فتح هذه الصفحة', body: 'قد يكون جزء من الرابط ناقصًا أو متغيّرًا. اطلب من طبيبك إرسال الرابط كاملًا مرة أخرى.' },
    en: { title: 'This page could not be opened', body: 'Part of the link may be missing or changed. Ask your dentist to send the full link again.' },
  },
  offline: {
    ar: { title: 'تعذّر الاتصال', body: 'تحقق من اتصالك بالإنترنت ثم حاول مرة أخرى.' },
    en: { title: 'No connection', body: 'Check your internet connection and try again.' },
  },
} satisfies Record<string, unknown>;
