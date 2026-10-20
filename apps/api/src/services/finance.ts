import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  BUILTIN_CATEGORY_IDS,
  FINANCE_CUSTOM_CATEGORIES_MAX,
  isMarketingChannel,
  PAYMENT_KINDS,
  SERVER_CATEGORY_ID,
  type CategoryInput,
  type ExpenseInput,
  type ExpenseKind,
  type FinanceCategoryDto,
  type FinanceCurrency,
  type FinanceExpenseDto,
  type FinanceIncomeByKind,
  type FinanceMonthDto,
  type FinanceRateDto,
  type FinanceRateResponse,
  type FinanceSummaryResponse,
  type FinanceTotalsDto,
  type PaymentKind,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, optimistic, queryRows, RETRY, runAtomic, selectBatch } from '../db/atomic.js';
import { ApiError } from '../lib/errors.js';
import { localMonthSql, reportDay, reportMonth, reportMonthStart, reportMonthStartOf } from '../lib/localTime.js';
import { csvCell } from '../lib/csv.js';
import { auditStmt, type AuditCtx } from './audit.js';

/**
 * Owner Console "Finance". Income is read from approved payment requests (never stored twice); expenses, monthly exchange rates and
 * expense groups live in finance_* tables (migration 0033). The counting rules are written in packages/shared/src/finance.ts.
 */

const BUILTIN: readonly string[] = BUILTIN_CATEGORY_IDS;
/** The usage meter's rows (one per month) have this id prefix. */
const METER_ID_PREFIX = 'meter-';
const num = (v: unknown): number => Number(v ?? 0);

// ---------------------------------------------------------------- months and rules (pure)

/** `YYYY-MM` of a moment on the OWNER's calendar (Egypt, summer time included): a payment approved at 00:30 on 1 November belongs to November. */
export const monthOf = (ms: number): string => reportMonth(ms);

/** The `count` months ending with the month of `nowMs`, oldest first. */
export function lastMonths(nowMs: number, count: number): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(reportMonth(reportMonthStart(nowMs, -i)));
  return out;
}

/** First moment (ms) of a `YYYY-MM` month on the owner's calendar. */
export const monthStartMs = (month: string): number => reportMonthStartOf(month);

/** The fields the counting rule needs. */
export interface CountableExpense {
  kind: ExpenseKind;
  startsOn: string;
  endsOn: string | null;
}

/**
 * Does this expense count in `month`? once: only the month of `startsOn`. monthly: every month from `startsOn`'s month to `endsOn`'s month (no end = running).
 * yearly: once a year, in the month of `startsOn`, from its first month to `endsOn`'s month. A yearly expense is NOT spread over twelve months.
 */
export function expenseCountsIn(e: CountableExpense, month: string): boolean {
  const start = e.startsOn.slice(0, 7);
  if (month < start) return false;
  if (e.endsOn !== null && month > e.endsOn.slice(0, 7)) return false;
  if (e.kind === 'once') return month === start;
  if (e.kind === 'monthly') return true;
  return month.slice(5, 7) === start.slice(5, 7);
}

/** The rate a month uses: its own, else the latest earlier one, else none. `rates` may be in any order. */
export function rateFor(month: string, rates: readonly FinanceRateDto[]): FinanceRateDto | null {
  let best: FinanceRateDto | null = null;
  for (const r of rates) if (r.month <= month && (best === null || r.month > best.month)) best = r;
  return best;
}

/** Piasters -> cents at a rate (piasters per dollar), and back. */
const egpToUsd = (piasters: number, rate: number): number => Math.round((piasters * 100) / rate);
export const usdToEgp = (cents: number, rate: number): number => Math.round((cents * rate) / 100);

const round1 = (n: number): number => Math.round(n * 10) / 10;

// ---------------------------------------------------------------- rows

type Row = Record<string, unknown>;

function expenseDto(r: Row): FinanceExpenseDto {
  return {
    id: String(r.id),
    title: String(r.title),
    category: String(r.category),
    kind: r.kind as ExpenseKind,
    amount: num(r.amount),
    currency: r.currency as FinanceCurrency,
    startsOn: String(r.starts_on),
    endsOn: r.ends_on === null || r.ends_on === undefined ? null : String(r.ends_on),
    note: r.note === null || r.note === undefined ? null : String(r.note),
    channel: isMarketingChannel(r.channel) ? r.channel : null,
    source: r.source === 'meter' ? 'meter' : 'owner',
    createdAt: new Date(num(r.created_at)).toISOString(),
    updatedAt: new Date(num(r.updated_at)).toISOString(),
  };
}

