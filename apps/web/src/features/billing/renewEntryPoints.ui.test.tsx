import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenceClaims, PlanDto, PlansResponse } from '@casecapture/shared';
import i18n from '@/i18n';

// The saved copy of the prices lives in the device database: these tests keep it empty.
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));

import { useSession } from '@/features/auth/session';
import { ExportChargeLine } from '@/features/cases/editor/ExportCharge';
import { QuotaDialog } from '@/features/sync/QuotaDialog';
import { useQuotaDialog } from '@/features/sync/quotaDialogState';
import { billingApi } from './api';
import { AddCasesHost } from './AddCasesDialog';
import { hasPaidPlan, openPlansOrRenew, openRenewCheckout, useAddCases, useCheckout } from './checkoutStore';
import { useBilling } from './store';

/**
 * Every "renew my plan" button goes to the same pop-up and never changes the page: the out-of-cases card on the export step and the
 * out-of-cases dialog. A free-trial dentist gets the same pop-up ("Choose your plan") only when exactly one paid plan is on offer.
 */

const FEATURES = { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false } as PlanDto['features'];
const plan = (code: string): PlanDto => ({ code, name: { en: code, ar: code }, description: { en: '', ar: '' }, priceMonthly: 10_000, priceYearly: 100_000, casesPerMonth: 15, yearlyBonusCases: 0, features: FEATURES, badge: null });
const response = (plans: PlanDto[]): PlansResponse => ({ plans, packs: [], payment: {} as PlansResponse['payment'], currency: 'EGP', globalFeatures: {} as PlansResponse['globalFeatures'] });

const DAY = 24 * 60 * 60 * 1000;
const planLicence = (): LicenceClaims =>
  ({
    plan: { id: 'monthly', name: 'Monthly', billing: 'monthly' },
    quota: { monthlyLimit: 15, usedThisPeriod: 15, periodStart: Date.now() - 10 * DAY, periodEnd: Date.now() + 20 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    wallet: { enabled: true, pricePerCase: 1000 },
    countRule: 'export',
    subscriptionEnd: Date.now() + 20 * DAY,
  }) as unknown as LicenceClaims;
const trialLicence = (): LicenceClaims =>
  ({
    plan: { id: 'trial', name: 'Free trial', billing: null },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: true },
    wallet: { enabled: true },
    countRule: 'export',
    subscriptionEnd: null,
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
  useQuotaDialog.getState().hide();
  useBilling.setState({ plans: null, plansState: { status: 'idle', error: null }, plansStale: false, subscription: null });
  useSession.setState({ licence: planLicence(), online: true });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.spyOn(billingApi, 'plans').mockResolvedValue(response([plan('monthly')]));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useCheckout.setState({ target: null });
  useAddCases.setState({ open: false, goToPlans: null });
  useQuotaDialog.getState().hide();
  vi.restoreAllMocks();
});

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/cases/c1']}>
        <Where />
        {node}
        <AddCasesHost />
      </MemoryRouter>,
    ),
  );
}
const buttonIn = (scope: ParentNode, label: string) => [...scope.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement).click());
const blocked = { kind: 'blocked', reason: 'limit_reached', cycle: 1, chargeReason: 'first', canTopUp: true } as const;
const dialogEl = () => document.querySelector('[role="dialog"]')!;

describe('hasPaidPlan', () => {
  it('is true only for a card with a paid plan', () => {
    expect(hasPaidPlan(planLicence())).toBe(true);
    expect(hasPaidPlan(trialLicence())).toBe(false);
    expect(hasPaidPlan(null)).toBe(false);
    expect(hasPaidPlan({} as LicenceClaims)).toBe(false);
  });
});

describe('openRenewCheckout', () => {
  it('opens the "How long?" pop-up for the dentist\'s own plan, or for a plan code, and has no other effect', () => {
    openRenewCheckout();
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
    openRenewCheckout({ planCode: 'pro', heading: 'choose' });
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'pro', heading: 'choose' });
  });
});

/** Press Add cases in `scope`, then pick a card in the chooser (it closes first, then the next pop-up opens from where the dentist was). */
const pickCard = async (card: 'plan' | 'wallet') => {
  await act(async () => void document.querySelector<HTMLElement>(`[data-testid="add-cases-${card}"]`)!.click());
  await act(async () => new Promise((r) => setTimeout(r, 20)));
};

