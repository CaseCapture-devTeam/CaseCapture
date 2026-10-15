import type { FinanceCategoryDto, FinanceCurrency, FinanceExpenseDto, FinanceMonthDto, FinanceRateDto, FinanceSummaryResponse } from '@casecapture/shared';

/**
 * Made-up Finance numbers for tests and for the pictures of the page (the API is mocked with them). Six months, May to October 2026, in pounds;
 * the same months in dollars come from the rate (48.50 EGP for 1 USD from `rateFrom`; earlier months have no rate and cannot be shown).
 * Amounts are in minor units.
 */

export const RATE_EGP_PER_USD = 4850;

export const CATEGORIES: FinanceCategoryDto[] = [
  { id: 'server', nameEn: 'Server', nameAr: 'الخادم', sort: 1, builtin: true },
  { id: 'marketing', nameEn: 'Marketing', nameAr: 'التسويق', sort: 2, builtin: true },
  { id: 'people', nameEn: 'People', nameAr: 'الفريق', sort: 3, builtin: true },
  { id: 'fees', nameEn: 'Payment fees', nameAr: 'رسوم الدفع', sort: 4, builtin: true },
  { id: 'tools-1', nameEn: 'Tools and subscriptions', nameAr: 'الأدوات والاشتراكات', sort: 5, builtin: false },
];

// month, [plan, pack, topup] in pounds, [server, marketing, tools] in pounds, paying, new paying, active
const BASE: [string, [number, number, number], [number, number, number], number, number, number][] = [
  ['2026-05', [6600, 600, 2000], [120, 2200, 2780], 92, 14, 120],
  ['2026-06', [7900, 700, 2400], [160, 2500, 2740], 110, 18, 150],
  ['2026-07', [9200, 800, 2600], [210, 2600, 2790], 126, 16, 180],
  ['2026-08', [10300, 800, 3000], [260, 2900, 2740], 141, 15, 200],
  ['2026-09', [12300, 800, 3300], [310, 2900, 2790], 164, 23, 225],
  ['2026-10', [13800, 1000, 3600], [370, 3000, 2780], 184, 20, 239],
];

export interface FixtureOptions {
  currency?: FinanceCurrency;
  /** Dollars only: the first month that has a rate (earlier months cannot be shown). Default: 2026-08. `null` = no rate at all. */
  rateFrom?: string | null;
  /** How many months, counted from the newest (3, 6 or 12; only six exist here, so 12 gives the same six). */
  months?: number;
}

export function makeFinanceSummary(opts: FixtureOptions = {}): FinanceSummaryResponse {
  const currency = opts.currency ?? 'EGP';
  const rateFrom = opts.rateFrom === undefined ? '2026-08' : opts.rateFrom;
  const rateOf = (month: string): FinanceRateDto | null => (rateFrom !== null && month >= rateFrom ? { month: rateFrom, egpPerUsd: RATE_EGP_PER_USD } : null);
  const money = (pounds: number, month: string): number => (currency === 'EGP' ? pounds * 100 : Math.round((pounds * 100 * 100) / (rateOf(month)?.egpPerUsd ?? RATE_EGP_PER_USD)));

  const all: FinanceMonthDto[] = BASE.map(([month, [plan, pack, topup], [server, marketing, tools], paying, fresh, active]) => {
    const rate = rateOf(month);
    const available = currency === 'EGP' || rate !== null;
    const incomeTotalPounds = plan + pack + topup;
    const expensesPounds = server + marketing + tools;
    const m = (p: number) => (available ? money(p, month) : 0);
    const incomeTotal = m(incomeTotalPounds);
    const expensesTotal = m(expensesPounds);
    return {
      month,
      available,
      rate,
      skippedExpenses: 0,
      income: { plan: m(plan), pack: m(pack), topup: m(topup) },
      incomeTotal,
      expenses: available
        ? [
            { categoryId: 'server', amount: m(server) },
            { categoryId: 'marketing', amount: m(marketing) },
            { categoryId: 'tools-1', amount: m(tools) },
          ]
        : [],
      expensesTotal,
      profit: incomeTotal - expensesTotal,
      keepPer100: available && incomeTotal > 0 ? Math.round(((incomeTotal - expensesTotal) / incomeTotal) * 1000) / 10 : null,
      payingDentists: paying,
      newPayingDentists: fresh,
      activeDentists: active,
      avgIncomePerPayer: available ? Math.round(incomeTotal / paying) : null,
      breakEvenDentists: available ? Math.ceil(expensesTotal / (incomeTotal / paying)) : null,
    };
  });
  const months = all.slice(-Math.min(6, Math.max(1, opts.months ?? 6)));
  const usable = months.filter((x) => x.available);
  const sum = (pick: (x: FinanceMonthDto) => number) => usable.reduce((s, x) => s + pick(x), 0);
  const income = sum((x) => x.incomeTotal);
  const profit = sum((x) => x.profit);
  return {
    currency,
    months,
    totals: { income, expenses: sum((x) => x.expensesTotal), profit, keepPer100: income > 0 ? Math.round((profit / income) * 1000) / 10 : null },
    categories: CATEGORIES,
    latestRate: rateFrom === null ? null : { month: rateFrom, egpPerUsd: RATE_EGP_PER_USD },
  };
}

/** A summary where nothing has happened yet (a new account): every month is empty. */
export function emptyFinanceSummary(currency: FinanceCurrency = 'EGP'): FinanceSummaryResponse {
  const months: FinanceMonthDto[] = BASE.map(([month]) => ({
    month,
    available: true,
    rate: null,
    skippedExpenses: 0,
    income: { plan: 0, pack: 0, topup: 0 },
    incomeTotal: 0,
    expenses: [],
    expensesTotal: 0,
    profit: 0,
    keepPer100: null,
    payingDentists: 0,
    newPayingDentists: 0,
    activeDentists: 0,
    avgIncomePerPayer: null,
    breakEvenDentists: null,
  }));
  return { currency, months, totals: { income: 0, expenses: 0, profit: 0, keepPer100: null }, categories: CATEGORIES, latestRate: null };
}

const stamp = '2026-10-01T08:00:00.000Z';
const expense = (e: Partial<FinanceExpenseDto> & Pick<FinanceExpenseDto, 'id' | 'title' | 'category' | 'kind' | 'amount' | 'startsOn'>): FinanceExpenseDto => ({
  currency: 'EGP',
  endsOn: null,
  note: null,
  channel: null,
  source: 'owner',
  createdAt: stamp,
  updatedAt: stamp,
  ...e,
});

export const EXPENSES: FinanceExpenseDto[] = [
  expense({ id: 'exp-mail', title: 'E-mail service', category: 'tools-1', kind: 'monthly', amount: 100_000, startsOn: '2026-01-01', note: 'Used for the weekly digest' }),
  expense({ id: 'exp-domain', title: 'Domain', category: 'tools-1', kind: 'yearly', amount: 72_000, startsOn: '2026-03-01' }),
  expense({ id: 'exp-ads', title: 'Marketing', category: 'marketing', kind: 'monthly', amount: 300_000, startsOn: '2026-05-01' }),
  expense({ id: 'exp-design', title: 'Design tool', category: 'tools-1', kind: 'monthly', amount: 1_500, currency: 'USD', startsOn: '2026-06-01', endsOn: '2026-08-31' }),
  expense({ id: 'meter-2026-10', title: 'Server and tools (usage meter)', category: 'server', kind: 'once', amount: 760, currency: 'USD', startsOn: '2026-10-01', source: 'meter', note: 'Filled by the usage meter until the real invoice is typed.' }),
];
