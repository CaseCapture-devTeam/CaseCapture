import { z } from 'zod';
import type { PaymentKind } from './billing.js';
import { MARKETING_CHANNELS, type MarketingChannel } from './marketing.js';

/**
 * Owner Console "Finance" (owner only): income (read from the approved payment requests), expenses the owner types, the exchange rate
 * he sets per month, and the numbers the tab shows. A management view, not tax accounting.
 *
 * Money is always an integer in the MINOR unit of its currency: piasters for EGP, cents for USD. The exchange rate is piasters for 1 US dollar
 * (50 EGP per dollar = 5000). Months are UTC `YYYY-MM`, dates are UTC `YYYY-MM-DD`.
 *
 * Counting rules (the same ones the summary and the export use):
 * - Income counts in the month the owner APPROVED the payment (wallet top-ups too: the money counts when it arrives; the bonus credit is not money).
 * - A one-time expense counts in the month of `startsOn`.
 * - A monthly expense counts in full in every month from the month of `startsOn` to the month of `endsOn` (no `endsOn` = still running).
 * - A yearly expense counts in full ONCE a year, in the month of `startsOn` (it is not spread over twelve months), from its first month to the month of `endsOn`.
 * - The rate of a month is the one typed for that month, else the latest earlier one, else none.
 */

export const FINANCE_CURRENCIES = ['EGP', 'USD'] as const;
export type FinanceCurrency = (typeof FINANCE_CURRENCIES)[number];

export const EXPENSE_KINDS = ['once', 'monthly', 'yearly'] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];

export const EXPENSE_SOURCES = ['owner', 'meter'] as const;
export type ExpenseSource = (typeof EXPENSE_SOURCES)[number];

/** The ready-made expense groups (their ids never change); the owner may add up to FINANCE_CUSTOM_CATEGORIES_MAX of his own. */
export const BUILTIN_CATEGORY_IDS = ['server', 'marketing', 'people', 'fees'] as const;
export const FINANCE_CUSTOM_CATEGORIES_MAX = 20;
/** The group the usage meter writes into. */
export const SERVER_CATEGORY_ID = 'server';

export const FINANCE_TITLE_MAX = 80;
export const FINANCE_NOTE_MAX = 200;
/** An expense beyond this is a typo (one billion pounds or dollars, in minor units). */
export const FINANCE_AMOUNT_MAX = 100_000_000_000;
export const FINANCE_SUMMARY_MONTHS_MAX = 24;
export const FINANCE_EXPORT_MONTHS_MAX = 36;
/** A rate between 1 EGP and 1000 EGP per dollar. */
export const FINANCE_RATE_MIN = 100;
export const FINANCE_RATE_MAX = 100_000;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isFinanceMonth = (value: string): boolean => MONTH_RE.test(value);
export function isFinanceDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

const dateSchema = z.string().refine(isFinanceDate, 'date_invalid');

// ---------------------------------------------------------------- input

export const expenseInputSchema = z
  .object({
    title: z.string().trim().min(1, 'title_required').max(FINANCE_TITLE_MAX, 'title_too_long'),
    category: z.string().min(1, 'category_required').max(40, 'category_invalid'),
    kind: z.enum(EXPENSE_KINDS, 'kind_invalid'),
    amount: z.number('amount_invalid').int('amount_invalid').min(1, 'amount_invalid').max(FINANCE_AMOUNT_MAX, 'amount_invalid'),
    currency: z.enum(FINANCE_CURRENCIES, 'currency_invalid'),
    startsOn: dateSchema,
    endsOn: dateSchema.nullable().optional(),
    note: z.string().trim().max(FINANCE_NOTE_MAX, 'note_too_long').nullable().optional(),
    /** Which Marketing channel this money was spent on (null or missing = none). */
    channel: z.enum(MARKETING_CHANNELS, 'channel_invalid').nullable().optional(),
  })
  .refine((v) => v.endsOn == null || v.endsOn >= v.startsOn, { message: 'ends_before_start', path: ['endsOn'] });
export type ExpenseInput = z.infer<typeof expenseInputSchema>;

