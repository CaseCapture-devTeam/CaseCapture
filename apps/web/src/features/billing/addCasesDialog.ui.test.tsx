import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenceClaims, PlanDto, PlansResponse } from '@casecapture/shared';
import i18n from '@/i18n';

// The saved copy of the prices lives in the device database: these tests keep it empty.
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));

import { useSession } from '@/features/auth/session';
import { AddCasesHost } from './AddCasesDialog';
import { billingApi } from './api';
import { openAddCases, useAddCases, useCheckout } from './checkoutStore';
import { useBilling } from './store';

/**
 * The "Recharge" pop-up: Plan or Wallet. These tests drive it the way the app does (openAddCases), with the licence card and the
 * price list the stores would hold, and read what opens next from the checkout store.
 */

const FEATURES = { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false } as PlanDto['features'];
const plan = (code: string, o: Partial<PlanDto> = {}): PlanDto => ({
  code,
  name: { en: code, ar: code },
  description: { en: '', ar: '' },
  priceMonthly: 12_000,
  priceYearly: 100_000,
  casesPerMonth: 15,
  yearlyBonusCases: 0,
  features: FEATURES,
  badge: null,
  ...o,
});
const response = (plans: PlanDto[]): PlansResponse => ({ plans, packs: [], payment: {} as PlansResponse['payment'], currency: 'EGP', globalFeatures: {} as PlansResponse['globalFeatures'] });

const DAY = 24 * 60 * 60 * 1000;
const licence = (o: { trial?: boolean; walletOn?: boolean; price?: number } = {}): LicenceClaims =>
  ({
    plan: o.trial ? { id: 'trial', name: 'Free trial', billing: null } : { id: 'monthly', name: 'Monthly', billing: 'monthly' },
    quota: o.trial
      ? { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: true }
      : { monthlyLimit: 15, usedThisPeriod: 15, periodStart: Date.now() - 10 * DAY, periodEnd: Date.now() + 20 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    wallet: { enabled: o.walletOn ?? true, pricePerCase: o.price ?? 1000, balance: 0 },
    countRule: 'export',
    subscriptionEnd: o.trial ? null : Date.now() + 20 * DAY,
  }) as unknown as LicenceClaims;

let root: Root | null = null;
let host: HTMLElement | null = null;
let where = '';
function Where() {
  const loc = useLocation();
  where = `${loc.pathname}${loc.hash}`;
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  where = '';
  useCheckout.setState({ target: null });
  useAddCases.setState({ open: false, goToPlans: null });
  useBilling.setState({ plans: response([plan('monthly')]), plansState: { status: 'ready', error: null }, plansStale: false, subscription: null, wallet: null });
  useSession.setState({ licence: licence(), online: true });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useCheckout.setState({ target: null });
  useAddCases.setState({ open: false, goToPlans: null });
  vi.restoreAllMocks();
});

async function mount(extra?: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <Where />
        <button type="button" data-testid="opener" onClick={() => openAddCases()}>
          Recharge here
        </button>
        {extra}
        <AddCasesHost />
      </MemoryRouter>,
    ),
  );
}
const tick = (ms = 20) => act(async () => new Promise((r) => setTimeout(r, ms)));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const q = (sel: string) => document.querySelector<HTMLElement>(sel);
/** Text with the no-break spaces of money ("EGP 5.56") turned into plain spaces. */
const norm = (el: Element) => (el.textContent ?? '').replace(new RegExp(String.fromCharCode(160), 'g'), ' ');
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
/** Press the page's own button (the way the hero's pill does) and let the chooser settle. */
const open = async () => {
  const opener = q('[data-testid="opener"]')!;
  opener.focus();
  await click(opener);
  await tick(40);
};

describe('openAddCases', () => {
  it('only opens the chooser: no page change, no checkout yet', async () => {
    await mount();
    expect(useAddCases.getState().open).toBe(false);
    await open();
    expect(useAddCases.getState().open).toBe(true);
    expect(where).toBe('/');
    expect(useCheckout.getState().target).toBeNull();
  });

  it('remembers where a trial dentist with several plans should land, when the page gives one', async () => {
    const scroll = vi.fn();
    openAddCases({ goToPlans: scroll });
    expect(useAddCases.getState().goToPlans).toBe(scroll);
    openAddCases();
    expect(useAddCases.getState().goToPlans).toBeNull();
  });
});

