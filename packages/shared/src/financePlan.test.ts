import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  RISE_NOTICE_DAYS,
  defaultNotice,
  earliestStart,
  estimateEffect,
  firstDayAtOrAfter,
  goalProblems,
  noticeChecks,
  proposalApproveSchema,
  proposalNoticeSchema,
  proposalCreateSchema,
  proposalDirection,
  scenarioInputSchema,
  startProblem,
  type NoticeContext,
  type PlanValue,
} from './financePlan.js';

const NOW = Date.parse('2026-10-14T13:00:00Z');
const plan = (over: Partial<PlanValue> = {}): PlanValue => ({ code: 'pro', priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 40, ...over });

describe('the direction of a change', () => {
  it('a higher wallet price is a rise, a lower one a cut, the same one nothing', () => {
    expect(proposalDirection('price_per_case', { pricePerCase: 500 }, { pricePerCase: 600 })).toBe('rise');
    expect(proposalDirection('price_per_case', { pricePerCase: 500 }, { pricePerCase: 450 })).toBe('cut');
    expect(proposalDirection('price_per_case', { pricePerCase: 500 }, { pricePerCase: 500 })).toBeNull();
  });
  it('fewer free cases is a rise (worse for a new dentist), more is a cut', () => {
    expect(proposalDirection('trial_cases', { cases: 3 }, { cases: 2 })).toBe('rise');
    expect(proposalDirection('trial_cases', { cases: 3 }, { cases: 5 })).toBe('cut');
  });
  it('a plan: a higher price or fewer cases is a rise; both better is a cut; a mix counts as a rise', () => {
    expect(proposalDirection('plan', plan(), plan({ priceMonthly: 18_000 }))).toBe('rise');
    expect(proposalDirection('plan', plan(), plan({ casesPerMonth: 30 }))).toBe('rise');
    expect(proposalDirection('plan', plan(), plan({ priceMonthly: 12_000, casesPerMonth: 50 }))).toBe('cut');
    expect(proposalDirection('plan', plan(), plan({ priceMonthly: 12_000, casesPerMonth: 30 }))).toBe('rise');
    expect(proposalDirection('plan', plan(), plan())).toBeNull();
  });
  it('unlimited cases are better than a number, and losing the yearly option is worse', () => {
    expect(proposalDirection('plan', plan(), plan({ casesPerMonth: null }))).toBe('cut');
    expect(proposalDirection('plan', plan({ casesPerMonth: null }), plan({ casesPerMonth: 100 }))).toBe('rise');
    expect(proposalDirection('plan', plan(), plan({ priceYearly: null }))).toBe('rise');
    expect(proposalDirection('plan', plan({ priceYearly: null }), plan())).toBe('cut');
  });
});

describe('when a change may start', () => {
  it('a rise waits the notice days, never less', () => {
    expect(RISE_NOTICE_DAYS).toBe(7);
    expect(earliestStart('rise', NOW)).toBe(NOW + 7 * DAY_MS);
    expect(startProblem('rise', NOW + 7 * DAY_MS, NOW)).toBeNull();
    expect(startProblem('rise', NOW + 7 * DAY_MS - 1, NOW)).toBe('too_early');
    expect(startProblem('rise', NOW, NOW)).toBe('too_early');
  });
  it('a cut may start now (a minute of clock slack) or later, never in the past', () => {
    expect(startProblem('cut', NOW, NOW)).toBeNull();
    expect(startProblem('cut', NOW - 30_000, NOW)).toBeNull();
    expect(startProblem('cut', NOW - 3 * 60_000, NOW)).toBe('too_early');
    expect(startProblem('cut', NOW + 2 * DAY_MS, NOW)).toBeNull();
  });
  it('nothing is scheduled more than 120 days ahead', () => {
    expect(startProblem('cut', NOW + 121 * DAY_MS, NOW)).toBe('too_late');
  });
  it('the picker starts at the first midnight that is not too early', () => {
    expect(firstDayAtOrAfter(Date.parse('2026-10-21T13:00:00Z'))).toBe('2026-10-22');
    expect(firstDayAtOrAfter(Date.parse('2026-10-20T21:00:00Z'))).toBe('2026-10-21'); // exactly Cairo midnight (UTC+3)
    expect(firstDayAtOrAfter(Date.parse('2026-10-21T00:00:00Z'))).toBe('2026-10-22'); // 03:00 in Cairo: the first whole day is the next one
    expect(firstDayAtOrAfter(Date.parse('2026-11-01T22:00:00Z'))).toBe('2026-11-02'); // after the clocks went back (UTC+2): exactly midnight
  });
});