function categoryDto(r: Row): FinanceCategoryDto {
  return { id: String(r.id), nameEn: String(r.name_en), nameAr: String(r.name_ar), sort: num(r.sort), builtin: BUILTIN.includes(String(r.id)) };
}

const rateDto = (r: Row): FinanceRateDto => ({ month: String(r.month), egpPerUsd: num(r.egp_per_usd) });

// ---------------------------------------------------------------- summary

/** The month an approved payment counts in (the owner's calendar): the moment it was approved. */
const PAID_AT = sql.raw('coalesce(decided_at, updated_at)');
const paidMonth = (now: number) => localMonthSql(sql.raw('coalesce(decided_at, updated_at)'), now);

interface RawFinance {
  incomeByKind: Row[];
  paying: Row[];
  newPaying: Row[];
  active: Row[];
  expenses: Row[];
  rates: Row[];
  categories: Row[];
}

/** Everything the summary needs, in ONE database call (seven selects in one batch). */
async function readFinance(db: Db, months: readonly string[], now: number): Promise<RawFinance> {
  const first = months[0]!;
  const last = months[months.length - 1]!;
  const startMs = monthStartMs(first);
  const [incomeByKind, paying, newPaying, active, expenses, rates, categories] = await selectBatch(db, [
    sql`select ${paidMonth(now)} as m, kind, sum(case when kind = 'topup' then coalesce(topup_amount, amount) else amount end) as total
        from payment_requests where status = 'approved' and ${PAID_AT} >= ${startMs} group by 1, 2`,
    sql`select ${paidMonth(now)} as m, count(distinct user_id) as n from payment_requests where status = 'approved' and ${PAID_AT} >= ${startMs} group by 1`,
    sql`select m, count(*) as n from (
          select user_id, ${localMonthSql(sql`min(${PAID_AT})`, now)} as m from payment_requests where status = 'approved' group by user_id
        ) where m >= ${first} group by m`,
    sql`select m, count(distinct uid) as n from (
          select ${localMonthSql(sql.raw('e.occurred_at'), now)} as m, e.user_id as uid from usage_events e join users u on u.id = e.user_id where u.role = 'user' and e.occurred_at >= ${startMs}
          union all
          select ${localMonthSql(sql.raw('last_login_at'), now)} as m, id as uid from users where role = 'user' and last_login_at >= ${startMs}
        ) group by m`,
    sql`select * from finance_expenses where starts_on <= ${last + '-31'} and (ends_on is null or ends_on >= ${first + '-01'})`,
    sql`select month, egp_per_usd from finance_rates order by month`,
    sql`select id, name_en, name_ar, sort from finance_categories order by sort, id`,
  ]);
  return { incomeByKind: incomeByKind!, paying: paying!, newPaying: newPaying!, active: active!, expenses: expenses!, rates: rates!, categories: categories! };
}

const emptyIncome = (): FinanceIncomeByKind => Object.fromEntries(PAYMENT_KINDS.map((k) => [k, 0])) as FinanceIncomeByKind;