describe('the chooser', () => {
  it('has a title, a one-line subtitle and TWO cards side by side (stacked only on the narrowest phones)', async () => {
    await mount();
    await open();
    const d = dialog()!;
    expect(d.textContent).toContain('Recharge');
    expect(d.textContent).toContain('Choose how you want to get more credits.');
    const cards = q('[data-testid="add-cases-cards"]')!;
    expect(cards.children).toHaveLength(2);
    expect(cards.className).toContain('grid-cols-1');
    expect(cards.className).toContain('min-[360px]:grid-cols-2');
    expect(cards.children[0]).toBe(q('[data-testid="add-cases-plan"]'));
    expect(cards.children[1]).toBe(q('[data-testid="add-cases-wallet"]'));
  });

  it('Plan card: icon, the cases a month or a year, the lowest honest price per case, and when it renews', async () => {
    await mount();
    await open();
    const card = q('[data-testid="add-cases-plan"]')!;
    expect(card.tagName).toBe('BUTTON');
    expect(card.querySelector('svg')).not.toBeNull();
    expect(card.textContent).toContain('Plan');
    expect(card.textContent).toContain('15 credits a month, or 180 a year');
    // 100 000 piasters for 180 cases = 5.56 a case (the yearly price is the lower one).
    expect(norm(card)).toContain('From EGP 5.56 per credit');
    expect(card.textContent).toContain('Renews when you choose');
  });

  it('Plan card without a yearly price leaves the year out, and prices the case from the monthly price', async () => {
    useBilling.setState({ plans: response([plan('monthly', { priceYearly: null })]) });
    await mount();
    await open();
    const card = q('[data-testid="add-cases-plan"]')!;
    expect(card.textContent).toContain('15 credits a month');
    expect(card.textContent).not.toContain('a year');
    expect(norm(card)).toContain('From EGP 8 per credit');
  });

  it('Wallet card: icon, pay only for what you use, the price per case, credits never expire', async () => {
    await mount();
    await open();
    const card = q('[data-testid="add-cases-wallet"]')!;
    expect(card.tagName).toBe('BUTTON');
    expect(card.querySelector('svg')).not.toBeNull();
    expect(card.textContent).toContain('Wallet');
    expect(card.textContent).toContain('Pay only for what you use');
    expect(norm(card)).toContain('EGP 10 per credit');
    expect(card.textContent).toContain('Credits never expire');
  });

  it('the Plan card is always the highlighted one: an accent border and a badge, "Best value" only when a case on the plan really costs less than a credit', async () => {
    await mount();
    await open();
    const plan1 = q('[data-testid="add-cases-plan"]')!;
    expect(plan1.className).toContain('border-accent');
    expect(q('[data-testid="add-cases-wallet"]')!.className).not.toContain('border-accent');
    expect(q('[data-testid="add-cases-badge"]')!.textContent).toBe('Best value');
    expect(plan1.dataset.badge).toBe('best');
  });

  it('is still highlighted but says "Recommended", not "Best value", when the plan is not cheaper per case than the wallet', async () => {
    // A credit is EGP 4: the plan's lowest price (EGP 5.56 a case) is dearer.
    useSession.setState({ licence: licence({ price: 400 }) });
    await mount();
    await open();
    const card = q('[data-testid="add-cases-plan"]')!;
    expect(card.className).toContain('border-accent');
    expect(q('[data-testid="add-cases-badge"]')!.textContent).toBe('Recommended');
    expect(card.dataset.badge).toBe('recommended');
    expect(dialog()!.textContent).not.toContain('Best value');
  });

  it('the cards are real buttons with clear names (the title names the card, the rest describes it)', async () => {
    await mount();
    await open();
    for (const [id, name] of [
      ['plan', 'Plan'],
      ['wallet', 'Wallet'],
    ] as const) {
      const card = q(`[data-testid="add-cases-${id}"]`)!;
      expect(card.tagName).toBe('BUTTON');
      expect(card.getAttribute('type')).toBe('button');
      expect(document.getElementById(card.getAttribute('aria-labelledby')!)!.textContent).toBe(name);
      expect(document.getElementById(card.getAttribute('aria-describedby')!)!.textContent).not.toBe('');
      // Keyboard: a button is reached with Tab and pressed with Enter or Space, so nothing extra is needed.
      expect(card.tabIndex).toBe(0);
    }
  });
});

