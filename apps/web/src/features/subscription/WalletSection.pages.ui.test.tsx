import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PATIENT_PAGE_WALLET_CYCLE, type WalletResponse } from '@casecapture/shared';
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

const exportCharge = { id: 'l1', kind: 'charge', amount: -1000, caseRef: 'a', cycle: 1, paymentRequestId: null, levelId: null, createdAt: new Date(T0 - 3000).toISOString() } as const;
const pageCharge = { id: 'l2', kind: 'charge', amount: -1000, caseRef: 'a', cycle: PATIENT_PAGE_WALLET_CYCLE, paymentRequestId: null, levelId: null, createdAt: new Date(T0 - 1000).toISOString() } as const;

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  // these tests guard today's Plans page (look a); the shorter page (look b, the default) has its own file, TrackCards.slim.ui.test.tsx
  sessionStorage.setItem('protoPlans', 'a');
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

describe('the history of charges shows patient pages with their own labels', () => {
  it('a wallet charge of cycle 0 is "Patient page", a normal charge stays "Case export"', () => {
    expect(ledgerKindKey('charge', PATIENT_PAGE_WALLET_CYCLE)).toBe('wallet.kind.page');
    expect(ledgerKindKey('charge', 1)).toBe('wallet.kind.charge');
    expect(ledgerKindKey('charge')).toBe('wallet.kind.charge');
    expect(ledgerKindKey('topup', 0)).toBe('wallet.kind.topup');
  });

  it('merges the pages that cost no credits with the wallet rows, newest first', () => {
    const rows = historyRows(wallet({ ledger: [exportCharge, pageCharge] as never, pages: [{ id: 'p1', source: 'free_page', at: T0 }, { id: 'p2', source: 'plan', at: T0 - 2000 }] }));
    expect(rows.map((r) => [r.kind, r.id])).toEqual([['page', 'p1'], ['ledger', 'l2'], ['page', 'p2'], ['ledger', 'l1']]);
    expect(historyRows(null)).toEqual([]);
    expect(historyRows(wallet({ ledger: [exportCharge] as never }))).toHaveLength(1); // an older server sends no `pages`
  });

  it('lists "Free patient page", "Patient page" (paid by the wallet, with its credit) and "Case export"', async () => {
    await show(wallet({ ledger: [exportCharge, pageCharge] as never, pages: [{ id: 'p1', source: 'free_page', at: T0 }, { id: 'p2', source: 'plan', at: T0 - 2000 }] }));
    const text = host!.textContent ?? '';
    expect(titles().filter(Boolean)).toEqual(expect.arrayContaining(['Free patient page', 'Patient page', 'Case export']));
    expect(text).toContain('One of your free first pages');
    expect(text).toContain('Credit from your plan');
    const rows = [...host!.querySelectorAll('li')];
    // free = "Free"; one from the plan = "1 case"; the wallet one shows what it took
    expect(rows.find((r) => r.textContent?.includes('Free patient page'))!.textContent).toContain('Free');
    expect(rows.find((r) => r.textContent?.includes('Credit from your plan'))!.textContent).toContain('1 credit');
    expect(rows.find((r) => r.querySelector('div > div')?.textContent === 'Patient page' && r.textContent?.includes('1 credit'))).toBeTruthy();
  });

  it('says the same in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show(wallet({ ledger: [pageCharge] as never, pages: [{ id: 'p1', source: 'free_page', at: T0 }] }));
    const text = host!.textContent ?? '';
    expect(text).toContain('صفحة مريض مجانية');
    expect(text).toContain('صفحة مريض');
    expect(text).toContain('مجانا');
  });

  it('the page rows are not in the list of a dentist who has none (and an empty history is still empty)', async () => {
    await show(wallet({ ledger: [], pages: [] }));
    expect(host!.querySelectorAll('li')).toHaveLength(0);
    expect(host!.textContent).toContain('No activity yet');
  });
});

describe('the history card (the shared fold)', () => {
  it('is one header button with aria-expanded and aria-controls, a "Show" / "Hide" word and the ids the page asks for, and opens without moving anything above it', async () => {
    await show(wallet({ ledger: [exportCharge, pageCharge] as never }));
    const header = host!.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(header.getAttribute('aria-expanded')).toBe('true'); // show() opened it
    expect(host!.querySelector('section')!.id).toBe('wallet');
    expect(header.getAttribute('aria-controls')).toBe('wallet-panel');
    expect(document.getElementById('wallet-panel')!.hasAttribute('hidden')).toBe(false);
    expect(header.textContent).toContain('Hide');
    expect(header.className).toContain('min-h-14');
    await act(async () => void header.click());
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(header.textContent).toContain('Show');
    expect(document.getElementById('wallet-panel')!.hasAttribute('hidden')).toBe(true);
  });
});
