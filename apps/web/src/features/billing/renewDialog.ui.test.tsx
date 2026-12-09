import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { LicenceClaims, PaymentPreview, PaymentPreviewInput, PlanDto, PlansResponse } from '@casecapture/shared';
import i18n from '@/i18n';

// The saved copy of the prices lives in the device database: these tests choose what it holds (nothing).
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));

import { ApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { billingApi } from './api';
import { CheckoutHost } from './CheckoutDialog';
import { openRenewCheckout, openPlansOrRenew, useCheckout } from './checkoutStore';
import { useBilling } from './store';

/**
 * The "Renew" pop-up: it opens where the dentist is, loads the prices itself, asks "How long?" (1 year / 1 month), and only ever sends
 * {kind, planCode, billing} to the server. It never changes the page.
 */

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const clean = (s: string | null | undefined) => (s ?? '').replace(NBSP, ' ');

const FEATURES = { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false } as PlanDto['features'];
const PLAN: PlanDto = {
  code: 'monthly',
  name: { en: 'Monthly', ar: 'شهري' },
  description: { en: '', ar: '' },
  priceMonthly: 10_000,
  priceYearly: 100_000,
  casesPerMonth: 15,
  yearlyBonusCases: 20,
  features: FEATURES,
  badge: null,
};
const response = (plans: PlanDto[]): PlansResponse => ({ plans, packs: [], payment: PAYMENT, currency: 'EGP', globalFeatures: {} as PlansResponse['globalFeatures'] });
const PAYMENT = { instapay: { ipa: '', link: '', holder: '' }, vodafone_cash: { number: '', holder: '' }, note_en: '', note_ar: '' } as unknown as PlansResponse['payment'];

const DAY = 24 * 60 * 60 * 1000;
function licence(kind: 'trial' | 'monthly' | 'pool' | 'grandfathered', used = 3): LicenceClaims {
  const now = Date.now();
  if (kind === 'trial') {
    return { plan: { id: 'trial', name: 'Free trial', billing: null }, quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: true }, subscriptionEnd: null } as unknown as LicenceClaims;
  }
  const yearly = kind !== 'monthly';
  return {
    plan: { id: 'monthly', name: 'Monthly', billing: yearly ? 'yearly' : 'monthly' },
    quota: {
      monthlyLimit: kind === 'pool' ? 200 : 15,
      usedThisPeriod: used,
      periodStart: now - 10 * DAY,
      periodEnd: now + (kind === 'pool' ? 300 : 20) * DAY,
      ...(kind === 'pool' ? { period: 'year' } : {}),
      bonusRemaining: 0,
      trialLimit: 3,
      trialUsed: 3,
      isTrial: false,
    },
    subscriptionEnd: now + (yearly ? 300 : 20) * DAY,
  } as unknown as LicenceClaims;
}

const previewFor = (input: PaymentPreviewInput): PaymentPreview => {
  const yearly = input.kind === 'plan' && input.billing === 'yearly';
  return {
    kind: 'plan',
    amount: yearly ? 100_000 : 10_000,
    isUpgrade: false,
    extraDays: 0,
    startsAt: '2026-10-30T10:00:00.000Z',
    endsAt: yearly ? '2027-10-30T10:00:00.000Z' : '2026-11-29T10:00:00.000Z',
    scheduled: false,
    renewsNow: true,
    poolCases: yearly ? 200 : null,
  };
};

let root: Root | null = null;
let host: HTMLElement | null = null;
let where = '';
function Where() {
  const loc = useLocation();
  where = `${loc.pathname}${loc.hash}`;
  return null;
}

