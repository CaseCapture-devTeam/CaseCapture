import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CASE_VIDEO_CLEAN_WALLET_CYCLE, CASE_VIDEO_WALLET_CYCLE, type WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { useBilling } from '@/features/billing/store';
import { historyRows, ledgerKindKey } from '@/features/billing/logic';
import { HistorySection } from './WalletSection';

const T0 = Date.parse('2026-10-14T10:00:00Z');
const wallet = (over: Partial<WalletResponse> = {}): WalletResponse =>
  ({ balance: 1000, negative: false, pricePerCase: 500, casesLeft: 2, enabled: true, minTopup: 5000, topupAmounts: [5000], tiers: [], level: null, currency: 'EGP', ledger: [], ...over }) as WalletResponse;

const videoCharge = { id: 'l1', kind: 'charge', amount: -500, caseRef: 'a', cycle: CASE_VIDEO_WALLET_CYCLE, paymentRequestId: null, levelId: null, createdAt: new Date(T0 - 500).toISOString() } as const;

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

describe('the history of charges shows case videos with their own labels', () => {
  it('a wallet charge of cycle -2 is "Case video"; the other cycles keep their labels', () => {
    expect(ledgerKindKey('charge', CASE_VIDEO_WALLET_CYCLE)).toBe('wallet.kind.video');
    expect(ledgerKindKey('charge', 0)).toBe('wallet.kind.page');
    expect(ledgerKindKey('charge', -1)).toBe('wallet.kind.team');
    expect(ledgerKindKey('charge', 1)).toBe('wallet.kind.charge');
  });

  it('merges the videos that cost no credits with the wallet rows, newest first', () => {
    const rows = historyRows(wallet({ ledger: [videoCharge] as never, pages: [{ id: 'v1', kind: 'video', source: 'free_video', at: T0 }] }));
    expect(rows.map((r) => [r.kind, r.id])).toEqual([
      ['page', 'v1'],
      ['ledger', 'l1'],
    ]);
    expect(rows[0]).toMatchObject({ what: 'video', source: 'free_video' });
  });

  it('lists "Free case video" (the first one), "Case video" from the plan and paid by the wallet', async () => {
    await show(
      wallet({
        ledger: [videoCharge] as never,
        pages: [
          { id: 'v1', kind: 'video', source: 'free_video', at: T0 },
          { id: 'v2', kind: 'video', source: 'plan', at: T0 - 2000 },
        ],
      }),
    );
    expect(titles().filter(Boolean)).toEqual(expect.arrayContaining(['Free case video', 'Case video']));
    const text = host!.textContent ?? '';
    expect(text).toContain('Your free first case video');
    expect(text).toContain('Credit from your plan');
    const rows = [...host!.querySelectorAll('li')];
    expect(rows.find((r) => r.textContent?.includes('Free case video'))!.textContent).toContain('Free');
    expect(rows.find((r) => r.querySelector('div > div')?.textContent === 'Case video' && r.textContent?.includes('Credit from your plan'))?.textContent).toContain('1 credit');
  });

  it('says the same in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show(wallet({ ledger: [videoCharge] as never, pages: [{ id: 'v1', kind: 'video', source: 'free_video', at: T0 }] }));
    const text = host!.textContent ?? '';
    expect(text).toContain('فيديو حالة مجاني');
    expect(text).toContain('أول فيديو حالة لك مجانا');
    expect(text).toContain('فيديو حالة');
  });
});

describe('the history shows removing the CaseCapture line with its own label', () => {
  const cleanCharge = { ...videoCharge, id: 'l2', cycle: CASE_VIDEO_CLEAN_WALLET_CYCLE } as const;

  it('a wallet charge of cycle -3 is "Case video without the CaseCapture line", distinct from the video (-2)', () => {
    expect(ledgerKindKey('charge', CASE_VIDEO_CLEAN_WALLET_CYCLE)).toBe('wallet.kind.videoClean');
    expect(ledgerKindKey('charge', CASE_VIDEO_WALLET_CYCLE)).toBe('wallet.kind.video');
  });

  it('lists it when the wallet paid and when a plan case paid, in English and in Arabic', async () => {
    await show(wallet({ ledger: [cleanCharge] as never, pages: [{ id: 'v3', kind: 'video_clean', source: 'plan', at: T0 }] }));
    expect(titles().filter((x) => x === 'Case video without the CaseCapture line')).toHaveLength(2);
    expect(host!.textContent).toContain('Credit from your plan');
    act(() => root?.unmount());
    host?.remove();
    await i18n.changeLanguage('ar');
    await show(wallet({ ledger: [cleanCharge] as never, pages: [{ id: 'v3', kind: 'video_clean', source: 'plan', at: T0 }] }));
    expect(host!.textContent).toContain('فيديو حالة بدون سطر CaseCapture');
  });
});