export const rateInputSchema = z.object({
  egpPerUsd: z.number('rate_invalid').int('rate_invalid').min(FINANCE_RATE_MIN, 'rate_invalid').max(FINANCE_RATE_MAX, 'rate_invalid'),
});
export type RateInput = z.infer<typeof rateInputSchema>;

export const categoryInputSchema = z.object({
  nameEn: z.string().trim().min(1, 'name_required').max(40, 'name_too_long'),
  nameAr: z.string().trim().max(40, 'name_too_long').optional(),
});
export type CategoryInput = z.infer<typeof categoryInputSchema>;

export const financeSummaryQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(FINANCE_SUMMARY_MONTHS_MAX).default(6),
  currency: z.enum(FINANCE_CURRENCIES).default('EGP'),
});
export type FinanceSummaryQuery = z.infer<typeof financeSummaryQuerySchema>;

export const financeExportQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(FINANCE_EXPORT_MONTHS_MAX).default(12),
  currency: z.enum(FINANCE_CURRENCIES).default('EGP'),
});

// ---------------------------------------------------------------- output

export interface FinanceCategoryDto {
  id: string;
  nameEn: string;
  nameAr: string;
  sort: number;
  /** One of the four ready-made groups. */
  builtin: boolean;
}

export interface FinanceExpenseDto {
  id: string;
  title: string;
  category: string;
  kind: ExpenseKind;
  amount: number;
  currency: FinanceCurrency;
  startsOn: string;
  endsOn: string | null;
  note: string | null;
  /** The Marketing channel this money was spent on (null = none). */
  channel: MarketingChannel | null;
  /** 'meter' = filled by the usage meter; it cannot be edited and is replaced by a real invoice the owner types for the same month. */
  source: ExpenseSource;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceRateDto {
  month: string;
  /** Piasters for 1 US dollar. */
  egpPerUsd: number;
}

export interface FinanceRateResponse {
  month: string;
  /** The rate typed for exactly this month (null = none yet). */
  rate: FinanceRateDto | null;
  /** The rate this month uses: its own, else the latest earlier month's (null = none at all, so dollars cannot be shown). */
  effective: FinanceRateDto | null;
}

export type FinanceIncomeByKind = Record<PaymentKind, number>;

export interface FinanceExpenseByCategory {
  categoryId: string;
  amount: number;
}

export interface FinanceMonthDto {
  month: string;
  /** False when the month cannot be shown in the chosen currency (dollars are needed and no rate exists): the money fields are then 0. */
  available: boolean;
  /** The rate used for this month (its own, else the latest earlier one); null if none. */
  rate: FinanceRateDto | null;
  /** Dollar expenses left out of an EGP view because no rate exists yet. */
  skippedExpenses: number;
  /** Money in, by what was paid for, in the chosen currency's minor unit. */
  income: FinanceIncomeByKind;
  incomeTotal: number;
  /** Only the groups that have something this month. */
  expenses: FinanceExpenseByCategory[];
  expensesTotal: number;
  profit: number;
  /** Profit per 100 of income (what the owner keeps from every 100 EGP or USD); null when there was no income. One decimal. */
  keepPer100: number | null;
  /** Dentists who had a payment approved this month. */
  payingDentists: number;
  /** Dentists whose FIRST approved payment was this month. */
  newPayingDentists: number;
  /** Dentists who used the app (usage events) or signed in this month. */
  activeDentists: number;
  /** Income divided by paying dentists (null when nobody paid). */
  avgIncomePerPayer: number | null;
  /** How many paying dentists cover the month's expenses (expenses / average income per payer, rounded up); null when nobody paid. */
  breakEvenDentists: number | null;
}

export interface FinanceTotalsDto {
  income: number;
  expenses: number;
  profit: number;
  keepPer100: number | null;
}

export interface FinanceSummaryResponse {
  currency: FinanceCurrency;
  /** Oldest first; the last one is the current month. */
  months: FinanceMonthDto[];
  /** Sum over the months that are available. */
  totals: FinanceTotalsDto;
  categories: FinanceCategoryDto[];
  /** The newest rate typed at all (null = none). */
  latestRate: FinanceRateDto | null;
}

export interface FinanceExpensesResponse {
  expenses: FinanceExpenseDto[];
}

export interface FinanceCategoriesResponse {
  categories: FinanceCategoryDto[];
}
