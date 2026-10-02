import { creditsOf } from './wallet.js';
import { timeOfDay, type QuickOption, type QuickReplyId, type SupportHours, type SupportLang } from './support.js';

/**
 * The words of the support assistant, in English and Arabic. One module so the server (which stores the messages)
 * and the app (which shows the greeting before anything is sent) say exactly the same thing.
 * Tone: warm, short, practical. A light emoji is allowed inside the chat text, never in the interface around it.
 */

const pick = <T>(lang: SupportLang, en: T, ar: T): T => (lang === 'ar' ? ar : en);

// ---------------------------------------------------------------- small formatters

/** "about 15 minutes", "about 2 hours" (Arabic with the right plural form). */
export function durationWords(minutes: number, lang: SupportLang): string {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return pick(lang, `${m} ${m === 1 ? 'minute' : 'minutes'}`, m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتين' : m <= 10 ? `${m} دقائق` : `${m} دقيقة`);
  const h = Math.round(m / 60);
  if (h < 24) return pick(lang, `${h} ${h === 1 ? 'hour' : 'hours'}`, h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h <= 10 ? `${h} ساعات` : `${h} ساعة`);
  const d = Math.round(h / 24);
  return pick(lang, `${d} ${d === 1 ? 'day' : 'days'}`, d === 1 ? 'يوم' : d === 2 ? 'يومين' : d <= 10 ? `${d} أيام` : `${d} يومًا`);
}

/** Waiting time for a pending request; under an hour reads "less than an hour". */
export function waitingWords(minutes: number, lang: SupportLang): string {
  if (minutes < 60) return pick(lang, 'less than an hour', 'أقل من ساعة');
  return pick(lang, `about ${durationWords(minutes, lang)}`, `حوالي ${durationWords(minutes, lang)}`);
}

/** Money from piasters: "EGP 500" / "EGP 12.50"; Arabic "500 ج.م". */
export function moneyWords(piasters: number, lang: SupportLang): string {
  const pounds = piasters / 100;
  const n = Number.isInteger(pounds) ? String(pounds) : pounds.toFixed(2);
  return pick(lang, `EGP ${n}`, `${n} ج.م`);
}

/** Credits as words: "1 credit", "12 credits"; Arabic with the right plural ("رصيد واحد", "رصيدان", "3 أرصدة", "12 رصيدًا", "100 رصيد"). */
export function creditWords(n: number, lang: SupportLang): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const en = `${sign}${a} ${a === 1 ? 'credit' : 'credits'}`;
  const ar = a === 0 ? 'لا رصيد' : a === 1 ? `${sign}رصيد واحد` : a === 2 ? `${sign}رصيدان` : a <= 10 ? `${sign}${a} أرصدة` : a <= 99 ? `${sign}${a} رصيدًا` : `${sign}${a} رصيد`;
  return pick(lang, en, ar);
}

/** "12 credits (about EGP 60)" when the price per case is known, else just the money. */
function creditsWithMoney(piasters: number, price: number | null | undefined, lang: SupportLang): string {
  if (!price || price <= 0) return moneyWords(piasters, lang);
  return pick(lang, `${creditWords(creditsOf(piasters, price), lang)} (about ${moneyWords(piasters, lang)})`, `${creditWords(creditsOf(piasters, price), lang)} (حوالي ${moneyWords(piasters, lang)})`);
}

