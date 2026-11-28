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
import { TrackCards } from './TrackCards';

/**
 * The shorter Plans page the owner picked on 2026-11-28 (look b): your plan first, then the recommended one; one label per card; the recommendation is
 * one line inside its card; each card says only what belongs to it; the shared rules once in "How credits work"; the side-by-side table on wide screens only.
 */

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const BASIC: PlansResponse['plans'][number] = {
  code: 'basic',
  name: { en: 'Basic', ar: 'أساسي' },
  description: { en: '', ar: '' },
  priceMonthly: 15_000,
  priceYearly: 150_000,
  casesPerMonth: 10,
  yearlyBonusCases: 0,
  features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false },
  badge: null,
};
const PRO: PlansResponse['plans'][number] = { ...BASIC, code: 'pro', name: { en: 'Pro', ar: 'احترافي' }, priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, badge: 'popular' };

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  sessionStorage.removeItem('protoPlans'); // look b is the default
  await i18n.changeLanguage('en');
  liveValue = 12;
  useBilling.setState({
    plans: { plans: [BASIC, PRO], packs: [], payment: {} as PlansResponse['payment'], currency: 'EGP', globalFeatures: {} as PlansResponse['globalFeatures'] },
    plansState: { status: 'ready', error: null },
    plansStale: false,
    subscription: null,
    wallet: { balance: 64_000, negative: false, pricePerCase: 2000, casesLeft: 32, enabled: true, minTopup: 10_000, topupAmounts: [10_000, 20_000, 50_000], tiers: [{ pay: 50_000, bonus: 5000 }], level: null, currency: 'EGP', ledger: [] },
  } as never);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useBilling.setState({ subscription: null } as never);
});

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<TrackCards id="plans" />));
  return host;
}
const card = (h: HTMLElement, track: string) => h.querySelector<HTMLElement>(`article[data-track="${track}"]`)!;
const txt = (el: Element | null) => (el?.textContent ?? '').replace(NBSP, ' ');
const orderOf = (el: HTMLElement) => ['order-1', 'order-2', 'order-3'].find((c) => el.classList.contains(c));

const onPro = (used: number) =>
  useBilling.setState({
    subscription: {
      current: { id: 's1', planCode: 'pro', planName: PRO.name, billing: 'monthly', status: 'active', startsAt: '2026-11-10T00:00:00Z', endsAt: '2027-12-10T00:00:00Z', extraDays: 0, pricePaid: 30_000, endedReason: null },
      scheduled: [],
      history: [],
      trial: { limit: 3, used: 3, remaining: 0 },
      usage: { monthlyLimit: 25, usedThisPeriod: used, periodStart: '2026-11-10T00:00:00Z', periodEnd: '2027-12-10T00:00:00Z', bonusRemaining: 0 },
    },
  } as never);

describe('Plans page, look b (owner 2026-11-28)', () => {
  it('no subtitle and no separate "Best for you" box: the title and the Monthly / Yearly switch share one row', () => {
    const h = mount();
    expect(h.querySelector('[role="status"].bg-accent-soft')).toBeNull();
    const title = h.querySelector('h2')!;
    expect(title.parentElement!.querySelector('[data-testid="period-switch"]')).not.toBeNull();
  });

  it('the recommendation is one line inside the recommended card, and that card\'s box does not repeat the saving', () => {
    const h = mount();
    const basic = card(h, 'basic');
    expect(basic.dataset.recommended).toBe('true');
    expect(txt(basic.querySelector('[data-testid="track-why"]'))).toContain('You used 12 credits in the last 30 days');
    expect(txt(basic.querySelector('[data-testid="plan-box"]'))).not.toContain('You save');
    expect(card(h, 'pro').querySelector('[data-testid="track-why"]')).toBeNull();
  });

  it('each card says only what belongs to it: no repeated rules inside the plan cards; the wallet keeps its recharge lines', () => {
    const h = mount();
    for (const id of ['basic', 'pro']) {
      expect(txt(card(h, id))).not.toContain('Renews by request');
      expect(txt(card(h, id))).not.toContain('A patient page uses 1 credit');
    }
    const wallet = card(h, 'credits');
    expect(txt(wallet)).toContain('Recharge any amount from EGP 100');
    expect(txt(wallet)).toContain('Recharge EGP 500 and get 2 free credits');
    expect(txt(wallet)).not.toContain('1 credit is used when');
  });

  it('the shared rules are said once, in "How credits work"', () => {
    const h = mount();
    const how = h.querySelector('[data-testid="how-credits-work"]')!;
    expect(txt(how)).toContain('How credits work');
    act(() => (how.querySelector('button') as HTMLButtonElement).click());
    expect(txt(how)).toContain('1 credit is used when you export a new case');
    expect(txt(how)).toContain('Renews by request, no auto-charge');
    expect(txt(how)).toContain('Unused credits do not carry over');
    expect(txt(h).split('Renews by request').length - 1).toBe(1);
  });

  it('with the wallet switched off, the rules fold still explains plans, without the credit rule', () => {
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, enabled: false } }) as never);
    const h = mount();
    const how = h.querySelector('[data-testid="how-credits-work"]')!;
    act(() => (how.querySelector('button') as HTMLButtonElement).click());
    expect(txt(how)).toContain('How plans work');
    expect(txt(how)).not.toContain('1 credit is used when you export a new case');
    expect(txt(how)).toContain('Renews by request, no auto-charge');
    expect(txt(how)).toContain('Unused credits do not carry over');
  });

  it('your plan comes first, then the recommended one, then the rest; one label per card', () => {
    onPro(11);
    const h = mount();
    expect(orderOf(card(h, 'pro'))).toBe('order-1');
    expect(orderOf(card(h, 'basic'))).toBe('order-2');
    expect(orderOf(card(h, 'credits'))).toBe('order-3');
    const pro = card(h, 'pro');
    expect(txt(pro)).toContain('Current plan');
    expect(txt(pro)).not.toContain('Most popular');
    expect(txt(pro.querySelector('[data-testid="plan-box-value"]'))).toMatch(/^\d+ of 25 credits left$/);
  });

  it('the side-by-side table is for wide screens only', () => {
    const h = mount();
    const table = h.querySelector('[data-testid="compare-scroll"]')!;
    expect(table.closest('.max-md\\:hidden')).not.toBeNull();
  });

  it('a negative or empty wallet still shows its number in the wallet box', () => {
    useBilling.setState((s) => ({ wallet: s.wallet && { ...s.wallet, balance: 0, casesLeft: 0 } }) as never);
    const h = mount();
    expect(txt(h.querySelector('[data-testid="wallet-balance-value"]'))).toContain('0 credits');
  });
});
