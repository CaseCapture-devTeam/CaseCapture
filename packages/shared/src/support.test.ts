import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUPPORT_CHAT,
  QUICK_REPLY_IDS,
  casesLeftText,
  creditWords,
  clockIn,
  durationWords,
  exportTipsText,
  firstNameOf,
  followupText,
  greetingText,
  humanText,
  isWithinHours,
  maskEmail,
  moneyWords,
  passwordHelpText,
  paymentStatusText,
  quickOptions,
  supportChatSchema,
  supportHours,
  supportSendSchema,
  supportSettingsSchema,
  timeOfDay,
  waitingWords,
  whatsappUrl,
  type CasesInfo,
  type PaymentLine,
} from './index.js';

// 2026-09-30 is a Wednesday. Cairo is UTC+3 in summer (DST), UTC+2 in winter.
const WED_NOON_CAIRO = Date.UTC(2026, 8, 30, 9, 0); // 12:00 Cairo (+03:00)
const FRI_NOON_CAIRO = Date.UTC(2026, 9, 2, 9, 0);
const WED_9PM_CAIRO = Date.UTC(2026, 8, 30, 18, 0);

describe('clock and hours', () => {
  it('reads the wall clock in Cairo, including summer time', () => {
    expect(clockIn(WED_NOON_CAIRO)).toMatchObject({ day: 3, hour: 12, minute: 0, minutes: 720 });
    // winter: UTC+2
    expect(clockIn(Date.UTC(2026, 0, 14, 10, 30))).toMatchObject({ day: 3, hour: 12, minute: 30 });
  });
  it('midnight is hour 0, not 24', () => {
    expect(clockIn(Date.UTC(2026, 8, 30, 21, 5)).hour).toBe(0);
  });
  it('an unknown time zone falls back to UTC instead of throwing', () => {
    expect(clockIn(WED_NOON_CAIRO, 'Nowhere/Land').hour).toBe(9);
  });
  it('working hours: days and from/to (to is exclusive)', () => {
    expect(isWithinHours(DEFAULT_SUPPORT_CHAT, WED_NOON_CAIRO)).toBe(true);
    expect(isWithinHours(DEFAULT_SUPPORT_CHAT, FRI_NOON_CAIRO)).toBe(false); // Friday is not a working day
    expect(isWithinHours(DEFAULT_SUPPORT_CHAT, WED_9PM_CAIRO)).toBe(false);
    expect(isWithinHours(DEFAULT_SUPPORT_CHAT, Date.UTC(2026, 8, 30, 7, 0))).toBe(true); // 10:00 sharp
    expect(isWithinHours(DEFAULT_SUPPORT_CHAT, Date.UTC(2026, 8, 30, 17, 0))).toBe(false); // 20:00 sharp
  });
  it('expected reply only during hours', () => {
    expect(supportHours(DEFAULT_SUPPORT_CHAT, WED_NOON_CAIRO)).toEqual({ openNow: true, expectedReply: { minutes: 15 } });
    expect(supportHours(DEFAULT_SUPPORT_CHAT, FRI_NOON_CAIRO)).toEqual({ openNow: false, expectedReply: null });
  });
  it('time of day buckets', () => {
    expect([4, 5, 11, 12, 16, 17, 21, 22, 0].map(timeOfDay)).toEqual(['night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'night', 'night']);
  });
});

describe('small helpers', () => {
  it('first name drops the title', () => {
    expect(firstNameOf('Mona Hassan')).toBe('Mona');
    expect(firstNameOf('Dr. Mona Hassan')).toBe('Mona');
    expect(firstNameOf('د. منى حسن')).toBe('منى');
    expect(firstNameOf('  ')).toBe('');
  });
  it('whatsapp link uses digits only', () => {
    expect(whatsappUrl('+201012345678')).toBe('https://wa.me/201012345678');
  });
  it('durations and money read naturally in both languages', () => {
    expect(durationWords(15, 'en')).toBe('15 minutes');
    expect(durationWords(60, 'en')).toBe('1 hour');
    expect(durationWords(120, 'ar')).toBe('ساعتين');
    expect(waitingWords(20, 'en')).toBe('less than an hour');
    expect(waitingWords(180, 'en')).toBe('about 3 hours');
    expect(moneyWords(50_000, 'en')).toBe('EGP 500');
    expect(moneyWords(1250, 'en')).toBe('EGP 12.50');
    expect(moneyWords(50_000, 'ar')).toBe('500 ج.م');
    expect(maskEmail('mona@gmail.com')).toBe('m***@gmail.com');
  });
});

describe('settings and requests', () => {
  it('chat settings validate days, times and time zone', () => {
    expect(supportChatSchema.safeParse(DEFAULT_SUPPORT_CHAT).success).toBe(true);
    const bad = (patch: object) => supportChatSchema.safeParse({ ...DEFAULT_SUPPORT_CHAT, ...patch }).success;
    expect(bad({ hours: { days: [7], from: '10:00', to: '20:00' } })).toBe(false);
    expect(bad({ hours: { days: [1, 1], from: '10:00', to: '20:00' } })).toBe(false);
    expect(bad({ hours: { days: [1], from: '20:00', to: '10:00' } })).toBe(false);
    expect(bad({ hours: { days: [1], from: '9am', to: '10:00' } })).toBe(false);
    expect(bad({ tz: 'Mars/Base' })).toBe(false);
    expect(bad({ replyMinutes: 0 })).toBe(false);
    expect(bad({ hours: { days: [], from: '10:00', to: '20:00' } })).toBe(true); // closed all week is allowed
  });
  it('old support settings without a chat block get the defaults', () => {
    expect(supportSettingsSchema.parse({ whatsapp: '', email: '', helpEn: '', helpAr: '' }).chat).toEqual(DEFAULT_SUPPORT_CHAT);
  });
  it('a message must have text of at most 2000 characters and a client id', () => {
    expect(supportSendSchema.safeParse({ body: ' hello ', clientId: 'abcdefgh1' }).data?.body).toBe('hello');
    expect(supportSendSchema.safeParse({ body: '   ', clientId: 'abcdefgh1' }).success).toBe(false);
    expect(supportSendSchema.safeParse({ body: 'x'.repeat(2001), clientId: 'abcdefgh1' }).success).toBe(false);
    expect(supportSendSchema.safeParse({ body: 'hi', clientId: 'x' }).success).toBe(false);
  });
});

describe('assistant copy', () => {
  const open = { openNow: true, expectedReply: { minutes: 15 } };
  const closed = { openNow: false, expectedReply: null };
  it('greeting uses the name, the time of day and the expected reply', () => {
    expect(greetingText('en', { name: 'Mona', hour: 19, hours: open })).toMatch(/^Good evening, Dr\. Mona/);
    expect(greetingText('en', { name: 'Mona', hour: 9, hours: open })).toContain('within about 15 minutes');
    expect(greetingText('en', { name: 'Mona', hour: 9, hours: closed })).toContain('first thing in the morning');
    expect(greetingText('ar', { name: 'منى', hour: 9, hours: open })).toMatch(/^صباح الخير يا د\. منى/);
    expect(greetingText('en', { name: '', hour: 9, hours: open })).toMatch(/^Good morning 👋/);
  });
  it('every quick question has a label in both languages', () => {
    for (const lang of ['en', 'ar'] as const) {
      const opts = quickOptions(lang);
      expect(opts.map((o) => o.id)).toEqual([...QUICK_REPLY_IDS]);
      expect(opts.every((o) => o.label.length > 3)).toBe(true);
    }
  });
  it('follow-up and human hand-off mention the wait (or the morning)', () => {
    expect(followupText('en', { name: 'Mona', hours: open })).toContain("we're on it");
    expect(followupText('en', { name: 'Mona', hours: closed })).toContain('first thing in the morning');
    expect(humanText('ar', { name: 'منى', hours: open })).toContain('دقيقة');
  });
  it('payment status lists each request and explains pending ones', () => {
    const line: PaymentLine = { kind: 'plan', name: { en: 'Pro', ar: 'برو' }, billing: 'monthly', reference: 'CC-ABC123', status: 'pending', amount: 90_000, waitingMinutes: 200, credited: null, decidedAt: null, note: null };
    const rejected: PaymentLine = { ...line, reference: 'CC-ZZZ999', status: 'rejected', decidedAt: WED_NOON_CAIRO, note: 'Blurry receipt' };
    const en = paymentStatusText('en', { name: 'Mona', scope: 'payment', lines: [line, rejected], balance: null, tz: 'Africa/Cairo' });
    expect(en).toContain('Pro (monthly) (ref CC-ABC123): waiting for review for about 3 hours');
    expect(en).toContain('Reason: Blurry receipt');
    expect(en).toContain('Talk to a person');
    const ar = paymentStatusText('ar', { name: 'منى', scope: 'payment', lines: [line], balance: null, tz: 'Africa/Cairo' });
    expect(ar).toContain('CC-ABC123');
    expect(ar).toContain('قيد المراجعة');
    expect(paymentStatusText('en', { name: 'Mona', scope: 'topup', lines: [], balance: 0, tz: 'Africa/Cairo' })).toContain("can't see any credit recharge");
  });
  it('speaks in credits: plural words in English and Arabic, and an approved recharge', () => {
    expect(creditWords(1, 'en')).toBe('1 credit');
    expect(creditWords(12, 'en')).toBe('12 credits');
    expect(creditWords(1, 'ar')).toBe('رصيد واحد');
    expect(creditWords(2, 'ar')).toBe('رصيدان');
    expect(creditWords(3, 'ar')).toBe('3 أرصدة');
    expect(creditWords(12, 'ar')).toBe('12 رصيدًا');
    expect(creditWords(100, 'ar')).toBe('100 رصيد');
    const topup: PaymentLine = { kind: 'topup', name: { en: '', ar: '' }, billing: null, reference: 'CC-TOP111', status: 'approved', amount: 25_000, waitingMinutes: 0, credited: 29_000, decidedAt: WED_NOON_CAIRO, note: null };
    const en = paymentStatusText('en', { name: 'Mona', scope: 'topup', lines: [topup], balance: 29_000, tz: 'Africa/Cairo', pricePerCase: 500 });
    expect(en).toContain('Credit recharge of EGP 250');
    expect(en).toContain('58 credits (about EGP 290) added to your credits');
    expect(en).toContain('Your credits now: 58 credits (about EGP 290)');
    expect(paymentStatusText('ar', { name: 'منى', scope: 'topup', lines: [topup], balance: 29_000, tz: 'Africa/Cairo', pricePerCase: 500 })).toContain('رصيدك الآن: 58 رصيدًا');
  });
  it('cases left covers trial, limited plan, unlimited plan, bonus, wallet and empty', () => {
    const base: CasesInfo = {
      isTrial: true,
      trial: { remaining: 2, limit: 5 },
      plan: null,
      bonusRemaining: 0,
      wallet: { enabled: true, balance: 0, casesLeft: 0, pricePerCase: 500 },
      tz: 'Africa/Cairo',
    };
    expect(casesLeftText('en', { name: 'Mona', info: base })).toContain('2 of 5 free cases left');
    const plan = { name: { en: 'Pro', ar: 'برو' }, limit: 30, used: 12, periodEnd: WED_NOON_CAIRO, endsAt: WED_NOON_CAIRO };
    expect(casesLeftText('en', { name: 'Mona', info: { ...base, isTrial: false, plan } })).toContain('18 of 30 cases left this month');
    expect(casesLeftText('en', { name: 'Mona', info: { ...base, isTrial: false, plan: { ...plan, limit: null } } })).toContain('unlimited cases');
    // a yearly pool: one allowance for the whole year, no monthly reset
    const pool = { ...plan, limit: 180, used: 30, period: 'year' as const };
    const poolEn = casesLeftText('en', { name: 'Mona', info: { ...base, isTrial: false, plan: pool } });
    expect(poolEn).toContain('150 of 180 cases left for the year');
    expect(poolEn).not.toContain('resets');
    expect(casesLeftText('ar', { name: 'منى', info: { ...base, isTrial: false, plan: pool } })).toContain('متبقي 150 من 180 حالة لهذه السنة');
    // a month plan that carries an explicit 'month' reads exactly as before
    expect(casesLeftText('en', { name: 'Mona', info: { ...base, isTrial: false, plan: { ...plan, period: 'month' as const } } })).toContain('18 of 30 cases left this month');
    expect(casesLeftText('en', { name: 'Mona', info: { ...base, bonusRemaining: 3 } })).toContain('3 extra cases');
    expect(casesLeftText('en', { name: 'Mona', info: { ...base, wallet: { enabled: true, balance: 10_000, casesLeft: 20, pricePerCase: 500 } } })).toContain('20 credits (about EGP 100)');
    expect(casesLeftText('en', { name: 'Mona', info: { ...base, trial: { remaining: 0, limit: 5 } } })).toContain("out of cases");
    expect(casesLeftText('ar', { name: 'منى', info: base })).toContain('متبقي 2 من 5');
  });
  it('export tips, password help', () => {
    expect(exportTipsText('en', { name: 'Mona', outOfCases: true, formats: ['pdf'] })).toContain('used all your cases');
    expect(exportTipsText('en', { name: 'Mona', outOfCases: false, formats: ['pdf', 'pptx', 'html'] })).not.toContain('Note:');
    expect(exportTipsText('ar', { name: 'منى', outOfCases: false, formats: ['pdf'] })).toContain('PDF');
    expect(passwordHelpText('en', { name: 'Mona', email: 'mona@gmail.com' })).toContain('m***@gmail.com');
  });
});