describe('the out-of-cases card on the export step', () => {
  it('offers ONE button, Add cases, instead of Renew plan / Upgrade plan / Top up; it opens the chooser right here and the page does not change', async () => {
    await mount(<ExportChargeLine plan={blocked} />);
    for (const old of ['Renew plan', 'Upgrade plan', 'Recharge credits', 'Top up wallet']) expect(buttonIn(host!, old), old).toBeUndefined();
    expect(host!.querySelectorAll('button')).toHaveLength(1);
    expect(useAddCases.getState().open).toBe(false);
    await click(buttonIn(host!, 'Add cases'));
    expect(useAddCases.getState().open).toBe(true);
    expect(where).toBe('/cases/c1');
    expect(useCheckout.getState().target).toBeNull();
  });

  it('a dentist on a plan: Add cases, then Plan, opens the renew pop-up right here and the page does not change', async () => {
    await mount(<ExportChargeLine plan={blocked} />);
    await click(buttonIn(host!, 'Add cases'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await pickCard('plan');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
    expect(where).toBe('/cases/c1');
  });

  it('a dentist on a plan: Add cases, then Wallet, opens the recharge pop-up', async () => {
    await mount(<ExportChargeLine plan={blocked} />);
    await click(buttonIn(host!, 'Add cases'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await pickCard('wallet');
    expect(useCheckout.getState().target).toEqual({ kind: 'topup', topupAmount: 0 });
    expect(where).toBe('/cases/c1');
  });

  it('a free-trial dentist with exactly one paid plan: Plan opens the pop-up titled "Choose your plan", on that plan', async () => {
    useSession.setState({ licence: trialLicence() });
    await mount(<ExportChargeLine plan={{ ...blocked, reason: 'trial_exhausted' }} />);
    await click(buttonIn(host!, 'Add cases'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await pickCard('plan');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'monthly', heading: 'choose' });
    expect(where).toBe('/cases/c1');
  });

  it('a free-trial dentist with two or more plans keeps the Plans page, where they can compare', async () => {
    vi.spyOn(billingApi, 'plans').mockResolvedValue(response([plan('monthly'), plan('pro')]));
    useSession.setState({ licence: trialLicence() });
    await mount(<ExportChargeLine plan={{ ...blocked, reason: 'trial_exhausted' }} />);
    await click(buttonIn(host!, 'Add cases'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await pickCard('plan');
    expect(useCheckout.getState().target).toBeNull();
    expect(where).toBe('/subscription#plans');
  });
});

describe('the out-of-cases dialog', () => {
  it('has ONE Add cases button instead of Renew plan / Upgrade plan / Top up wallet: it closes the dialog and opens the chooser; the page does not change', async () => {
    await mount(<QuotaDialog />);
    await act(async () => useQuotaDialog.getState().show('limit_reached'));
    for (const old of ['Renew plan', 'Upgrade plan', 'Top up wallet']) expect(buttonIn(dialogEl(), old), old).toBeUndefined();
    await click(buttonIn(dialogEl(), 'Add cases'));
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(useAddCases.getState().open).toBe(true);
    expect(useCheckout.getState().target).toBeNull();
    expect(where).toBe('/cases/c1');
  });

  it('Add cases, then Plan, leads to the renew pop-up on the dentist\'s own plan', async () => {
    await mount(<QuotaDialog />);
    await act(async () => useQuotaDialog.getState().show('limit_reached'));
    await click(buttonIn(dialogEl(), 'Add cases'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await pickCard('plan');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: null });
    expect(where).toBe('/cases/c1');
  });

  it('a yearly pool says the year\'s cases are used and that renewing starts a new year at once', async () => {
    const lic = planLicence();
    (lic.quota as { period?: string }).period = 'year';
    (lic.quota as { monthlyLimit: number | null }).monthlyLimit = 180;
    useSession.setState({ licence: lic });
    await mount(<QuotaDialog />);
    await act(async () => useQuotaDialog.getState().show('limit_reached'));
    const text = (dialogEl().textContent ?? '').replace(new RegExp(String.fromCharCode(160), 'g'), ' ');
    expect(text).toContain('used this year’s cases');
    expect(text).toContain('180 cases for the year');
    expect(text).toContain('Renew to start a new year as soon as we confirm your payment.');
  });

  it('a free-trial dentist with one plan gets the "Choose your plan" pop-up; with two plans, the Plans page', async () => {
    useSession.setState({ licence: trialLicence() });
    await mount(<QuotaDialog />);
    await act(async () => useQuotaDialog.getState().show('trial_exhausted'));
    await click(buttonIn(dialogEl(), 'Add cases'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await pickCard('plan');
    expect(useCheckout.getState().target).toEqual({ kind: 'plan', choose: true, planCode: 'monthly', heading: 'choose' });
    expect(where).toBe('/cases/c1');

    useCheckout.setState({ target: null });
    useBilling.setState({ plans: response([plan('monthly'), plan('pro')]) });
    await act(async () => useQuotaDialog.getState().show('trial_exhausted'));
    await click(buttonIn(dialogEl(), 'Add cases'));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await pickCard('plan');
    expect(useCheckout.getState().target).toBeNull();
    expect(where).toBe('/subscription#plans');
  });
});

describe('openPlansOrRenew', () => {
  it('without a plan and with prices that cannot be loaded: runs the fallback and never throws', async () => {
    vi.spyOn(billingApi, 'plans').mockRejectedValue(new Error('down'));
    const go = vi.fn();
    await openPlansOrRenew(false, go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(useCheckout.getState().target).toBeNull();
  });
});