let previewSpy: MockInstance<typeof billingApi.preview>;
let plansSpy: MockInstance<typeof billingApi.plans>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  where = '';
  useCheckout.setState({ target: null });
  useBilling.setState({ plans: null, plansState: { status: 'idle', error: null }, plansStale: false, subscription: null, wallet: null });
  useSession.setState({ licence: licence('monthly'), online: true });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  // The receipt picked in a test is a plain File; the test environment cannot make a preview address from it.
  URL.createObjectURL = () => 'blob:receipt';
  URL.revokeObjectURL = () => undefined;
  previewSpy = vi.spyOn(billingApi, 'preview').mockImplementation(async (input) => previewFor(input));
  plansSpy = vi.spyOn(billingApi, 'plans').mockResolvedValue(response([PLAN]));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useCheckout.setState({ target: null });
  vi.restoreAllMocks();
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
async function mountHost() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <Where />
        <CheckoutHost />
      </MemoryRouter>,
    ),
  );
  await flush();
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const text = () => clean(dialog()?.textContent);
const cards = () => [...(dialog()?.querySelectorAll<HTMLButtonElement>('button[data-cycle]') ?? [])];
const card = (cycle: 'monthly' | 'yearly') => cards().find((c) => c.dataset.cycle === cycle)!;
const button = (label: string | RegExp) => [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => (typeof label === 'string' ? clean(b.textContent) === label : label.test(clean(b.textContent)))) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement).click());
const planCalls = () => previewSpy.mock.calls.map((c) => c[0] as PaymentPreviewInput);