describe('what the owner may send', () => {
  it('a proposal carries only the new values, a reason in both languages and an estimate', () => {
    const ok = proposalCreateSchema.safeParse({ kind: 'price_per_case', after: { pricePerCase: 600 }, reason: { en: 'a', ar: 'ب' }, effect: { incomeMonthly: 1, profitMonthly: 1, note: 'same_cases' } });
    expect(ok.success).toBe(true);
    expect(proposalCreateSchema.safeParse({ kind: 'price_per_case', after: { pricePerCase: 0 }, reason: { en: 'a', ar: 'ب' }, effect: null }).success).toBe(false);
    expect(proposalCreateSchema.safeParse({ kind: 'price_per_case', after: { pricePerCase: 600, extra: 1 }, reason: { en: 'a', ar: 'ب' }, effect: null }).success).toBe(false);
  });
  it('a notice that is switched on must have words', () => {
    expect(proposalApproveSchema.safeParse({ startsAt: null, noticeOn: true, notice: null }).success).toBe(false);
    expect(proposalApproveSchema.safeParse({ startsAt: null, noticeOn: false, notice: null }).success).toBe(true);
  });
  it('a scenario and a goal are checked', () => {
    expect(scenarioInputSchema.safeParse({ name: 'Price 6', inputs: { pricePerCase: 600, planPrice: null, newPayingPerMonth: 30, extraMonthlyCosts: null } }).success).toBe(true);
    expect(scenarioInputSchema.safeParse({ name: '', inputs: { pricePerCase: 600, planPrice: null, newPayingPerMonth: 30, extraMonthlyCosts: null } }).success).toBe(false);
    expect(goalProblems('keep_per_100', { target: 140, byDate: null, currency: null })).toEqual([{ path: 'target', code: 'target_invalid' }]);
    expect(goalProblems('profit_month', { target: 1000, byDate: null, currency: null })).toEqual([{ path: 'currency', code: 'currency_invalid' }]);
    expect(goalProblems('profit_month', { target: 1000, byDate: null, currency: 'EGP' })).toEqual([]);
  });
});

describe('the estimate', () => {
  const basis = { walletTopupMonthly: 360_000, feeRate: 0.04, planSubscribersMonthly: 92, planSubscribersYearly: 12, newAccounts30d: 40, pricePerCase: 500 };
  it('a higher price per case, if the same cases are bought, brings the same share more of the wallet money', () => {
    const e = estimateEffect('price_per_case', { pricePerCase: 500 }, { pricePerCase: 600 }, basis);
    expect(e.incomeMonthly).toBe(72_000);
    expect(e.profitMonthly).toBe(69_120);
    expect(e.note).toBe('same_cases');
  });
  it('says it cannot know when there is no wallet money to scale', () => {
    expect(estimateEffect('price_per_case', { pricePerCase: 500 }, { pricePerCase: 600 }, { ...basis, walletTopupMonthly: 0 })).toEqual({ incomeMonthly: null, profitMonthly: null, note: 'unknown' });
  });
  it('a plan price counts the dentists who have the plan now; only a change of cases has no income figure', () => {
    expect(estimateEffect('plan', plan(), plan({ priceMonthly: 18_000 }), basis).incomeMonthly).toBe(92 * 3000);
    expect(estimateEffect('plan', plan(), plan({ casesPerMonth: 30 }), basis)).toEqual({ incomeMonthly: null, profitMonthly: null, note: 'plan_cases' });
  });
  it('more free cases only show their most possible cost', () => {
    expect(estimateEffect('trial_cases', { cases: 3 }, { cases: 5 }, basis)).toEqual({ incomeMonthly: null, profitMonthly: -(2 * 40 * 500), note: 'trial_cost' });
    expect(estimateEffect('trial_cases', { cases: 5 }, { cases: 3 }, basis).profitMonthly).toBeNull();
  });
});

