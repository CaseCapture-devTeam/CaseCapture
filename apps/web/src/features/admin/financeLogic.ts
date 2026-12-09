import { userTimeZone } from '@/lib/dates';
import {
  SERVER_CATEGORY_ID,
  localDay,
  expenseInputSchema,
  rateInputSchema,
  type ExpenseInput,
  type FinanceCategoryDto,
  type FinanceCurrency,
  type FinanceExpenseDto,
  type FinanceMonthDto,
  type FinanceSummaryResponse,
  type MarketingChannel,
} from '@casecapture/shared';
import { egpToPiasters, formatEgp, piastersToEgp } from './format';

/** Pure helpers for the Owner Console "Finance" page: money in both currencies, months, the numbers behind the tiles, and the expense / rate forms. No React here. */

export const FINANCE_RANGES = [3, 6, 12] as const;
export type FinanceRange = (typeof FINANCE_RANGES)[number];
const DEFAULT_FINANCE_RANGE: FinanceRange = 6;

export function parseFinanceRange(value: string | null | undefined): FinanceRange {
  const n = Number(value);
  return (FINANCE_RANGES as readonly number[]).includes(n) ? (n as FinanceRange) : DEFAULT_FINANCE_RANGE;
}

/* ------------------------------ the chosen currency (remembered on this device) ------------------------------ */

export const CURRENCY_KEY = 'cc.console.finance.currency';

export const parseCurrency = (value: unknown): FinanceCurrency => (value === 'USD' ? 'USD' : 'EGP');

export function loadCurrency(): FinanceCurrency {
  try {
    return parseCurrency(window.localStorage.getItem(CURRENCY_KEY));
  } catch {
    return 'EGP';
  }
}

export function saveCurrency(currency: FinanceCurrency): void {
  try {
    window.localStorage.setItem(CURRENCY_KEY, currency);
  } catch {
    /* private window or blocked storage: the choice simply is not remembered */
  }
}

/* ------------------------------ money ------------------------------ */

const numberLocale = (lang: string) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US');

