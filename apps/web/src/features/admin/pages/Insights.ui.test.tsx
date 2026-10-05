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
        { id: 'registered', count: 6, prevCount: 0, ofPrevious: null, ofRegistered: 1 },
        { id: 'created_case', count: 3, prevCount: 0, ofPrevious: 0.5, ofRegistered: 0.5 },
        { id: 'exported', count: 2, prevCount: 0, ofPrevious: 0.6667, ofRegistered: 0.3333 },
        { id: 'paid', count: 1, prevCount: 0, ofPrevious: 0.5, ofRegistered: 0.1667 },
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
    activity: { timezone: 'Africa/Cairo', total: 21, grid: grid(), activeDentists: 10, prevActiveDentists: 0 },
    exports: { count: 23, prevCount: 0 },
    signupSources: { share: 2, file: 1, invite: 1, direct: 2, prev: { share: 0, file: 0, invite: 0, direct: 0 } },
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
    expect(sections).toEqual(['Opportunities', 'From signing up to paying', 'Share links', 'Revenue', 'Who comes back', 'Specialties', 'Export formats', 'Feature adoption', 'Busiest hours and days', 'Where dentists are', 'Devices']);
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
    const specialties = [...host!.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === 'Specialties')!;
    const rows = [...specialties.querySelectorAll('table:not(.sr-only) tbody tr')].map((r) => r.textContent);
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

const zeroFunnel = { linksCreated: 0, linksOpened: 0, visits: 0, uniqueVisitors: 0, medianSeconds: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, ctaSignup: 0, ctaLogin: 0, signedUp: 0, firstCase: 0, paid: 0 };
const withShare = () =>
  makeData({
    shareFunnel: {
      linksCreated: 10, linksOpened: 8, visits: 20, uniqueVisitors: 15, medianSeconds: 80, scrollBuckets: { under25: 5, under50: 5, under75: 4, over75: 6 }, ctaSignup: 4, ctaLogin: 2, signedUp: 3, firstCase: 2, paid: 1,
      prev: { ...zeroFunnel, linksCreated: 5, linksOpened: 4, visits: 10, uniqueVisitors: 20, medianSeconds: 40, ctaLogin: 0, ctaSignup: 4, signedUp: 3 },
    },
  });
const section = (title: string) => [...host!.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === title) as HTMLElement;

describe('Insights: share links', () => {
  it('shows the funnel with each step, its share of the step before and its change against the previous range', async () => {
    insights.mockResolvedValue(withShare());
    await show();
    const sec = section('Share links');
    const text = sec.textContent!;
    for (const label of ['Links created', 'Links opened', 'Visits', 'Tapped “Create your free account”', 'Signed up', 'Made a first case', 'Paid']) expect(text).toContain(label);
    const steps = [...sec.querySelectorAll('ol > li')];
    expect(steps).toHaveLength(7);
    expect(steps[1]!.textContent).toContain('80% of the step before'); // 8 of 10 links
    expect(steps[2]!.textContent).toContain('250% of the step before'); // 20 visits on 8 links
    // changes against the previous range: links created 5 -> 10 is +100%; sign-up taps 4 -> 4 is flat; first case 0 -> 2 is new
    expect(steps[0]!.querySelector('[data-change]')!.getAttribute('data-change')).toBe('up');
    expect(steps[0]!.textContent).toContain('+100%');
    expect(steps[3]!.querySelector('[data-change]')!.getAttribute('data-change')).toBe('flat');
    expect(steps[5]!.textContent).toContain('New');
    // the funnel is not written as a share of the first step (its steps count different things)
    expect(text).not.toContain('of all who registered');
  });

  it('shows the KPIs with their change: visitors, typical time on the page (as minutes and seconds) and log-in taps', async () => {
    insights.mockResolvedValue(withShare());
    await show();
    const sec = section('Share links');
    const kpis = [...sec.querySelectorAll('.grid > div')].slice(0, 3).map((k) => k.textContent!);
    expect(kpis[0]).toContain('Different visitors');
    expect(kpis[0]).toContain('15');
    expect(kpis[0]).toContain('-25%'); // 20 -> 15
    expect(kpis[1]).toContain('Typical time on the page');
    expect(kpis[1]).toContain('1 min 20 s');
    expect(kpis[1]).toContain('+100%'); // 40 s -> 80 s
    expect(kpis[2]).toContain('Log-in taps');
    expect(kpis[2]).toContain('New'); // 0 -> 2
    expect(kpis[0]).toContain('vs the previous 30 days');
  });

  it('draws the scroll-depth bars with the share of visits', async () => {
    insights.mockResolvedValue(withShare());
    await show();
    const text = section('Share links').textContent!;
    for (const label of ['Less than 25%', '25% to 50%', '50% to 75%', 'More than 75%']) expect(text).toContain(label);
    const rows = [...section('Share links').querySelectorAll('figure ul[aria-hidden] li')].map((li) => li.textContent);
    expect(rows.some((r) => r!.includes('More than 75%') && r!.includes('6') && r!.includes('30%'))).toBe(true);
  });

  it('has an empty state when nobody has made or opened a link', async () => {
    insights.mockResolvedValue(makeData());
    await show();
    const sec = section('Share links');
    expect(sec.textContent).toContain('No share links yet');
    expect(sec.querySelector('ol')).toBeNull();
  });

  it('still shows the page when the links were made before this range but visited inside it (leading zero steps left out)', async () => {
    insights.mockResolvedValue(makeData({ shareFunnel: { ...zeroFunnel, visits: 3, uniqueVisitors: 3, scrollBuckets: { under25: 3, under50: 0, under75: 0, over75: 0 }, prev: zeroFunnel } }));
    await show();
    const steps = [...section('Share links').querySelectorAll('ol > li')];
    expect(steps.length).toBeGreaterThan(0);
    expect(steps[0]!.textContent).toContain('Visits');
  });

  it('works in Arabic with no leftover keys', async () => {
    await i18n.changeLanguage('ar');
    insights.mockResolvedValue(withShare());
    await show();
    const text = section('روابط المشاركة').textContent!;
    expect(text).toContain('زوار مختلفون');
    expect(text).toContain('جديد');
    expect(host!.textContent).not.toMatch(/console\.insights/);
  });
});

