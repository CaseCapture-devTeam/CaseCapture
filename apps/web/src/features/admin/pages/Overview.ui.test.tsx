import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse, AdminOverviewResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const overview = vi.fn();
const insights = vi.fn();
vi.mock('../api', () => ({ adminApi: { overview: (...args: unknown[]) => overview(...args), insights: (...args: unknown[]) => insights(...args), me: vi.fn() } }));

import { useAdmin } from '../access';
import { emptyInsights, makeInsights } from '../insights/fixture';
import Overview from './Overview';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  overview.mockReset();
  insights.mockReset();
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

const setPermissions = (permissions: string[]) => useAdmin.setState({ status: 'ready', me: { permissions } as unknown as AdminMeResponse });
const insightsSection = () => host!.querySelector('section[aria-label="What the numbers say"], section[aria-label="ماذا تقول الأرقام"]');
const seeAll = () => [...host!.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/admin/insights');

describe('Overview: what the numbers say', () => {
  it('with Insights access, shows the conclusions of the last 30 days first, then a link to all insights', async () => {
    setPermissions(['insights.view']);
    overview.mockResolvedValue(makeData());
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(insights).toHaveBeenCalledWith(30);
    const sec = insightsSection()!;
    expect(sec).not.toBeNull();
    expect(sec.querySelector('h2')!.textContent).toBe('What the numbers say');
    expect(sec.querySelector('h2 + p')!.textContent).not.toContain('above');
    expect(sec.querySelectorAll('[data-conclusion]').length).toBeGreaterThan(0);
    expect(seeAll()!.textContent).toBe('See all insights');
    // It comes before the key numbers.
    const kpis = host!.querySelector('section[aria-label="Key numbers"]')!;
    expect(sec.compareDocumentPosition(kpis) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows a loading block while the insights load, and the key numbers do not wait for them', async () => {
    setPermissions(['insights.view']);
    overview.mockResolvedValue(makeData());
    insights.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(insightsSection()!.querySelector('[aria-busy]')).not.toBeNull();
    expect(cardOf('Sign-ups from shared cases (30 days)')).toBeDefined();
  });

  it('a failed load is one line with a Try again button, and recovers', async () => {
    setPermissions(['insights.view']);
    overview.mockResolvedValue(makeData());
    insights.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(makeInsights());
    await show();
    const alert = insightsSection()!.querySelector('[role="alert"]')!;
    expect(alert).not.toBeNull();
    expect(cardOf('Sign-ups from shared cases (30 days)')).toBeDefined();
    await act(async () => [...alert.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(insightsSection()!.querySelectorAll('[data-conclusion]').length).toBeGreaterThan(0);
  });

  it('shows nothing of it while there are no dentists yet', async () => {
    setPermissions(['insights.view']);
    overview.mockResolvedValue(makeData());
    insights.mockResolvedValue(emptyInsights());
    await show();
    expect(insightsSection()!.textContent).toBe('');
    expect(seeAll()).toBeUndefined();
  });

  it('without Insights access nothing of it appears and nothing is asked for', async () => {
    setPermissions(['users.view']);
    overview.mockResolvedValue(makeData());
    await show();
    expect(insights).not.toHaveBeenCalled();
    expect(insightsSection()).toBeNull();
    expect(seeAll()).toBeUndefined();
    expect(host!.textContent).not.toContain('What the numbers say');
  });

  it('has Arabic words for the section and the link, with no raw keys', async () => {
    await i18n.changeLanguage('ar');
    setPermissions(['insights.view']);
    overview.mockResolvedValue(makeData());
    insights.mockResolvedValue(makeInsights());
    await show();
    const text = host!.textContent!;
    expect(insightsSection()!.querySelector('h2')!.textContent).toBe('ماذا تقول الأرقام');
    expect(seeAll()!.textContent).toBe('عرض كل التحليلات');
    expect(text).not.toContain('console.');
    expect(text).not.toContain('{{');
  });
});