/** An amount in minor units (piasters or cents) as words: "EGP 1,250" / "$48.50". Pounds go through the console's own helper. */
export function formatMoney(minor: number, currency: FinanceCurrency, lang: string): string {
  if (currency === 'EGP') return formatEgp(minor, lang);
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat(numberLocale(lang), { style: 'currency', currency: 'USD', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(minor / 100);
}

/** Whole pounds / dollars (the cents are dropped): for the big figures a person reads at a glance. */
export const formatMoneyRound = (minor: number, currency: FinanceCurrency, lang: string): string => formatMoney(Math.round(minor / 100) * 100, currency, lang);

/** Whole pounds from 20 up, cents below it: a cost of a few piasters per case must keep its cents. */
export const formatMoneyAuto = (minor: number, currency: FinanceCurrency, lang: string): string => (Math.abs(minor) >= 2000 ? formatMoneyRound(minor, currency, lang) : formatMoney(minor, currency, lang));

/** The same without the currency sign (the statement table names the currency once, in its heading). */
export function formatPlainAmount(minor: number, lang: string): string {
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat(numberLocale(lang), { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(minor / 100);
}

/** A short form for chart labels: 18.4K, 1.2M, 950. */
export function formatCompact(minor: number, lang: string): string {
  return new Intl.NumberFormat(numberLocale(lang), { notation: 'compact', maximumFractionDigits: 1 }).format(minor / 100);
}

/** A rate in pounds for one dollar, 2 decimals ("48.50"). */
export const formatRate = (egpPerUsd: number, lang: string): string => new Intl.NumberFormat(numberLocale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(egpPerUsd / 100);

/* ------------------------------ months ------------------------------ */

/** "2026-08" -> "Aug" / "August" / "August 2026" (UTC, so the month never shifts with the viewer's time zone). */
export function monthLabel(month: string, lang: string, style: 'short' | 'long' | 'longYear' = 'long'): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1, 1));
  const locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  if (style === 'short') return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(date);
  if (style === 'long') return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(date);
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** Today as `YYYY-MM-DD` on the owner's own calendar (his time zone, summer time included), not the UTC date. */
export const todayIso = (now = Date.now()): string => localDay(now, userTimeZone());
const monthOf = (isoDay: string): string => isoDay.slice(0, 7);

/* ------------------------------ what the tiles say ------------------------------ */

/** The month the tiles describe (the newest) and the one before it, if there is one. */
export function latestMonths(summary: FinanceSummaryResponse): { latest: FinanceMonthDto | null; previous: FinanceMonthDto | null } {
  const list = summary.months;
  return { latest: list[list.length - 1] ?? null, previous: list[list.length - 2] ?? null };
}

/** How much `current` moved against `previous`, in percent (one decimal). Measured against the size of `previous`, so a profit that grew from -100 to +50 reads as up. */
export function changePercent(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

/** "You keep from every 100": the figure (one decimal, in major units) as an amount in minor units, so it prints like money. */
export const keepMinor = (keepPer100: number): number => Math.round(keepPer100 * 100);

/** The expense groups of a month, biggest first, with their names in the viewer's language. */
export function expenseRows(month: FinanceMonthDto, categories: readonly FinanceCategoryDto[], lang: string): { id: string; name: string; amount: number }[] {
  const names = new Map(categories.map((c) => [c.id, lang === 'ar' ? c.nameAr || c.nameEn : c.nameEn]));
  return month.expenses.map((e) => ({ id: e.categoryId, name: names.get(e.categoryId) ?? e.categoryId, amount: e.amount })).sort((a, b) => b.amount - a.amount);
}

/** What one active dentist costs on the server this month (the server group divided by the dentists who used the app); null when nobody was active. */
export function costPerActiveDentist(month: FinanceMonthDto): number | null {
  if (month.activeDentists <= 0) return null;
  const server = month.expenses.find((e) => e.categoryId === SERVER_CATEGORY_ID)?.amount ?? 0;
  return Math.round(server / month.activeDentists);
}

export type BreakEvenStatus = 'unknown' | 'below' | 'close' | 'above';

/** Where the paying dentists stand against the break-even number: below it, close (up to half as many again) or well above. */
export function breakEvenStatus(paying: number, breakEven: number | null): BreakEvenStatus {
  if (breakEven === null) return 'unknown';
  if (paying < breakEven) return 'below';
  return paying >= breakEven * 1.5 ? 'above' : 'close';
}

/* ------------------------------ the monthly statement ------------------------------ */

export interface StatementData {
  months: FinanceMonthDto[];
  /** Only the groups that have something in at least one of the months, in the owner's order. */
  groups: { id: string; name: string }[];
}

export function statementOf(summary: FinanceSummaryResponse, lang: string): StatementData {
  const used = new Set(summary.months.flatMap((m) => m.expenses.filter((e) => e.amount !== 0).map((e) => e.categoryId)));
  const groups = [...summary.categories]
    .sort((a, b) => a.sort - b.sort)
    .filter((c) => used.has(c.id))
    .map((c) => ({ id: c.id, name: lang === 'ar' ? c.nameAr || c.nameEn : c.nameEn }));
  return { months: summary.months, groups };
}

/* ------------------------------ the expense form ------------------------------ */

export interface ExpenseForm {
  title: string;
  category: string;
  kind: ExpenseInput['kind'];
  /** What the owner typed ("250", "249.50", Arabic digits too). */
  amount: string;
  currency: FinanceCurrency;
  startsOn: string;
  endsOn: string;
  note: string;
  /** Which Marketing channel the money was spent on (only for the Marketing group; empty = none). */
  channel: MarketingChannel | '';
}

export function emptyExpenseForm(today: string, currency: FinanceCurrency, category = ''): ExpenseForm {
  return { title: '', category, kind: 'once', amount: '', currency, startsOn: today, endsOn: '', note: '', channel: '' };
}

export function formFromExpense(e: FinanceExpenseDto): ExpenseForm {
  return { title: e.title, category: e.category, kind: e.kind, amount: piastersToEgp(e.amount), currency: e.currency, startsOn: e.startsOn, endsOn: e.endsOn ?? '', note: e.note ?? '', channel: e.channel ?? '' };
}

export type ExpenseBuild = { ok: true; input: ExpenseInput } | { ok: false; errors: Record<string, string> };

/** The form as the request body, checked with the shared schema (the server checks again). Problems come back as {field: code}. */
export function buildExpenseInput(form: ExpenseForm): ExpenseBuild {
  const minor = egpToPiasters(form.amount);
  const parsed = expenseInputSchema.safeParse({
    title: form.title,
    category: form.category,
    kind: form.kind,
    amount: minor ?? 0,
    currency: form.currency,
    startsOn: form.startsOn,
    endsOn: form.endsOn.trim() === '' ? null : form.endsOn,
    note: form.note.trim() === '' ? null : form.note,
    // a missing channel means none (the server stores null), so a form without one sends exactly what it always sent
    ...(form.category === 'marketing' && form.channel !== '' ? { channel: form.channel } : {}),
  });
  if (parsed.success) return { ok: true, input: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? 'form');
    if (!(key in errors)) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

/** What the owner typed for a rate ("48.50") as the request body, or the problem code. */
export function buildRateInput(text: string): { ok: true; egpPerUsd: number } | { ok: false; error: string } {
  const minor = egpToPiasters(text);
  const parsed = rateInputSchema.safeParse({ egpPerUsd: minor ?? 0 });
  return parsed.success ? { ok: true, egpPerUsd: parsed.data.egpPerUsd } : { ok: false, error: 'rate_invalid' };
}

/** Can this expense be ended today? Only a repeating one that is still running. */
export function canEnd(e: FinanceExpenseDto, today: string): boolean {
  return e.source === 'owner' && e.kind !== 'once' && e.startsOn <= today && (e.endsOn === null || e.endsOn > today);
}

/** The expenses to list: the owner's own newest first, the usage meter's guesses after them. */
export function sortExpenses(list: readonly FinanceExpenseDto[]): FinanceExpenseDto[] {
  return [...list].sort((a, b) => (a.source === b.source ? (a.startsOn < b.startsOn ? 1 : a.startsOn > b.startsOn ? -1 : 0) : a.source === 'owner' ? -1 : 1));
}
