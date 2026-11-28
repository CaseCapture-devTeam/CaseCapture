import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const settingsGet = vi.fn();
const plansList = vi.fn();
vi.mock('../api', () => ({ adminApi: { settings: { get: (...a: unknown[]) => settingsGet(...a) }, plans: { list: (...a: unknown[]) => plansList(...a) } } }));

import { Prices } from './Prices';
import { PRICES_PLANS, PRICES_SETTINGS } from './pricesFixture';

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(NBSP, ' ').replace(/\s+/g, ' ').trim();

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  settingsGet.mockReset().mockResolvedValue(PRICES_SETTINGS);
  plansList.mockReset().mockResolvedValue(PRICES_PLANS);
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const tick = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));
async function show(lang = 'en') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Prices lang={lang} /></MemoryRouter>));
  await tick();
  return host;
}
const $ = (sel: string) => host!.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...host!.querySelectorAll<HTMLElement>(sel)];
const slide = (value: number) =>
  act(async () => {
    const input = $('[data-testid="cases-slider"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const click = (el: Element | undefined | null) => act(async () => void (el as HTMLElement).click());

describe('Marketing > Prices: our prices now', () => {
  it('reads the live settings and plans: free start, wallet with its recharge buttons and bonus, Basic and Pro with yearly prices and the cost of a case; archived plans are left out', async () => {
    await show();
    expect(text($('[data-price-card="free"]'))).toContain('3 credits');
    const wallet = text($('[data-price-card="wallet"]'));
    expect(wallet).toContain('EGP 20 a case');
    expect(wallet).toContain('EGP 100 · EGP 200 · EGP 500');
    expect(wallet).toContain('Smallest recharge EGP 100');
    expect(wallet).toContain('Recharge EGP 500 and get 2 free credits');
    const basic = text($('[data-price-card="basic"]'));
    expect(basic).toContain('EGP 150 a month');
    expect(basic).toContain('EGP 1,500 a year');
    expect(basic).toContain('10 credits every month');
    expect(basic).toContain('EGP 15 a case');
    expect(basic).toContain('EGP 12.5 a case when paid yearly');
    expect(basic).toContain('Dentists on it now: 4');
    expect(basic).not.toContain('Most popular');
    const pro = text($('[data-price-card="pro"]'));
    expect(pro).toContain('EGP 300 a month');
    expect(pro).toContain('EGP 3,000 a year');
    expect(pro).toContain('EGP 12 a case');
    expect(pro).toContain('EGP 10 a case when paid yearly');
    expect(pro).toContain('Most popular');
    expect($('[data-price-card="monthly"]')).toBeNull();
  });

  it('every card has an Edit link to the page where that price is changed', async () => {
    await show();
    const link = (id: string) => $(`[data-price-card="${id}"] a`)!;
    expect(link('free').getAttribute('href')).toBe('/admin/settings/trial');
    expect(link('wallet').getAttribute('href')).toBe('/admin/plans?track=wallet');
    expect(link('basic').getAttribute('href')).toBe('/admin/plans');
    expect(link('pro').getAttribute('href')).toBe('/admin/plans');
    expect(link('pro').getAttribute('aria-label')).toBe('Edit Pro');
    expect(link('free').className).toContain('min-h-11');
  });

  it('says when the wallet is switched off, and when no plan is on offer', async () => {
    settingsGet.mockResolvedValue({ ...PRICES_SETTINGS, credits: { ...PRICES_SETTINGS.credits, enabled: false } });
    plansList.mockResolvedValue([]);
    await show();
    expect(text($('[data-price-card="wallet"]'))).toContain('Switched off');
    expect(text(host)).toContain('No plan is on offer yet. Add one in Plans.');
    expect($('[data-testid="cases-slider"]')).toBeNull();
  });

  it('shows a loading state, then the error with a retry that loads again', async () => {
    settingsGet.mockRejectedValueOnce(new ApiError(500, 'boom'));
    await show();
    expect($('[data-price-card]')).toBeNull();
    const retry = $$('button').find((b) => /retry|try again/i.test(text(b)));
    expect(retry).toBeTruthy();
    await click(retry);
    await tick();
    expect($('[data-price-card="basic"]')).toBeTruthy();
    expect(settingsGet).toHaveBeenCalledTimes(2);
  });
});

describe('Marketing > Prices: which is cheapest', () => {
  it('starts at 12 cases with the plain sentence, and the slider changes it', async () => {
    await show();
    const sentence = () => text($('[data-testid="cheapest-sentence"]'));
    expect(sentence()).toContain('At 12 cases a month: Basic costs EGP 190, the wallet costs EGP 240, Pro costs EGP 300. Basic is cheapest.');
    expect(sentence()).toContain('Paid a year at once, a month of Basic is EGP 165 and Pro is EGP 250.');
    await slide(5);
    expect(text($('[data-testid="cases-value"]'))).toBe('5');
    expect(sentence()).toContain('At 5 cases a month: the wallet costs EGP 100, Basic costs EGP 150, Pro costs EGP 300. The wallet is cheapest.');
    await slide(30);
    expect(sentence()).toContain('Pro is cheapest.');
  });

  it('the slider is a real keyboard range with a 44 px thumb and a spoken value', async () => {
    await show();
    const input = $('[data-testid="cases-slider"]') as HTMLInputElement;
    expect([input.type, input.min, input.max, input.step]).toEqual(['range', '1', '40', '1']);
    expect(input.getAttribute('aria-valuetext')).toBe('12 credits');
    expect(input.className).toContain('size-11');
    expect(input.className).toContain('h-11');
    expect(input.labels?.[0]?.textContent).toBe('Cases a month');
    expect($('[data-testid="cheapest-sentence"]')!.getAttribute('aria-live')).toBe('polite');
  });

  it('draws a line for the wallet and each plan (yearly ones dashed), marks where the cheapest way changes, and keeps a table of the numbers', async () => {
    await show();
    expect($$('[data-line]').map((l) => l.getAttribute('data-line'))).toEqual(['wallet', 'basic', 'pro', 'basic:year', 'pro:year']);
    expect($('[data-line="basic:year"]')!.getAttribute('stroke-dasharray')).toBeTruthy();
    expect($('[data-line="basic"]')!.getAttribute('stroke-dasharray')).toBeNull();
    expect($$('[data-crossover]').map((c) => c.getAttribute('data-crossover'))).toEqual(['8', '18']);
    expect(text($('[data-cross="first"]'))).toBe('The wallet up to 7 cases');
    expect(text($('[data-cross="8"]'))).toBe('Basic from 8 cases');
    expect(text($('[data-cross="18"]'))).toBe('Pro from 18 cases');
    expect($('[data-marketing="cost-chart"] table')!.parentElement!.className).toContain('sr-only');
    expect($('[data-marketing="cost-chart-scroll"]')!.className).toContain('overflow-x-auto');
    expect(text($('[data-marketing="cost-legend"]'))).toContain('Basic paid yearly');
  });
});

describe('Marketing > Prices: the ladder, the research and the income', () => {
  it('the price of one case, step by step, from the live prices', async () => {
    await show();
    const rows = $$('[data-marketing="ladder"] [data-bar]');
    expect(rows.map((r) => r.getAttribute('data-bar'))).toEqual(['wallet', 'topup', 'basic', 'basic:year', 'pro', 'pro:year']);
    expect(text(rows[0])).toContain('EGP 20 a case');
    expect(text(rows[1])).toContain('Wallet, recharge EGP 500 (27 cases)');
    expect(text(rows[1])).toContain('EGP 18.5 a case');
    expect(text(rows[3])).toContain('EGP 12.5 a case');
    expect(text(rows[5])).toContain('EGP 10 a case');
  });

  it('the research has two groups on two scales, our plans in both, every row with a source link that opens a new tab, the date and the dollar rate', async () => {
    await show();
    const everyday = $('[data-research-group="everyday"]')!;
    const pro = $('[data-research-group="professional"]')!;
    expect(everyday.querySelectorAll('[data-bar]').length).toBe(7 + 2);
    expect(pro.querySelectorAll('[data-bar]').length).toBe(3 + 2);
    expect(everyday.querySelector('[data-bar="ours-basic"]')).toBeTruthy();
    expect(pro.querySelector('[data-bar="ours-pro"]')).toBeTruthy();
    expect(text(everyday.querySelector('[data-bar="netflix"]'))).toContain('EGP 110 to EGP 270 a month');
    expect(text(everyday.querySelector('[data-bar="checkup"]'))).toContain('a visit');
    expect(text(pro.querySelector('[data-bar="dsd"]'))).toContain('from EGP 15,700 a case');
    expect(text($('[data-marketing="scale-note"]'))).toContain('Different scale');
    expect(text($('[data-marketing="scale-note"]'))).toContain('15 times');
    const links = $$('[data-marketing="research"] a');
    expect(links).toHaveLength(10 + 1);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
      expect(a.getAttribute('href')).toMatch(/^https:\/\//);
    }
    expect($('[data-source="webceph"]')!.getAttribute('href')).toBe('https://webceph.com/en/pricing/');
    expect(text($('[data-marketing="research-notes"]'))).toContain('Checked October 2026.');
    expect(text($('[data-marketing="research-notes"]'))).toContain('1 USD is about 52.4 EGP (National Bank of Egypt, 12 Oct 2026).');
  });

  it('the income estimate starts from a hundred example dentists and follows every stepper; the target share is shown', async () => {
    await show();
    expect(text($('[data-testid="income-value"]'))).toBe('EGP 18,600');
    expect(text($('[data-testid="income-share"]'))).toContain('Paying dentists: 100 (100% of the 100 aimed for in 90 days)');
    const minus = host!.querySelector<HTMLElement>('button[aria-label="One fewer: Dentists on Basic"]');
    await click(minus);
    expect(text($('[data-testid="income-value"]'))).toBe('EGP 18,450');
    expect(text($('[data-testid="income-share"]'))).toContain('Paying dentists: 99 (99%');
    await click(host!.querySelector('button[aria-label="One more: Dentists on Pro"]'));
    expect(text($('[data-testid="income-value"]'))).toBe('EGP 18,750');
    // typing works too, and a negative or empty box is a zero
    const input = host!.querySelector<HTMLInputElement>('[data-stepper="wallet-cases"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '-5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.value).toBe('0');
    expect(text($('[data-testid="income-share"]'))).toContain('Paying dentists: 100');
  });

  it('Egypt pays, and a reading guide with the 7-day rule', async () => {
    await show();
    expect($$('[data-why]')).toHaveLength(6);
    expect(text($('[data-marketing="why"]'))).toContain('InstaPay (about 22 million people)');
    expect(text($('[data-marketing="why"]'))).toContain('Yearly = 2 months free');
    expect(text($('[data-marketing="prices-guide"]'))).toContain('it waits 7 days and dentists are told first');
  });
});

describe('Marketing > Prices: Arabic', () => {
  it('writes the whole tab in Arabic: card names, the sentence, the chart words, the research notes and the buttons', async () => {
    await i18n.changeLanguage('ar');
    await show('ar');
    expect(text($('[data-price-card="free"]'))).toContain('البداية المجانية');
    expect(text($('[data-price-card="pro"]'))).toContain('احترافي');
    expect(text($('[data-price-card="pro"]'))).toContain('الأكثر طلبا');
    expect(text($('[data-price-card="wallet"]'))).toContain('المحفظة');
    expect(text($('[data-testid="cheapest-sentence"]'))).toContain('الأرخص هو');
    expect(text($('[data-testid="cheapest-sentence"]'))).toContain('أساسي');
    expect(text($('[data-cross="8"]'))).toContain('أساسي من');
    expect(text($('[data-marketing="cost-chart"]'))).toContain('الحالات في الشهر');
    expect(text($('[data-marketing="scale-note"]'))).toContain('مقياس مختلف');
    expect(text($('[data-marketing="research-notes"]'))).toContain('أكتوبر 2026');
    expect(text($('[data-research-group="everyday"] [data-bar="netflix"]'))).toContain('نتفليكس');
    expect(host!.querySelector('button[aria-label^="إنقاص واحد"]')).toBeTruthy();
    await i18n.changeLanguage('en');
  });
});
