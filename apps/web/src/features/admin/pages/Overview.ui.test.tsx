import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse, AdminOverviewResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const overview = vi.fn();
vi.mock('../api', () => ({ adminApi: { overview: (...args: unknown[]) => overview(...args), me: vi.fn() } }));

import { useAdmin } from '../access';
import Overview from './Overview';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  overview.mockReset();
  await i18n.changeLanguage('en');
  useAdmin.setState({ status: 'ready', me: { permissions: ['users.view'] } as unknown as AdminMeResponse });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useAdmin.getState().reset();
});

const makeData = (over: Partial<AdminOverviewResponse['conversion']> = {}): AdminOverviewResponse => ({
  users: { total: 40, new7: 5, new30: 12, active7: 9, active30: 20, paying: 4 },
  revenue: { thisMonth: 100_00, lastMonth: 80_00 },
  conversion: { registered30: 12, converted30: 3, trialToPaid30d: 0.25, sources30: { share: 7, file: 2 }, sourcesTotal: { share: 31, file: 11 }, ...over },
  pending: { requests: 0 },
  expiring7: { count: 0 },
  sync: { events24h: 3 },
  trend: [{ date: '2026-10-01', signups: 1, exports: 2 }],
  wallet: { topupRevenueThisMonth: 0, balanceHeld: 0, negativeBalances: 0, topReuse: [] },
  referrals: { rewardedThisMonth: 0, signedUpThisMonth: 0 } as AdminOverviewResponse['referrals'],
});

async function show() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><Overview /></MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const cardOf = (label: string) => [...host!.querySelectorAll('section[aria-label] > *')].find((el) => el.textContent?.includes(label)) as HTMLElement | undefined;

describe('Overview: where new dentists came from', () => {
  it('shows sign-ups from shared cases and from exported files, last 30 days big and all time small', async () => {
    overview.mockResolvedValue(makeData());
    await show();
    const shares = cardOf('Sign-ups from shared cases (30 days)');
    expect(shares).toBeDefined();
    expect(shares!.textContent).toContain('7');
    expect(shares!.textContent).toContain('All time: 31');
    const files = cardOf('Sign-ups from exported files (30 days)');
    expect(files).toBeDefined();
    expect(files!.textContent).toContain('2');
    expect(files!.textContent).toContain('All time: 11');
  });

  it('shows zeros (not blanks) when nobody has come that way yet', async () => {
    overview.mockResolvedValue(makeData({ sources30: { share: 0, file: 0 }, sourcesTotal: { share: 0, file: 0 } }));
    await show();
    expect(cardOf('Sign-ups from shared cases (30 days)')!.textContent).toContain('All time: 0');
    expect(cardOf('Sign-ups from exported files (30 days)')!.textContent).toContain('All time: 0');
  });

  it('has Arabic texts for both cards, with numbers filled in', async () => {
    await i18n.changeLanguage('ar');
    overview.mockResolvedValue(makeData());
    await show();
    expect(host!.textContent).toContain('التسجيلات القادمة من الحالات المشاركة (30 يومًا)');
    expect(host!.textContent).toContain('التسجيلات القادمة من الملفات المُصدَّرة (30 يومًا)');
    expect(host!.textContent).not.toContain('console.overview');
  });
});