export function shortDate(ms: number, lang: SupportLang, tz = 'Africa/Cairo'): string {
  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', timeZone: tz }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

const doctor = (lang: SupportLang, first: string): string => (first ? pick(lang, `Dr. ${first}`, `د. ${first}`) : '');

/** The "when will someone answer" sentence. */
export function expectedReplyLine(hours: SupportHours, lang: SupportLang): string {
  if (hours.expectedReply) {
    const d = durationWords(hours.expectedReply.minutes, lang);
    return pick(lang, `We usually reply within about ${d}.`, `عادةً نرد خلال حوالي ${d}.`);
  }
  return pick(lang, "We're away right now, but we'll answer first thing in the morning.", 'نحن خارج ساعات العمل الآن، وسنرد عليك أول شيء في الصباح.');
}

// ---------------------------------------------------------------- quick questions

const QUICK_LABELS: Record<QuickReplyId, { en: string; ar: string }> = {
  payment_status: { en: 'Where is my payment?', ar: 'أين وصلت عملية الدفع؟' },
  topup_status: { en: 'Did my recharge arrive?', ar: 'هل وصل شحن رصيدي؟' },
  cases_left: { en: 'How many cases do I have left?', ar: 'كم حالة متبقية لدي؟' },
  export_problem: { en: "My export isn't working", ar: 'التصدير لا يعمل معي' },
  password: { en: 'I forgot my password', ar: 'نسيت كلمة المرور' },
  talk_to_human: { en: 'Talk to a person', ar: 'التحدث مع شخص' },
};

export function quickLabel(id: QuickReplyId, lang: SupportLang): string {
  return QUICK_LABELS[id][lang];
}

export function quickOptions(lang: SupportLang, ids: readonly QuickReplyId[] = ['payment_status', 'topup_status', 'cases_left', 'export_problem', 'password', 'talk_to_human']): QuickOption[] {
  return ids.map((id) => ({ id, label: QUICK_LABELS[id][lang] }));
}

// ---------------------------------------------------------------- greeting and follow-up

export function greetingText(lang: SupportLang, input: { name: string; hour: number; hours: SupportHours }): string {
  const part = timeOfDay(input.hour);
  const hello = pick(
    lang,
    { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Hello' }[part],
    { morning: 'صباح الخير', afternoon: 'أهلًا بك', evening: 'مساء الخير', night: 'أهلًا بك' }[part],
  );
  const who = doctor(lang, input.name);
  const head = pick(lang, `${hello}${who ? `, ${who}` : ''} 👋`, `${hello}${who ? ` يا ${who}` : ''} 👋`);
  return pick(
    lang,
    `${head} I'm the CaseCapture assistant. ${expectedReplyLine(input.hours, lang)} While you wait, tap a question below and I'll check your account right away.`,
    `${head} أنا مساعد CaseCapture. ${expectedReplyLine(input.hours, lang)} وفي الأثناء اختر سؤالًا من الأسفل وسأراجع حسابك فورًا.`,
  );
}

export function followupText(lang: SupportLang, input: { name: string; hours: SupportHours }): string {
  const who = doctor(lang, input.name);
  const tail = input.hours.expectedReply
    ? pick(lang, `We usually reply within about ${durationWords(input.hours.expectedReply.minutes, lang)}, so there's no need to send it again.`, `عادةً نرد خلال حوالي ${durationWords(input.hours.expectedReply.minutes, lang)}، فلا داعي لإعادة الإرسال.`)
    : pick(lang, "We'll answer first thing in the morning, so there's no need to send it again.", 'سنرد عليك أول شيء في الصباح، فلا داعي لإعادة الإرسال.');
  return pick(
    lang,
    `Thanks for your patience${who ? `, ${who}` : ''}. Your message is with our team and we're on it. ${tail}`,
    `شكرًا لصبرك${who ? ` يا ${who}` : ''}. رسالتك وصلت إلى فريقنا ونحن نعمل عليها. ${tail}`,
  );
}

// ---------------------------------------------------------------- answers from the dentist's own account

export interface PaymentLine {
  kind: 'plan' | 'pack' | 'topup';
  /** What was bought ("Pro", "+5 cases"); empty for a top-up. */
  name: { en: string; ar: string };
  billing: 'monthly' | 'yearly' | null;
  reference: string;
  status: 'pending' | 'approved' | 'rejected';
  amount: number;
  /** Minutes since the request was sent (pending) - or 0. */
  waitingMinutes: number;
  /** Top-up only: what landed in the wallet (amount + bonus) when approved. */
  credited: number | null;
  decidedAt: number | null;
  /** The reason the team wrote when it was not approved. */
  note: string | null;
}

function paymentLine(p: PaymentLine, lang: SupportLang, tz: string, price: number | null | undefined): string {
  const what =
    p.kind === 'topup'
      ? pick(lang, `Credit recharge of ${moneyWords(p.amount, lang)}`, `شحن رصيد بمبلغ ${moneyWords(p.amount, lang)}`)
      : `${pick(lang, p.name.en, p.name.ar)}${p.billing ? ` (${pick(lang, p.billing === 'monthly' ? 'monthly' : 'yearly', p.billing === 'monthly' ? 'شهري' : 'سنوي')})` : ''}`;
  const ref = pick(lang, `ref ${p.reference}`, `المرجع ${p.reference}`);
  const date = p.decidedAt ? shortDate(p.decidedAt, lang, tz) : '';
  let state: string;
  if (p.status === 'pending') state = pick(lang, `waiting for review for ${waitingWords(p.waitingMinutes, lang)}`, `قيد المراجعة منذ ${waitingWords(p.waitingMinutes, lang)}`);
  else if (p.status === 'approved') {
    const credited = p.kind === 'topup' && p.credited ? pick(lang, `, ${creditsWithMoney(p.credited, price, lang)} added to your credits`, `، وأُضيف ${creditsWithMoney(p.credited, price, lang)} إلى رصيدك`) : '';
    state = pick(lang, `approved${date ? ` on ${date}` : ''}${credited}`, `تمت الموافقة${date ? ` في ${date}` : ''}${credited}`);
  } else state = pick(lang, `not approved${date ? ` on ${date}` : ''}${p.note ? `. Reason: ${p.note}` : ''}`, `لم تتم الموافقة${date ? ` في ${date}` : ''}${p.note ? `. السبب: ${p.note}` : ''}`);
  return `• ${what} (${ref}): ${state}`;
}

/** payment_status (kind 'payment': plans and packs) and topup_status (kind 'topup'). */
export function paymentStatusText(lang: SupportLang, input: { name: string; scope: 'payment' | 'topup'; lines: PaymentLine[]; balance: number | null; tz: string; /** Piasters per case (the value of one credit); without it amounts are shown as money only. */ pricePerCase?: number | null }): string {
  const who = doctor(lang, input.name);
  if (input.lines.length === 0) {
    if (input.scope === 'topup') {
      return pick(
        lang,
        `I can't see any credit recharge on your account yet${who ? `, ${who}` : ''}. To add credits, open Subscription and choose "Recharge credits" (1 credit = 1 case), pay, then upload the receipt. Already paid? Tap "Talk to a person" and send us the transfer reference.`,
        `لا أرى أي شحن لرصيدك حتى الآن${who ? ` يا ${who}` : ''}. لإضافة رصيد افتح صفحة الاشتراك واختر «اشحن رصيدك» (رصيد واحد = حالة واحدة) ثم ادفع وارفع الإيصال. دفعت بالفعل؟ اضغط «التحدث مع شخص» وأرسل لنا رقم التحويل.`,
      );
    }
    return pick(
      lang,
      `I can't see any plan or pack payment on your account yet${who ? `, ${who}` : ''}. After you pay, upload the receipt from the Subscription page and it will show up here. Already paid? Tap "Talk to a person" and send us the transfer reference.`,
      `لا أرى أي دفعة لباقة أو حزمة على حسابك حتى الآن${who ? ` يا ${who}` : ''}. بعد الدفع ارفع الإيصال من صفحة الاشتراك وسيظهر هنا. دفعت بالفعل؟ اضغط «التحدث مع شخص» وأرسل لنا رقم التحويل.`,
    );
  }
  const header = pick(lang, `Here's what I see on your account${who ? `, ${who}` : ''}:`, `هذا ما أراه في حسابك${who ? ` يا ${who}` : ''}:`);
  const body = input.lines.map((l) => paymentLine(l, lang, input.tz, input.pricePerCase)).join('\n');
  const anyPending = input.lines.some((l) => l.status === 'pending');
  const footer = anyPending
    ? pick(
        lang,
        "Requests are checked in the order they arrive, and you'll get a notification the moment one is decided. If it has been more than a day, tap \"Talk to a person\" and we'll look at it right away.",
        'تُراجع الطلبات بحسب ترتيب وصولها، وسيصلك إشعار فور البتّ في طلبك. إذا مرّ أكثر من يوم فاضغط «التحدث مع شخص» وسننظر فيه فورًا.',
      )
    : pick(lang, 'Anything look wrong? Tap "Talk to a person" and we\'ll sort it out.', 'هل يبدو شيء غير صحيح؟ اضغط «التحدث مع شخص» وسنحل الأمر.');
  const bal = input.scope === 'topup' && input.balance !== null ? '\n' + pick(lang, `Your credits now: ${creditsWithMoney(input.balance, input.pricePerCase, lang)}.`, `رصيدك الآن: ${creditsWithMoney(input.balance, input.pricePerCase, lang)}.`) : '';
  return `${header}\n${body}${bal}\n${footer}`;
}

export interface CasesInfo {
  isTrial: boolean;
  trial: { remaining: number; limit: number };
  /** `period: 'year'` = a yearly pool: `limit` is the whole year's cases and there is no monthly reset (missing = 'month'). */
  plan: { name: { en: string; ar: string }; limit: number | null; used: number; periodEnd: number; endsAt: number; period?: 'month' | 'year' } | null;
  bonusRemaining: number;
  wallet: { enabled: boolean; balance: number; casesLeft: number; pricePerCase: number };
  tz: string;
}

export function casesLeftText(lang: SupportLang, input: { name: string; info: CasesInfo }): string {
  const { info } = input;
  const who = doctor(lang, input.name);
  const lines: string[] = [];
  let anyLeft = false;
  if (info.isTrial) {
    const { remaining, limit } = info.trial;
    anyLeft ||= remaining > 0;
    lines.push(pick(lang, `You're on the free trial: ${remaining} of ${limit} free cases left.`, `أنت في التجربة المجانية: متبقي ${remaining} من ${limit} حالات مجانية.`));
  } else if (info.plan) {
    const p = info.plan;
    const end = shortDate(p.endsAt, lang, info.tz);
    if (p.limit === null) {
      anyLeft = true;
      lines.push(pick(lang, `Your ${p.name.en} plan has unlimited cases this month. It runs until ${end}.`, `باقتك ${p.name.ar} بلا حد للحالات هذا الشهر، وتنتهي في ${end}.`));
    } else if (p.period === 'year') {
      // A yearly pool: one allowance for the whole year, used at any speed, with no monthly reset.
      const left = Math.max(0, p.limit - p.used);
      anyLeft ||= left > 0;
      lines.push(
        pick(
          lang,
          `Your ${p.name.en} plan: ${left} of ${p.limit} cases left for the year. Use them any time until ${end}; unused cases end with the year.`,
          `باقتك ${p.name.ar}: متبقي ${left} من ${p.limit} حالة لهذه السنة. استخدمها في أي وقت حتى ${end}، والحالات غير المستخدمة تنتهي مع نهاية السنة.`,
        ),
      );
    } else {
      const left = Math.max(0, p.limit - p.used);
      anyLeft ||= left > 0;
      const reset = shortDate(p.periodEnd, lang, info.tz);
      lines.push(
        pick(
          lang,
          `Your ${p.name.en} plan: ${left} of ${p.limit} cases left this month. The count resets on ${reset}, and the plan runs until ${end}.`,
          `باقتك ${p.name.ar}: متبقي ${left} من ${p.limit} حالة هذا الشهر. يعاد العدّ في ${reset} وتنتهي الباقة في ${end}.`,
        ),
      );
    }
  }
  if (info.bonusRemaining > 0) {
    anyLeft = true;
    lines.push(pick(lang, `You also have ${info.bonusRemaining} extra ${info.bonusRemaining === 1 ? 'case' : 'cases'} that never expire.`, `ولديك أيضًا ${info.bonusRemaining} حالة إضافية لا تنتهي صلاحيتها.`));
  }
  if (info.wallet.enabled && info.wallet.balance > 0) {
    anyLeft = true;
    lines.push(
      pick(
        lang,
        `Credits: ${creditsWithMoney(info.wallet.balance, info.wallet.pricePerCase, lang)}. 1 credit = 1 case, so that covers about ${info.wallet.casesLeft} ${info.wallet.casesLeft === 1 ? 'case' : 'cases'}.`,
        `رصيدك: ${creditsWithMoney(info.wallet.balance, info.wallet.pricePerCase, lang)}. رصيد واحد = حالة واحدة، فيكفي لحوالي ${info.wallet.casesLeft} حالة.`,
      ),
    );
  }
  if (!anyLeft) {
    lines.push(
      pick(
        lang,
        info.wallet.enabled ? "You're out of cases for now. Open Subscription to pick a plan or recharge your credits." : "You're out of cases for now. Open Subscription to pick a plan.",
        info.wallet.enabled ? 'لقد استهلكت كل حالاتك حاليًا. افتح صفحة الاشتراك لاختيار باقة أو شحن رصيدك.' : 'لقد استهلكت كل حالاتك حاليًا. افتح صفحة الاشتراك لاختيار باقة.',
      ),
    );
  }
  const head = pick(lang, `Here's your balance${who ? `, ${who}` : ''}:`, `هذا رصيدك${who ? ` يا ${who}` : ''}:`);
  return `${head}\n${lines.join('\n')}`;
}

export function exportTipsText(lang: SupportLang, input: { name: string; outOfCases: boolean; formats: string[] }): string {
  const who = doctor(lang, input.name);
  const lines: string[] = [pick(lang, `Sorry that's giving you trouble${who ? `, ${who}` : ''}. Let's try a few quick things:`, `نعتذر عن هذه المشكلة${who ? ` يا ${who}` : ''}. لنجرّب بعض الحلول السريعة:`)];
  if (input.outOfCases) {
    lines.push(pick(lang, "First, a clue from your account: you've used all your cases, which blocks new exports. Open Subscription to pick a plan or recharge your credits.", 'أولًا، هناك مؤشر في حسابك: لقد استهلكت كل حالاتك وهذا يمنع التصدير الجديد. افتح صفحة الاشتراك لاختيار باقة أو إضافة رصيد.'));
  }
  lines.push(
    pick(lang, '1. Connect to the internet once and try again: the export tools download the first time you use them.', '1. اتصل بالإنترنت مرة واحدة ثم أعد المحاولة: تُنزَّل أدوات التصدير عند أول استخدام.'),
    pick(lang, "2. Close other heavy tabs or apps, reload the page, then export again. Your case is saved on this device, so nothing is lost.", '2. أغلق التبويبات أو التطبيقات الثقيلة الأخرى وأعد تحميل الصفحة ثم صدّر مرة أخرى. حالتك محفوظة على هذا الجهاز ولن يضيع شيء.'),
    pick(lang, '3. Try another format (PDF, PowerPoint or web page) to see if only one is affected.', '3. جرّب صيغة أخرى (PDF أو PowerPoint أو صفحة ويب) لنعرف إن كانت مشكلة في صيغة واحدة فقط.'),
  );
  if (input.formats.length > 0 && input.formats.length < 3) {
    const list = input.formats.map((f) => f.toUpperCase()).join(', ');
    lines.push(pick(lang, `Note: your plan includes ${list}. Other formats are locked.`, `ملاحظة: باقتك تشمل ${list} فقط، والصيغ الأخرى مقفلة.`));
  }
  lines.push(pick(lang, 'Still stuck? Tap "Talk to a person" and tell us the format and what you saw. No patient names or photos, please.', 'ما زالت المشكلة قائمة؟ اضغط «التحدث مع شخص» وأخبرنا بالصيغة وما ظهر لك، من دون أسماء مرضى أو صور.'));
  return lines.join('\n');
}

/** "mona@gmail.com" -> "m***@gmail.com". */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return email;
  return `${email[0]}***${email.slice(at)}`;
}

export function passwordHelpText(lang: SupportLang, input: { name: string; email: string }): string {
  const who = doctor(lang, input.name);
  const masked = maskEmail(input.email);
  return pick(
    lang,
    `No worries${who ? `, ${who}` : ''}, it happens to everyone. The quickest way:\n1. Sign out from the menu.\n2. On the sign-in screen tap "Forgot password".\n3. Enter your email or phone. We'll send a reset link to ${masked}; it works for 30 minutes.\nNothing in your inbox? Check spam, or tap "Talk to a person".`,
    `لا تقلق${who ? ` يا ${who}` : ''}، يحدث للجميع. أسرع طريقة:\n1. سجّل الخروج من القائمة.\n2. في شاشة الدخول اضغط «نسيت كلمة المرور».\n3. أدخل بريدك أو هاتفك وسنرسل رابط الاستعادة إلى ${masked} وهو صالح 30 دقيقة.\nلم يصلك شيء؟ تحقق من البريد المزعج أو اضغط «التحدث مع شخص».`,
  );
}

export function humanText(lang: SupportLang, input: { name: string; hours: SupportHours }): string {
  const who = doctor(lang, input.name);
  return pick(
    lang,
    `Done${who ? `, ${who}` : ''}. I've asked a real person to take over this chat. ${expectedReplyLine(input.hours, lang)} Feel free to add details here meanwhile (no patient names or photos, please).`,
    `تم${who ? ` يا ${who}` : ''}. طلبتُ من أحد أفراد الفريق متابعة هذه المحادثة. ${expectedReplyLine(input.hours, lang)} يمكنك إضافة التفاصيل هنا في هذه الأثناء (من دون أسماء مرضى أو صور).`,
  );
}
