import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentsAutoSettingsSchema } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const get = vi.fn();
const put = vi.fn();
const health = vi.fn();
vi.mock('../../api', () => ({ adminApi: { settings: { paymentsAuto: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a), health: (...a: unknown[]) => health(...a) } } } }));

import { PaymentsAutoSection } from './PaymentsAuto';
import { centsToDollars, dollarsToCents, paymentsAutoProblems, toForm, toSettings } from './paymentsAutoLogic';

const DEFAULTS = paymentsAutoSettingsSchema.parse({});
const HEALTH = { days: 7, reads: 12, ok: 9, okRate: 0.75, medianMs: 5400, p90Ms: 9000, failures: [{ reason: 'timeout', count: 2 }, { reason: 'budget', count: 1 }], spendTodayMicroUsd: 9000, capMicroUsd: 1_000_000, reader: 'workers_ai', available: true };

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  get.mockReset().mockResolvedValue(DEFAULTS);
  put.mockReset();
  health.mockReset().mockResolvedValue(HEALTH);
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

async function show(canEdit = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PaymentsAutoSection canEdit={canEdit} />));
  await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
}
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host!.querySelector<T>(sel);
const sw = (id: string) => q<HTMLButtonElement>(`#${id}`)!;
const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;

describe('the pure form logic', () => {
  it('turns a limit that is off into null and back, in piasters', () => {
    const form = toForm({ ...DEFAULTS, holdAbove: null, dailyCap: 250_00 });
    expect(form).toMatchObject({ holdOn: false, capOn: true, dailyCap: 25_000, recentHours: '24' });
    expect(toSettings(form)).toEqual({ ...DEFAULTS, holdAbove: null, dailyCap: 25_000 });
  });
  it('the reader keys: the daily budget is typed in dollars and kept in cents; the hourly limit is a whole number from 1 to 100', () => {
    expect(toForm({ ...DEFAULTS, aiDailyCapCents: 150, readsPerHour: 7, reader: 'off' })).toMatchObject({ aiDaily: '1.5', readsPerHour: '7', reader: 'off' });
    expect(toSettings({ ...toForm(DEFAULTS), aiDaily: '2.25', readsPerHour: '30', reader: 'anthropic' })).toMatchObject({ aiDailyCapCents: 225, readsPerHour: 30, reader: 'anthropic' });
    expect(centsToDollars(100)).toBe('1');
    expect(dollarsToCents('1,5')).toBe(150);
    expect(dollarsToCents('0')).toBe(0);
    for (const bad of ['', 'x', '-1', '1.234', '1001']) expect(dollarsToCents(bad)).toBeNull();
    const f = toForm(DEFAULTS);
    expect(paymentsAutoProblems({ ...f, readsPerHour: '0' })).toEqual({ readsPerHour: 'reads_invalid' });
    expect(paymentsAutoProblems({ ...f, readsPerHour: '101' })).toEqual({ readsPerHour: 'reads_invalid' });
    expect(paymentsAutoProblems({ ...f, aiDaily: 'lots' })).toEqual({ aiDaily: 'budget_invalid' });
  });
  it('flags a limit that is on with no amount, and hours outside 1..168', () => {
    const f = toForm(DEFAULTS);
    expect(paymentsAutoProblems(f)).toEqual({});
    expect(paymentsAutoProblems({ ...f, holdAbove: null })).toEqual({ holdAbove: 'limit_invalid' });
    expect(paymentsAutoProblems({ ...f, holdOn: false, holdAbove: null })).toEqual({});
    expect(paymentsAutoProblems({ ...f, recentHours: '0' })).toEqual({ recentHours: 'hours_invalid' });
    expect(paymentsAutoProblems({ ...f, recentHours: '169' })).toEqual({ recentHours: 'hours_invalid' });
    expect(paymentsAutoProblems({ ...f, recentHours: '2.5' })).toEqual({ recentHours: 'hours_invalid' });
    expect(paymentsAutoProblems({ ...f, recentHours: '' })).toEqual({ recentHours: 'hours_invalid' });
  });
});

