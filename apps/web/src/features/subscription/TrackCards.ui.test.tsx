import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlansResponse } from '@casecapture/shared';
import i18n from '@/i18n';

// The cases made in the last 30 days come from the device's database; the test chooses the number.
let liveValue = 0;
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => liveValue }));

import { useBilling } from '@/features/billing/store';
import { useCheckout } from '@/features/billing/checkoutStore';
import { TrackCards } from './TrackCards';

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

describe('TrackCards (the two ways to pay)', () => {
  it('shows Credits and Monthly side by side on wide screens (two columns, stacked on phones), both the same height', () => {
    liveValue = 0;
    const h = mount();
    const grid = h.querySelector('[data-testid="track-grid"]')!;
    expect(grid.className).toContain('md:grid-cols-2');
    expect(grid.className).toContain('items-stretch');
    const credits = card(h, 'credits')!;
    const monthly = card(h, 'monthly')!;
    expect(credits).toBeTruthy();
    expect(monthly).toBeTruthy();
    expect(credits.className).toContain('h-full');
    expect(monthly.className).toContain('h-full');
    expect(txt(credits)).toContain('EGP 10 / case');
    expect(txt(monthly)).toContain('EGP 100 / month');
    expect(txt(monthly)).toContain('15 cases every month');
    expect(txt(monthly)).toContain('About EGP 6.7 per case');
    expect(txt(credits)).toContain('Credits wallet');
    expect(txt(credits)).toContain('Never expires, no monthly reset');
    expect(txt(credits)).toContain('Recharge any amount from EGP 50');
    expect(credits.querySelectorAll('li')).toHaveLength(4);
    expect(monthly.querySelectorAll('li')).toHaveLength(5);
    expect(txt(monthly)).toContain('A patient page uses 1 case, once per patient. Your first pages are free.');
    expect(txt(monthly)).toContain('A shared team case uses 1 case, once; your first shared cases are free.');
    expect(txt(credits)).toContain('share a case with colleagues (once per case; your first pages and shared cases are free)');
    expect(credits.querySelector('button')?.textContent).toBe('Recharge credits');
    expect(monthly.querySelector('button')?.textContent).toBe('Get Monthly');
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
    expect(txt(h)).toContain('You made 12 cases in the last 30 days. Monthly saves you EGP 20.');
  });

  it('4 cases in 30 days: Credits are recommended and cost EGP 40 instead of 100', () => {
    liveValue = 4;
    const h = mount();
    expect(txt(card(h, 'credits')!)).toContain('Recommended for you');
    expect(txt(card(h, 'monthly')!)).not.toContain('Recommended for you');
    expect(txt(h)).toContain('You made only 4 cases in the last 30 days. The wallet costs you EGP 40 instead of EGP 100.');
  });

  it('has a comparison table with one row per point, and no yearly switch when the plan has no yearly price', () => {
    liveValue = 0;
    const h = mount();
    const rows = h.querySelectorAll('table tbody tr');
    expect(rows).toHaveLength(4);
    expect(txt(h.querySelector('table')!)).toContain('Price per case');
    expect(txt(h.querySelector('table')!)).toContain('Stays in your wallet until you use it');
    expect(txt(h.querySelector('table')!)).toContain('Unused cases end each month');
    expect(txt(h.querySelector('table')!)).toContain('Credits wallet');
    expect(h.querySelector('[role="radiogroup"], [role="tablist"]')).toBeNull();
    expect(txt(h)).not.toContain('Yearly');
  });

  it('is in Arabic with the same structure', async () => {
    await i18n.changeLanguage('ar');
    liveValue = 12;
    const h = mount();
    expect(txt(card(h, 'monthly')!)).toContain('موصى بها لك');
    expect(card(h, 'credits')!.querySelectorAll('li')).toHaveLength(4);
    expect(txt(card(h, 'credits')!)).toContain('محفظة الرصيد');
    expect(txt(h.querySelector('[data-testid="wallet-balance"]'))).toContain('في محفظتك الآن');
    expect(txt(card(h, 'monthly')!)).toContain('وتستهلك الحالة المشتركة مع الفريق حالة واحدة، مرة واحدة؛ أول حالاتك المشتركة مجانية.');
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
    expect(h.querySelector('[data-testid="track-grid"]')!.className).not.toContain('md:grid-cols-2');
  });

  it('the Monthly card has a coloured box: the cases every month and the saving next to credits', () => {
    liveValue = 0;
    const box = mount().querySelector('[data-testid="monthly-box"]');
    expect(txt(box)).toContain('Every month you get');
    expect(txt(box?.querySelector('[data-testid="monthly-box-value"]') ?? null)).toBe('15 cases');
    expect(txt(box)).toContain('You save EGP 50 every month compared with credits.');
    expect(txt(box)).not.toContain('Pay yearly');
  });

  it('with a yearly price the box encourages paying yearly, and the switch shows the saving', () => {
    liveValue = 0;
    useBilling.setState((s) => ({ plans: s.plans && { ...s.plans, plans: [{ ...MONTHLY, priceYearly: 100_000 }] } }));
    const h = mount();
    expect(txt(h.querySelector('[data-testid="monthly-box"]'))).toContain('Pay yearly and save EGP 200 a year.');
    const yearly = [...h.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => txt(b).includes('Yearly'))!;
    expect(txt(yearly)).toBe('Yearly, save 17%');
    act(() => yearly.click());
    const box = h.querySelector('[data-testid="monthly-box"]');
    expect(txt(box)).toContain('You save EGP 200 compared with paying monthly.');
    expect(txt(box)).not.toContain('Pay yearly and save');
  });

  it('without credits the Monthly box shows no saving against credits', () => {
    liveValue = 0;
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, enabled: false } }));
    expect(txt(mount().querySelector('[data-testid="monthly-box"]'))).toContain('One fixed price');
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
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('Your cases for this month are used up. If you renew now, your new month starts as soon as we confirm your payment.');
    });

    it('cases left: the new month waits for this one to end, so nothing is lost', () => {
      liveValue = 0;
      onMonthly(12);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('You still have 3 cases this month. If you renew now, your new month starts when this one ends, or as soon as you use them all, so you lose nothing.');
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
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toContain('Your cases for this month are used up. If you renew now, your new month starts as soon as we confirm your payment.');
    });

    it('Arabic uses the right plural', async () => {
      await i18n.changeLanguage('ar');
      liveValue = 0;
      onMonthly(13);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toContain('ما زالت لديك حالتان هذا الشهر');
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
      expect(txt(m)).toContain('200 cases for the year');
      expect(txt(m)).toContain('About EGP 5 per case');
      expect(txt(m)).toContain('Unused cases end with the year');
      expect(txt(m)).not.toContain('every month');
      expect(txt(m.querySelector('[data-testid="monthly-box"]'))).toContain('Left this year');
      expect(txt(m.querySelector('[data-testid="monthly-box-value"]'))).toBe('180 of 200 cases left');
      expect(txt(m)).toContain('Renew Monthly');
    });

    it('renew hint: cases left say the new year starts when this one ends or when they are used up; none left says it starts at once', () => {
      liveValue = 0;
      onPool(188);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('You still have 12 cases this year. If you renew now, your new year starts when this one ends, or as soon as you use them all, so you lose nothing.');
      act(() => root?.unmount());
      host?.remove();
      onPool(200);
      expect(txt(mount().querySelector('[data-testid="renew-note"]'))).toBe('Your cases for this year are used up. If you renew now, your new year starts as soon as we confirm your payment.');
    });

    it('an old yearly plan (no pool) keeps its monthly wording', () => {
      liveValue = 0;
      onPool(3, { monthlyLimit: 15, period: undefined });
      const m = card(mount(), 'monthly')!;
      expect(txt(m.querySelector('[data-testid="monthly-box"]'))).not.toContain('this year');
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
      expect(txt(card(mount(), 'monthly')!)).toContain('180 حالة للسنة');
    });
  });
});
