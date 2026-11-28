import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlansResponse } from '@casecapture/shared';
import i18n from '@/i18n';

// The cases made in the last 30 days come from the device's database; the test chooses the number.
let liveValue = 0;
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => liveValue }));
vi.mock('@/lib/liveQuery', () => ({ useDebouncedLiveQuery: () => liveValue }));

import { useBilling } from '@/features/billing/store';
import { useCheckout } from '@/features/billing/checkoutStore';
import { TrackCards, bestForPlanKey, yearlyBenefit } from './TrackCards';

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const MONTHLY: PlansResponse['plans'][number] = {
  code: 'monthly',
  name: { en: 'Monthly', ar: 'شهري' },
  description: { en: '', ar: '' },
  priceMonthly: 10_000,
  priceYearly: null,
  casesPerMonth: 15,
  features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false },
  badge: null,
};

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  // these tests guard today's Plans page (look a); the shorter page (look b, the default) has its own file, TrackCards.slim.ui.test.tsx
  sessionStorage.setItem('protoPlans', 'a');
  await i18n.changeLanguage('en');
  useBilling.setState({
    plans: { plans: [MONTHLY], packs: [], payment: {} as PlansResponse['payment'], currency: 'EGP', globalFeatures: {} as PlansResponse['globalFeatures'] },
    plansState: { status: 'ready', error: null },
    plansStale: false,
    wallet: { balance: 0, negative: false, pricePerCase: 1000, casesLeft: 0, enabled: true, minTopup: 5000, topupAmounts: [5000, 10_000, 20_000], tiers: [], level: null, currency: 'EGP', ledger: [] },
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<TrackCards id="plans" />));
  return host;
}

const card = (h: HTMLElement, track: string) => h.querySelector<HTMLElement>(`article[data-track="${track}"]`);
// Intl puts a no-break space between EGP and the number.
const txt = (el: Element | null) => (el?.textContent ?? '').replace(NBSP, ' ');

const BASIC: PlansResponse['plans'][number] = {
  ...MONTHLY,
  code: 'basic',
  name: { en: 'Basic', ar: 'أساسي' },
  priceMonthly: 15_000,
  priceYearly: 150_000,
  casesPerMonth: 10,
  yearlyBonusCases: 0,
};
const PRO: PlansResponse['plans'][number] = { ...BASIC, code: 'pro', name: { en: 'Pro', ar: 'احترافي' }, priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, badge: 'popular' };

/** The Egypt price list: wallet 20 EGP a credit with +50 EGP on a 500 EGP recharge, Basic and Pro. */
function egypt() {
  useBilling.setState((s) => ({
    plans: s.plans && { ...s.plans, plans: [BASIC, PRO] },
    wallet: s.wallet && { ...s.wallet, pricePerCase: 2000, minTopup: 10_000, topupAmounts: [10_000, 20_000, 50_000], tiers: [{ pay: 50_000, bonus: 5000 }] },
  }));
}
const bullets = (el: HTMLElement) => el.querySelectorAll(':scope > ul > li');
const buttonOf = (el: HTMLElement) => el.querySelector<HTMLElement>(':scope > button');
const switchOf = (h: HTMLElement) => h.querySelector('[data-testid="period-switch"]');
const yearlyRadio = (h: HTMLElement) => [...h.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => txt(b).startsWith('Yearly'))!;
const perCase = (el: HTMLElement | null) => txt(el!.querySelector('[data-testid="per-case"]'));

