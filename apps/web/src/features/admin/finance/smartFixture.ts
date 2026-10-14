import type { FinanceFactsResponse, FinanceGoalDto, FinanceProposalDto, FinanceScenarioDto } from '@casecapture/shared';

/**
 * Made-up facts, proposals, goals and scenarios for the smart Finance parts, in the same story as `fixture.ts` (six months, May to October 2026; 184 paying and 239 active dentists in October).
 * "Now" in the tests that use these is Wednesday 14 October 2026, 12:00 UTC.
 */

export const SMART_NOW = Date.UTC(2026, 9, 14, 12, 0, 0);

export function makeFacts(over: Partial<FinanceFactsResponse> = {}): FinanceFactsResponse {
  return {
    prices: { pricePerCase: 500, trialCases: 3, walletEnabled: true },
    plans: [
      { code: 'monthly', nameEn: 'Monthly plan', nameAr: 'الباقة الشهرية', priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 40, active: true, subscribers: 92, subscribersMonthly: 80, subscribersYearly: 12, casesUsed30d: 3496 },
      { code: 'lite', nameEn: 'Lite plan', nameAr: 'الباقة الخفيفة', priceMonthly: 6_000, priceYearly: null, casesPerMonth: 10, active: true, subscribers: 3, subscribersMonthly: 3, subscribersYearly: 0, casesUsed30d: 20 },
    ],
    // about 5 EGP a case: 4,000 cases paid 2,000,000 piasters
    wallet: { cases90: 4000, paid90: 2_000_000, dentists90: 60 },
    casesByMonth: [
      { month: '2026-05', cases: 1700 },
      { month: '2026-06', cases: 2100 },
      { month: '2026-07', cases: 2500 },
      { month: '2026-08', cases: 2900 },
      { month: '2026-09', cases: 3400 },
      { month: '2026-10', cases: 3300 },
    ],
    // 412 trial accounts: 210 used all 3 free cases (71 paid within 30 days = 34 in 100), 202 did not (14 paid = 7 in 100)
    trial: [
      { used: 0, accounts: 90, paid30: 2 },
      { used: 1, accounts: 60, paid30: 4 },
      { used: 2, accounts: 52, paid30: 8 },
      { used: 3, accounts: 210, paid30: 71 },
    ],
    // payers by month and how many paid again within the next two months (about 7 in 100 go quiet)
    retention: [
      { month: '2026-01', payers: 40, stayed: 37 },
      { month: '2026-02', payers: 52, stayed: 49 },
      { month: '2026-03', payers: 63, stayed: 59 },
      { month: '2026-04', payers: 78, stayed: 73 },
      { month: '2026-05', payers: 92, stayed: 86 },
      { month: '2026-06', payers: 110, stayed: 102 },
      { month: '2026-07', payers: 126, stayed: 117 },
      { month: '2026-08', payers: 141, stayed: 131 },
    ],
    newAccounts30d: 140,
    ...over,
  };
}

const ISO = (ms: number) => new Date(ms).toISOString();

export function makeProposal(over: Partial<FinanceProposalDto> = {}): FinanceProposalDto {
  return {
    id: 'p-price',
    kind: 'price_per_case',
    status: 'proposed',
    direction: 'rise',
    before: { pricePerCase: 500 },
    after: { pricePerCase: 600 },
    reason: { en: 'Your goal is to keep 40 of every 100.', ar: 'هدفك أن تحتفظ بـ40 من كل 100.' },
    effect: { incomeMonthly: 272_000, profitMonthly: 261_000, note: 'same_cases' },
    startsAt: null,
    noticeOn: false,
    notice: null,
    noticeShowing: false,
    proposed: { at: ISO(SMART_NOW - 3_600_000), by: 'owner-1' },
    decided: null,
    cancelled: null,
    applied: null,
    undone: null,
    earliestStart: ISO(SMART_NOW + 7 * 86_400_000),
    ...over,
  };
}

export const PROPOSALS: FinanceProposalDto[] = [
  makeProposal(),
  makeProposal({
    id: 'p-trial',
    kind: 'trial_cases',
    direction: 'cut',
    before: { cases: 3 },
    after: { cases: 5 },
    effect: { incomeMonthly: null, profitMonthly: -(2 * 140 * 500), note: 'trial_cost' },
    earliestStart: ISO(SMART_NOW),
  }),
  makeProposal({
    id: 'p-plan',
    kind: 'plan',
    status: 'scheduled',
    before: { code: 'monthly', priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 40 },
    after: { code: 'monthly', priceMonthly: 18_000, priceYearly: 150_000, casesPerMonth: 40 },
    effect: { incomeMonthly: 240_000, profitMonthly: 230_000, note: 'plan_price' },
    startsAt: ISO(SMART_NOW + 5 * 86_400_000),
    noticeOn: true,
    noticeShowing: true,
    notice: { titleEn: 'The Monthly plan changes', titleAr: 'باقة الشهرية تتغيّر', bodyEn: 'From 19 October 2026 the Monthly plan costs 180 EGP a month instead of 150 EGP.', bodyAr: 'من ١٩ أكتوبر ٢٠٢٦ تكلّف الباقة ١٨٠ جنيه شهريًا بدلاً من ١٥٠ جنيه.' },
    decided: { at: ISO(SMART_NOW - 2 * 86_400_000), by: 'owner-1' },
  }),
  makeProposal({
    id: 'p-applied',
    kind: 'price_per_case',
    status: 'applied',
    direction: 'cut',
    before: { pricePerCase: 550 },
    after: { pricePerCase: 500 },
    decided: { at: ISO(SMART_NOW - 6 * 86_400_000), by: 'owner-1' },
    startsAt: ISO(SMART_NOW - 6 * 86_400_000),
    applied: { at: ISO(SMART_NOW - 6 * 86_400_000), by: 'owner-1', via: 'console' },
  }),
];

export const GOALS: FinanceGoalDto[] = [
  { kind: 'paying_dentists', target: 250, byDate: '2026-12-31', currency: null, updatedAt: ISO(SMART_NOW) },
  { kind: 'keep_per_100', target: 40, byDate: '2027-03-31', currency: null, updatedAt: ISO(SMART_NOW) },
];

export const SCENARIOS: FinanceScenarioDto[] = [
  { id: 's-price6', name: 'Price EGP 6', inputs: { pricePerCase: 600, planPrice: null, newPayingPerMonth: 29, extraMonthlyCosts: null }, createdAt: ISO(SMART_NOW), updatedAt: ISO(SMART_NOW) },
  { id: 's-grow', name: 'Hire a support assistant', inputs: { pricePerCase: null, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: 1_100_000 }, createdAt: ISO(SMART_NOW), updatedAt: ISO(SMART_NOW) },
];