/** The numbers of the Finance tab for the last `months` months, in one currency. ONE database call. */
export async function getFinanceSummary(db: Db, nowMs: number, opts: { months: number; currency: FinanceCurrency }): Promise<FinanceSummaryResponse> {
  const months = lastMonths(nowMs, opts.months);
  const raw = await readFinance(db, months, nowMs);
  const { currency } = opts;

  const rates = raw.rates.map(rateDto);
  const expenses = raw.expenses.map(expenseDto);
  const countsByMonth = (rows: Row[]): Map<string, number> => new Map(rows.map((r) => [String(r.m), num(r.n)]));
  const paying = countsByMonth(raw.paying);
  const newPaying = countsByMonth(raw.newPaying);
  const active = countsByMonth(raw.active);
  const incomeRows = new Map<string, Map<string, number>>();
  for (const r of raw.incomeByKind) {
    const m = String(r.m);
    if (!incomeRows.has(m)) incomeRows.set(m, new Map());
    incomeRows.get(m)!.set(String(r.kind), num(r.total));
  }

  const out: FinanceMonthDto[] = months.map((month) => {
    const rate = rateFor(month, rates);
    const payingN = paying.get(month) ?? 0;
    const base = { month, rate, payingDentists: payingN, newPayingDentists: newPaying.get(month) ?? 0, activeDentists: active.get(month) ?? 0 };

    // Dollars are needed for the whole month in a USD view; without a rate there is nothing honest to show.
    if (currency === 'USD' && rate === null) {
      return { ...base, available: false, skippedExpenses: 0, income: emptyIncome(), incomeTotal: 0, expenses: [], expensesTotal: 0, profit: 0, keepPer100: null, avgIncomePerPayer: null, breakEvenDentists: null };
    }

    const income = emptyIncome();
    for (const kind of PAYMENT_KINDS) {
      const piasters = incomeRows.get(month)?.get(kind) ?? 0;
      income[kind as PaymentKind] = currency === 'USD' ? egpToUsd(piasters, rate!.egpPerUsd) : piasters;
    }
    const incomeTotal = PAYMENT_KINDS.reduce((sum, k) => sum + income[k as PaymentKind], 0);

    // Expenses that count this month; the meter's guess for the server group steps aside when the owner typed a real one.
    let counting = expenses.filter((e) => expenseCountsIn(e, month));
    if (counting.some((e) => e.source === 'owner' && e.category === SERVER_CATEGORY_ID)) counting = counting.filter((e) => e.source === 'owner' || e.category !== SERVER_CATEGORY_ID);
    const byCategory = new Map<string, number>();
    let skippedExpenses = 0;
    for (const e of counting) {
      let amount: number;
      if (e.currency === currency) amount = e.amount;
      else if (rate === null) {
        skippedExpenses += 1;
        continue;
      } else amount = currency === 'USD' ? egpToUsd(e.amount, rate.egpPerUsd) : usdToEgp(e.amount, rate.egpPerUsd);
      byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + amount);
    }
    const expenseList = [...byCategory].map(([categoryId, amount]) => ({ categoryId, amount }));
    const sortOf = new Map(raw.categories.map((c) => [String(c.id), num(c.sort)]));
    expenseList.sort((a, b) => (sortOf.get(a.categoryId) ?? 1e9) - (sortOf.get(b.categoryId) ?? 1e9) || a.categoryId.localeCompare(b.categoryId));
    const expensesTotal = expenseList.reduce((sum, e) => sum + e.amount, 0);
    const profit = incomeTotal - expensesTotal;

    return {
      ...base,
      available: true,
      skippedExpenses,
      income,
      incomeTotal,
      expenses: expenseList,
      expensesTotal,
      profit,
      keepPer100: incomeTotal > 0 ? round1((profit / incomeTotal) * 100) : null,
      avgIncomePerPayer: payingN > 0 ? Math.round(incomeTotal / payingN) : null,
      breakEvenDentists: payingN > 0 && incomeTotal > 0 ? Math.ceil((expensesTotal * payingN) / incomeTotal) : null,
    };
  });

  const usable = out.filter((m) => m.available);
  const totalIncome = usable.reduce((s, m) => s + m.incomeTotal, 0);
  const totalExpenses = usable.reduce((s, m) => s + m.expensesTotal, 0);
  const totals: FinanceTotalsDto = {
    income: totalIncome,
    expenses: totalExpenses,
    profit: totalIncome - totalExpenses,
    keepPer100: totalIncome > 0 ? round1(((totalIncome - totalExpenses) / totalIncome) * 100) : null,
  };
  return { currency, months: out, totals, categories: raw.categories.map(categoryDto), latestRate: rates.length > 0 ? rates[rates.length - 1]! : null };
}

// ---------------------------------------------------------------- expenses

export async function listExpenses(db: Db): Promise<FinanceExpenseDto[]> {
  const rows = await queryRows<Row>(db, sql`select * from finance_expenses order by starts_on desc, created_at desc, id`);
  return rows.map(expenseDto);
}

async function findExpense(db: Db, id: string): Promise<FinanceExpenseDto> {
  const [row] = await queryRows<Row>(db, sql`select * from finance_expenses where id = ${id}`);
  if (!row) throw new ApiError(404, 'not_found', 'Expense not found.');
  return expenseDto(row);
}

