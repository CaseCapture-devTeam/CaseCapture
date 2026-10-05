import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_TYPES, EXPORT_FORMATS, FEATURES, OPPORTUNITY_IDS, type AdminInsightsResponse, type AdminMeResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const insights = vi.fn();
vi.mock('../api', () => ({ adminApi: { insights: (...args: unknown[]) => insights(...args), me: vi.fn() } }));

import { useAdmin } from '../access';
import Insights from './Insights';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  insights.mockReset();
  await i18n.changeLanguage('en');
  setWide(true);
  setPermissions(['insights.view', 'subscriptions.view']);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
});

function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes('min-width: 768px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

function setPermissions(permissions: string[]) {
  useAdmin.setState({ status: 'ready', me: { permissions } as unknown as AdminMeResponse });
}

const grid = () => {
  const g = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  g[5]![12] = 10;
  g[5]![0] = 11;
  return g;
};

function makeData(over: Partial<AdminInsightsResponse> = {}): AdminInsightsResponse {
  const counts: Record<string, number> = { trial_used_up_unpaid: 2, plan_ends_7d: 1, credits_would_save_on_monthly: 0, one_credit_left: 2, quiet_14d: 5, never_created_case: 1 };
  return {
    range: 30,
    computedAt: new Date().toISOString(),
    fromCache: false,
    totals: { dentists: 20 },
    funnel: {
      steps: [
        { id: 'registered', count: 6, ofPrevious: null, ofRegistered: 1 },
        { id: 'created_case', count: 3, ofPrevious: 0.5, ofRegistered: 0.5 },
        { id: 'exported', count: 2, ofPrevious: 0.6667, ofRegistered: 0.3333 },
        { id: 'paid', count: 1, ofPrevious: 0.5, ofRegistered: 0.1667 },
      ],
    },
    retention: {
      weeks: 12,
      cohorts: [
        { weekStart: '2026-09-14', size: 1, active: [1, 1, 1, ...Array<number | null>(9).fill(null)] },
        { weekStart: '2026-09-21', size: 2, active: [2, 0, ...Array<number | null>(10).fill(null)] },
      ],
    },
    revenue: {
      months: [
        { month: '2026-08', plan: 0, topup: 0, pack: 0, total: 0 },
        { month: '2026-09', plan: 10_000, topup: 5000, pack: 3000, total: 18_000 },
      ],
      totals: { plan: 10_000, topup: 5000, pack: 3000, total: 18_000 },
    },
    specialties: { items: [{ specialty: 'ortho', dentists: 3, cases: 2, exports: 1 }, { specialty: 'endo', dentists: 2, cases: 0, exports: 0 }], dentistsWithoutSpecialty: 14 },
    formats: EXPORT_FORMATS.map((format, i) => ({ format, exports: 10 - i * 3 })),
    features: FEATURES.map((feature, i) => ({ feature, uses: i === 0 ? 3 : 0, dentists: i === 0 ? 2 : 0 })),
    featureAdoption: { items: FEATURES.map((feature, i) => ({ feature, uses: i === 0 ? 3 : 0, dentists: i === 0 ? 2 : 0, prevUses: 0, prevDentists: 0 })) },
    shareFunnel: {
      linksCreated: 0, linksOpened: 0, visits: 0, uniqueVisitors: 0, medianSeconds: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, ctaSignup: 0, ctaLogin: 0, signedUp: 0, firstCase: 0, paid: 0,
      prev: { linksCreated: 0, linksOpened: 0, visits: 0, uniqueVisitors: 0, medianSeconds: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, ctaSignup: 0, ctaLogin: 0, signedUp: 0, firstCase: 0, paid: 0 },
    },
    activity: { timezone: 'Africa/Cairo', total: 21, grid: grid() },
    geography: { governorates: [{ code: 'cairo', dentists: 3 }, { code: 'giza', dentists: 1 }], governoratesUnknown: 15, clinicTypes: [{ code: 'private', dentists: 3 }], clinicTypesUnknown: 15 },
    devices: { dentists: 6, items: DEVICE_TYPES.slice(0, 2).map((type, i) => ({ type, dentists: 2 - i })) },
    opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: counts[id]! })),
    ...over,
  };
}