describe('the notice dentists read', () => {
  const start = Date.parse('2026-10-22T00:00:00Z');
  const ctx: NoticeContext = { kind: 'price_per_case', direction: 'rise', before: { pricePerCase: 500 }, after: { pricePerCase: 600 }, startsAt: start };

  it('says what is true about the wallet: it is money, so a higher price buys fewer cases', () => {
    const n = defaultNotice(ctx);
    expect(n.bodyEn).toContain('22 October 2026');
    expect(n.bodyEn).toContain('6 EGP instead of 5 EGP');
    expect(n.bodyEn).toContain('fewer cases');
    expect(n.bodyEn).toContain('already paid for stay paid');
    expect(n.bodyAr).toContain('٦ جنيه');
    expect(n.bodyAr).toContain('٢٢');
    expect(n.titleEn.length).toBeLessThanOrEqual(80);
    expect(n.bodyEn.length).toBeLessThanOrEqual(600);
  });

  it('the plain default raises no warning in either language', () => {
    expect(noticeChecks(ctx, defaultNotice(ctx)).filter((c) => c.warn)).toEqual([]);
  });

  it('warns when the words promise the same number of cases, a refund or a missing date', () => {
    const d = defaultNotice(ctx);
    const same = noticeChecks(ctx, { ...d, bodyEn: 'From 22 October 2026 a case costs 6 EGP. You keep the same number of cases.' });
    expect(same.find((c) => c.id === 'wallet_is_money')!.warn).toBe(true);
    const refund = noticeChecks(ctx, { ...d, bodyEn: 'From 22 October 2026 a case costs 6 EGP and we refund the difference.' });
    expect(refund.find((c) => c.id === 'paid_stays_paid')!.warn).toBe(true);
    const noDate = noticeChecks(ctx, { ...d, titleEn: 'New price', bodyEn: 'Soon a case costs 6 EGP.', titleAr: 'سعر جديد', bodyAr: 'قريباً ٦ جنيه' });
    expect(noDate.find((c) => c.id === 'start_named')!.warn).toBe(true);
    const noPrice = noticeChecks(ctx, { ...d, bodyEn: 'On 22 October 2026 the price changes.' });
    expect(noPrice.find((c) => c.id === 'price_named')!.warn).toBe(true);
  });

  it('a plan notice tells the truth about plans: paid ones keep their price, cases apply to all, nothing is charged by itself', () => {
    const pctx: NoticeContext = { kind: 'plan', direction: 'rise', before: plan(), after: plan({ priceMonthly: 18_000, casesPerMonth: 30 }), startsAt: start, plan: { nameEn: 'Pro', nameAr: 'برو' } };
    const n = defaultNotice(pctx);
    expect(n.bodyEn).toContain('the plan “Pro” costs 180 EGP a month instead of 150 EGP');
    expect(n.titleEn).toBe('The plan “Pro” changes on 22 October 2026');
    expect(n.titleAr).toContain('باقة «برو»');
    expect(n.bodyEn).toContain('30 cases a month instead of 40 cases a month');
    expect(n.bodyEn).toContain('already paid keeps running at the price you paid');
    expect(n.bodyEn).toContain('plans already paid included');
    expect(noticeChecks(pctx, n).filter((c) => c.warn)).toEqual([]);
    const auto = noticeChecks(pctx, { ...n, bodyEn: `${n.bodyEn} You will be charged automatically.` });
    expect(auto.find((c) => c.id === 'no_auto_charge')!.warn).toBe(true);
    const kept = noticeChecks(pctx, { ...n, bodyEn: 'On 22 October 2026 the plan gives 30 cases and 180 EGP. Current plan holders are not affected.' });
    expect(kept.find((c) => c.id === 'cases_apply_now')!.warn).toBe(true);
  });

  it('the free start is read live, so words that say "new accounts only" are flagged', () => {
    const tctx: NoticeContext = { kind: 'trial_cases', direction: 'cut', before: { cases: 3 }, after: { cases: 5 }, startsAt: start };
    const n = defaultNotice(tctx);
    expect(noticeChecks(tctx, n).filter((c) => c.warn)).toEqual([]);
    expect(noticeChecks(tctx, { ...n, bodyEn: 'On 22 October 2026 new accounts only get 5 cases.' }).find((c) => c.id === 'trial_live')!.warn).toBe(true);
  });
});