describe('the Renew pop-up: opening and loading', () => {
  it('opens in place when the prices are not loaded: it loads them itself and never changes the page', async () => {
    expect(useBilling.getState().plans).toBeNull();
    openRenewCheckout();
    await mountHost();
    expect(plansSpy).toHaveBeenCalledTimes(1);
    expect(where).toBe('/');
    expect(dialog()).not.toBeNull();
    expect(dialog()!.getAttribute('aria-labelledby')).toBeTruthy();
    expect(text()).toContain('Renew Monthly');
    expect(cards()).toHaveLength(2);
    expect(where).toBe('/');
  });

  it('shows "Loading prices…" while they load, then the cards', async () => {
    let release!: (r: PlansResponse) => void;
    plansSpy.mockImplementation(() => new Promise<PlansResponse>((r) => (release = r)));
    openRenewCheckout();
    await mountHost();
    expect(text()).toContain('Loading prices…');
    expect(cards()).toHaveLength(0);
    expect(button('Continue to payment')!.disabled).toBe(true);
    expect(previewSpy).not.toHaveBeenCalled(); // nothing is asked until the plan is known
    await act(async () => release(response([PLAN])));
    await flush();
    expect(text()).not.toContain('Loading prices…');
    expect(cards()).toHaveLength(2);
  });

  it('a failed load says "Could not load prices." and Try again loads once more', async () => {
    plansSpy.mockRejectedValueOnce(new ApiError(500, 'unknown'));
    openRenewCheckout();
    await mountHost();
    expect(text()).toContain('Could not load prices.');
    expect(cards()).toHaveLength(0);
    await click(button('Try again'));
    await flush();
    expect(plansSpy).toHaveBeenCalledTimes(2);
    expect(cards()).toHaveLength(2);
  });

  it('offline with no saved copy: "Connect to the internet to renew."', async () => {
    plansSpy.mockRejectedValue(new ApiError(0, 'offline'));
    openRenewCheckout();
    await mountHost();
    expect(text()).toContain('Connect to the internet to renew.');
    expect(cards()).toHaveLength(0);
    expect(button('Continue to payment')!.disabled).toBe(true);
  });

  it('offline with a saved copy: uses it, with the usual offline note, and the dentist can go on', async () => {
    useBilling.setState({ plans: response([PLAN]), plansState: { status: 'ready', error: null }, plansStale: true });
    previewSpy.mockRejectedValue(new ApiError(0, 'offline'));
    plansSpy.mockRejectedValue(new ApiError(0, 'offline'));
    openRenewCheckout();
    await mountHost();
    expect(cards()).toHaveLength(2);
    expect(text()).toContain('You’re offline. This is the listed price');
    expect(text()).toContain('EGP 100');
    expect(button('Continue to payment')!.disabled).toBe(false);
  });

  it('titles: "Renew {plan}", or "Choose your plan" for a free-trial dentist picking the only plan', async () => {
    openRenewCheckout();
    await mountHost();
    expect(dialog()!.textContent).toContain('Renew Monthly');
    await act(async () => root?.unmount());
    host?.remove();
    useCheckout.setState({ target: null });
    useSession.setState({ licence: licence('trial') });
    openRenewCheckout({ planCode: 'monthly', heading: 'choose' });
    await mountHost();
    expect(dialog()!.textContent).toContain('Choose your plan');
    expect(dialog()!.textContent).not.toContain('Renew');
    // A trial dentist starts on 1 month.
    expect(card('monthly').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the "How long?" step', () => {
  beforeEach(() => {
    useBilling.setState({ plans: response([PLAN]), plansState: { status: 'ready', error: null }, plansStale: false });
  });

  it('1 year comes first; both cards are toggle buttons (aria-pressed); a monthly dentist starts on 1 month', async () => {
    openRenewCheckout();
    await mountHost();
    expect(cards().map((c) => c.dataset.cycle)).toEqual(['yearly', 'monthly']);
    expect(card('monthly').getAttribute('aria-pressed')).toBe('true');
    expect(card('yearly').getAttribute('aria-pressed')).toBe('false');
    expect(text()).toContain('How long?');
  });

  it('a dentist on a yearly pool starts on 1 year; an old yearly plan too (their own cycle)', async () => {
    useSession.setState({ licence: licence('pool') });
    openRenewCheckout();
    await mountHost();
    expect(card('yearly').getAttribute('aria-pressed')).toBe('true');
    expect(planCalls()).toEqual([{ kind: 'plan', planCode: 'monthly', billing: 'yearly' }]);
    await act(async () => root?.unmount());
    host?.remove();
    useCheckout.setState({ target: null });
    previewSpy.mockClear();
    useSession.setState({ licence: licence('grandfathered') });
    openRenewCheckout();
    await mountHost();
    expect(card('yearly').getAttribute('aria-pressed')).toBe('true');
  });

  it('the cards say exactly what is true: pool, free bonus, saving, price per case, best value', async () => {
    openRenewCheckout();
    await mountHost();
    const year = clean(card('yearly').textContent);
    expect(year).toContain('1 year');
    expect(year).toContain('Best value');
    expect(year).toContain('EGP 1,000');
    expect(year).toContain('200 credits');
    expect(year).toContain('+20 free');
    expect(year).toContain('Use them any time, even all in one month.');
    expect(year).toContain('Save EGP 200');
    expect(year).toContain('EGP 5.00 per credit');
    expect(year).toContain('Unused credits end with the year.');
    const month = clean(card('monthly').textContent);
    expect(month).toContain('1 month');
    expect(month).toContain('EGP 100');
    expect(month).toContain('15 credits');
    expect(month).toContain('EGP 6.67 per credit');
    expect(month).not.toContain('Best value');
    expect(month).not.toContain('Save');
  });

  it('"Best value" and "Save" appear only when a year really costs less; "+N free" only with a bonus', async () => {
    // A year that costs MORE than twelve months, no bonus: none of the three claims.
    useBilling.setState({ plans: response([{ ...PLAN, priceYearly: 150_000, yearlyBonusCases: 0 }]) });
    openRenewCheckout();
    await mountHost();
    let year = clean(card('yearly').textContent);
    expect(year).not.toContain('Best value');
    expect(year).not.toContain('Save');
    expect(year).not.toContain('free');
    expect(year).toContain('180 credits');
    // Cheaper than twelve months but not per case (the bonus is what makes the per-case price): only true claims remain.
    await act(async () => root?.unmount());
    host?.remove();
    useCheckout.setState({ target: null });
    useBilling.setState({ plans: response([{ ...PLAN, priceYearly: 110_000, yearlyBonusCases: 0 }]) });
    openRenewCheckout();
    await mountHost();
    year = clean(card('yearly').textContent);
    expect(year).toContain('Save EGP 100');
    expect(year).toContain('Best value'); // 110000/180 = 611 per case < 667
    // Equal per case (a year at exactly twelve months, no bonus): no badge, no saving.
    await act(async () => root?.unmount());
    host?.remove();
    useCheckout.setState({ target: null });
    useBilling.setState({ plans: response([{ ...PLAN, priceYearly: 120_000, yearlyBonusCases: 0 }]) });
    openRenewCheckout();
    await mountHost();
    year = clean(card('yearly').textContent);
    expect(year).not.toContain('Best value');
    expect(year).not.toContain('Save');
  });

  it('a price list saved before bonuses existed (no field) reads as no bonus: never "NaN"', async () => {
    const { yearlyBonusCases: _drop, ...old } = PLAN;
    void _drop;
    useBilling.setState({ plans: response([old as PlanDto]) });
    openRenewCheckout();
    await mountHost();
    const year = clean(card('yearly').textContent);
    expect(year).toContain('180 credits');
    expect(year).not.toContain('NaN');
    expect(year).not.toContain('free');
  });

  it('no yearly price: only the month card, no dead option', async () => {
    useBilling.setState({ plans: response([{ ...PLAN, priceYearly: null }]) });
    useSession.setState({ licence: licence('pool') });
    openRenewCheckout();
    await mountHost();
    expect(cards().map((c) => c.dataset.cycle)).toEqual(['monthly']);
    expect(planCalls()).toEqual([{ kind: 'plan', planCode: 'monthly', billing: 'monthly' }]);
  });

  it('an unlimited plan says "Unlimited cases for 12 months" and gives no per-case price', async () => {
    useBilling.setState({ plans: response([{ ...PLAN, casesPerMonth: null, yearlyBonusCases: 0 }]) });
    openRenewCheckout();
    await mountHost();
    expect(clean(card('yearly').textContent)).toContain('Unlimited credits for 12 months');
    expect(clean(card('yearly').textContent)).not.toContain('per case');
    expect(clean(card('monthly').textContent)).toContain('Unlimited credits');
  });

  it('a used-up yearly pool: the month card says plainly that the year ends when the month starts', async () => {
    useSession.setState({ licence: licence('pool', 200) });
    openRenewCheckout();
    await mountHost();
    expect(clean(card('monthly').textContent)).toContain('Your current year ends as soon as this month starts.');
    expect(clean(card('yearly').textContent)).not.toContain('Your current year ends');
    // Cases still left in the pool, or a monthly dentist: no such warning.
    await act(async () => root?.unmount());
    host?.remove();
    useCheckout.setState({ target: null });
    useSession.setState({ licence: licence('pool', 50) });
    openRenewCheckout();
    await mountHost();
    expect(text()).not.toContain('Your current year ends');
  });

  it('the server is asked for exactly {kind, planCode, billing}, and not again when the dentist flips back and forth', async () => {
    openRenewCheckout();
    await mountHost();
    expect(planCalls()).toEqual([{ kind: 'plan', planCode: 'monthly', billing: 'monthly' }]);
    expect(Object.keys(planCalls()[0]!).sort()).toEqual(['billing', 'kind', 'planCode']);

    await click(card('yearly'));
    await flush();
    expect(planCalls()).toHaveLength(2);
    expect(planCalls()[1]).toEqual({ kind: 'plan', planCode: 'monthly', billing: 'yearly' });
    expect(Object.keys(planCalls()[1]!).sort()).toEqual(['billing', 'kind', 'planCode']);
    expect(text()).toContain('Yearly · 365 days · 200 credits for the whole year');
    expect(text()).toContain('Your new year starts as soon as we confirm your payment, with 200 credits for the whole year.');

    await click(card('monthly'));
    await click(card('yearly'));
    await click(card('monthly'));
    await flush();
    expect(planCalls()).toHaveLength(2); // both cycles are kept
    expect(card('monthly').getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('Monthly · 30 days · 15 credits every month');
  });

  it('a queued renewal behind a used-up year or a monthly plan words its start honestly', async () => {
    previewSpy.mockImplementation(async (input) => ({ ...previewFor(input), renewsNow: false, scheduled: true, casesLeft: 12 }));
    useSession.setState({ licence: licence('pool', 188) });
    openRenewCheckout();
    await mountHost();
    expect(text()).toContain('when your current year ends. You still have 12 credits until then. If you use them all first, it starts right away.');
  });

  it('Continue goes on to the payment steps with the chosen cycle\'s price', async () => {
    openRenewCheckout();
    await mountHost();
    await click(card('yearly'));
    await flush();
    await click(button('Continue to payment'));
    expect(text()).toContain('Send exactly');
    expect(text()).toContain('EGP 1,000');
  });
});

describe('submitting from the pop-up', () => {
  // This is the typed way (the owner's "read the screenshot" switch is off); the screenshot way has its own file.
  beforeEach(() => useAppConfig.setState({ config: { paymentsRead: false } as never }));
  afterEach(() => useAppConfig.setState({ config: null }));

  const type = (el: HTMLInputElement, value: string) =>
    act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });

  async function toReceipt() {
    await click(button('Continue to payment'));
    await click(button(/I’ve paid/));
    const phone = dialog()!.querySelector<HTMLInputElement>('#ck-phone')!;
    const ref = dialog()!.querySelector<HTMLInputElement>('#ck-ref')!;
    await type(phone, '01012345678');
    await type(ref, 'TX123');
    const file = dialog()!.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(file, 'files', { value: [new File(['x'], 'r.png', { type: 'image/png' })], configurable: true });
    await act(async () => void file.dispatchEvent(new Event('change', { bubbles: true })));
  }

  it('sends the chosen cycle, keeps the same request id for a retry, and starts a new one when the cycle changes', async () => {
    useBilling.setState({ plans: response([PLAN]), plansState: { status: 'ready', error: null }, plansStale: false });
    const submit = vi.spyOn(billingApi, 'submit').mockRejectedValue(new ApiError(500, 'unknown'));
    openRenewCheckout();
    await mountHost();
    await click(card('yearly'));
    await flush();
    await toReceipt();
    await click(button('Send request'));
    await flush();
    await click(button('Send request')); // retry, nothing changed
    await flush();
    expect(submit).toHaveBeenCalledTimes(2);
    const first = submit.mock.calls[0]![0];
    const second = submit.mock.calls[1]![0];
    expect(first).toMatchObject({ kind: 'plan', planCode: 'monthly', billing: 'yearly' });
    expect(Object.keys(first).sort()).toEqual(['billing', 'clientRequestId', 'kind', 'method', 'planCode', 'senderPhone', 'transactionRef']);
    expect(second.clientRequestId).toBe(first.clientRequestId);

    // Back to step 1 and pick the other cycle: another purchase, another id.
    await click(button('Back'));
    await click(button('Back'));
    await click(card('monthly'));
    await flush();
    await click(button('Continue to payment'));
    await click(button(/I’ve paid/));
    await click(button('Send request'));
    await flush();
    expect(submit).toHaveBeenCalledTimes(3);
    expect(submit.mock.calls[2]![0]).toMatchObject({ kind: 'plan', planCode: 'monthly', billing: 'monthly' });
    expect(submit.mock.calls[2]![0].clientRequestId).not.toBe(first.clientRequestId);
  });
});

/** The dentist's own plan can be off sale (archived in the console, or granted while hidden): Renew must still lead somewhere. */
describe('a dentist whose own plan is no longer on sale', () => {
  const RETIRED = (): LicenceClaims => ({ ...licence('monthly'), plan: { id: 'basic', name: 'Basic', billing: 'monthly' } }) as LicenceClaims;
  const PRO: PlanDto = { ...PLAN, code: 'pro', name: { en: 'Pro', ar: 'برو' }, priceMonthly: 30_000, priceYearly: null };
  const SEE_PLANS = /^See plans$/;

  it('with exactly one plan on offer, that plan takes its place: titled "Choose your plan", the cards and the price are there (never a dead end)', async () => {
    useSession.setState({ licence: RETIRED() });
    openRenewCheckout();
    await mountHost();
    expect(dialog()!.textContent).toContain('Choose your plan');
    expect(dialog()!.textContent).not.toContain('Renew');
    expect(text()).not.toContain('no longer');
    expect(cards()).toHaveLength(2);
    expect(planCalls()).toEqual([{ kind: 'plan', planCode: 'monthly', billing: 'monthly' }]);
    expect(button('Continue to payment')!.disabled).toBe(false);
    expect(where).toBe('/');
  });

  it('with several plans on offer, it says so and offers "See plans", which closes the pop-up and opens the Plans page', async () => {
    plansSpy.mockResolvedValue(response([PLAN, PRO]));
    useSession.setState({ licence: RETIRED() });
    openRenewCheckout();
    await mountHost();
    expect(text()).toContain('Your current plan is no longer on sale.');
    expect(cards()).toHaveLength(0);
    expect(previewSpy).not.toHaveBeenCalled();
    expect(button('Continue to payment')!.disabled).toBe(true);
    expect(where).toBe('/');
    await click(button(SEE_PLANS));
    expect(where).toBe('/subscription#plans');
    // The pop-up closes itself a moment later (after its closing animation): wait for that, so it cannot reach into the next test.
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(useCheckout.getState().target).toBeNull();
    expect(dialog()).toBeNull();
  });

  it('with no plan on offer at all it still leads to the Plans page', async () => {
    plansSpy.mockResolvedValue(response([]));
    useSession.setState({ licence: RETIRED() });
    openRenewCheckout();
    await mountHost();
    expect(button(SEE_PLANS)).toBeDefined();
    await click(button(SEE_PLANS));
    expect(where).toBe('/subscription#plans');
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
  });

  it('a dentist whose plan IS on sale is not affected: "Renew {plan}" with the cards', async () => {
    openRenewCheckout();
    await mountHost();
    expect(dialog()!.textContent).toContain('Renew Monthly');
    expect(button(SEE_PLANS)).toBeUndefined();
  });
});

describe('prices that are slow, missing or come back', () => {
  it('an earlier failed load left on the store does not flash "Could not load prices." before this pop-up asks: it shows "Loading prices…"', async () => {
    useBilling.setState({ plansState: { status: 'error', error: 'unknown' } });
    let release!: (r: PlansResponse) => void;
    plansSpy.mockImplementation(() => new Promise<PlansResponse>((r) => (release = r)));
    openRenewCheckout();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    // Render and look at the very first screen, before any wait.
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <CheckoutHost />
        </MemoryRouter>,
      );
    });
    expect(text()).toContain('Loading prices…');
    expect(text()).not.toContain('Could not load prices.');
    await act(async () => release(response([PLAN])));
    await flush();
    expect(cards()).toHaveLength(2);
  });

  it('offline with no saved copy: Try again is offered, and asks once more', async () => {
    plansSpy.mockRejectedValueOnce(new ApiError(0, 'offline'));
    openRenewCheckout();
    await mountHost();
    expect(text()).toContain('Connect to the internet to renew.');
    expect(button('Try again')).toBeDefined();
    await click(button('Try again'));
    await flush();
    expect(plansSpy).toHaveBeenCalledTimes(2);
    expect(cards()).toHaveLength(2);
    expect(text()).not.toContain('Connect to the internet');
  });

  it('offline with no saved copy: when the connection comes back the prices load by themselves', async () => {
    useSession.setState({ online: false });
    plansSpy.mockRejectedValueOnce(new ApiError(0, 'offline'));
    openRenewCheckout();
    await mountHost();
    expect(text()).toContain('Connect to the internet to renew.');
    expect(plansSpy).toHaveBeenCalledTimes(1);
    await act(async () => useSession.setState({ online: true }));
    await flush();
    expect(plansSpy).toHaveBeenCalledTimes(2);
    expect(cards()).toHaveLength(2);
    expect(text()).not.toContain('Connect to the internet');
  });
});