async function show(initial = '/admin/insights') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[initial]}><Insights /></MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const card = (id: string) => host!.querySelector(`[data-opportunity="${id}"]`) as HTMLElement;

describe('Insights page (Owner Console)', () => {
  it('shows a loading state first, with the range switch already usable', async () => {
    insights.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(host!.querySelector('[aria-busy]')).not.toBeNull();
    expect(host!.querySelector('h1')?.textContent).toBe('Insights');
    expect(host!.querySelectorAll('[role="radio"]')).toHaveLength(3);
  });

  it('shows an error with a Try again button, and recovers when it works', async () => {
    insights.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(makeData());
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    expect(host!.textContent).toContain('Couldn’t load this page');
    await act(async () => button('Try again')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(insights).toHaveBeenCalledTimes(2);
    expect(host!.textContent).toContain('Opportunities');
  });

  it('puts the opportunities first, each with a plain title and a count', async () => {
    insights.mockResolvedValue(makeData());
    await show();
    const sections = [...host!.querySelectorAll('section h2')].map((h) => h.textContent);
    expect(sections[0]).toBe('Opportunities');
    expect(sections).toEqual(['Opportunities', 'From signing up to paying', 'Revenue', 'Who comes back', 'Specialties', 'Export formats', 'Feature use', 'Busiest hours and days', 'Where dentists are', 'Devices']);
    expect(host!.querySelectorAll('[data-opportunity]')).toHaveLength(6);
    expect(card('trial_used_up_unpaid').textContent).toContain('Used every free case, never paid');
    expect(card('trial_used_up_unpaid').textContent).toContain('2 dentists');
    expect(card('plan_ends_7d').textContent).toContain('1 dentist');
    expect(card('plan_ends_7d').textContent).not.toContain('1 dentists');
    expect(card('credits_would_save_on_monthly').textContent).toContain('Nobody in this group right now.');
    // this person may not message dentists: no message button at all (and no "coming soon")
    for (const id of OPPORTUNITY_IDS) {
      expect([...card(id).querySelectorAll('button')].some((b) => b.textContent === 'Message these dentists')).toBe(false);
      expect(card(id).textContent).not.toContain('Coming soon');
      expect(card(id).querySelector('a[href^="/admin/messaging"]')).toBeNull();
    }
  });

  it('gives people who may send messages a "Message these dentists" link to the Messaging page, for groups that have dentists in them', async () => {
    setPermissions(['insights.view', 'messaging.send']);
    insights.mockResolvedValue(makeData());
    await show();
    expect(card('trial_used_up_unpaid').querySelector('a[href="/admin/messaging?segment=trial_used_up_unpaid"]')?.textContent).toBe('Message these dentists');
    // the two groups that do not open the app are reached on WhatsApp: that link needs the permission that shows phone numbers too
    expect(card('quiet_14d').querySelector('a')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    setPermissions(['insights.view', 'messaging.send', 'users.view']);
    insights.mockResolvedValue(makeData());
    await show();
    expect(card('quiet_14d').querySelector('a[href="/admin/messaging?tab=whatsapp&list=quiet_14d"]')?.textContent).toBe('Open the WhatsApp list');
    expect(card('never_created_case').querySelector('a[href="/admin/messaging?tab=whatsapp&list=never_created_case"]')).not.toBeNull();
    expect(card('trial_used_up_unpaid').querySelector('a[href="/admin/messaging?segment=trial_used_up_unpaid"]')?.textContent).toBe('Message these dentists');
    // nobody in the group: nothing to message
    expect(card('credits_would_save_on_monthly').querySelector('a[href^="/admin/messaging"]')).toBeNull();
  });

  it('links "See the list" only where a page shows the same dentists, and only to people who may open it', async () => {
    insights.mockResolvedValue(makeData());
    await show();
    expect(card('plan_ends_7d').querySelector('a')?.getAttribute('href')).toBe('/admin/subscriptions?expiring=7&status=active');
    expect(card('quiet_14d').querySelector('a')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    setPermissions(['insights.view']);
    await show();
    expect(card('plan_ends_7d').querySelector('a')).toBeNull();
  });

  it('writes the numbers of every section', async () => {
    insights.mockResolvedValue(makeData());
    await show();
    const text = host!.textContent!;
    expect(text).toContain('33.3%'); // funnel: a third of everyone who registered exported
    expect(text).toContain('Created a first case');
    expect(text).toContain('Plans');
    expect(text).toContain('Cairo');
    expect(text).toContain('PowerPoint');
    expect(text).toContain('Read text from a photo (OCR)');
    expect(text).toContain('iPhone');
    expect(text).toContain('Busiest day: Saturday');
    expect(text).toContain('Busiest hour: 00:00-01:00'); // 11 events at 00:00 beat 10 at 12:00
    // the specialties table, and the note about dentists who have not chosen one
    const rows = [...host!.querySelectorAll('table:not(.sr-only) tbody tr')].map((r) => r.textContent);
    expect(rows.length).toBe(2);
    expect(text).toContain('14 dentists have not chosen a main specialty.');
  });

  it('reloads when the range changes, and keeps it in the address bar', async () => {
    insights.mockResolvedValue(makeData());
    await show();
    expect(insights).toHaveBeenLastCalledWith(30, false);
    insights.mockResolvedValue(makeData({ range: 90 }));
    await act(async () => ([...host!.querySelectorAll('[role="radio"]')].find((b) => b.textContent === '90 days') as HTMLButtonElement).click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(insights).toHaveBeenLastCalledWith(90, false);
    expect(host!.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe('90 days');
    expect(host!.textContent).toContain('Last 90 days');
  });

  it('starts on the range in the address bar', async () => {
    insights.mockResolvedValue(makeData({ range: 365 }));
    await show('/admin/insights?range=365');
    expect(insights).toHaveBeenCalledWith(365, false);
  });

  it('says how old the numbers are, and Refresh asks the server to skip its cache', async () => {
    insights.mockResolvedValue(makeData({ computedAt: new Date(Date.now() - 4 * 60_000).toISOString() }));
    await show();
    expect(host!.textContent).toContain('Updated 4 min ago');
    insights.mockResolvedValue(makeData());
    await act(async () => button('Refresh')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(insights).toHaveBeenLastCalledWith(30, true);
    expect(host!.textContent).toContain('Updated just now');
  });

  it('has an empty state when there are no dentists yet', async () => {
    insights.mockResolvedValue(makeData({ totals: { dentists: 0 } }));
    await show();
    expect(host!.textContent).toContain('No dentists yet');
    expect(host!.querySelector('[data-opportunity]')).toBeNull();
  });

  it('works in Arabic: Arabic words, no leftover keys, and the right plural forms for counts', async () => {
    await i18n.changeLanguage('ar');
    const data = makeData();
    data.opportunities = OPPORTUNITY_IDS.map((id, i) => ({ id, count: [0, 1, 2, 3, 11, 100][i]! }));
    insights.mockResolvedValue(data);
    await show();
    expect(host!.querySelector('h1')?.textContent).toBe('التحليلات');
    expect(host!.textContent).not.toMatch(/console\.insights/);
    const unit = (id: string) => card(id).querySelector('p')!.textContent;
    expect(unit('plan_ends_7d')).toBe('طبيب واحد'); // 1
    expect(unit('credits_would_save_on_monthly')).toBe('طبيبان'); // 2
    expect(unit('one_credit_left')).toContain('أطباء'); // 3
    expect(unit('quiet_14d')).toContain('طبيبًا'); // 11
    expect(unit('never_created_case')).toContain('طبيب'); // 100
    expect(card('trial_used_up_unpaid').textContent).toContain('لا أحد في هذه المجموعة الآن.'); // 0
    expect(host!.textContent).not.toContain('قريبًا'); // messaging is live now: no "coming soon" left on the cards
    expect([...host!.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(['٣٠ يومًا', '٩٠ يومًا', '٣٦٥ يومًا']);
  });
});