const snapshot = (e: FinanceExpenseDto) => ({ title: e.title, category: e.category, kind: e.kind, amount: e.amount, currency: e.currency, startsOn: e.startsOn, endsOn: e.endsOn, note: e.note, channel: e.channel });

/** A one-time expense has no end date. */
const endsOnOf = (input: ExpenseInput): string | null => (input.kind === 'once' ? null : (input.endsOn ?? null));

const categoryInvalid = () => new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'category', code: 'category_invalid' }]);

export async function createExpense(db: Db, ctx: AuditCtx, input: ExpenseInput): Promise<FinanceExpenseDto> {
  const id = randomUUID();
  const now = ctx.now;
  const ok = await runAtomic(db, [
    guardExists(db, sql`select 1 from finance_categories where id = ${input.category}`),
    db.run(
      sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, ends_on, note, channel, source, created_by, created_at, updated_at)
          values (${id}, ${input.title}, ${input.category}, ${input.kind}, ${input.amount}, ${input.currency}, ${input.startsOn}, ${endsOnOf(input)}, ${input.note ?? null}, ${input.channel ?? null}, 'owner', ${ctx.actorId}, ${now}, ${now})`,
    ),
    auditStmt(db, ctx, 'finance.expense.create', { type: 'finance_expense', id }, null, { ...input, endsOn: endsOnOf(input), note: input.note ?? null, channel: input.channel ?? null }),
  ]);
  if (!ok) throw categoryInvalid();
  return findExpense(db, id);
}

function assertEditable(e: FinanceExpenseDto): void {
  if (e.source === 'meter') throw new ApiError(409, 'meter_expense_locked', 'This line is filled by the usage meter. Type the real invoice as a new expense and it replaces this one.');
}

export async function updateExpense(db: Db, ctx: AuditCtx, id: string, input: ExpenseInput): Promise<FinanceExpenseDto> {
  const before = await findExpense(db, id);
  assertEditable(before);
  const ok = await runAtomic(db, [
    guardExists(db, sql`select 1 from finance_categories where id = ${input.category}`),
    guardExists(db, sql`select 1 from finance_expenses where id = ${id} and source = 'owner' and updated_at = ${Date.parse(before.updatedAt)}`),
    db.run(
      sql`update finance_expenses set title = ${input.title}, category = ${input.category}, kind = ${input.kind}, amount = ${input.amount}, currency = ${input.currency},
          starts_on = ${input.startsOn}, ends_on = ${endsOnOf(input)}, note = ${input.note ?? null}, channel = ${input.channel ?? null}, updated_at = ${ctx.now} where id = ${id}`,
    ),
    auditStmt(db, ctx, 'finance.expense.update', { type: 'finance_expense', id }, snapshot(before), { ...input, endsOn: endsOnOf(input), note: input.note ?? null, channel: input.channel ?? null }),
  ]);
  if (!ok) {
    // Someone else changed it between the read and the write (or the category is wrong): decide which.
    const [cat] = await queryRows<Row>(db, sql`select 1 as ok from finance_categories where id = ${input.category}`);
    if (!cat) throw categoryInvalid();
    throw new ApiError(409, 'concurrent_update', 'The expense was changed at the same moment. Please try again.');
  }
  return findExpense(db, id);
}

export interface DeleteExpenseResult {
  /** True when the row is gone; false when a recurring expense was only ended (its past months stay in the history). */
  removed: boolean;
  expense: FinanceExpenseDto | null;
}

/**
 * Remove an expense. One-time expenses, and recurring ones that have not started yet, are deleted. A recurring expense that has started is ENDED today
 * (`ends_on = today`), so the months it already counted in do not change.
 */
export async function deleteExpense(db: Db, ctx: AuditCtx, id: string): Promise<DeleteExpenseResult> {
  const before = await findExpense(db, id);
  assertEditable(before);
  const today = reportDay(ctx.now);
  const hard = before.kind === 'once' || before.startsOn > today;
  if (!hard && before.endsOn !== null && before.endsOn <= today) return { removed: false, expense: before };
  const stillThere = guardExists(db, sql`select 1 from finance_expenses where id = ${id} and updated_at = ${Date.parse(before.updatedAt)}`);
  const ok = await runAtomic(
    db,
    hard
      ? [stillThere, db.run(sql`delete from finance_expenses where id = ${id}`), auditStmt(db, ctx, 'finance.expense.delete', { type: 'finance_expense', id }, snapshot(before), null)]
      : [
          stillThere,
          db.run(sql`update finance_expenses set ends_on = ${today}, updated_at = ${ctx.now} where id = ${id}`),
          auditStmt(db, ctx, 'finance.expense.end', { type: 'finance_expense', id }, snapshot(before), { ...snapshot(before), endsOn: today }),
        ],
  );
  if (!ok) throw new ApiError(409, 'concurrent_update', 'The expense was changed at the same moment. Please try again.');
  return hard ? { removed: true, expense: null } : { removed: false, expense: await findExpense(db, id) };
}

// ---------------------------------------------------------------- rates

export async function getRate(db: Db, month: string): Promise<FinanceRateResponse> {
  const rows = await queryRows<Row>(db, sql`select month, egp_per_usd from finance_rates where month <= ${month} order by month desc limit 1`);
  const effective = rows[0] ? rateDto(rows[0]) : null;
  return { month, rate: effective && effective.month === month ? effective : null, effective };
}

export async function setRate(db: Db, ctx: AuditCtx, month: string, egpPerUsd: number): Promise<FinanceRateResponse> {
  const before = (await getRate(db, month)).rate;
  await runAtomic(db, [
    db.run(
      sql`insert into finance_rates (month, egp_per_usd, set_by, set_at) values (${month}, ${egpPerUsd}, ${ctx.actorId}, ${ctx.now})
          on conflict(month) do update set egp_per_usd = excluded.egp_per_usd, set_by = excluded.set_by, set_at = excluded.set_at`,
    ),
    auditStmt(db, ctx, 'finance.rate.set', { type: 'finance_rate', id: month }, before, { month, egpPerUsd }),
  ]);
  return getRate(db, month);
}

// ---------------------------------------------------------------- categories

export async function listCategories(db: Db): Promise<FinanceCategoryDto[]> {
  return (await queryRows<Row>(db, sql`select id, name_en, name_ar, sort from finance_categories order by sort, id`)).map(categoryDto);
}

/** Add an expense group of the owner's own (at most FINANCE_CUSTOM_CATEGORIES_MAX). A name already in use (English or Arabic, any case) is refused. */
export async function createCategory(db: Db, ctx: AuditCtx, input: CategoryInput): Promise<FinanceCategoryDto> {
  const nameEn = input.nameEn.trim();
  const nameAr = (input.nameAr ?? '').trim() || nameEn;
  const id = randomUUID();
  await optimistic(async () => {
    const all = await listCategories(db);
    const taken = (name: string) => all.some((c) => c.nameEn.toLowerCase() === name.toLowerCase() || c.nameAr.toLowerCase() === name.toLowerCase());
    if (taken(nameEn) || taken(nameAr)) throw new ApiError(409, 'category_exists', 'A group with this name already exists.');
    if (all.filter((c) => !c.builtin).length >= FINANCE_CUSTOM_CATEGORIES_MAX) throw new ApiError(409, 'category_limit', `You can add up to ${FINANCE_CUSTOM_CATEGORIES_MAX} groups of your own.`);
    const sort = Math.max(0, ...all.map((c) => c.sort)) + 10;
    const ok = await runAtomic(db, [
      guard(db, sql`(select count(*) from finance_categories) = ${all.length}`),
      db.run(sql`insert into finance_categories (id, name_en, name_ar, sort) values (${id}, ${nameEn}, ${nameAr}, ${sort})`),
      auditStmt(db, ctx, 'finance.category.create', { type: 'finance_category', id }, null, { nameEn, nameAr, sort }),
    ]);
    return ok ? true : RETRY;
  });
  return (await listCategories(db)).find((c) => c.id === id)!;
}

// ---------------------------------------------------------------- usage meter hook

const meterId = (month: string) => `${METER_ID_PREFIX}${month}`;

/**
 * The "Server and tools" line the usage meter filled for `month` (`YYYY-MM`), or null when it has not. It counts in the summary until the owner types a real
 * "Server and tools" expense for that month; then the typed one wins.
 */
export async function serverCostLine(db: Db, month: string): Promise<FinanceExpenseDto | null> {
  const [row] = await queryRows<Row>(db, sql`select * from finance_expenses where source = 'meter' and category = ${SERVER_CATEGORY_ID} and starts_on = ${month + '-01'}`);
  return row ? expenseDto(row) : null;
}

/**
 * For the usage meter's scheduled job: set the month's guessed server cost, in US dollars (a decimal number, e.g. 12.34). One row per month; a repeat with the
 * same amount changes nothing and writes no audit row. Returns true when something was written.
 */
export async function upsertMeterExpense(db: Db, month: string, amountUsd: number, nowMs: number = Date.now()): Promise<boolean> {
  const cents = Math.round(amountUsd * 100);
  if (!Number.isFinite(cents) || cents <= 0) return false;
  const before = await serverCostLine(db, month);
  if (before && before.amount === cents) return false;
  const id = meterId(month);
  const ctx: AuditCtx = { actorId: null, now: nowMs };
  await runAtomic(db, [
    db.run(
      sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, ends_on, note, source, created_by, created_at, updated_at)
          values (${id}, 'Server and tools (usage meter)', ${SERVER_CATEGORY_ID}, 'once', ${cents}, 'USD', ${month + '-01'}, null, 'Filled by the usage meter until the real invoice is typed.', 'meter', null, ${nowMs}, ${nowMs})
          on conflict(id) do update set amount = excluded.amount, updated_at = excluded.updated_at`,
    ),
    auditStmt(db, ctx, 'finance.meter.upsert', { type: 'finance_expense', id }, before ? { amount: before.amount } : null, { amount: cents, currency: 'USD', month }),
  ]);
  return true;
}

