import { isRealTime, localDay } from '@casecapture/shared';
import type { MailMessage } from './mailer.js';

/** Escape user-supplied text before it goes into an HTML email. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function formatEgp(piasters: number): string {
  return `${(piasters / 100).toFixed(2)} EGP`;
}

/** A day in the e-mail (`YYYY-MM-DD`) as the DENTIST'S calendar shows it (their own time zone, summer time included), not the UTC date of the stored instant. */
function formatDate(iso: string | null, timeZone?: string): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return isRealTime(ms) ? localDay(ms, timeZone) : '-';
}

type Body = Pick<MailMessage, 'subject' | 'text' | 'html'>;

export function shell(rows: { en: string[]; ar: string[] }): { text: string; html: string } {
  const text = `${rows.en.join('\n')}\n\n${rows.ar.join('\n')}`;
  const paragraphs = (lines: string[], dir: 'ltr' | 'rtl') =>
    lines.map((l) => `<p style="direction:${dir};text-align:${dir === 'rtl' ? 'right' : 'left'};margin:0 0 8px;">${escapeHtml(l)}</p>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;">${paragraphs(rows.en, 'ltr')}<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;" />${paragraphs(rows.ar, 'rtl')}</div>`;
  return { text, html };
}

export interface RequestEmailInfo {
  referenceCode: string;
  amount: number;
  kind: 'plan' | 'pack' | 'topup';
  /** Plan or pack name ("Wallet top-up" for a top-up). */
  nameEn: string;
  nameAr: string;
  billing: 'monthly' | 'yearly' | null;
  /** The dentist's time zone: the dates in the e-mail are the days it shows (Africa/Cairo when unknown). */
  timeZone?: string;
}

const BILLING_AR = { monthly: 'شهري', yearly: 'سنوي' } as const;

/** To the owner: a dentist sent a payment for review. English only (the owner reads the dashboard in English). */
export function adminNewRequestEmail(info: RequestEmailInfo & { userName: string; userPhone: string; method: string; appUrl: string }): Body {
  const what = info.kind === 'plan' ? `${info.nameEn} (${info.billing})` : info.kind === 'topup' ? info.nameEn : `${info.nameEn} (extra cases)`;
  const lines = [
    `New payment request ${info.referenceCode}`,
    `From: ${info.userName} (${info.userPhone})`,
    `For: ${what}`,
    `Amount: ${formatEgp(info.amount)} via ${info.method}`,
    `Review it: ${info.appUrl}/admin/requests`,
  ];
  return {
    subject: `New payment request ${info.referenceCode} - ${formatEgp(info.amount)}`,
    text: lines.join('\n'),
    html: `<div style="font-family:Arial,sans-serif;">${lines.map((l) => `<p style="margin:0 0 8px;">${escapeHtml(l)}</p>`).join('')}</div>`,
  };
}

/** "15 cases" in English (singular for 1). */
const enCases = (n: number) => `${n} ${n === 1 ? 'case' : 'cases'}`;

/** "15 cases" in Arabic with the right number form: 1 / 2 / 3-10 / 11 and more. */
function arCases(n: number): string {
  if (n === 1) return 'حالة واحدة';
  if (n === 2) return 'حالتان';
  return n >= 3 && n <= 10 ? `${n} حالات` : `${n} حالة`;
}

export function userApprovedEmail(
  info: RequestEmailInfo & {
    startsAt: string | null;
    endsAt: string | null;
    extraDays: number;
    scheduled: boolean;
    /** Early renewal: the cases of the previous plan were used up, so the new plan started right away. */
    renewedEarly?: boolean;
    /** Cases per month of the plan that was paid for; null = unlimited. */
    monthlyCases?: number | null;
    /** A yearly pool: the cases for the whole year, to use any time until the plan ends; null / missing = no pool. */
    poolCases?: number | null;
    /** Early renewal only: the subscription that ended was a yearly pool (it was the pool that ran out, not a month). */
    replacedPool?: boolean;
    /** A queued renewal: it starts on the date, or sooner if the cases of the current plan run out first. */
    startsWhenUsedUp?: boolean;
    cases: number | null;
    /** Top-ups: what was paid, the bonus and the balance right after (piasters). */
    topup?: { amount: number; bonus: number; balance: number } | null;
  },
): Body {
  const en: string[] = ['Your payment was approved. Thank you!', `Reference: ${info.referenceCode}`];
  const ar: string[] = ['تمت الموافقة على دفعتك. شكراً لك!', `الرقم المرجعي: ${info.referenceCode}`];
  if (info.kind === 'plan' && info.billing) {
    en.push(`Plan: ${info.nameEn} (${info.billing})`);
    ar.push(`الباقة: ${info.nameAr} (${BILLING_AR[info.billing]})`);
    const pool = info.poolCases ?? null;
    if (info.scheduled) {
      if (info.startsWhenUsedUp) {
        en.push(`It starts on ${formatDate(info.startsAt, info.timeZone)} when your current plan ends, or as soon as the cases of your current plan are used up if that comes first. It runs for the full period from the day it starts.`);
        ar.push(`تبدأ في ${formatDate(info.startsAt, info.timeZone)} عند انتهاء باقتك الحالية، أو فور استخدام كل حالات باقتك الحالية إن حدث ذلك أولاً. وتستمر طوال مدتها الكاملة من يوم بدايتها.`);
      } else {
        en.push(`It starts on ${formatDate(info.startsAt, info.timeZone)} when your current plan ends, and runs until ${formatDate(info.endsAt, info.timeZone)}.`);
        ar.push(`تبدأ في ${formatDate(info.startsAt, info.timeZone)} عند انتهاء باقتك الحالية، وتستمر حتى ${formatDate(info.endsAt, info.timeZone)}.`);
      }
      if (pool !== null) {
        en.push(`It gives ${enCases(pool)} for the whole year, to use any time. Unused cases end with the year.`);
        ar.push(`تمنحك ${arCases(pool)} للسنة كلها، تستخدمها في أي وقت. والحالات غير المستخدمة تنتهي مع نهاية السنة.`);
      }
    } else if (info.renewedEarly) {
      const cases = info.monthlyCases;
      if (pool !== null) {
        en.push(`It is active now with ${enCases(pool)} for the whole year, to use any time until ${formatDate(info.endsAt, info.timeZone)}. Unused cases end with the year.`);
        ar.push(`الباقة فعّالة الآن بـ ${arCases(pool)} للسنة كلها، تستخدمها في أي وقت حتى ${formatDate(info.endsAt, info.timeZone)}. والحالات غير المستخدمة تنتهي مع نهاية السنة.`);
        en.push(info.replacedPool ? 'Your previous cases were all used, so your new year starts now.' : 'Your previous month ended today because all its cases were used, so your new year starts now.');
        ar.push(info.replacedPool ? 'استخدمت كل حالاتك السابقة، لذلك تبدأ سنتك الجديدة الآن.' : 'انتهى شهرك السابق اليوم لأنك استخدمت كل حالاته، لذلك تبدأ سنتك الجديدة الآن.');
      } else {
        en.push(
          `It is active now${cases == null ? ' with unlimited cases' : ` with ${enCases(cases)} ${info.billing === 'yearly' ? 'every month' : 'for this month'}`} and runs until ${formatDate(info.endsAt, info.timeZone)}.`,
          info.replacedPool ? 'Your previous cases were all used, so your new month starts now.' : 'Your previous month ended today because all its cases were used, so your new month starts now.',
        );
        ar.push(
          `الباقة فعّالة الآن${cases == null ? ' بحالات غير محدودة' : ` بـ ${arCases(cases)} ${info.billing === 'yearly' ? 'كل شهر' : 'لهذا الشهر'}`} وتستمر حتى ${formatDate(info.endsAt, info.timeZone)}.`,
          info.replacedPool ? 'استخدمت كل حالاتك السابقة، لذلك يبدأ شهرك الجديد الآن.' : 'انتهى شهرك السابق اليوم لأنك استخدمت كل حالاته، لذلك يبدأ شهرك الجديد الآن.',
        );
      }
    } else if (pool !== null) {
      en.push(`It is active now with ${enCases(pool)} for the whole year, to use any time until ${formatDate(info.endsAt, info.timeZone)}. Unused cases end with the year.`);
      ar.push(`الباقة فعّالة الآن بـ ${arCases(pool)} للسنة كلها، تستخدمها في أي وقت حتى ${formatDate(info.endsAt, info.timeZone)}. والحالات غير المستخدمة تنتهي مع نهاية السنة.`);
    } else {
      en.push(`It is active now and runs until ${formatDate(info.endsAt, info.timeZone)}.`);
      ar.push(`الباقة فعّالة الآن وتستمر حتى ${formatDate(info.endsAt, info.timeZone)}.`);
    }
    if (info.extraDays > 0) {
      en.push(`Includes ${info.extraDays} extra days from your previous plan.`);
      ar.push(`تشمل ${info.extraDays} يوماً إضافياً من باقتك السابقة.`);
    }
  } else if (info.kind === 'topup' && info.topup) {
    const { amount, bonus, balance } = info.topup;
    en.push(`${formatEgp(amount)} was added to your wallet${bonus > 0 ? ` plus a bonus of ${formatEgp(bonus)}` : ''}.`, `Your balance is now ${formatEgp(balance)}. It never expires.`);
    ar.push(`تمت إضافة ${formatEgp(amount)} إلى محفظتك${bonus > 0 ? ` مع مكافأة ${formatEgp(bonus)}` : ''}.`, `رصيدك الآن ${formatEgp(balance)}. ولا تنتهي صلاحيته.`);
  } else {
    en.push(`${info.cases ?? ''} extra cases were added to your account. They never expire.`);
    ar.push(`تمت إضافة ${info.cases ?? ''} حالات إلى حسابك. ولا تنتهي صلاحيتها.`);
  }
  return { subject: 'Payment approved / تمت الموافقة على الدفع', ...shell({ en, ar }) };
}

export function userRejectedEmail(info: RequestEmailInfo & { note: string }): Body {
  const en = ['Your payment could not be approved.', `Reference: ${info.referenceCode}`, `Reason: ${info.note}`, 'You can send a new request with a clearer receipt.'];
  const ar = ['تعذّر قبول دفعتك.', `الرقم المرجعي: ${info.referenceCode}`, `السبب: ${info.note}`, 'يمكنك إرسال طلب جديد مع إيصال أوضح.'];
  return { subject: 'Payment not approved / لم تتم الموافقة على الدفع', ...shell({ en, ar }) };
}