describe('the start day in the notice', () => {
  const start = Date.parse('2026-10-22T00:00:00Z');
  const ctx: NoticeContext = { kind: 'price_per_case', direction: 'rise', before: { pricePerCase: 500 }, after: { pricePerCase: 600 }, startsAt: start };
  const base = defaultNotice(ctx);
  it('must be written in BOTH languages: a dentist reads the one of their screen', () => {
    const onlyEnglish = noticeChecks(ctx, { ...base, titleAr: 'سعر جديد', bodyAr: 'يتغيّر السعر إلى ٦ جنيه' });
    expect(onlyEnglish.find((c) => c.id === 'start_named')!.warn).toBe(true);
    const onlyArabic = noticeChecks(ctx, { ...base, titleEn: 'New price', bodyEn: 'The price changes to 6 EGP.' });
    expect(onlyArabic.find((c) => c.id === 'start_named')!.warn).toBe(true);
    expect(noticeChecks(ctx, base).find((c) => c.id === 'start_named')!.warn).toBe(false);
  });
  it('the day is found whether it is written 22 October, 22 Oct or with Arabic digits', () => {
    const short = noticeChecks(ctx, { ...base, titleEn: 'New price', bodyEn: 'From 22 Oct a case costs 6 EGP.' });
    expect(short.find((c) => c.id === 'start_named')!.warn).toBe(false);
    expect(short.find((c) => c.id === 'price_named')!.warn).toBe(false);
  });
});

describe('the default words always fit what a notice may hold', () => {
  const start = Date.parse('2026-10-22T00:00:00Z');
  const plan = { nameEn: 'Professional unlimited yearly plan', nameAr: 'باقة المحترفين السنوية غير المحدودة' };
  const cases: NoticeContext[] = [
    { kind: 'price_per_case', direction: 'rise', before: { pricePerCase: 500 }, after: { pricePerCase: 650 }, startsAt: start },
    { kind: 'price_per_case', direction: 'cut', before: { pricePerCase: 650 }, after: { pricePerCase: 500 }, startsAt: start },
    { kind: 'trial_cases', direction: 'rise', before: { cases: 10 }, after: { cases: 1 }, startsAt: start },
    { kind: 'plan', direction: 'rise', before: { code: 'p', priceMonthly: 150_000, priceYearly: 1_500_000, casesPerMonth: 100 }, after: { code: 'p', priceMonthly: 180_000, priceYearly: 1_800_000, casesPerMonth: 80 }, startsAt: start, plan },
    { kind: 'plan', direction: 'cut', before: { code: 'p', priceMonthly: 15_000, priceYearly: null, casesPerMonth: 10 }, after: { code: 'p', priceMonthly: 12_550, priceYearly: 120_000, casesPerMonth: null }, startsAt: start, plan },
  ];
  it('the headline and the body, in English and in Arabic, are within the limits of the notice', () => {
    for (const c of cases) {
      const n = defaultNotice(c);
      expect(proposalNoticeSchema.safeParse(n).success, JSON.stringify([c.kind, n.bodyEn.length, n.bodyAr.length, n.titleEn.length, n.titleAr.length])).toBe(true);
    }
  });
});