describe('TrackCards (the wallet and every plan, as equals)', () => {
  it('shows the Credits wallet and Basic and Pro as three equal cards: three across when wide, same height, the popular plan first on a phone', () => {
    liveValue = 0;
    egypt();
    const h = mount();
    const grid = h.querySelector('[data-testid="track-grid"]')!;
    expect(grid.getAttribute('data-cards')).toBe('3');
    expect(grid.className).toContain('@2xl:grid-cols-2');
    expect(grid.className).toContain('@4xl:grid-cols-3');
    expect(grid.className).toContain('items-stretch');
    expect([...h.querySelectorAll('article[data-track]')].map((a) => a.getAttribute('data-track'))).toEqual(['credits', 'basic', 'pro']);
    for (const t of ['credits', 'basic', 'pro']) expect(card(h, t)!.className, t).toContain('h-full');
    expect(txt(card(h, 'credits'))).toContain('EGP 20 / credit');
    expect(txt(card(h, 'basic'))).toContain('EGP 150 / month');
    expect(txt(card(h, 'basic'))).toContain('10 credits every month');
    expect(txt(card(h, 'pro'))).toContain('EGP 300 / month');
    expect(txt(card(h, 'pro'))).toContain('25 credits every month');
    // The cost of one case, on every plan card.
    expect(perCase(card(h, 'basic'))).toBe('EGP 15 a credit');
    expect(perCase(card(h, 'pro'))).toBe('EGP 12 a credit');
    // Only Pro is "Most popular"; on a phone it comes right after the switch.
    expect(txt(card(h, 'pro'))).toContain('Most popular');
    expect(txt(card(h, 'basic'))).not.toContain('Most popular');
    expect(card(h, 'pro')!.className).toContain('order-first');
    expect(card(h, 'basic')!.className).not.toContain('order-first');
    expect(card(h, 'pro')!.getAttribute('data-popular')).toBe('true');
    // Each card has its own button.
    expect(card(h, 'credits')!.querySelector('button')?.textContent).toBe('Recharge credits');
    expect(buttonOf(card(h, 'basic')!)?.textContent).toBe('Get Basic');
    expect(buttonOf(card(h, 'pro')!)?.textContent).toBe('Get Pro');
    // The rows each plan includes are on its card (the fold is closed on the screen, but they are there).
    const features = card(h, 'basic')!.querySelector('[data-testid="plan-features"]')!;
    expect(features.querySelectorAll('li')).toHaveLength(9);
    expect(txt(features)).toContain('PowerPoint (PPTX)');
    // The old "More plans" duplication is gone from this section.
    expect(txt(h)).not.toContain('More plans');
  });

  it('one Monthly / Yearly switch changes every plan: price, cases for the year and the cost of a case; "2 months free" comes from the real prices', () => {
    liveValue = 0;
    egypt();
    const h = mount();
    expect(h.querySelectorAll('[role="radiogroup"]')).toHaveLength(1);
    expect(switchOf(h)).toBeTruthy();
    const yearly = yearlyRadio(h);
    expect(txt(yearly)).toBe('Yearly2 months free');
    expect(yearly.getAttribute('aria-checked')).toBe('false');
    act(() => yearly.click());
    expect(yearlyRadio(h).getAttribute('aria-checked')).toBe('true');
    expect(txt(card(h, 'basic'))).toContain('EGP 1,500 / year');
    expect(txt(card(h, 'basic'))).toContain('120 credits for the year');
    expect(perCase(card(h, 'basic'))).toBe('EGP 12.5 a credit');
    expect(txt(card(h, 'pro'))).toContain('EGP 3,000 / year');
    expect(txt(card(h, 'pro'))).toContain('300 credits for the year');
    expect(perCase(card(h, 'pro'))).toBe('EGP 10 a credit');
    expect(txt(card(h, 'basic')!.querySelector('[data-testid="plan-box"]'))).toContain('Paid once a year. You save EGP 300 compared with paying monthly.');
    // The buttons keep their words and send the yearly choice to the checkout.
    expect(buttonOf(card(h, 'pro')!)?.textContent).toBe('Get Pro');
    act(() => buttonOf(card(h, 'basic')!)!.click());
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', planCode: 'basic', billing: 'yearly' });
    // And back.
    act(() => [...h.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => txt(b) === 'Monthly')!.click());
    expect(txt(card(h, 'basic'))).toContain('EGP 150 / month');
    expect(perCase(card(h, 'pro'))).toBe('EGP 12 a credit');
  });

  it('the switch says "Save N%" when yearly is not exactly some months free, and "N months free" only when it is true for every plan', () => {
    liveValue = 0;
    egypt();
    useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [BASIC, { ...PRO, priceYearly: 250_000 }] } }));
    expect(txt(yearlyRadio(mount()))).toBe('YearlySave 31%');
    expect(yearlyBenefit([BASIC, PRO])).toEqual({ kind: 'months', count: 2 });
    expect(yearlyBenefit([BASIC, { ...PRO, priceYearly: 250_000 }])).toEqual({ kind: 'percent', pct: 31 });
    expect(yearlyBenefit([{ ...BASIC, priceYearly: 165_000 }])).toEqual({ kind: 'months', count: 1 });
    expect(yearlyBenefit([{ ...BASIC, priceYearly: null }])).toBeNull();
    expect(yearlyBenefit([{ ...BASIC, priceYearly: 180_000 }])).toBeNull();
  });

  it('a plan with no yearly price stays monthly while the switch says yearly; with no yearly price anywhere there is no switch', () => {
    liveValue = 0;
    egypt();
    useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [{ ...BASIC, priceYearly: null }, PRO] } }));
    const h = mount();
    act(() => yearlyRadio(h).click());
    expect(txt(card(h, 'basic'))).toContain('EGP 150 / month');
    expect(txt(card(h, 'pro'))).toContain('EGP 3,000 / year');
    act(() => root?.unmount());
    host?.remove();
    useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [{ ...BASIC, priceYearly: null }, { ...PRO, priceYearly: null }] } }));
    const h2 = mount();
    expect(switchOf(h2)).toBeNull();
    expect(h2.querySelector('[role="radiogroup"]')).toBeNull();
    expect(txt(h2)).not.toContain('Yearly');
  });

  it('the recommendation is a ribbon and a line, never a reason to hide a plan: 12 cases in 30 days points to Basic + credits', () => {
    liveValue = 12;
    egypt();
    const h = mount();
    // Credits EGP 240; Basic EGP 150 + 2 more cases on credits = EGP 190; Pro EGP 300.
    expect(card(h, 'basic')!.getAttribute('data-recommended')).toBe('true');
    expect(txt(card(h, 'basic'))).toContain('Recommended for you');
    expect(txt(card(h, 'pro'))).not.toContain('Recommended for you');
    expect(txt(card(h, 'credits'))).not.toContain('Recommended for you');
    expect(txt(h)).toContain('You used 12 credits in the last 30 days. Basic plus the wallet for the other 2 credits saves you EGP 50.');
    expect(card(h, 'pro')).toBeTruthy();
  });

  it('4 cases in 30 days: the wallet is recommended (EGP 80 instead of EGP 150) and both plans are still there', () => {
    liveValue = 4;
    egypt();
    const h = mount();
    expect(txt(card(h, 'credits'))).toContain('Recommended for you');
    expect(txt(h)).toContain('You used only 4 credits in the last 30 days. The wallet costs you EGP 80 instead of EGP 150.');
    expect(card(h, 'basic')).toBeTruthy();
    expect(card(h, 'pro')).toBeTruthy();
    expect(txt(card(h, 'basic'))).not.toContain('Recommended for you');
  });

  it('the wallet card tells what a bigger recharge adds, from the saved bonus tiers (EGP 500 gives 2 free cases)', () => {
    liveValue = 0;
    egypt();
    expect(txt(card(mount(), 'credits'))).toContain('Recharge EGP 500 and get 2 free credits');
    act(() => root?.unmount());
    host?.remove();
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, tiers: [] } }));
    expect(txt(card(mount(), 'credits'))).not.toContain('free case');
  });

  it('has one comparison table with a column for the wallet and for every plan, inside its own scrolling box', () => {
    liveValue = 0;
    egypt();
    const h = mount();
    const table = h.querySelector('table')!;
    expect([...table.querySelectorAll('thead th')].slice(1).map((c) => txt(c))).toEqual(['Credits wallet', 'Basic', 'Pro']);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(4);
    expect(txt(table)).toContain('EGP 20');
    expect(txt(table)).toContain('EGP 15 a credit');
    expect(txt(table)).toContain('EGP 12 a credit');
    expect(txt(table)).toContain('10 credits');
    expect(txt(table)).toContain('25 credits');
    const box = h.querySelector('[data-testid="compare-scroll"]')!;
    expect(box.className).toContain('overflow-x-auto');
    expect(box.contains(table)).toBe(true);
    expect(box.getAttribute('tabindex')).toBe('0');
    act(() => yearlyRadio(h).click());
    expect(txt(table)).toContain('EGP 12.5 a credit');
    expect(txt(table)).toContain('300 credits');
    expect(txt(table)).toContain('Unused credits end with the year');
  });

  it('says who each plan is best for from its cases per month: a few a week for Basic, a busy clinic for Pro', async () => {
    liveValue = 0;
    egypt();
    const h = mount();
    const best = [...h.querySelectorAll('tbody tr')].find((tr) => txt(tr.querySelector('th')) === 'Best for')!;
    expect([...best.querySelectorAll('td')].map((c) => txt(c))).toEqual(['A few cases a month, or quiet months', 'A few cases every week', 'A busy clinic, every month']);
    expect(bestForPlanKey(12)).toBe('tracks.compare.monthlyFewBest');
    expect(bestForPlanKey(13)).toBe('tracks.compare.monthlyBest');
    expect(bestForPlanKey(null)).toBe('tracks.compare.monthlyBest');
    await i18n.changeLanguage('ar');
    expect(i18n.t(bestForPlanKey(10))).toBe('بضع حالات كل أسبوع');
    expect(i18n.t(bestForPlanKey(25))).toBe('عيادة مزدحمة كل شهر');
  });

  it('is in Arabic: names, the popular badge, the switch with "شهران مجانا", per-case lines and the recharge bonus', async () => {
    await i18n.changeLanguage('ar');
    liveValue = 0;
    egypt();
    const h = mount();
    expect(txt(card(h, 'basic'))).toContain('أساسي');
    expect(txt(card(h, 'pro'))).toContain('احترافي');
    expect(txt(card(h, 'pro'))).toContain('الأكثر طلبا');
    expect(txt(card(h, 'basic'))).not.toContain('الأكثر طلبا');
    expect(txt(card(h, 'credits'))).toContain('اشحن');
    expect(txt(card(h, 'credits'))).toContain('2 رصيد مجاني');
    expect(txt(h.querySelector('[data-testid="period-switch"]'))).toContain('شهران مجانا');
    expect(txt(card(h, 'pro')!.querySelector('[data-testid="per-case"]'))).toContain('للرصيد');
    expect(buttonOf(card(h, 'pro')!)?.textContent).toBe('احصل على احترافي');
    expect([...h.querySelectorAll('thead th')].slice(1)).toHaveLength(3);
  });
});

