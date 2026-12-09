import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PATIENT_PAGE_WALLET_CYCLE, TEAM_CASE_WALLET_CYCLE, type WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { useBilling } from '@/features/billing/store';
import { historyRows, ledgerKindKey } from '@/features/billing/logic';
import { HistorySection } from './WalletSection';

const T0 = Date.parse('2026-10-07T10:00:00Z');
const wallet = (over: Partial<WalletResponse> = {}): WalletResponse =>
  ({
    balance: 1000,
    negative: false,
    pricePerCase: 1000,
    casesLeft: 1,
    enabled: true,
    minTopup: 5000,
    topupAmounts: [5000],
    tiers: [],
    level: null,
    currency: 'EGP',
    ledger: [],
    ...over,
  }) as WalletResponse;

const exportCharge = {
  id: 'l1',
  kind: 'charge',
  amount: -1000,
  caseRef: 'a',
  cycle: 1,
  paymentRequestId: null,
  levelId: null,
  createdAt: new Date(T0 - 3000).toISOString(),
} as const;
const pageCharge = {
  id: 'l2',
  kind: 'charge',
  amount: -1000,
  caseRef: 'a',
  cycle: PATIENT_PAGE_WALLET_CYCLE,
  paymentRequestId: null,
  levelId: null,
  createdAt: new Date(T0 - 1000).toISOString(),
} as const;
const teamCharge = {
  id: 'l3',
  kind: 'charge',
  amount: -1000,
  caseRef: 'a',
  cycle: TEAM_CASE_WALLET_CYCLE,
  paymentRequestId: null,
  levelId: null,
  createdAt: new Date(T0 - 500).toISOString(),
} as const;

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

async function show(w: WalletResponse) {
  useBilling.setState({ wallet: w, walletState: { status: 'ready' } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<HistorySection />));
  await act(async () => void (host!.querySelector('button[aria-expanded]') as HTMLButtonElement).click());
}
const titles = () => [...host!.querySelectorAll('li')].map((li) => li.querySelector('div > div')?.textContent ?? '');

describe('the history of charges shows shared team cases with their own labels', () => {
  it('a wallet charge of cycle -1 is "Shared case", cycle 0 stays "Patient page", a normal charge stays "Case export"', () => {
    expect(ledgerKindKey('charge', TEAM_CASE_WALLET_CYCLE)).toBe('wallet.kind.team');
    expect(ledgerKindKey('charge', PATIENT_PAGE_WALLET_CYCLE)).toBe('wallet.kind.page');
    expect(ledgerKindKey('charge', 1)).toBe('wallet.kind.charge');
    expect(ledgerKindKey('topup', -1)).toBe('wallet.kind.topup');
  });

  it('merges the pages and shared cases that cost no credits with the wallet rows, newest first; an older server entry (no kind) is a patient page', () => {
    const rows = historyRows(
      wallet({
        ledger: [exportCharge, pageCharge, teamCharge] as never,
        pages: [
          { id: 'p1', kind: 'team_case', source: 'free_team', at: T0 },
          { id: 'p2', source: 'plan', at: T0 - 2000 },
        ],
      }),
    );
    expect(rows.map((r) => [r.kind, r.id])).toEqual([
      ['page', 'p1'],
      ['ledger', 'l3'],
      ['ledger', 'l2'],
      ['page', 'p2'],
      ['ledger', 'l1'],
    ]);
    expect(rows.filter((r) => r.kind === 'page').map((r) => (r.kind === 'page' ? r.what : ''))).toEqual(['team_case', 'patient_page']);
  });

  it('lists "Free shared case", "Shared case" (from the plan, and paid by the wallet with its credit), next to the pages and exports', async () => {
    await show(
      wallet({
        ledger: [exportCharge, pageCharge, teamCharge] as never,
        pages: [
          { id: 'p1', kind: 'team_case', source: 'free_team', at: T0 },
          { id: 'p2', kind: 'team_case', source: 'plan', at: T0 - 2000 },
          { id: 'p3', kind: 'patient_page', source: 'free_page', at: T0 - 4000 },
        ],
      }),
    );
    const text = host!.textContent ?? '';
    expect(titles().filter(Boolean)).toEqual(
      expect.arrayContaining(['Free shared case', 'Shared case', 'Free patient page', 'Patient page', 'Case export']),
    );
    expect(text).toContain('One of your free first shared cases');
    expect(text).toContain('Credit from your plan');
    const rows = [...host!.querySelectorAll('li')];
    expect(rows.find((r) => r.textContent?.includes('Free shared case'))!.textContent).toContain('Free');
    const planRow = rows.find(
      (r) => r.querySelector('div > div')?.textContent === 'Shared case' && r.textContent?.includes('Credit from your plan'),
    );
    expect(planRow?.textContent).toContain('1 credit');
    expect(
      rows.find((r) => r.querySelector('div > div')?.textContent === 'Shared case' && r.textContent?.includes('1 credit')),
    ).toBeTruthy();
  });

  it('says the same in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show(wallet({ ledger: [teamCharge] as never, pages: [{ id: 'p1', kind: 'team_case', source: 'free_team', at: T0 }] }));
    const text = host!.textContent ?? '';
    expect(text).toContain('حالة مشتركة مجانية');
    expect(text).toContain('حالة مشتركة');
    expect(text).toContain('إحدى حالاتك المشتركة الأولى المجانية');
    expect(text).toContain('مجانا');
  });
});
