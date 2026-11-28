import { localDay } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  breakEvenStatus,
  buildExpenseInput,
  buildRateInput,
  canEnd,
  changePercent,
  costPerActiveDentist,
  emptyExpenseForm,
  expenseRows,
  formFromExpense,
  formatCompact,
  formatMoney,
  formatPlainAmount,
  formatRate,
  keepMinor,
  latestMonths,
  monthLabel,
  parseCurrency,
  parseFinanceRange,
  sortExpenses,
  statementOf,
  todayIso,
} from './financeLogic';
import { EXPENSES, makeFinanceSummary } from './finance/fixture';

const flat = (s: string) => s.replace(/\s/g, ' ');

describe('Finance money in both currencies', () => {
  it('pounds go through the console helper, dollars are written with a dollar sign; cents show only when there are some', () => {
    expect(flat(formatMoney(1_840_000, 'EGP', 'en'))).toContain('18,400');
    expect(flat(formatMoney(1_840_000, 'EGP', 'en'))).toContain('EGP');
    expect(formatMoney(485_000, 'USD', 'en')).toBe('$4,850');
    expect(formatMoney(485_050, 'USD', 'en')).toBe('$4,850.50');
    expect(formatMoney(-12_000, 'USD', 'en')).toBe('-$120');
  });

  it('Arabic uses Arabic digits in both currencies', () => {
    expect(formatMoney(1_840_000, 'EGP', 'ar')).toMatch(/[0-9]/);
    expect(formatMoney(1_840_000, 'USD', 'ar')).toMatch(/[0-9]/);
    expect(formatPlainAmount(1_840_000, 'ar')).toMatch(/^[0-9,]+$/);
  });

  it('plain amounts have no currency sign, compact ones are short, a rate has two decimals', () => {
    expect(formatPlainAmount(1_840_000, 'en')).toBe('18,400');
    expect(formatPlainAmount(1_840_050, 'en')).toBe('18,400.50');
    expect(formatCompact(1_840_000, 'en')).toBe('18.4K');
    expect(formatCompact(95_000, 'en')).toBe('950');
    expect(formatRate(4850, 'en')).toBe('48.50');
  });

  it('"you keep from every 100" is turned into minor units so it prints like money', () => {
    expect(keepMinor(66.6)).toBe(6660);
    expect(flat(formatMoney(keepMinor(66.6), 'EGP', 'en'))).toContain('66.60');
  });
});

describe('Finance months, ranges and the remembered currency', () => {
  it('month names follow the language and never shift with the time zone', () => {
    expect(monthLabel('2026-08', 'en', 'short')).toBe('Aug');
    expect(monthLabel('2026-08', 'en', 'long')).toBe('August');
    expect(monthLabel('2026-08', 'en', 'longYear')).toBe('August 2026');
    expect(monthLabel('2026-01', 'ar', 'long')).not.toMatch(/[a-z]/i);
    expect(monthLabel('2026-12', 'en', 'short')).toBe('Dec');
  });

  it('only 3, 6 or 12 months are accepted (6 otherwise); the currency is EGP unless USD was chosen', () => {
    expect(parseFinanceRange('3')).toBe(3);
    expect(parseFinanceRange('12')).toBe(12);
    expect(parseFinanceRange('7')).toBe(6);
    expect(parseFinanceRange(null)).toBe(6);
    expect(parseCurrency('USD')).toBe('USD');
    expect(parseCurrency('EUR')).toBe('EGP');
    expect(parseCurrency(null)).toBe('EGP');
  });

  it("today is the day on the owner's own calendar (his device zone), not the UTC day", () => {
    for (const t of [Date.UTC(2026, 9, 12, 23, 59), Date.UTC(2026, 9, 12, 0, 1), Date.UTC(2026, 9, 29, 21, 0)]) expect(todayIso(t)).toBe(localDay(t, userTimeZone()));
  });
});

describe('Finance tiles and figures', () => {
  const summary = makeFinanceSummary();
  const { latest, previous } = latestMonths(summary);

  it('the newest month and the one before', () => {
    expect(latest?.month).toBe('2026-10');
    expect(previous?.month).toBe('2026-09');
    expect(latestMonths({ ...summary, months: [] })).toEqual({ latest: null, previous: null });
  });

  it('change against the month before is measured against its size, also for a profit that was a loss', () => {
    expect(changePercent(1840, 1640)).toBe(12.2);
    expect(changePercent(50, -100)).toBe(150);
    expect(changePercent(-150, -100)).toBe(-50);
    expect(changePercent(5, 0)).toBeNull();
    expect(changePercent(0, 0)).toBe(0);
  });

  it("expense groups are listed biggest first with their names in the viewer's language", () => {
    const rows = expenseRows(latest!, summary.categories, 'en');
    expect(rows.map((r) => r.name)).toEqual(['Marketing', 'Tools and subscriptions', 'Server']);
    expect(expenseRows(latest!, summary.categories, 'ar')[0]!.name).toBe('التسويق');
  });

  it('what one active dentist costs: the server group over the active dentists, nothing when nobody was active', () => {
    expect(costPerActiveDentist(latest!)).toBe(155);
    expect(costPerActiveDentist({ ...latest!, activeDentists: 0 })).toBeNull();
  });

  it('where the paying dentists stand against break-even', () => {
    expect(breakEvenStatus(184, 62)).toBe('above');
    expect(breakEvenStatus(70, 62)).toBe('close');
    expect(breakEvenStatus(50, 62)).toBe('below');
    expect(breakEvenStatus(50, null)).toBe('unknown');
  });
});