describe('TrackCards (one plan)', () => {
  it('with a single plan there are two cards side by side, both the same height', () => {
    liveValue = 0;
    const h = mount();
    const grid = h.querySelector('[data-testid="track-grid"]')!;
    expect(grid.getAttribute('data-cards')).toBe('2');
    expect(grid.className).toContain('@2xl:grid-cols-2');
    expect(grid.className).not.toContain('@4xl:grid-cols-3');
    expect(grid.className).toContain('items-stretch');
    const credits = card(h, 'credits')!;
    const monthly = card(h, 'monthly')!;
    expect(credits.className).toContain('h-full');
    expect(monthly.className).toContain('h-full');
    expect(txt(credits)).toContain('EGP 10 / credit');
    expect(txt(monthly)).toContain('EGP 100 / month');
    expect(txt(monthly)).toContain('15 credits every month');
    expect(txt(monthly)).toContain('About EGP 6.7 per credit');
    expect(txt(credits)).toContain('Credits wallet');
    expect(txt(credits)).toContain('Never expires, no monthly reset');
    expect(txt(credits)).toContain('Recharge any amount from EGP 50');
    expect(bullets(credits)).toHaveLength(4);
    expect(bullets(monthly)).toHaveLength(4);
    expect(txt(monthly)).toContain('A patient page uses 1 credit, once per patient. Your first pages are free.');
    expect(txt(monthly)).toContain('A shared team case uses 1 credit, once; your first shared cases are free.');
    expect(txt(credits)).toContain('share a case with colleagues (once per case; your first pages and shared cases are free)');
    expect(credits.querySelector('button')?.textContent).toBe('Recharge credits');
    expect(buttonOf(monthly)?.textContent).toBe('Get Monthly');
  });

  it('with no cases yet there is a neutral tip and no ribbon', () => {
    liveValue = 0;
    const h = mount();
    expect(txt(h)).toContain('Not sure which fits?');
    expect(txt(h)).not.toContain('Recommended for you');
  });

  it('12 cases in 30 days: Monthly carries the "Recommended for you" ribbon and the saving line', () => {
    liveValue = 12;
    const h = mount();
    expect(txt(card(h, 'monthly')!)).toContain('Recommended for you');
    expect(txt(card(h, 'credits')!)).not.toContain('Recommended for you');
    expect(card(h, 'monthly')!.getAttribute('data-recommended')).toBe('true');
    expect(txt(h)).toContain('You used 12 credits in the last 30 days. Monthly saves you EGP 20.');
  });

  it('4 cases in 30 days: Credits are recommended and cost EGP 40 instead of 100', () => {
    liveValue = 4;
    const h = mount();
    expect(txt(card(h, 'credits')!)).toContain('Recommended for you');
    expect(txt(card(h, 'monthly')!)).not.toContain('Recommended for you');
    expect(txt(h)).toContain('You used only 4 credits in the last 30 days. The wallet costs you EGP 40 instead of EGP 100.');
  });

  it('has a comparison table with one row per point, and no yearly switch when the plan has no yearly price', () => {
    liveValue = 0;
    const h = mount();
    const rows = h.querySelectorAll('table tbody tr');
    expect(rows).toHaveLength(4);
    expect(txt(h.querySelector('table')!)).toContain('Price per credit');
    expect(txt(h.querySelector('table')!)).toContain('Stays in your wallet until you use it');
    expect(txt(h.querySelector('table')!)).toContain('Unused credits end each month');
    expect(txt(h.querySelector('table')!)).toContain('Credits wallet');
    expect(h.querySelector('[role="radiogroup"], [role="tablist"]')).toBeNull();
    expect(txt(h)).not.toContain('Yearly');
  });

  it('is in Arabic with the same structure', async () => {
    await i18n.changeLanguage('ar');
    liveValue = 12;
    const h = mount();
    expect(txt(card(h, 'monthly')!)).toContain('موصى بها لك');
    expect(bullets(card(h, 'credits')!)).toHaveLength(4);
    expect(txt(card(h, 'credits')!)).toContain('محفظة الرصيد');
    expect(txt(h.querySelector('[data-testid="wallet-balance"]'))).toContain('في محفظتك الآن');
    expect(txt(card(h, 'monthly')!)).toContain('ويخصم رصيد واحد للحالة المشتركة مع الفريق، مرة واحدة؛ أول حالاتك المشتركة مجانية.');
    expect(txt(card(h, 'credits')!)).toContain('مشاركة حالة مع الزملاء (مرة واحدة لكل حالة؛ أول صفحاتك وحالاتك المشتركة مجانية)');
  });

  it('the Credits card has a wallet box: empty wallet shows 0 credits and the "recharge once" line', () => {
    liveValue = 0;
    const box = card(mount(), 'credits')!.querySelector('[data-testid="wallet-balance"]');
    expect(box).toBeTruthy();
    expect(box!.getAttribute('role')).toBe('group');
    expect(txt(box)).toContain('In your wallet now');
    expect(txt(box!.querySelector('[data-testid="wallet-balance-value"]'))).toBe('0 credits');
    expect(txt(box)).toContain('Empty now. Recharge once and it stays here until you use it.');
    expect(txt(box)).not.toContain('Yours until you use them');
  });

  it('the wallet box shows the credits the dentist has and says they never expire', () => {
    liveValue = 0;
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, balance: 12_000 } }));
    const box = card(mount(), 'credits')!.querySelector('[data-testid="wallet-balance"]');
    expect(txt(box!.querySelector('[data-testid="wallet-balance-value"]'))).toBe('12 credits');
    expect(txt(box)).toContain('Yours until you use them. They never expire.');
    expect(txt(box)).not.toContain('Empty now');
  });

  it('a negative balance shows 0 credits and the empty line in the wallet box', () => {
    liveValue = 0;
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, balance: -3000, negative: true } }));
    const box = card(mount(), 'credits')!.querySelector('[data-testid="wallet-balance"]');
    expect(txt(box!.querySelector('[data-testid="wallet-balance-value"]'))).toBe('0 credits');
    expect(txt(box)).toContain('Empty now');
  });

  it('hides the Credits card when the owner switched credits off', () => {
    liveValue = 0;
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, enabled: false } }));
    const h = mount();
    expect(card(h, 'credits')).toBeNull();
    expect(card(h, 'monthly')).toBeTruthy();
    expect(h.querySelector('[data-testid="track-grid"]')!.className).not.toContain('@2xl:grid-cols-2');
    expect(h.querySelector('[data-testid="track-grid"]')!.getAttribute('data-cards')).toBe('1');
  });

  it('the Monthly card has a coloured box: the cases every month and the saving next to credits', () => {
    liveValue = 0;
    const box = mount().querySelector('[data-testid="plan-box"]');
    expect(txt(box)).toContain('Every month you get');
    expect(txt(box?.querySelector('[data-testid="plan-box-value"]') ?? null)).toBe('15 credits');
    expect(txt(box)).toContain('You save EGP 50 every month compared with credits.');
    expect(txt(box)).not.toContain('Pay yearly');
  });

  it('with a yearly price the box encourages paying yearly, and the switch shows the saving', () => {
    liveValue = 0;
    useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [{ ...MONTHLY, priceYearly: 100_000 }] } }));
    const h = mount();
    expect(txt(h.querySelector('[data-testid="plan-box"]'))).toContain('Pay yearly and save EGP 200 a year.');
    const yearly = [...h.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => txt(b).includes('Yearly'))!;
    expect(txt(yearly)).toBe('Yearly2 months free');
    act(() => yearly.click());
    const box = h.querySelector('[data-testid="plan-box"]');
    expect(txt(box)).toContain('You save EGP 200 compared with paying monthly.');
    expect(txt(box)).not.toContain('Pay yearly and save');
  });

  it('without credits the Monthly box shows no saving against credits', () => {
    liveValue = 0;
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, enabled: false } }));
    expect(txt(mount().querySelector('[data-testid="plan-box"]'))).toContain('One fixed price');
  });

  describe('renewing the plan you are on says when the new month starts', () => {
    afterEach(() => useBilling.setState({ subscription: null } as never));

    const onMonthly = (used: number) =>
      useBilling.setState({
        subscription: {
          current: { id: 's1', planCode: 'monthly', planName: MONTHLY.name, billing: 'monthly', status: 'active', startsAt: '2026-10-01T00:00:00Z', endsAt: '2027-12-01T00:00:00Z', extraDays: 0, pricePaid: 10_000, endedReason: null },
          scheduled: [],
          history: [],
          trial: { limit: 3, used: 3, remaining: 0 },
          usage: { monthlyLimit: 15, usedThisPeriod: used, periodStart: '2026-10-01T00:00:00Z', periodEnd: '2027-12-01T00:00:00Z', bonusRemaining: 0 },
        },
      } as never);

    it('all cases used: "your new month starts as soon as we confirm your payment"', () => {
      liveValue = 0;
      onMonthly(15);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('Your credits for this month are used up. If you renew now, your new month starts as soon as we confirm your payment.');
    });

    it('cases left: the new month waits for this one to end, so nothing is lost', () => {
      liveValue = 0;
      onMonthly(12);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('You still have 3 credits this month. If you renew now, your new month starts when this one ends, or as soon as you use them all, so you lose nothing.');
    });

    it('a plan with a long tail of extra days (40 days: 10 come after this month) never promises an early start, with cases left or none', () => {
      liveValue = 0;
      const tail = (used: number, endsAt = '2027-12-11T00:00:00Z') =>
        useBilling.setState({
          subscription: {
            current: { id: 's1', planCode: 'monthly', planName: MONTHLY.name, billing: 'monthly', status: 'active', startsAt: '2026-10-01T00:00:00Z', endsAt, extraDays: 10, pricePaid: 10_000, endedReason: null },
            scheduled: [],
            history: [],
            trial: { limit: 3, used: 3, remaining: 0 },
            usage: { monthlyLimit: 15, usedThisPeriod: used, periodStart: '2026-10-01T00:00:00Z', periodEnd: '2027-12-01T00:00:00Z', bonusRemaining: 0 },
          },
        } as never);
      for (const used of [12, 15]) {
        tail(used);
        const note = txt(mount().querySelector('[data-testid="renew-note"]'));
        expect(note).toBe('If you renew now, your new month starts when your current plan ends.');
        expect(note).not.toContain('as soon as');
      }
      // Seven days or fewer of tail still count as "this month" (a short February): the early-start wording stays.
      tail(15, '2027-12-08T00:00:00Z');
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toContain('Your credits for this month are used up. If you renew now, your new month starts as soon as we confirm your payment.');
    });

    it('Arabic uses the right plural', async () => {
      await i18n.changeLanguage('ar');
      liveValue = 0;
      onMonthly(13);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toContain('ما زال لديك 2 رصيد هذا الشهر');
    });

    it('no note when you are not on this plan yet', () => {
      liveValue = 0;
      useBilling.setState({ subscription: null } as never);
      expect(mount().querySelector('[data-testid="renew-note"]')).toBeNull();
    });
  });
  describe('a yearly pool: the cases are for the whole year', () => {
    afterEach(() => {
      useBilling.setState({ subscription: null } as never);
      useCheckout.setState({ target: null });
    });

    const YEARLY = { ...MONTHLY, priceYearly: 100_000, yearlyBonusCases: 20 };
    const onPool = (used: number, over: Record<string, unknown> = {}) => {
      useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [YEARLY] } }));
      useBilling.setState({
        subscription: {
          current: { id: 's1', planCode: 'monthly', planName: MONTHLY.name, billing: 'yearly', status: 'active', startsAt: '2026-10-01T00:00:00Z', endsAt: '2027-10-01T00:00:00Z', extraDays: 0, pricePaid: 100_000, endedReason: null },
          scheduled: [],
          history: [],
          trial: { limit: 3, used: 3, remaining: 0 },
          usage: { monthlyLimit: 200, usedThisPeriod: used, periodStart: '2026-10-01T00:00:00Z', periodEnd: '2027-10-01T00:00:00Z', bonusRemaining: 0, period: 'year', ...over },
        },
      } as never);
    };

    it('the card opens on the dentist own year: pool, per-case price from the pool, and unused cases end with the year', () => {
      liveValue = 0;
      onPool(20);
      const m = card(mount(), 'monthly')!;
      expect(txt(m)).toContain('EGP 1,000 / year');
      expect(txt(m)).toContain('200 credits for the year');
      expect(txt(m.querySelector('[data-testid="per-case"]'))).toBe('EGP 5 a credit');
      expect(txt(m)).toContain('Unused credits end with the year');
      expect(txt(m)).not.toContain('every month');
      expect(txt(m.querySelector('[data-testid="plan-box"]'))).toContain('Left this year');
      expect(txt(m.querySelector('[data-testid="plan-box-value"]'))).toBe('180 of 200 credits left');
      expect(txt(m)).toContain('Renew Monthly');
    });

    it('renew hint: cases left say the new year starts when this one ends or when they are used up; none left says it starts at once', () => {
      liveValue = 0;
      onPool(188);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('You still have 12 credits this year. If you renew now, your new year starts when this one ends, or as soon as you use them all, so you lose nothing.');
      act(() => root?.unmount());
      host?.remove();
      onPool(200);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('Your credits for this year are used up. If you renew now, your new year starts as soon as we confirm your payment.');
    });

    it('an old yearly plan (no pool) keeps its monthly wording', () => {
      liveValue = 0;
      onPool(3, { monthlyLimit: 15, period: undefined });
      const m = card(mount(), 'monthly')!;
      expect(txt(m.querySelector('[data-testid="plan-box"]'))).not.toContain('this year');
    });

    it('"Renew" opens the "How long?" pop-up right here and never leaves the page', () => {
      liveValue = 0;
      onPool(20);
      const h = mount();
      const before = window.location.href;
      act(() => [...h.querySelectorAll('button')].find((b) => txt(b).startsWith('Renew'))!.click());
      expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
      expect(window.location.href).toBe(before);
    });

    it('Arabic: the pool uses the right plural (180 takes the singular noun)', async () => {
      await i18n.changeLanguage('ar');
      liveValue = 0;
      useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [{ ...YEARLY, yearlyBonusCases: 0 }] } }));
      onPool(20, { monthlyLimit: 180 });
      useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [{ ...YEARLY, yearlyBonusCases: 0 }] } }));
      expect(txt(card(mount(), 'monthly')!)).toContain('180 رصيد للسنة');
    });
  });
});