// ---------------------------------------------------------------- CSV export

/** A number is written as it is (a negative profit must stay a number in Excel); text goes through the formula-safe cell. */
const cell = (value: unknown): string => (typeof value === 'number' && Number.isFinite(value) ? String(value) : csvCell(value));
const line = (values: readonly unknown[]): string => values.map(cell).join(',');
const major = (minor: number): number => Math.round(minor) / 100;

/** Month rows, then a blank line, then the expense list. Money is in whole units (pounds / dollars with two decimals), UTF-8 with a BOM so Excel reads Arabic. */
export function financeCsv(summary: FinanceSummaryResponse, expenses: readonly FinanceExpenseDto[]): string {
  const cur = summary.currency;
  const names = new Map(summary.categories.map((c) => [c.id, c.nameEn]));
  const header = [
    'Month',
    `Currency`,
    'Exchange rate (EGP per 1 USD)',
    'Income: plans',
    'Income: extra-case packs',
    'Income: wallet top-ups',
    'Income: total',
    ...summary.categories.map((c) => `Expenses: ${c.nameEn}`),
    'Expenses: total',
    'Profit',
    'You keep from every 100',
    'Paying dentists',
    'New paying dentists',
    'Active dentists',
    'Break-even paying dentists',
    'Month available',
  ];
  const rows = summary.months.map((m) => [
    m.month,
    cur,
    m.rate ? major(m.rate.egpPerUsd) : '',
    major(m.income.plan),
    major(m.income.pack),
    major(m.income.topup),
    major(m.incomeTotal),
    ...summary.categories.map((c) => major(m.expenses.find((e) => e.categoryId === c.id)?.amount ?? 0)),
    major(m.expensesTotal),
    major(m.profit),
    m.keepPer100 ?? '',
    m.payingDentists,
    m.newPayingDentists,
    m.activeDentists,
    m.breakEvenDentists ?? '',
    m.available ? 'yes' : 'no (no exchange rate)',
  ]);
  const expenseHeader = ['Expense', 'Group', 'Repeats', 'Amount', 'Currency', 'Starts on', 'Ends on', 'Note', 'Filled by'];
  const expenseRows = expenses.map((e) => [e.title, names.get(e.category) ?? e.category, e.kind, major(e.amount), e.currency, e.startsOn, e.endsOn ?? '', e.note ?? '', e.source === 'meter' ? 'usage meter' : 'owner']);
  return `\uFEFF${[line(header), ...rows.map(line), '', line(['Expenses']), line(expenseHeader), ...expenseRows.map(line)].join('\r\n')}\r\n`;
}