describe('what each card leads to', () => {
  it('Plan: closes the chooser and opens the renew pop-up ("How long?") on the dentist\'s own plan, without changing the page', async () => {
    await mount();
    await open();
    await click(q('[data-testid="add-cases-plan"]'));
    await tick();
    expect(useAddCases.getState().open).toBe(false);
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
    expect(where).toBe('/');
  });

  it('Wallet: closes the chooser and opens the recharge pop-up', async () => {
    await mount();
    await open();
    await click(q('[data-testid="add-cases-wallet"]'));
    await tick();
    expect(useAddCases.getState().open).toBe(false);
    expect(useCheckout.getState().target).toEqual({ kind: 'topup', topupAmount: 0 });
    expect(where).toBe('/');
  });

  it('a free-trial dentist with exactly one paid plan: Plan opens the same pop-up titled "Choose your plan"', async () => {
    useSession.setState({ licence: licence({ trial: true }) });
    await mount();
    await open();
    expect(q('[data-testid="add-cases-plan"]')!.textContent).toContain('15 credits a month, or 180 a year');
    await click(q('[data-testid="add-cases-plan"]'));
    await tick();
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'monthly', heading: 'choose' });
    expect(where).toBe('/');
  });

  it('a free-trial dentist with several plans: the card is the general one and Plan goes to the Plans page (or the page\'s own scroll)', async () => {
    useBilling.setState({ plans: response([plan('monthly'), plan('pro', { casesPerMonth: 40, priceMonthly: 30_000, priceYearly: 200_000 })]) });
    useSession.setState({ licence: licence({ trial: true }) });
    await mount();
    await open();
    const card = q('[data-testid="add-cases-plan"]')!;
    expect(card.textContent).toContain('Monthly or yearly plans');
    // The lowest per case over a year across both plans: 200 000 / 480 = 4.17.
    expect(norm(card)).toContain('From EGP 4.17 per credit');
    await click(card);
    await tick();
    expect(useCheckout.getState().target).toBeNull();
    expect(where).toBe('/subscription#plans');

    // The Plans page gives its own scroll: that runs, and the route stays.
    where = '';
    const scroll = vi.fn();
    await act(async () => openAddCases({ goToPlans: scroll }));
    await tick(40);
    await click(q('[data-testid="add-cases-plan"]'));
    await tick();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(where).toBe('');
  });
});

describe('only one way available: no chooser', () => {
  it('wallet switched off, on a plan: straight to the renew pop-up, even before the prices are loaded', async () => {
    useSession.setState({ licence: licence({ walletOn: false }) });
    useBilling.setState({ plans: null, plansState: { status: 'idle', error: null } });
    const plansSpy = vi.spyOn(billingApi, 'plans').mockResolvedValue(response([plan('monthly')]));
    await mount();
    await open();
    expect(dialog()).toBeNull();
    expect(useAddCases.getState().open).toBe(false);
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
    // The renew pop-up loads the prices itself: nothing was asked here.
    expect(plansSpy).not.toHaveBeenCalled();
    expect(where).toBe('/');
  });

  it('wallet switched off, free trial with one plan: straight to "Choose your plan"', async () => {
    useSession.setState({ licence: licence({ trial: true, walletOn: false }) });
    await mount();
    await open();
    expect(dialog()).toBeNull();
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'monthly', heading: 'choose' });
  });

  it('wallet switched off by the owner\'s live answer wins over an older licence card', async () => {
    useBilling.setState({ wallet: { enabled: false } as never });
    await mount();
    await open();
    expect(dialog()).toBeNull();
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
  });

  it('no paid plan on sale: straight to the recharge pop-up', async () => {
    useBilling.setState({ plans: response([]) });
    await mount();
    await open();
    expect(dialog()).toBeNull();
    expect(useCheckout.getState().target).toEqual({ kind: 'topup', topupAmount: 0 });
  });

  it('neither a plan nor the wallet: says so, and offers nothing to press', async () => {
    useSession.setState({ licence: licence({ trial: true, walletOn: false }) });
    useBilling.setState({ plans: response([]) });
    await mount();
    await open();
    expect(q('[data-testid="add-cases-none"]')!.textContent).toBe('Adding credits is not available right now. Please try again later.');
    expect(q('[data-testid="add-cases-cards"]')).toBeNull();
    expect(useCheckout.getState().target).toBeNull();
  });
});

