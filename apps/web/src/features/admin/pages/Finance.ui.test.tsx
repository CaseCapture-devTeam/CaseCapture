import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse, FinanceSummaryResponse, StaffRole } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';
import { ConfirmHost, ToastHost } from '@/ui/overlays';

const summary = vi.fn();
const expensesList = vi.fn();
const createExpense = vi.fn();
const updateExpense = vi.fn();
const deleteExpense = vi.fn();
const setRate = vi.fn();
const createCategory = vi.fn();
const exportCsv = vi.fn();
const facts = vi.fn();
const saveBlob = vi.fn();
vi.mock('../api', () => ({
  adminApi: {
    me: vi.fn(),
    finance: {
      summary: (...a: unknown[]) => summary(...a),
      expenses: (...a: unknown[]) => expensesList(...a),
      createExpense: (...a: unknown[]) => createExpense(...a),
      updateExpense: (...a: unknown[]) => updateExpense(...a),
      deleteExpense: (...a: unknown[]) => deleteExpense(...a),
      setRate: (...a: unknown[]) => setRate(...a),
      createCategory: (...a: unknown[]) => createCategory(...a),
      exportCsv: (...a: unknown[]) => exportCsv(...a),
      facts: (...a: unknown[]) => facts(...a),
    },
  },
  saveBlob: (...a: unknown[]) => saveBlob(...a),
}));

import { useAdmin } from '../access';
import { CURRENCY_KEY, todayIso } from '../financeLogic';
import { EXPENSES, emptyFinanceSummary, makeFinanceSummary } from '../finance/fixture';
import { makeFacts } from '../finance/smartFixture';
import Finance from './Finance';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function setRole(role: StaffRole) {
  useAdmin.setState({ status: 'ready', me: { user: { id: 'u1', name: 'Owner', email: 'o@example.com', phone: '+201000000001', role }, role, permissions: ['overview.view'], mfa: { enabled: true } } as AdminMeResponse });
}

/** Answers the summary for whatever currency and range the page asks for. */
const answer = (make: (currency: 'EGP' | 'USD', months: number) => FinanceSummaryResponse) => summary.mockImplementation(async (months: number, currency: 'EGP' | 'USD') => make(currency, months));

beforeEach(async () => {
  window.localStorage.clear();
  for (const fn of [summary, expensesList, createExpense, updateExpense, deleteExpense, setRate, createCategory, exportCsv, facts, saveBlob]) fn.mockReset();
  facts.mockResolvedValue(makeFacts());
  answer((currency, months) => makeFinanceSummary({ currency, months }));
  expensesList.mockResolvedValue({ expenses: EXPENSES });
  await i18n.changeLanguage('en');
  setRole('owner');
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 768px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
  document.body.innerHTML = '';
});

const tick = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));