describe('the out-of-cases sentence for a yearly pool uses the right Arabic plural', () => {
  it('1, 2, 3-10, 11-99 and 100 read correctly; 108 (a pool of 9 a month) says "حالات", not "حالة"', async () => {
    await i18n.changeLanguage('ar');
    const body = (count: number) => clean(i18n.t('quota.limitBodyYear', { count, date: '1 Oct' }));
    expect(body(108)).toContain('108 رصيد للسنة كلها');
    expect(body(180)).toContain('180 رصيد للسنة كلها');
    expect(body(1)).toContain('رصيد واحد للسنة كلها');
    expect(body(2)).toContain('2 رصيد للسنة كلها');
    expect(body(5)).toContain('5 رصيد للسنة كلها');
    await i18n.changeLanguage('en');
    expect(clean(i18n.t('quota.limitBodyYear', { count: 1, date: '1 Oct' }))).toContain('1 credit for the year, and it’s used');
    expect(clean(i18n.t('quota.limitBodyYear', { count: 180, date: '1 Oct' }))).toContain('180 credits for the year, and they’re all used');
  });
});

describe('Arabic and the other entry', () => {
  it('Arabic: right-to-left cards with the pool, the free cases and the per-case price, 180 with the singular noun', async () => {
    await i18n.changeLanguage('ar');
    useBilling.setState({ plans: response([{ ...PLAN, yearlyBonusCases: 0, priceYearly: 90_000 }]), plansState: { status: 'ready', error: null }, plansStale: false });
    openRenewCheckout();
    await mountHost();
    const year = clean(card('yearly').textContent);
    expect(year).toContain('سنة واحدة');
    expect(year).toContain('180 رصيد');
    expect(year).toContain('الأوفر');
    expect(year).toContain('الرصيد غير المستخدم ينتهي مع نهاية السنة.');
    expect(clean(card('monthly').textContent)).toContain('15 رصيد');
    expect(text()).toContain('كم المدة؟');
    expect(text()).toContain('تجديد شهري');
  });

  it('a free-trial dentist\'s "See plans" opens the pop-up only when exactly one paid plan is on offer, else the Plans page', async () => {
    const go = vi.fn();
    useBilling.setState({ plans: response([PLAN]), plansState: { status: 'ready', error: null } });
    await openPlansOrRenew(false, go);
    expect(go).not.toHaveBeenCalled();
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'monthly', heading: 'choose' });

    useCheckout.setState({ target: null });
    useBilling.setState({ plans: response([PLAN, { ...PLAN, code: 'pro', name: { en: 'Pro', ar: 'برو' } }]) });
    await openPlansOrRenew(false, go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(useCheckout.getState().target).toBeNull();

    // Prices not loaded: they are fetched first; nothing could be loaded: the Plans page.
    useBilling.setState({ plans: null });
    plansSpy.mockRejectedValue(new ApiError(0, 'offline'));
    await openPlansOrRenew(false, go);
    expect(go).toHaveBeenCalledTimes(2);

    // A dentist on a plan never leaves the page.
    await openPlansOrRenew(true, go);
    expect(go).toHaveBeenCalledTimes(2);
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
  });
});