describe('prices that are not loaded yet', () => {
  beforeEach(() => {
    useBilling.setState({ plans: null, plansState: { status: 'idle', error: null } });
  });

  it('loads them inside the pop-up (a loading state first), then shows the cards', async () => {
    let resolve!: (r: PlansResponse) => void;
    vi.spyOn(billingApi, 'plans').mockReturnValue(new Promise<PlansResponse>((r) => (resolve = r)));
    await mount();
    await open();
    expect(q('[role="status"][aria-label="Loading prices"]')).not.toBeNull();
    expect(q('[data-testid="add-cases-cards"]')).toBeNull();
    await act(async () => resolve(response([plan('monthly')])));
    await tick(40);
    expect(q('[role="status"][aria-label="Loading prices"]')).toBeNull();
    expect(q('[data-testid="add-cases-plan"]')).not.toBeNull();
    expect(q('[data-testid="add-cases-wallet"]')).not.toBeNull();
  });

  it('a load that fails says so with Retry, keeps the wallet (it needs no prices), and Retry loads again', async () => {
    const spy = vi.spyOn(billingApi, 'plans').mockRejectedValue(new Error('down'));
    await mount();
    await open();
    await tick(40);
    const alert = q('[role="alert"]')!;
    expect(alert.textContent).toContain('We could not load the prices. Check your connection and try again.');
    expect(q('[data-testid="add-cases-plan"]')).toBeNull();
    expect(q('[data-testid="add-cases-wallet"]')).not.toBeNull();
    spy.mockResolvedValue(response([plan('monthly')]));
    await click([...alert.querySelectorAll('button')].find((b) => b.textContent === 'Try again'));
    await tick(40);
    expect(q('[role="alert"]')).toBeNull();
    expect(q('[data-testid="add-cases-plan"]')).not.toBeNull();
  });
});

describe('offline', () => {
  it('says so honestly, and the cards (which need the connection to pay) are switched off', async () => {
    useSession.setState({ online: false });
    await mount();
    await open();
    expect(q('[data-testid="add-cases-offline"]')!.textContent).toBe('You are offline. Connect to the internet to add credits.');
    expect((q('[data-testid="add-cases-plan"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-testid="add-cases-wallet"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('online: no offline note', async () => {
    await mount();
    await open();
    expect(q('[data-testid="add-cases-offline"]')).toBeNull();
  });
});

describe('focus', () => {
  it('Escape closes the chooser and focus goes back to the button that opened it', async () => {
    await mount();
    await open();
    expect(document.activeElement).not.toBe(q('[data-testid="opener"]'));
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await tick(40);
    expect(useAddCases.getState().open).toBe(false);
    expect(document.activeElement).toBe(q('[data-testid="opener"]'));
  });

  it('picking a card closes the chooser first (focus returns to the button), then opens the next pop-up from there', async () => {
    await mount();
    await open();
    await click(q('[data-testid="add-cases-wallet"]'));
    await tick(40);
    expect(document.activeElement).toBe(q('[data-testid="opener"]'));
    expect(useCheckout.getState().target).toEqual({ kind: 'topup', topupAmount: 0 });
  });
});

describe('in Arabic', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('is fully translated, with the plural of the monthly cases', async () => {
    await mount();
    await open();
    const d = dialog()!;
    expect(d.textContent).toContain('اشحن الرصيد');
    expect(d.textContent).toContain('اختر الطريقة التي تفضلها للحصول على رصيد أكثر.');
    expect(q('[data-testid="add-cases-badge"]')!.textContent).toBe('الأوفر');
    const plan1 = q('[data-testid="add-cases-plan"]')!;
    expect(plan1.textContent).toContain('الباقة');
    expect(plan1.textContent).toContain('15 رصيد في الشهر، أو 180 في السنة');
    expect(plan1.textContent).toContain('تتجدد حين تختار أنت');
    expect(plan1.textContent).toMatch(/من .+ للرصيد/);
    const wallet = q('[data-testid="add-cases-wallet"]')!;
    expect(wallet.textContent).toContain('المحفظة');
    expect(wallet.textContent).toContain('ادفع فقط مقابل ما تستخدمه');
    expect(wallet.textContent).toContain('رصيدك لا تنتهي صلاحيته');
    expect(wallet.textContent).toMatch(/للرصيد/);
  });

  it('uses the Arabic forms for one, two, a few and many cases a month, and says Recommended in Arabic when it is not Best value', async () => {
    const forms = [1, 2, 5, 15].map((count) => i18n.t('addCases.plan.cases', { count, year: 12 * count }));
    expect(forms).toEqual(['رصيد واحد في الشهر، أو 12 في السنة', '2 رصيد في الشهر، أو 24 في السنة', '5 رصيد في الشهر، أو 60 في السنة', '15 رصيد في الشهر، أو 180 في السنة']);
    useSession.setState({ licence: licence({ price: 400 }) });
    await mount();
    await open();
    expect(q('[data-testid="add-cases-badge"]')!.textContent).toBe('موصى بها');
  });

  it('the Plan card still leads to the renew pop-up in Arabic', async () => {
    await mount();
    await open();
    await click(q('[data-testid="add-cases-plan"]'));
    await tick();
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
  });
});
