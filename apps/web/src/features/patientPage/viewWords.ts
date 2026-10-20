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
  /** The quiet note after an open page swapped in a newer copy of itself. */
  updated: { ar: 'تم التحديث الآن', en: 'Updated just now' },
  /** The tab's name: never a person's name. */
  docTitle: 'رحلة علاجك · Your treatment journey',
  frame: 'رحلة علاجك · Your treatment journey',
  /**
   * The "Read in your language" window. It is opened by the patient, so it speaks the phone's language first and the other one under it (see `TranslateSheet`).
   * Short on purpose; the last line of the browser version is the honest one: the browser, not us, sends the page text to its maker's translation service.
   */
  translate: {
    ar: {
      label: 'اقرأ بلغتك',
      device: 'يستطيع هاتفك ترجمة هذه الصفحة بنفسه. تبقى الصفحة على هاتفك ولا يُرسل منها شيء إلى أي جهة. تبقى الأسماء والأرقام كما هي.',
      download: 'في أول مرة يحمّل هاتفك اللغة (بضعة ميغابايت).',
      go: (language: string) => `ترجم إلى ${language}`,
      working: 'جارٍ الترجمة…',
      downloading: (percent: number) => `جارٍ تحميل اللغة… ${percent}٪`,
      done: 'تُرجمت بواسطة هاتفك',
      showOriginal: 'عرض الأصل',
      failed: 'تعذّرت الترجمة. حاول مرة أخرى.',
      checking: 'جارٍ التحقق…',
      browser: 'يستطيع متصفح هاتفك ترجمة هذه الصفحة:',
      chrome: 'في Chrome: اضغط ⋮ ثم «ترجمة».',
      safari: 'في Safari: اضغط aA ثم «ترجمة».',
      honest: 'لإتمام الترجمة يرسل المتصفح نص الصفحة إلى خدمة الترجمة لدى الجهة المصنِّعة له. لا يصل شيء إلى CaseCapture.',
    },
    en: {
      label: 'Read in your language',
      device: 'Your phone can translate this page by itself. The page stays on your phone and nothing is sent anywhere. Names and numbers stay as written.',
      download: 'The first time, your phone downloads the language (a few MB).',
      go: (language: string) => `Translate to ${language}`,
      working: 'Translating…',
      downloading: (percent: number) => `Downloading the language… ${percent}%`,
      done: 'Translated by your phone',
      showOriginal: 'Show original',
      failed: 'Could not translate. Try again.',
      checking: 'Checking…',
      browser: "Your phone's browser can translate this page:",
      chrome: 'Chrome: tap ⋮, then Translate.',
      safari: 'Safari: tap aA, then Translate.',
      honest: "To do this, the browser sends the page text to its maker's translation service. Nothing goes to CaseCapture.",
    },
  },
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
