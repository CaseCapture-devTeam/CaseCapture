import { firstNameOf, type SupportLang } from '@casecapture/shared';

/** Pure pieces of the console's support inbox: filters, canned replies, language guess, tab title, sound rule. */

export type InboxFilter = 'all' | 'unread' | 'needs' | 'resolved';
export const INBOX_FILTERS: readonly InboxFilter[] = ['all', 'unread', 'needs', 'resolved'];

/** The query the server understands for a filter tab. */
export function filterQuery(filter: InboxFilter): { status?: 'resolved' | 'open'; unread?: 1; needsHuman?: 1 } {
  switch (filter) {
    case 'unread':
      return { status: 'open', unread: 1 };
    case 'needs':
      return { needsHuman: 1 };
    case 'resolved':
      return { status: 'resolved' };
    default:
      return {};
  }
}

export const isInboxFilter = (v: string): v is InboxFilter => (INBOX_FILTERS as readonly string[]).includes(v);

export interface CannedReply {
  id: string;
  title: { en: string; ar: string };
  en: string;
  ar: string;
}

/** Ready-made answers. `{name}` becomes the dentist's first name. They never ask for patient names or photos. */
export const CANNED_REPLIES: readonly CannedReply[] = [
  {
    id: 'thanks',
    title: { en: 'Thanks for reaching out', ar: 'شكرًا لتواصلك' },
    en: 'Hi Dr. {name}, thanks for reaching out to CaseCapture support. How can I help?',
    ar: 'أهلًا د. {name}، شكرًا لتواصلك مع دعم CaseCapture. كيف أستطيع مساعدتك؟',
  },
  {
    id: 'checking_payment',
    title: { en: 'Checking your payment', ar: 'نراجع دفعتك' },
    en: "Thank you for your patience, Dr. {name}. I'm checking your payment now and will update you here in a few minutes.",
    ar: 'شكرًا لصبرك د. {name}. أراجع دفعتك الآن وسأوافيك بالتفاصيل هنا خلال دقائق.',
  },
  {
    id: 'payment_approved',
    title: { en: 'Payment approved', ar: 'تمت الموافقة على الدفع' },
    en: 'Good news, Dr. {name}: your payment has been approved and your plan is active. You can start using it right away.',
    ar: 'أخبار سارة د. {name}: تمت الموافقة على دفعتك وباقتك مفعّلة الآن. يمكنك استخدامها فورًا.',
  },
  {
    id: 'payment_details',
    title: { en: 'Asking for payment details', ar: 'طلب تفاصيل الدفع' },
    en: "To check your payment I need a little more information: the transfer reference, and the phone number or InstaPay address it was sent from. Please don't send patient names or photos.",
    ar: 'لأراجع دفعتك أحتاج إلى معلومات إضافية: رقم مرجع التحويل، ورقم الهاتف أو عنوان إنستاباي الذي أُرسل منه. من فضلك لا ترسل أسماء مرضى أو صورًا.',
  },
  {
    id: 'problem_details',
    title: { en: 'Asking what happened', ar: 'السؤال عما حدث' },
    en: "Could you tell me a little more about what happened: which screen you were on, what you tapped and what you saw? A screenshot of the screen is perfect, as long as it has no patient names or photos.",
    ar: 'هل يمكنك إخباري بالمزيد عما حدث: في أي شاشة كنت، وماذا ضغطت، وماذا ظهر لك؟ لقطة الشاشة مفيدة جدًا بشرط ألا تحتوي على أسماء مرضى أو صور.',
  },
  {
    id: 'reset_password',
    title: { en: 'How to reset the password', ar: 'طريقة استعادة كلمة المرور' },
    en: 'To reset your password: sign out, tap "Forgot password" on the sign-in screen and enter your email or phone. The link works for 30 minutes. If you do not see it, please check your spam folder.',
    ar: 'لاستعادة كلمة المرور: سجّل الخروج ثم اضغط «نسيت كلمة المرور» في شاشة الدخول وأدخل بريدك أو هاتفك. الرابط صالح 30 دقيقة. إن لم يصلك فتحقق من البريد المزعج.',
  },
  {
    id: 'still_looking',
    title: { en: 'Still looking into it', ar: 'ما زلنا نتابع' },
    en: "I'm still looking into this, Dr. {name}, and will come back to you as soon as I have an update. Thanks for waiting.",
    ar: 'ما زلت أتابع الأمر د. {name} وسأعود إليك فور توفر جديد. شكرًا لانتظارك.',
  },
  {
    id: 'resolved',
    title: { en: 'Glad it is sorted', ar: 'سعداء بحل المشكلة' },
    en: "Glad we could sort this out, Dr. {name}! I'll mark this conversation as resolved. Message us any time if you need anything else.",
    ar: 'سعداء بحل الأمر د. {name}! سأضع علامة الانتهاء على هذه المحادثة. راسلنا في أي وقت إن احتجت شيئًا آخر.',
  },
];

/** The canned text in a language with the dentist's first name filled in (no name: "Hi Dr. {name}" becomes "Hi"). */
export function fillCanned(reply: CannedReply, lang: SupportLang, fullName: string): string {
  const name = firstNameOf(fullName);
  const text = reply[lang];
  if (name) return text.replaceAll('{name}', name);
  return text
    .replaceAll(/ ?(Dr\.|د\.) \{name\}/g, '')
    .replaceAll('{name}', '')
    .replace(/\s+([,.!،])/g, '$1');
}

/** "ar" when most of the letters in the texts are Arabic, otherwise "en" (used to pick the canned-reply language). */
export function guessLang(texts: readonly string[]): SupportLang {
  let arabic = 0;
  let latin = 0;
  for (const text of texts) {
    for (const ch of text) {
      if (/[؀-ۿ]/.test(ch)) arabic++;
      else if (/[A-Za-z]/.test(ch)) latin++;
    }
  }
  return arabic > latin ? 'ar' : 'en';
}

/** "(3) Owner Console · CaseCapture": the count of conversations that need a look goes in front. */
export const titleWithBadge = (base: string, unread: number): string => (unread > 0 ? `(${unread > 99 ? '99+' : unread}) ${base}` : base);

/** A soft beep only when the count went UP compared with the last look, the sound is on and the person has already interacted with the page. */
export function shouldBeep(prev: number | null, next: number, opts: { soundOn: boolean; gestured: boolean }): boolean {
  return opts.soundOn && opts.gestured && prev !== null && next > prev;
}

/**
 * The inbox list after a background refresh: the fresh first page wins; conversations the person had already scrolled to
 * (beyond the first page) stay where they were, unless the fresh page now holds them.
 */
export function mergeRefresh<T extends { id: string }>(existing: readonly T[], fresh: readonly T[]): T[] {
  if (existing.length <= fresh.length) return [...fresh];
  const freshIds = new Set(fresh.map((x) => x.id));
  return [...fresh, ...existing.slice(fresh.length).filter((x) => !freshIds.has(x.id))];
}

/** Insert a canned reply into what is already typed: replaces an empty box, otherwise goes on a new paragraph. */
export function insertCanned(current: string, text: string): string {
  return current.trim() === '' ? text : `${current.replace(/\s+$/, '')}\n\n${text}`;
}