describe('TrackCards (plan ended notice)', () => {
  afterEach(() => {
    useBilling.setState({ subscription: null } as never);
    vi.useRealTimers();
  });

  const endedSub = () =>
    useBilling.setState({
      subscription: {
        current: { id: 's1', planCode: 'pro', planName: PRO.name, billing: 'monthly', status: 'active', startsAt: '2026-10-01T00:00:00Z', endsAt: '2026-11-20T00:00:00Z', extraDays: 0, pricePaid: 30_000, endedReason: null },
        scheduled: [],
        history: [],
        trial: { limit: 3, used: 3, remaining: 0 },
        usage: { monthlyLimit: 25, usedThisPeriod: 0, periodStart: '2026-10-01T00:00:00Z', periodEnd: '2026-11-20T00:00:00Z', bonusRemaining: 0 },
      },
    } as never);

  it('shows a notice with the plan name and end date when the current plan has ended', () => {
    liveValue = 0;
    vi.setSystemTime('2026-11-25T00:00:00Z');
    endedSub();
    const h = mount();
    expect(txt(h)).toContain('Your Pro plan ended on 20 November 2026.');
  });

  it('shows no notice while the plan is still active', () => {
    liveValue = 0;
    vi.setSystemTime('2026-11-15T00:00:00Z');
    endedSub();
    const h = mount();
    expect(txt(h)).not.toContain('ended on');
  });
});