describe('Settings -> Payments -> Recharge without typing', () => {
  it('shows the saved switches in plain words: the shared defaults are dry run on, both apps off, hold first on, 500 / 1,000 EGP, 3 days', async () => {
    await show();
    expect(host!.textContent).toContain('Recharge without typing');
    expect(sw('pa-read').getAttribute('aria-checked')).toBe('true');
    expect(sw('pa-insta').getAttribute('aria-checked')).toBe('false');
    expect(sw('pa-voda').getAttribute('aria-checked')).toBe('false');
    expect(sw('pa-dry').getAttribute('aria-checked')).toBe('true');
    expect(sw('pa-first').getAttribute('aria-checked')).toBe('true');
    expect(q<HTMLInputElement>('#pa-hold-amount')!.value).toBe('500');
    expect(q<HTMLInputElement>('#pa-cap-amount')!.value).toBe('1000');
    expect(q<HTMLInputElement>('#pa-hours')!.value).toBe('24');
    expect([...host!.querySelectorAll('[role="radio"][aria-checked="true"]')].map((r) => r.textContent)).toEqual(['Cloudflare AI', '3 days']);
    expect(host!.textContent).toContain('The AI reads the app, amount, id and receiver; the checks below decide.');
    expect(button('Save')!.disabled).toBe(true);
  });

  it('every switch and field has a label, and the controls are 44px tall', async () => {
    await show();
    for (const id of ['pa-read', 'pa-insta', 'pa-voda', 'pa-dry', 'pa-first', 'pa-hold']) expect(q(`label[for="${id}"]`)?.textContent).toBeTruthy();
    expect(q<HTMLInputElement>('#pa-hours')!.className).toContain('h-11');
    expect(q<HTMLInputElement>('#pa-hold-amount')!.className).toContain('h-11');
  });

  it('saves what was changed: pounds typed become piasters, a limit switched off becomes null', async () => {
    put.mockImplementation(async (b: unknown) => b);
    await show();
    await click(sw('pa-insta'));
    await click(sw('pa-dry'));
    await type(q<HTMLInputElement>('#pa-hold-amount')!, '750');
    await click(sw('pa-cap'));
    await click([...host!.querySelectorAll('[role="radio"]')].find((b) => b.textContent === '7 days'));
    await type(q<HTMLInputElement>('#pa-hours')!, '48');
    await act(async () => button('Save')!.click());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toEqual({ read: true, auto: { instapay: true, vodafone_cash: false }, dryRun: false, holdFirst: true, holdAbove: 75_000, dailyCap: null, undoDays: 7, recentHours: 48, reader: 'workers_ai', readsPerHour: 10, aiDailyCapCents: 100 });
    expect(button('Save')!.disabled).toBe(true); // nothing unsaved any more
  });

  it('turning a limit back on brings its amount back', async () => {
    get.mockResolvedValue({ ...DEFAULTS, dailyCap: null });
    await show();
    expect(q('#pa-cap-amount')).toBeNull();
    await click(sw('pa-cap'));
    expect(q<HTMLInputElement>('#pa-cap-amount')!.value).toBe('1000');
  });

  it('warns about a live approval and about a dry run, only when an app is switched on for automatic approval', async () => {
    await show();
    expect(host!.textContent).not.toContain('Live:');
    expect(host!.textContent).not.toContain('Dry run: nothing');
    await click(sw('pa-insta'));
    expect(host!.textContent).toContain('Dry run: nothing is approved by itself.');
    await click(sw('pa-dry'));
    expect(host!.textContent).toContain('Live: a payment that passes every check is approved at once and the credits land. You can undo it for 3 days.');
  });

  it('does not let a bad value be saved, and says what is wrong', async () => {
    await show();
    await type(q<HTMLInputElement>('#pa-hours')!, '200');
    expect(host!.textContent).toContain('Enter a whole number of hours from 1 to 168.');
    expect(button('Save')!.disabled).toBe(true);
    await type(q<HTMLInputElement>('#pa-hours')!, '12');
    await type(q<HTMLInputElement>('#pa-hold-amount')!, '');
    expect(host!.textContent).toContain('Enter an amount above 0, or switch the limit off.');
    expect(button('Save')!.disabled).toBe(true);
    expect(put).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and keeps the edits", async () => {
    put.mockRejectedValue(new ApiError(422, 'validation_failed', 'bad', { holdAbove: 'amount_invalid' }));
    await show();
    await click(sw('pa-insta'));
    await act(async () => button('Save')!.click());
    expect(host!.textContent).toContain(i18n.t('console.fieldErrors.amount_invalid'));
    expect(sw('pa-insta').getAttribute('aria-checked')).toBe('true');
  });

  it('Discard puts the saved values back', async () => {
    await show();
    await click(sw('pa-insta'));
    await click(button('Discard'));
    expect(sw('pa-insta').getAttribute('aria-checked')).toBe('false');
  });

  it('is read-only without the right to edit: switches are disabled and there is no Save', async () => {
    await show(false);
    expect(sw('pa-insta').disabled).toBe(true);
    expect(q<HTMLInputElement>('#pa-hours')!.disabled).toBe(true);
    expect(button('Save')).toBeUndefined();
  });

  it('has a loading state and an error state with Try again', async () => {
    let release!: (v: unknown) => void;
    get.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await show();
    expect(q('[role="status"][aria-busy]')).not.toBeNull();
    await act(async () => release(DEFAULTS));
    expect(sw('pa-read')).not.toBeNull();
    act(() => root?.unmount());
    host?.remove();
    get.mockRejectedValueOnce(new ApiError(500, 'unknown')).mockResolvedValueOnce(DEFAULTS);
    await show();
    expect(q('[role="alert"]')).not.toBeNull();
    await click([...host!.querySelectorAll('button')].find((b) => /try again/i.test(b.textContent ?? '')));
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    expect(sw('pa-read')).not.toBeNull();
  });

  it('the reader: Cloudflare AI / Anthropic (needs a key) / Off, reads per dentist per hour and the daily AI budget in dollars - saved as chosen', async () => {
    put.mockImplementation(async (b: unknown) => b);
    await show();
    const radios = [...q('#pa-reader-label')!.parentElement!.querySelectorAll('[role="radio"]')];
    expect(radios.map((r) => r.textContent)).toEqual(['Cloudflare AI', 'Anthropic (needs a key)', 'Off']);
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
    expect(q<HTMLInputElement>('#pa-reads')!.value).toBe('10');
    expect(q<HTMLInputElement>('#pa-ai-daily')!.value).toBe('1');
    expect(host!.textContent).toContain('More than this and the request simply waits for you. 1 to 100.');
    expect(host!.textContent).toContain('In US dollars.');
    await click(radios[1]);
    await type(q<HTMLInputElement>('#pa-reads')!, '4');
    await type(q<HTMLInputElement>('#pa-ai-daily')!, '2.5');
    await act(async () => button('Save')!.click());
    expect(put.mock.calls[0]![0]).toMatchObject({ reader: 'anthropic', readsPerHour: 4, aiDailyCapCents: 250 });
  });

  it('does not let a bad hourly limit or budget be saved', async () => {
    await show();
    await type(q<HTMLInputElement>('#pa-reads')!, '0');
    expect(host!.textContent).toContain('Enter a whole number from 1 to 100.');
    expect(button('Save')!.disabled).toBe(true);
    await type(q<HTMLInputElement>('#pa-reads')!, '5');
    await type(q<HTMLInputElement>('#pa-ai-daily')!, 'abc');
    expect(host!.textContent).toContain('Enter an amount in dollars from 0 to 1,000.');
    expect(button('Save')!.disabled).toBe(true);
  });

  it('with reading switched off the reader controls and the health block are folded away', async () => {
    get.mockResolvedValue({ ...DEFAULTS, read: false });
    await show();
    expect(q('#pa-reads')).toBeNull();
    expect(q('[data-reader-health]')).toBeNull();
    await click(sw('pa-read'));
    expect(q('#pa-reads')).not.toBeNull();
    expect(q('[data-reader-health]')).not.toBeNull();
  });

  it('shows how the reader is doing: reads, how many worked, typical seconds, today\'s spend against the budget, and why some failed', async () => {
    await show();
    const block = q('[data-reader-health]')!;
    expect(health).toHaveBeenCalledWith(7);
    const t = block.textContent!;
    expect(t).toContain('How the reader is doing');
    expect(t).toContain('12');
    expect(t).toContain('75%');
    expect(t).toContain('5.4 s');
    expect(t).toContain('Slowest tenth: 9 s');
    expect(t).toContain('$0.0090');
    expect(t).toContain('of $1.00 a day');
    expect(t).toContain('the AI took too long');
    expect(t).toContain('the daily AI budget was reached');
  });

  it('the health block: loading, empty, not-set-up and error-with-retry states', async () => {
    let release!: (v: unknown) => void;
    health.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await show();
    expect(q('[data-reader-health] [aria-busy]')).not.toBeNull();
    await act(async () => release({ ...HEALTH, reads: 0, ok: 0, okRate: null, medianMs: null, p90Ms: null, failures: [], available: false }));
    expect(q('[data-reader-health]')!.textContent).toContain('Nothing has been read yet.');
    expect(q('[data-reader-health]')!.textContent).toContain('The reader you chose is not set up on the server');
    act(() => root?.unmount());
    host?.remove();
    health.mockRejectedValueOnce(new ApiError(500, 'unknown')).mockResolvedValueOnce(HEALTH);
    await show();
    expect(q('[data-reader-health] [role="alert"]')!.textContent).toContain('We could not load this.');
    await click([...q('[data-reader-health]')!.querySelectorAll('button')].find((b) => /retry|try again/i.test(b.textContent ?? '')));
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    expect(q('[data-reader-health]')!.textContent).toContain('75%');
  });

  it('is in Arabic too, with the plural day names', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.textContent).toContain('الشحن بدون كتابة');
    const labels = [...host!.querySelectorAll('[role="radio"]')].map((b) => b.textContent);
    expect(labels.slice(-3)).toEqual(['يوم واحد', '3 أيام', '7 أيام']);
    expect(host!.textContent).toContain('أي ذكاء اصطناعي يقرأ اللقطات');
    expect(host!.textContent).toContain('كيف يعمل القارئ');
  });
});