describe('Insights: feature adoption', () => {
  const adoption = () =>
    makeData({
      featureAdoption: {
        items: FEATURES.map((feature, i) => ({
          feature,
          dentists: i === 0 ? 2 : i === 1 ? 5 : i === 2 ? 1 : 0,
          uses: i === 0 ? 30 : i === 1 ? 12 : i === 2 ? 1 : 0,
          prevDentists: i === 0 ? 4 : i === 1 ? 5 : i === 3 ? 2 : 0, // feature 3 was used before, not now
          prevUses: i === 0 ? 10 : i === 1 ? 12 : i === 3 ? 4 : 0,
        })),
      },
    });
  const bodyRows = () => [...section('Feature adoption').querySelectorAll('table:not(.sr-only) tbody tr')];
  const labelOf = (i: number) => bodyRows()[i]!.querySelector('td, th')!.textContent;

  it('lists every feature that was used in either range, most dentists first, with the change against the previous range', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    expect(bodyRows()).toHaveLength(4); // features 0..3; the others are unused in both ranges
    expect(labelOf(0)).toBe('Web page export'); // FEATURES[1]: 5 dentists
    const first = bodyRows()[1]!.textContent!; // FEATURES[0]: 2 dentists, was 4, 30 uses, was 10
    expect(first).toContain('Read text from a photo (OCR)');
    expect(first).toContain('-50%');
    expect(first).toContain('+200%');
    expect(bodyRows()[0]!.querySelector('[data-change="flat"]')).not.toBeNull();
    // a feature used only in the previous range shows as a fall to zero
    const dropped = bodyRows().find((r) => r.textContent!.includes(`Duplicate a case`))!;
    expect(dropped.querySelector('[data-change="down"]')).not.toBeNull();
    expect(dropped.textContent).toContain('-100%');
  });

  it('hides features with 0 in both ranges behind a "Show unused" switch', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    const sw = section('Feature adoption').querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(section('Feature adoption').textContent).toContain(`Show ${FEATURES.length - 4} unused features`);
    expect(section('Feature adoption').textContent).not.toContain('Share dialog opened');
    await act(async () => sw.click());
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(bodyRows()).toHaveLength(FEATURES.length);
    expect(section('Feature adoption').textContent).toContain('Share dialog opened');
  });

  it('sorts by dentists, uses and name when a header is pressed', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    const header = (label: string) => [...section('Feature adoption').querySelectorAll('table:not(.sr-only) th button')].find((b) => b.textContent!.includes(label)) as HTMLButtonElement;
    expect(labelOf(0)).toBe('Web page export'); // dentists, high to low
    await act(async () => header('Uses').click());
    expect(labelOf(0)).toBe('Read text from a photo (OCR)'); // 30 uses
    await act(async () => header('Dentists').click());
    await act(async () => header('Dentists').click());
    expect(labelOf(3)).toBe('Web page export'); // dentists, low to high: the most is last
  });

  it('draws the top 8 by uses as bars (only features with uses)', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    const rows = [...section('Feature adoption').querySelectorAll('figure ul[aria-hidden] li')].map((li) => li.textContent!);
    expect(rows).toHaveLength(3); // three features have uses
    expect(rows[0]).toContain('Read text from a photo (OCR)');
    expect(rows[0]).toContain('30');
    expect(rows[0]).toContain('2 dentists');
    expect(section('Feature adoption').textContent).toContain('The 8 most used');
  });

  it('says so when nothing was used, and offers no switch when every feature is in use', async () => {
    insights.mockResolvedValue(makeData({ featureAdoption: { items: FEATURES.map((feature) => ({ feature, dentists: 0, uses: 0, prevDentists: 0, prevUses: 0 })) } }));
    await show();
    expect(section('Feature adoption').textContent).toContain('No feature was used in this range.');
    act(() => root?.unmount());
    host?.remove();
    insights.mockResolvedValue(makeData({ featureAdoption: { items: FEATURES.map((feature) => ({ feature, dentists: 1, uses: 2, prevDentists: 1, prevUses: 1 })) } }));
    await show();
    expect(section('Feature adoption').querySelector('[role="switch"]')).toBeNull();
  });

  it('works in Arabic with plural forms and no leftover keys', async () => {
    await i18n.changeLanguage('ar');
    insights.mockResolvedValue(adoption());
    await show();
    const sec = section('استخدام المزايا');
    expect(sec.textContent).toContain('الميزة');
    expect(sec.textContent).toContain('عرض ٣٢ ميزة غير مستخدمة');
    expect(host!.textContent).not.toMatch(/console\.insights/);
  });
});