describe('the monthly statement', () => {
  it("lists only the groups that have something, in the owner's order", () => {
    const s = statementOf(makeFinanceSummary(), 'en');
    expect(s.groups.map((g) => g.id)).toEqual(['server', 'marketing', 'tools-1']);
    expect(s.months).toHaveLength(6);
  });
});

describe('the expense form', () => {
  const form = { ...emptyExpenseForm('2026-10-12', 'EGP', 'marketing'), title: ' Ads ', amount: '3,000.50', kind: 'monthly' as const };

  it('builds the request body in minor units, trims, and turns empty optional fields into null', () => {
    const built = buildExpenseInput(form);
    expect(built).toEqual({ ok: true, input: { title: 'Ads', category: 'marketing', kind: 'monthly', amount: 300_050, currency: 'EGP', startsOn: '2026-10-12', endsOn: null, note: null } });
  });

  it('Arabic digits are understood', () => {
    const built = buildExpenseInput({ ...form, amount: '٢٥٠' });
    expect(built.ok && built.input.amount).toBe(25_000);
  });

  it("names the problem per field with the shared schema's codes", () => {
    const codes = (patch: Partial<typeof form>) => {
      const r = buildExpenseInput({ ...form, ...patch });
      return r.ok ? {} : r.errors;
    };
    expect(codes({ title: '   ' })).toEqual({ title: 'title_required' });
    expect(codes({ title: 'x'.repeat(81) })).toEqual({ title: 'title_too_long' });
    expect(codes({ category: '' })).toEqual({ category: 'category_required' });
    expect(codes({ amount: '' })).toEqual({ amount: 'amount_invalid' });
    expect(codes({ amount: '0' })).toEqual({ amount: 'amount_invalid' });
    expect(codes({ amount: '12.345' })).toEqual({ amount: 'amount_invalid' });
    expect(codes({ startsOn: '2026-02-30' })).toEqual({ startsOn: 'date_invalid' });
    expect(codes({ endsOn: '2026-10-01' })).toEqual({ endsOn: 'ends_before_start' });
    expect(codes({ note: 'n'.repeat(201) })).toEqual({ note: 'note_too_long' });
  });

  it('an expense goes back into the form as the owner would type it', () => {
    const e = EXPENSES.find((x) => x.id === 'exp-mail')!;
    expect(formFromExpense(e)).toMatchObject({ title: 'E-mail service', amount: '1000', kind: 'monthly', currency: 'EGP', endsOn: '' });
    expect(formFromExpense(EXPENSES.find((x) => x.id === 'exp-design')!)).toMatchObject({ amount: '15', currency: 'USD', endsOn: '2026-08-31' });
  });

  it('a rate is pounds with up to two decimals between 1 and 1,000', () => {
    expect(buildRateInput('48.50')).toEqual({ ok: true, egpPerUsd: 4850 });
    expect(buildRateInput('٤٨٫٥')).toEqual({ ok: true, egpPerUsd: 4850 });
    for (const bad of ['', 'abc', '0.5', '1001', '48.555']) expect(buildRateInput(bad)).toEqual({ ok: false, error: 'rate_invalid' });
  });
});

describe('the expense list', () => {
  it("only a running, repeating, owner-typed expense can be ended; the usage meter's line never", () => {
    const by = (id: string) => EXPENSES.find((e) => e.id === id)!;
    expect(canEnd(by('exp-mail'), '2026-10-12')).toBe(true);
    expect(canEnd(by('exp-domain'), '2026-10-12')).toBe(true);
    expect(canEnd(by('exp-design'), '2026-10-12')).toBe(false); // already ended
    expect(canEnd(by('meter-2026-10'), '2026-10-12')).toBe(false);
    expect(canEnd({ ...by('exp-ads'), startsOn: '2026-11-01' }, '2026-10-12')).toBe(false); // not started: delete it instead
    expect(canEnd({ ...by('exp-ads'), kind: 'once' }, '2026-10-12')).toBe(false);
  });

  it("the owner's own lines come first (newest start first), the meter's after them", () => {
    expect(sortExpenses(EXPENSES).map((e) => e.id)).toEqual(['exp-design', 'exp-ads', 'exp-domain', 'exp-mail', 'meter-2026-10']);
  });
});

describe('money for a glance: whole pounds, cents only where they matter', () => {
  it('rounds to whole pounds or dollars, and keeps the cents of a small cost', async () => {
    const { formatMoneyAuto, formatMoneyRound } = await import('./financeLogic');
    expect(formatMoneyRound(116_333, 'EGP', 'en').replace(/\u00a0/g, ' ')).toBe('EGP 1,163');
    expect(formatMoneyRound(1_999_950, 'EGP', 'en').replace(/\u00a0/g, ' ')).toBe('EGP 20,000');
    expect(formatMoneyAuto(9_518, 'EGP', 'en').replace(/\u00a0/g, ' ')).toBe('EGP 95');
    expect(formatMoneyAuto(933, 'EGP', 'en').replace(/\u00a0/g, ' ')).toBe('EGP 9.33');
    expect(formatMoneyAuto(1_999, 'EGP', 'en').replace(/\u00a0/g, ' ')).toBe('EGP 19.99');
    expect(formatMoneyAuto(-48_000, 'USD', 'en')).toBe('-$480');
  });
});
