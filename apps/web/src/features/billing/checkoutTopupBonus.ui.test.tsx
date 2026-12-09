import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentPreview, PlansResponse, WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';

vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));

import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { billingApi } from './api';
import { CheckoutHost } from './CheckoutDialog';
import { openTopupCheckout, useCheckout } from './checkoutStore';
import { useBilling } from './store';

/** The recharge sheet with the Egypt wallet: 20 EGP a credit, chips 100 / 200 / 500, and +50 EGP free on a 500 EGP recharge. */

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const clean = (s: string | null | undefined) => (s ?? '').replace(NBSP, ' ');

const PAYMENT = { instapay: { ipa: 'dr@instapay', link: '', holder: 'Dr Test' }, vodafone_cash: { number: '01001420424', holder: 'Dr Test' }, note_en: '', note_ar: '' };
const PLANS = { plans: [], packs: [], payment: PAYMENT, currency: 'EGP', globalFeatures: {} } as unknown as PlansResponse;
const WALLET = {
  enabled: true,
  minTopup: 10_000,
  topupAmounts: [10_000, 20_000, 50_000],
  tiers: [{ pay: 50_000, bonus: 5000 }],
  balance: 0,
  negative: false,
  casesLeft: 0,
  pricePerCase: 2000,
  level: null,
  currency: 'EGP',
  ledger: [],
} as unknown as WalletResponse;
const PREVIEW = { kind: 'topup', amount: 50_000, isUpgrade: false, extraDays: 0, startsAt: '', endsAt: '', scheduled: false, renewsNow: false, poolCases: null, topup: { amount: 50_000, bonus: 5000, total: 55_000 } } as unknown as PaymentPreview;

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useCheckout.setState({ target: null });
  useAppConfig.setState({ config: { paymentsRead: true } as never });
  useBilling.setState({ plans: PLANS, plansState: { status: 'ready', error: null }, plansStale: false, subscription: null, wallet: WALLET });
  useSession.setState({ online: true, user: { phone: '01012345678' } as never });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.spyOn(billingApi, 'preview').mockResolvedValue(PREVIEW);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useCheckout.setState({ target: null });
  useAppConfig.setState({ config: null });
  vi.restoreAllMocks();
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
async function mountSheet(amount?: number) {
  openTopupCheckout(amount);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={['/']}><CheckoutHost /></MemoryRouter>));
  await flush();
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const summaryText = () => clean([...dialog().querySelectorAll('[aria-live="polite"]')].find((e) => e.textContent?.includes('You pay'))?.textContent);
const chips = () => [...dialog().querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];

describe('the recharge sheet with the Egypt wallet', () => {
  it('shows the three chips with their cases, and the 500 EGP chip says "+2 free cases" (EGP 500 + EGP 50 = 27 cases)', async () => {
    await mountSheet();
    expect(chips().map((c) => clean(c.textContent))).toEqual(['EGP 100= 5 exports', 'EGP 200= 10 exports', 'EGP 500= 27 exports+2 free credits']);
    expect(clean(dialog().textContent)).toContain('Minimum EGP 100');
  });

  it('reserves space for the "You get" row before an amount is picked so the button does not jump', async () => {
    await mountSheet();
    const row = dialog().querySelector('[aria-live="polite"] > div:last-child') as HTMLElement;
    expect(row).not.toBeNull();
    expect(clean(row.textContent)).toContain('You get');
    expect(row.classList.contains('invisible')).toBe(true);
    await act(async () => chips()[0]!.click());
    await flush();
    expect(row.classList.contains('invisible')).toBe(false);
  });

  it('picking the 500 EGP chip: you get 27 credits, 2 of them free', async () => {
    await mountSheet(50_000);
    const summary = summaryText();
    expect(summary).toContain('You payEGP 500');
    expect(summary).toContain('27 credits');
    expect(summary).toContain('includes 2 credits free');
  });

  it('a recharge below the 500 EGP step has no bonus line', async () => {
    await mountSheet(20_000);
    expect(chips()[1]!.textContent).not.toContain('free');
    expect(summaryText()).not.toContain('free');
  });

  it('the bonus chip reads right in Arabic (two free cases = "حالتان مجانيتان")', async () => {
    await i18n.changeLanguage('ar');
    await mountSheet();
    expect(clean(chips()[2]!.textContent)).toContain('+2 رصيد مجاني');
    expect(clean(chips()[0]!.textContent)).not.toContain('مجاني');
  });
});