async function show(initial = '/admin/finance') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <Finance />
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await tick();
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const text = (el: ParentNode | null | undefined) => norm((el as HTMLElement | null)?.textContent);
const $ = <T extends HTMLElement = HTMLElement>(sel: string, scope: ParentNode = document) => scope.querySelector<T>(sel);
const tile = (id: string) => $(`[data-tile="${id}"]`)!;
const figure = (id: string) => $(`[data-figure="${id}"]`)!;
const part = (id: string) => $(`[data-finance="${id}"]`);
const dialog = () => $('[role="dialog"][data-state="open"]');
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll<HTMLElement>('button')];
const byText = (label: string | RegExp, scope: ParentNode = document) => buttons(scope).find((b) => (typeof label === 'string' ? norm(b.textContent) === label : label.test(norm(b.textContent))));
const byLabel = (label: string, scope: ParentNode = document) => scope.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const click = async (el: HTMLElement | undefined | null) => {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => el!.click());
};
async function write(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function choose(el: HTMLSelectElement, value: string) {
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const radio = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => norm(r.textContent) === label);

describe('Finance: loading, errors and who may open it', () => {
  it('shows a loading state first, with the currency and month switches already usable', async () => {
    summary.mockReturnValue(new Promise(() => undefined));
    await show();
    expect($('[aria-busy]')).not.toBeNull();
    expect($('h1')?.textContent).toBe('Finance');
    expect([...document.querySelectorAll('[role="radio"]')].map((r) => norm(r.textContent))).toEqual(['EGP', 'USD', '3 months', '6 months', '12 months', 'Overview', 'Decisions', 'One dentist', 'Forecast', 'Goals']);
  });

  it('shows an error with Try again and recovers', async () => {
    summary.mockRejectedValueOnce(new Error('boom')).mockImplementation(async () => makeFinanceSummary());
    await show();
    expect($('[role="alert"]')).not.toBeNull();
    expect(text(document.body)).toContain('Couldn’t load this page');
    await click(byText('Try again'));
    await tick();
    expect($('[role="alert"]')).toBeNull();
    expect(summary).toHaveBeenCalledTimes(2);
    expect(text(document.body)).toContain('Income this month');
  });

  it('keeps the numbers when a refresh fails and offers Try again above them', async () => {
    await show();
    summary.mockRejectedValueOnce(new ApiError(0, 'offline'));
    await click(radio('3 months'));
    await tick();
    expect(text(document.body)).toContain('Income this month');
    expect($('[role="alert"]')).not.toBeNull();
  });

  it('is for the owner only: anybody else sees "no access" and nothing is asked of the server', async () => {
    setRole('manager');
    await show();
    expect(text(document.body)).toContain('You don’t have access to this');
    expect(summary).not.toHaveBeenCalled();
    expect(expensesList).not.toHaveBeenCalled();
  });

  it('a brand-new account: the tiles say nothing came in yet, the chart says what to do', async () => {
    answer((currency) => emptyFinanceSummary(currency));
    expensesList.mockResolvedValue({ expenses: [] });
    await show();
    expect(text(tile('income'))).toContain('Nothing received yet');
    expect(text(document.body)).toContain('Nothing here yet. Income appears when you approve a payment');
    expect(text(part('income-list'))).toContain('No payment was approved in October yet.');
    expect(text(part('money-list'))).toContain('No expenses count in October. Add the first one.');
    expect(text(part('expense-list'))).toContain('No expenses yet.');
    expect(text(tile('keep'))).toContain('No income yet this month');
  });
});

describe('Finance page in English', () => {
  it('asks for six months in pounds first and shows the four tiles with their changes against the month before', async () => {
    await show();
    expect(summary).toHaveBeenCalledWith(6, 'EGP');
    expect(text(tile('income'))).toContain('Income this month');
    expect(text(tile('income'))).toContain('EGP 18,400');
    expect(text(tile('income'))).toContain('184 paying dentists');
    expect(text(tile('income'))).toContain('+12.2%');
    expect(text(tile('expenses'))).toContain('EGP 6,150');
    expect(text(tile('expenses'))).toContain('+2.5%');
    expect(text(tile('expenses'))).toContain('Biggest: Marketing');
    // spending going up is not good news: the badge is red, not green
    expect(tile('expenses').querySelector('.bg-danger-soft')).not.toBeNull();
    expect(tile('income').querySelector('.bg-ok-soft')).not.toBeNull();
    expect(text(tile('profit'))).toContain('Profit this month');
    expect(text(tile('profit'))).toContain('EGP 12,250');
    expect(text(tile('profit'))).toContain('Income minus expenses');
    expect(text(tile('keep'))).toContain('You keep from every 100 EGP');
    expect(text(tile('keep'))).toContain('EGP 66.60');
  });

  it('the six-month chart has a table for screen readers with every month in pounds', async () => {
    await show();
    const chart = part('chart')!;
    const rows = [...chart.querySelectorAll('table tbody tr')].map((r) => [...r.children].map((c) => norm(c.textContent)));
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual(['May 2026', 'EGP 9,200', 'EGP 5,100', 'EGP 4,100']);
    expect(rows[5]).toEqual(['October 2026', 'EGP 18,400', 'EGP 6,150', 'EGP 12,250']);
    expect(chart.querySelector('svg[role="img"] title')?.textContent).toBe('The last 6 months at a glance');
    expect(text(document.body)).toContain('Income, expenses and profit for each month, in EGP.');
  });

  it('says where the income came from and where the money went, in plain words', async () => {
    await show();
    const income = text(part('income-list'));
    expect(income).toContain('Where the income came from');
    expect(income).toContain('Plans');
    expect(income).toContain('Extra-case packs');
    expect(income).toContain('Wallet top-ups');
    expect(income).toContain('EGP 13,800');
    expect(income).toContain('EGP 3,600');
    const money = text(part('money-list'));
    expect(money).toContain('Tools and subscriptions');
    expect(money).toContain('EGP 3,000');
    expect(money).toContain('EGP 6,150');
  });

  it('three small figures: what a paying dentist brings, what an active one costs, and break-even', async () => {
    await show();
    expect(text(figure('brings'))).toContain('EGP 100');
    expect(text(figure('brings'))).toContain('a month, on average');
    expect(text(figure('costs'))).toContain('EGP 1.55');
    expect(text(figure('costs'))).toContain('a month on the server');
    expect(text(figure('breakEven'))).toContain('62 paying dentists');
    expect(text(figure('breakEven'))).toContain('you have 184');
    expect(text(figure('breakEven'))).toContain('Well above');
  });

  it('the monthly statement is folded and opens to the month-by-month table', async () => {
    await show();
    const fold = $('[data-fold="finance-statement"]')!;
    expect(fold.querySelector('table')).toBeNull();
    await click(fold.querySelector('button'));
    const table = fold.querySelector('table')!;
    const row = (label: string) => [...table.querySelectorAll('tbody tr')].find((r) => norm(r.firstElementChild?.textContent) === label)!;
    expect([...table.querySelectorAll('thead th')].map((c) => norm(c.textContent))).toEqual(['Amounts in EGP', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct']);
    expect([...row('Total income').children].map((c) => norm(c.textContent))).toEqual(['Total income', '9,200', '11,000', '12,600', '14,100', '16,400', '18,400']);
    expect([...row('Total expenses').children].at(-1)?.textContent).toBe('6,150');
    expect([...row('Profit').children].at(-1)?.textContent).toBe('12,250');
    expect([...row('Marketing').children].at(-1)?.textContent).toBe('3,000');
    expect([...row('Paying dentists').children].at(-1)?.textContent).toBe('184');
  });

  it('ends with the one plain sentence and the Excel line', async () => {
    await show();
    expect(text(part('footer'))).toBe('A management view, not tax accounting. Top-ups count when the money arrives.');
    expect(text(part('download'))).toContain('Download as Excel');
    expect(text(part('download'))).toContain('casecapture-finance.csv');
  });

  it('a month of loss shows the profit in the danger colour AND says "Loss"', async () => {
    answer((currency, months) => {
      const s = makeFinanceSummary({ currency, months });
      const last = s.months.at(-1)!;
      s.months[s.months.length - 1] = { ...last, profit: -250_000, keepPer100: -13.6 };
      return s;
    });
    await show();
    expect(tile('profit').querySelector('.text-danger')).not.toBeNull();
    expect(text(tile('profit'))).toContain('Loss: You spent more than you received');
    expect(text(tile('profit'))).toMatch(/-EGP 2,500/);
    expect(text(tile('keep'))).toContain('-EGP 13.60');
    expect(part('chart')!.querySelector('table tbody tr:last-child td:last-child')?.textContent).toContain('(loss)');
  });
});

describe('Finance page in Arabic', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  it('reads right to left with Arabic words and digits everywhere', async () => {
    await show();
    expect(i18n.dir()).toBe('rtl');
    expect($('h1')?.textContent).toBe('المالية');
    expect(text(tile('income'))).toContain('الدخل هذا الشهر');
    expect(text(tile('income'))).toMatch(/[٠-٩]/);
    expect(text(tile('income'))).toContain('١٨٤ طبيبًا يدفعون');
    expect(text(tile('expenses'))).toContain('الأكبر: التسويق');
    expect(text(tile('keep'))).toContain('ما تحتفظ به من كل 100 EGP');
    expect([...document.querySelectorAll('[role="radio"]')].map((r) => norm(r.textContent)).slice(2, 5)).toEqual(['٣ أشهر', '٦ أشهر', '١٢ شهرًا']);
    expect(part('chart')!.querySelector('svg title')?.textContent).toBe('آخر ٦ أشهر في لمحة');
    expect(text(part('income-list'))).toContain('شحن الرصيد');
    expect(text(part('money-list'))).toContain('الأدوات والاشتراكات');
    expect(text(figure('breakEven'))).toContain('٦٢ طبيبًا يدفعون');
    expect(text(figure('breakEven'))).toContain('أعلى بكثير');
    expect(text(part('footer'))).toBe('عرض للإدارة وليس محاسبة ضريبية. تُحسب عمليات الشحن عند وصول المال.');
    expect(text(part('download'))).toContain('تنزيل كملف Excel');
    expect(text(document.body)).not.toMatch(/console\.finance/);
  });

  it('the chart table, the statement and the expense list are in Arabic too', async () => {
    await show();
    const first = part('chart')!.querySelector('table tbody tr')!;
    expect(norm(first.firstElementChild?.textContent)).toMatch(/مايو/);
    const fold = $('[data-fold="finance-statement"]')!;
    await click(fold.querySelector('button'));
    expect(text(fold)).toContain('إجمالي الدخل');
    expect(text(fold)).toContain('الكشف الشهري');
    const meter = $('[data-expense="meter-2026-10"]')!;
    expect(text(meter)).toContain('يُملأ من الاستخدام؛ اكتب الفاتورة الحقيقية لتحلّ محله.');
  });
});

describe('Finance: the currency and the months', () => {
  it('switching to dollars asks for dollars, writes dollars and is remembered on this device', async () => {
    await show();
    await click(radio('USD'));
    await tick();
    expect(summary).toHaveBeenLastCalledWith(6, 'USD');
    expect(window.localStorage.getItem(CURRENCY_KEY)).toBe('USD');
    expect(text(tile("income"))).toContain("$379.38"); // 18,400 EGP at 48.50
    expect(text(tile('keep'))).toContain('You keep from every 100 USD');
    act(() => root?.unmount());
    host?.remove();
    await show();
    expect(summary).toHaveBeenLastCalledWith(6, 'USD');
    expect(radio('USD')?.getAttribute('aria-checked')).toBe('true');
  });

  it('switching the months asks again with 3 or 12', async () => {
    await show();
    await click(radio('3 months'));
    await tick();
    expect(summary).toHaveBeenLastCalledWith(3, 'EGP');
    await click(radio('12 months'));
    await tick();
    expect(summary).toHaveBeenLastCalledWith(12, 'EGP');
  });

  it('shows the rate line with its month and a pencil that changes it', async () => {
    answer((currency, months) => makeFinanceSummary({ currency, months }));
    await show();
    expect(text(part('rate-line'))).toContain('Rate: 1 USD = 48.50 EGP (from August 2026)');
    setRate.mockResolvedValue({});
    await click(byLabel('Change the rate'));
    expect(dialog()).not.toBeNull();
    const input = byId<HTMLInputElement>('dialog-rate');
    expect(input.value).toBe('48.50');
    await write(input, '51.25');
    await click(byText('Save rate', dialog()!));
    expect(setRate).toHaveBeenCalledWith('2026-10', 5125);
    await tick();
    expect(summary.mock.calls.length).toBeGreaterThanOrEqual(2); // every number is asked for again
  });
});

describe('Finance: a dollar month with no rate', () => {
  beforeEach(() => {
    window.localStorage.setItem(CURRENCY_KEY, 'USD');
    answer((currency, months) => makeFinanceSummary({ currency, months, rateFrom: '2026-08' }));
  });

  it('says "no rate for this month" in the chart, the statement and the callout, and the months with a rate still show', async () => {
    await show();
    const callout = part('no-rate')!;
    expect(text(callout)).toContain('No rate for May 2026');
    const rows = [...part('chart')!.querySelectorAll('table tbody tr')].map((r) => text(r));
    expect(rows[0]).toContain('May 2026');
    expect(rows[0]).toContain('no rate for this month');
    expect(rows[3]).toContain('August 2026');
    expect(rows[3]).toContain('$');
    const fold = $('[data-fold="finance-statement"]')!;
    await click(fold.querySelector('button'));
    expect(text(fold.querySelector('thead'))).toContain('No rate');
    expect(text(tile("income"))).toContain("$379.38");
  });

  it('typing the rate right there saves it for that month and asks for the numbers again', async () => {
    setRate.mockResolvedValue({});
    await show();
    const input = byId<HTMLInputElement>('inline-rate');
    await write(input, '48.50');
    const before = summary.mock.calls.length;
    await click(byText('Save rate', part('no-rate')!));
    expect(setRate).toHaveBeenCalledWith('2026-05', 4850);
    await tick();
    expect(summary.mock.calls.length).toBeGreaterThan(before);
    expect(expensesList.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('refuses a rate that is not a sensible number, in words, without asking the server', async () => {
    await show();
    await write(byId<HTMLInputElement>('inline-rate'), '0.5');
    await click(byText('Save rate', part('no-rate')!));
    expect(setRate).not.toHaveBeenCalled();
    expect(text(part('no-rate'))).toContain('Enter a rate between 1 and 1,000 EGP, like 48.50.');
  });

  it('shows the server\'s own sentence when saving the rate fails', async () => {
    setRate.mockRejectedValue(new ApiError(0, 'offline'));
    await show();
    await write(byId<HTMLInputElement>('inline-rate'), '48.5');
    await click(byText('Save rate', part('no-rate')!));
    await tick();
    expect(text(part('no-rate'))).toContain('offline');
  });

  it('with no rate at all every tile says so, the rate line asks for one and the price helper waits for it', async () => {
    answer((currency, months) => makeFinanceSummary({ currency, months, rateFrom: null }));
    await show();
    expect(text(part('rate-line'))).toContain('No dollar rate yet.');
    for (const id of ['income', 'expenses', 'profit', 'keep']) expect(text(tile(id))).toContain('No rate for this month');
    expect(text(figure('breakEven'))).toContain('No rate for this month');
    expect(text(part('price-helper'))).toContain('Set the dollar rate first');
  });

  it('in pounds, dollar expenses left out are mentioned instead', async () => {
    window.localStorage.setItem(CURRENCY_KEY, 'EGP');
    answer((currency, months) => {
      const s = makeFinanceSummary({ currency, months });
      s.months[2] = { ...s.months[2]!, skippedExpenses: 1500 };
      return s;
    });
    await show();
    expect(text(document.body)).toContain('Dollar expenses worth $15 are left out of the pounds view because there is no rate yet.');
  });
});

describe('Finance: the expense list', () => {
  it('lists what was typed with how often, group and dates, and the usage meter line is locked and explained', async () => {
    await show();
    const mail = $('[data-expense="exp-mail"]')!;
    expect(text(mail)).toContain('E-mail service');
    expect(text(mail)).toContain('Every month');
    expect(text(mail)).toContain('Group: Tools and subscriptions');
    expect(text(mail)).toContain('from 1 Jan 2026');
    expect(text(mail)).toContain('EGP 1,000');
    expect(byLabel('Edit E-mail service', mail)).not.toBeNull();
    expect(byLabel('End E-mail service', mail)).not.toBeNull();
    expect(byLabel('Delete E-mail service', mail)).not.toBeNull();
    expect(text($('[data-expense="exp-design"]'))).toContain('Ended');
    expect(text($('[data-expense="exp-design"]'))).toContain('$15');
    expect(byLabel('End Design tool')).toBeNull(); // already ended

    const meter = $('[data-expense="meter-2026-10"]')!;
    expect(text(meter)).toContain('Filled from usage');
    expect(text(meter)).toContain('Filled in from usage; type the real invoice to replace it.');
    expect(meter.querySelector('[aria-label="Locked"]')).not.toBeNull();
    for (const verb of ['Edit', 'End', 'Delete']) expect(byLabel(`${verb} Server and tools (usage meter)`, meter)).toBeNull();
    // the owner's own lines come before the meter's
    const order = [...document.querySelectorAll('[data-expense]')].map((e) => e.getAttribute('data-expense'));
    expect(order.at(-1)).toBe('meter-2026-10');
  });

  it('"Type the real invoice" opens the form for a new one-time expense in the same group and month', async () => {
    await show();
    await click(byText('Type the real invoice'));
    const d = dialog()!;
    expect(text(d)).toContain('Add an expense');
    expect(byId<HTMLSelectElement>('fx-group').value).toBe('server');
    expect(byId<HTMLInputElement>('fx-start').value).toBe('2026-10-01');
    expect(radio('One time', d)?.getAttribute('aria-checked')).toBe('true');
    expect(radio('USD', d)?.getAttribute('aria-checked')).toBe('true');
  });

  it('ending a running expense asks first, then ends it today and asks for every number again', async () => {
    updateExpense.mockResolvedValue({});
    await show();
    await click(byLabel('End E-mail service'));
    expect(text(document.body)).toContain('End “E-mail service” today?');
    const before = summary.mock.calls.length;
    await click(byText('End it'));
    await tick();
    expect(updateExpense).toHaveBeenCalledWith('exp-mail', expect.objectContaining({ title: 'E-mail service', kind: 'monthly', amount: 100_000, currency: 'EGP', startsOn: '2026-01-01', endsOn: todayIso(), note: 'Used for the weekly digest' }));
    expect(summary.mock.calls.length).toBeGreaterThan(before);
  });

  it('changing your mind at the question changes nothing', async () => {
    await show();
    await click(byLabel('End E-mail service'));
    await click(byText('Cancel'));
    expect(updateExpense).not.toHaveBeenCalled();
  });

  it('deleting asks first and tells you whether it is gone or only ended', async () => {
    deleteExpense.mockResolvedValueOnce({ removed: true, expense: null }).mockResolvedValueOnce({ removed: false, expense: EXPENSES[0] });
    await show();
    await click(byLabel('Delete Domain'));
    expect(text(document.body)).toContain('Delete “Domain”?');
    await click(byText('Delete', document.querySelector('[role="alertdialog"], [role="dialog"]')!));
    await tick();
    expect(deleteExpense).toHaveBeenCalledWith('exp-domain');
    expect(text(document.body)).toContain('Expense deleted');
    await click(byLabel('Delete E-mail service'));
    await click(byText('Delete', document.querySelector('[role="alertdialog"], [role="dialog"]')!));
    await tick();
    expect(text(document.body)).toContain('Expense ended today; past months are unchanged');
  });

  it('a refused change (the meter line is locked on the server too) says why', async () => {
    deleteExpense.mockRejectedValue(new ApiError(409, 'meter_expense_locked'));
    await show();
    await click(byLabel('Delete Domain'));
    await click(byText('Delete', document.querySelector('[role="alertdialog"], [role="dialog"]')!));
    await tick();
    expect(text(document.body)).toContain('This line is filled in from usage.');
  });

  it('a list that cannot load says so with Try again, and the rest of the page still works', async () => {
    expensesList.mockRejectedValueOnce(new ApiError(0, 'offline')).mockResolvedValue({ expenses: EXPENSES });
    await show();
    expect(text(part('expense-list'))).toContain('Try again');
    expect(text(tile('income'))).toContain('EGP 18,400');
    await click(byText('Try again', part('expense-list')!));
    await tick();
    expect($('[data-expense="exp-mail"]')).not.toBeNull();
  });
});

describe('Finance: the expense dialog', () => {
  const open = async () => {
    await show();
    await click(byText('Add expense'));
    expect(dialog()).not.toBeNull();
  };
  const save = () => click(byText('Save expense', dialog()!));

  it('starts with today, one time, the pounds that are on, and the first group', async () => {
    await open();
    expect(text(dialog())).toContain('Add an expense');
    expect(byId<HTMLInputElement>('fx-start').value).toBe(todayIso());
    expect(radio('One time', dialog()!)?.getAttribute('aria-checked')).toBe('true');
    expect(radio('EGP', dialog()!)?.getAttribute('aria-checked')).toBe('true');
    expect(byId<HTMLSelectElement>('fx-group').value).toBe('server');
    const options = [...byId<HTMLSelectElement>('fx-group').options].map((o) => norm(o.textContent));
    expect(options).toEqual(['Choose a group', 'Server', 'Marketing', 'People', 'Payment fees', 'Tools and subscriptions', '+ New group']);
  });

  it('refuses an empty form in words next to each field and sends nothing', async () => {
    await open();
    await save();
    expect(createExpense).not.toHaveBeenCalled();
    expect(text(dialog())).toContain('Write what the expense is for.');
    expect(text(dialog())).toContain('Enter an amount above zero, like 250 or 249.50.');
    expect(byId('fx-title').getAttribute('aria-invalid')).toBe('true');
    expect(byId('fx-amount').getAttribute('aria-invalid')).toBe('true');
    expect(text(dialog())).toContain('Please check the highlighted fields.');
  });

  it('checks the length of the name, the dates and the note with the shared rules', async () => {
    await open();
    await write(byId<HTMLInputElement>('fx-title'), 'x'.repeat(81));
    await write(byId<HTMLInputElement>('fx-amount'), '250');
    await write(byId<HTMLInputElement>('fx-end'), '2000-01-01');
    await write(byId<HTMLInputElement>('fx-note'), 'n'.repeat(201));
    await save();
    expect(createExpense).not.toHaveBeenCalled();
    const t = text(dialog());
    expect(t).toContain('Keep the name to 80 characters or fewer.');
    expect(t).toContain('The end date cannot be before the start date.');
    expect(t).toContain('Keep the note to 200 characters or fewer.');
  });

  it('sends a valid expense in minor units, then asks for every number again and closes', async () => {
    createExpense.mockResolvedValue({});
    await open();
    await write(byId<HTMLInputElement>('fx-title'), 'Facebook ads');
    await choose(byId<HTMLSelectElement>('fx-group'), 'marketing');
    await click(radio('Every month', dialog()!));
    expect(text(dialog())).toContain('Counts in full in every month');
    await write(byId<HTMLInputElement>('fx-amount'), '3,000.50');
    await write(byId<HTMLInputElement>('fx-note'), ' for October ');
    const before = summary.mock.calls.length;
    await save();
    await tick();
    expect(createExpense).toHaveBeenCalledWith({ title: 'Facebook ads', category: 'marketing', kind: 'monthly', amount: 300_050, currency: 'EGP', startsOn: todayIso(), endsOn: null, note: 'for October' });
    expect(dialog()).toBeNull();
    expect(summary.mock.calls.length).toBeGreaterThan(before);
    expect(expensesList.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('dollars are typed in dollars and sent as cents', async () => {
    createExpense.mockResolvedValue({});
    await open();
    await write(byId<HTMLInputElement>('fx-title'), 'Design tool');
    await click(radio('USD', dialog()!));
    await write(byId<HTMLInputElement>('fx-amount'), '15.5');
    await save();
    await tick();
    expect(createExpense).toHaveBeenCalledWith(expect.objectContaining({ amount: 1550, currency: 'USD' }));
  });

  it('keeps the dialog open and shows the server\'s problem next to the field when it refuses', async () => {
    createExpense.mockRejectedValue(new ApiError(422, 'validation_failed', 'bad', { title: 'title_too_long' }));
    await open();
    await write(byId<HTMLInputElement>('fx-title'), 'Ads');
    await write(byId<HTMLInputElement>('fx-amount'), '10');
    await save();
    await tick();
    expect(dialog()).not.toBeNull();
    expect(text(dialog())).toContain('Keep the name to 80 characters or fewer.');
  });

  it('a "+ New group" can be added on the spot and is chosen at once', async () => {
    createCategory.mockResolvedValue({ id: 'legal-9', nameEn: 'Legal', nameAr: 'قانوني', sort: 6, builtin: false });
    await open();
    await choose(byId<HTMLSelectElement>('fx-group'), '__new__');
    expect($('[data-finance="new-group"]')).not.toBeNull();
    await click(byText('Add group', dialog()!));
    expect(createCategory).not.toHaveBeenCalled();
    expect(text($('[data-finance="new-group"]'))).toContain('Write a name for the group.');
    await write(byId<HTMLInputElement>('fx-gname'), 'Legal');
    const before = summary.mock.calls.length;
    await click(byText('Add group', dialog()!));
    await tick();
    expect(createCategory).toHaveBeenCalledWith({ nameEn: 'Legal' });
    expect(byId<HTMLSelectElement>('fx-group').value).toBe('legal-9');
    expect($('[data-finance="new-group"]')).toBeNull();
    expect(summary.mock.calls.length).toBeGreaterThan(before);
  });

  it('a group name that already exists says so', async () => {
    createCategory.mockRejectedValue(new ApiError(409, 'category_exists'));
    await open();
    await choose(byId<HTMLSelectElement>('fx-group'), '__new__');
    await write(byId<HTMLInputElement>('fx-gname'), 'Server');
    await click(byText('Add group', dialog()!));
    await tick();
    expect(text($('[data-finance="new-group"]'))).toContain('A group with this name already exists.');
  });

  it('editing starts from the saved values and sends a replacement', async () => {
    updateExpense.mockResolvedValue({});
    await show();
    await click(byLabel('Edit Marketing'));
    expect(text(dialog())).toContain('Edit expense');
    expect(byId<HTMLInputElement>('fx-title').value).toBe('Marketing');
    expect(byId<HTMLInputElement>('fx-amount').value).toBe('3000');
    expect(byId<HTMLSelectElement>('fx-group').value).toBe('marketing');
    expect(radio('Every month', dialog()!)?.getAttribute('aria-checked')).toBe('true');
    await write(byId<HTMLInputElement>('fx-amount'), '3500');
    await save();
    await tick();
    expect(updateExpense).toHaveBeenCalledWith('exp-ads', { title: 'Marketing', category: 'marketing', kind: 'monthly', amount: 350_000, currency: 'EGP', startsOn: '2026-05-01', endsOn: null, note: null });
    expect(createExpense).not.toHaveBeenCalled();
  });
});

describe('Finance: the price helper', () => {
  const helper = () => part('price-helper')!;
  const slider = (label: RegExp) => [...helper().querySelectorAll<HTMLInputElement>('input[type="range"]')].find((i) => label.test(i.labels?.[0]?.textContent ?? ''))!;
  const profit = () => text(helper().querySelector('[data-result="profit"]'));

  it('starts from the real month: the profit it shows is the real one, nothing is sent anywhere', async () => {
    await show();
    expect(profit()).toBe('EGP 12,250');
    expect(slider(/Dentists who pay/).value).toBe('184');
    expect(slider(/Cases a paying dentist/).value).toBe('20');
    expect(slider(/Price of one case/).value).toBe('500');
    expect(byId<HTMLInputElement>('helper-cost').value).toBe('1.55');
    expect(text(helper().querySelector('[data-result="profit"]')?.parentElement)).toContain('62 dentists'); // the same break-even as the figure above
    expect(text(helper().querySelector('[data-result="sentence"]'))).toContain('In plain words: This is the same profit as now.');
  });

  it('moving a slider changes the answer at once, in words too, and "Back to my real numbers" undoes it', async () => {
    await show();
    await act(async () => {
      const el = slider(/Price of one case/);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '1000');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(profit()).not.toBe('EGP 12,250');
    expect(text(helper().querySelector('[data-result="sentence"]'))).toMatch(/a month more profit than now\./);
    await act(async () => {
      const el = slider(/Price of one case/);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '250');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(text(helper().querySelector('[data-result="sentence"]'))).toMatch(/a month less profit than now\. To get today’s profit back you would need \d+ more paying dentists\./);
    await click(byText('Back to my real numbers'));
    expect(profit()).toBe('EGP 12,250');
    expect(summary).toHaveBeenCalledTimes(1); // nothing was asked of the server
    expect(createExpense).not.toHaveBeenCalled();
    expect(updateExpense).not.toHaveBeenCalled();
  });

  it('starts from the SAVED price per case and the real plan, not from a made-up 5 EGP', async () => {
    facts.mockResolvedValue(makeFacts({ prices: { pricePerCase: 1000, trialCases: 3, walletEnabled: true } }));
    await show();
    expect(slider(/Price of one case/).value).toBe('1000');
    expect(slider(/Cases a paying dentist/).value).toBe('10'); // the average dentist brings 100 EGP: ten cases at 10 EGP
    expect(profit()).toBe('EGP 12,250'); // still the real month, to the piaster
    expect(text(helper().querySelector('[data-finance="price-reference"]'))).toBe('Starts from your saved price: EGP 10 a case. Your biggest plan, Monthly plan: EGP 150 a month for 40 cases, EGP 3.75 a case.');
    expect(text(helper())).not.toContain('could not read');
  });

  it('in dollars the saved price is converted at the month’s rate', async () => {
    facts.mockResolvedValue(makeFacts({ prices: { pricePerCase: 970, trialCases: 3, walletEnabled: true } }));
    await show();
    await click(radio('USD'));
    await tick();
    expect(slider(/Price of one case/).value).toBe('20'); // 9.70 EGP at 48.50 EGP a dollar is 20 cents
    expect(text(helper().querySelector('[data-finance="price-reference"]'))).toContain('$0.20 a case');
  });

  it('says so, and falls back to the default price, when the saved prices could not be read', async () => {
    facts.mockRejectedValue(new ApiError(0, 'offline'));
    await show();
    expect(text(helper())).toContain('Could not read your saved prices, so the helper starts from EGP 20 a case.');
    expect(slider(/Price of one case/).value).toBe('2000');
    expect(helper().querySelector('[data-finance="price-reference"]')).toBeNull();
  });

  it('a typed server cost that is not a number is flagged', async () => {
    await show();
    await write(byId<HTMLInputElement>('helper-cost'), 'abc');
    expect(text(helper())).toContain('Enter an amount like 250 or 249.50.');
  });
});

describe('Finance: Download as Excel', () => {
  it('fetches the CSV for the months and currency on screen and saves it as casecapture-finance.csv', async () => {
    const blob = new Blob(['x']);
    exportCsv.mockResolvedValue(blob);
    await show();
    await click(radio('12 months'));
    await tick();
    await click(byText('Download as Excel'));
    await tick();
    expect(exportCsv).toHaveBeenCalledWith(12, 'EGP');
    expect(saveBlob).toHaveBeenCalledWith(blob, 'casecapture-finance.csv');
    expect(text(document.body)).toContain('File saved');
  });

  it('says so when the file could not be fetched, and saves nothing', async () => {
    exportCsv.mockRejectedValue(new ApiError(0, 'offline'));
    await show();
    await click(byText('Download as Excel'));
    await tick();
    expect(saveBlob).not.toHaveBeenCalled();
    expect(text(document.body)).toContain('Could not download the file.');
  });
});
