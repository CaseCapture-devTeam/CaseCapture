import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURES, OPPORTUNITY_IDS, type AdminInsightsResponse, type AdminMeResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const insights = vi.fn();
const digestStatus = vi.fn();
vi.mock('../api', () => ({
  adminApi: { insights: (...args: unknown[]) => insights(...args), me: vi.fn(), insightsDigest: { status: () => digestStatus(), setEnabled: vi.fn(), send: vi.fn() } },
}));

import { useAdmin } from '../access';
import { ConclusionItem } from '../insights/ConclusionList';
import { emptyInsights, makeInsights } from '../insights/fixture';
import { JOURNEY_KEY, FOLDS_KEY } from '../insights/storage';
import Insights from './Insights';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  insights.mockReset();
  digestStatus.mockReset();
  digestStatus.mockResolvedValue({ enabled: true, lastSentAt: null, mailReady: true, owners: 1 });
  window.localStorage.clear();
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

const tick = () => act(async () => new Promise((r) => setTimeout(r, 0)));

async function show(initial = '/admin/insights') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[initial]}><Insights /></MemoryRouter>));
  await tick();
}

async function remount(data: AdminInsightsResponse) {
  act(() => root?.unmount());
  host?.remove();
  insights.mockResolvedValue(data);
  await show();
}

const click = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const section = (title: string) => [...host!.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === title) as HTMLElement;
const fold = (id: string) => host!.querySelector(`[data-fold="${id}"]`) as HTMLElement;
const openFold = async (id: string) => {
  const toggle = fold(id).querySelector('button')!;
  if (toggle.getAttribute('aria-expanded') !== 'true') await click(toggle);
  return fold(id);
};
/** Text with the no-break spaces that money formats use turned into plain spaces. */
const flat = (el: Element | null) => (el?.textContent ?? '').replace(/\s/g, ' ');
const tile = (id: string) => host!.querySelector(`[data-tile="${id}"]`) as HTMLElement;
const card = (id: string) => host!.querySelector(`[data-opportunity="${id}"]`) as HTMLElement;
const conclusion = (id: string) => host!.querySelector(`[data-conclusion="${id}"]`) as HTMLElement;
const chip = (label: string) => [...host!.querySelectorAll<HTMLButtonElement>('[role="group"] button[aria-pressed]')].find((b) => b.textContent === label)!;
const pressed = () => [...host!.querySelectorAll<HTMLButtonElement>('[role="group"] button[aria-pressed="true"]')].map((b) => b.textContent);
const funnel = (counts: [number, number, number, number], prev: [number, number, number, number] = [0, 0, 0, 0]): Partial<AdminInsightsResponse> => ({
  funnel: { steps: (['registered', 'created_case', 'exported', 'paid'] as const).map((id, i) => ({ id, count: counts[i]!, prevCount: prev[i]!, ofPrevious: null, ofRegistered: null })) },
});
const months = (last: number, now: number): AdminInsightsResponse['revenue'] => ({
  months: [
    { month: '2026-09', plan: last, topup: 0, pack: 0, total: last },
    { month: '2026-10', plan: now, topup: 0, pack: 0, total: now },
  ],
  totals: { plan: last + now, topup: 0, pack: 0, total: last + now },
});

describe('Insights page: loading, errors and the header', () => {
  it('shows a loading state first, with the range switch already usable', async () => {
    insights.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(host!.querySelector('[aria-busy]')).not.toBeNull();
    expect(host!.querySelector('h1')?.textContent).toBe('Insights');
    expect(host!.querySelectorAll('[role="radio"]')).toHaveLength(3);
  });

  it('shows an error with a Try again button, and recovers when it works', async () => {
    insights.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(makeInsights());
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    expect(host!.textContent).toContain('Couldn’t load this page');
    await click(button('Try again'));
    await tick();
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(insights).toHaveBeenCalledTimes(2);
    expect(host!.textContent).toContain('The dentist’s journey');
  });

  it('puts the weekly e-mail row under the header, also while the numbers are still loading, and a failure there does not hide the numbers', async () => {
    insights.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(host!.querySelector('[role="switch"]')).not.toBeNull();
    expect(host!.textContent).toContain('Weekly e-mail, Sundays 8:00');
    act(() => root?.unmount());
    host?.remove();
    digestStatus.mockRejectedValue(new Error('boom'));
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(host!.textContent).toContain('The dentist’s journey');
  });

  it('keeps the numbers on screen when a refresh fails, and offers Try again above them', async () => {
    insights.mockResolvedValueOnce(makeInsights()).mockRejectedValueOnce(new Error('boom'));
    await show();
    await click(button('Refresh'));
    await tick();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    expect(host!.textContent).toContain('The dentist’s journey');
  });

  it('reloads when the range changes, keeps it in the address bar, and dims the old numbers meanwhile', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(insights).toHaveBeenLastCalledWith(30, false);
    insights.mockReturnValue(new Promise(() => undefined));
    await click([...host!.querySelectorAll('[role="radio"]')].find((b) => b.textContent === '90 days'));
    expect(host!.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe('90 days');
    expect(host!.querySelector('.opacity-60[aria-busy="true"]')).not.toBeNull();
    expect(insights).toHaveBeenLastCalledWith(90, false);
  });

  it('shows the new range once it arrives', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    insights.mockResolvedValue(makeInsights({ range: 90 }));
    await click([...host!.querySelectorAll('[role="radio"]')].find((b) => b.textContent === '90 days'));
    await tick();
    expect(host!.querySelector('.opacity-60[aria-busy="true"]')).toBeNull();
    expect(host!.textContent).toContain('Last 90 days');
    expect(tile('newDentists').textContent).toContain('signed up in the last 90 days');
  });

  it('starts on the range in the address bar', async () => {
    insights.mockResolvedValue(makeInsights({ range: 365 }));
    await show('/admin/insights?range=365');
    expect(insights).toHaveBeenCalledWith(365, false);
  });

  it('says how old the numbers are, and Refresh asks the server to skip its cache', async () => {
    insights.mockResolvedValue(makeInsights({ computedAt: new Date(Date.now() - 4 * 60_000).toISOString() }));
    await show();
    expect(host!.textContent).toContain('Updated 4 min ago');
    insights.mockResolvedValue(makeInsights());
    await click(button('Refresh'));
    await tick();
    expect(insights).toHaveBeenLastCalledWith(30, true);
    expect(host!.textContent).toContain('Updated just now');
  });

  it('has an empty state when there are no dentists yet', async () => {
    insights.mockResolvedValue(makeInsights({ totals: { dentists: 0 } }));
    await show();
    expect(host!.textContent).toContain('No dentists yet');
    expect(host!.querySelector('[data-tile]')).toBeNull();
  });

  it('reads top to bottom: scoreboard, journey, shared links, what the numbers say, more details', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    expect([...host!.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['The dentist’s journey', 'Before the journey: shared case links', 'What the numbers say', 'More details']);
    expect(host!.querySelectorAll('[data-tile]')).toHaveLength(8);
    expect([...host!.querySelectorAll('[data-fold]')].map((f) => f.getAttribute('data-fold'))).toEqual(['read', 'money', 'back', 'use', 'places', 'when', 'groups']);
  });
});

describe('Insights page: the scoreboard', () => {
  it('writes the eight numbers with their change against the previous period', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const value = (id: string) => tile(id).querySelector('.tnum')!.textContent;
    expect(value('newDentists')).toBe('48');
    expect(tile('newDentists').textContent).toContain('+33.3%'); // 36 -> 48
    expect(tile('newDentists').textContent).toContain('signed up in the last 30 days');
    expect(value('activeDentists')).toBe('96');
    expect(tile('activeDentists').textContent).toContain('+20%'); // 80 -> 96
    expect(value('firstCase')).toBe('64.6%');
    expect(tile('firstCase').textContent).toContain('31 of 48 new dentists');
    expect(tile('firstCase').textContent).toContain('+47.6%'); // the counts: 21 -> 31
    expect(value('paid')).toBe('14.6%');
    expect(tile('paid').textContent).toContain('7 of 48 new dentists');
    expect(value('exports')).toBe('173');
    expect(tile('exports').textContent).toContain('+44.2%');
    expect(value('money')).toContain('9,500');
    expect(tile('money').textContent).toContain('approved payments');
    expect(tile('money').textContent).toContain('+9.8%'); // 8,650 -> 9,500
    expect(value('week4')).toBe('47.2%');
    expect(tile('week4').textContent).toContain('34 of 72 who joined at least 4 weeks ago');
    expect(tile('week4').querySelector('[data-change]')).toBeNull(); // nothing to compare with
    expect(value('sharing')).toBe('6');
    expect(tile('sharing').textContent).toContain('12.5% of new dentists came from a shared case');
    expect(tile('sharing').textContent).toContain('+500%');
  });

  it('writes a word with each colour: Good, Watch or Needs action, and none where there is no rule of thumb', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const pill = (id: string) => tile(id).querySelector('span.rounded-full.font-bold')?.textContent ?? null;
    expect(pill('firstCase')).toBe('Good');
    expect(pill('paid')).toBe('Good');
    expect(pill('money')).toBe('Good');
    expect(pill('week4')).toBe('Good');
    expect(pill('sharing')).toBe('Good');
    for (const id of ['newDentists', 'activeDentists', 'exports']) expect(tile(id).querySelector('span.rounded-full.font-bold')).toBeNull();

    await remount(
      makeInsights({
        ...funnel([48, 18, 12, 3]), // 37.5 % made a case, 6.25 % paid
        revenue: months(1000, 950), // -5 %
        signupSources: { share: 2, file: 0, invite: 0, direct: 46, prev: { share: 0, file: 0, invite: 0, direct: 0 } }, // 4.2 %
      }),
    );
    expect(pill('firstCase')).toBe('Watch');
    expect(pill('paid')).toBe('Watch');
    expect(pill('money')).toBe('Watch');
    expect(pill('sharing')).toBe('Watch');

    await remount(
      makeInsights({
        ...funnel([48, 10, 8, 1]),
        revenue: months(1000, 900), // exactly -10 %
        signupSources: { share: 0, file: 0, invite: 0, direct: 48, prev: { share: 0, file: 0, invite: 0, direct: 0 } },
      }),
    );
    expect(pill('firstCase')).toBe('Needs action');
    expect(pill('paid')).toBe('Needs action');
    expect(pill('money')).toBe('Needs action');
    expect(pill('sharing')).toBe('Needs action');
  });

  it('shows a dash and no pill when there is nothing to divide by', async () => {
    insights.mockResolvedValue(makeInsights({ ...funnel([0, 0, 0, 0]), retention: { weeks: 12, cohorts: [] }, revenue: months(0, 0) }));
    await show();
    for (const id of ['firstCase', 'paid', 'week4']) {
      expect(tile(id).querySelector('.tnum')!.textContent).toBe('—');
      expect(tile(id).querySelector('span.rounded-full.font-bold')).toBeNull();
    }
    expect(tile('week4').textContent).toContain('needs dentists who joined at least 4 weeks ago');
    expect(tile('money').querySelector('span.rounded-full.font-bold')).toBeNull();
    expect(tile('sharing').textContent).not.toContain('of new dentists came from');
  });

  it('opens a one-sentence meaning behind the "i" button, and closes it again', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const info = tile('money').querySelector('button')!;
    expect(info.getAttribute('aria-label')).toBe('What does “Money this month” mean?');
    expect(info.getAttribute('aria-expanded')).toBe('false');
    const meaning = host!.querySelector<HTMLElement>(`#${CSS.escape(info.getAttribute('aria-controls')!)}`)!;
    expect(meaning.hidden).toBe(true);
    await click(info);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    expect(meaning.hidden).toBe(false);
    expect(meaning.textContent).toContain('whatever time range is chosen');
    await click(info);
    expect(meaning.hidden).toBe(true);
  });
});

describe('Insights page: the dentist’s journey', () => {
  it('starts with the steps only, and the three chips are real toggle buttons', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(pressed()).toEqual(['Steps']);
    expect(host!.querySelector('[role="group"]')!.getAttribute('aria-labelledby')).toBeTruthy();
    expect(host!.textContent).toContain('Show as');
    expect(host!.querySelector('[data-journey="steps"]')).not.toBeNull();
    expect(host!.querySelector('[data-journey="hundred"]')).toBeNull();
    expect(host!.querySelector('[data-journey="river"]')).toBeNull();
    for (const label of ['Steps', 'Out of 100', 'River']) expect(chip(label).className).toContain('min-h-11');
  });

  it('can show all three at once, in order, and turn one off again', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    await click(chip('River'));
    await click(chip('Out of 100'));
    expect(pressed()).toEqual(['Steps', 'Out of 100', 'River']);
    expect([...host!.querySelectorAll('[data-journey]')].map((e) => e.getAttribute('data-journey'))).toEqual(['steps', 'hundred', 'river']);
    await click(chip('Steps'));
    expect(pressed()).toEqual(['Out of 100', 'River']);
    expect(host!.querySelector('[data-journey="steps"]')).toBeNull();
  });

  it('ignores turning the last drawing off', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    await click(chip('Steps'));
    expect(pressed()).toEqual(['Steps']);
    expect(host!.querySelector('[data-journey="steps"]')).not.toBeNull();
  });

  it('remembers the choice in this browser and restores it', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    await click(chip('River'));
    await click(chip('Steps'));
    expect(JSON.parse(window.localStorage.getItem(JOURNEY_KEY)!)).toEqual(['river']);
    await remount(makeInsights());
    expect(pressed()).toEqual(['River']);
    expect(host!.querySelector('[data-journey="river"]')).not.toBeNull();
    expect(host!.querySelector('[data-journey="steps"]')).toBeNull();
  });

  it('falls back to the steps when the saved choice is unusable, and works when storage is blocked', async () => {
    window.localStorage.setItem(JOURNEY_KEY, '{not json');
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(pressed()).toEqual(['Steps']);
    window.localStorage.setItem(JOURNEY_KEY, '["bogus"]');
    await remount(makeInsights());
    expect(pressed()).toEqual(['Steps']);
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await click(chip('River'));
    expect(pressed()).toEqual(['Steps', 'River']);
    spy.mockRestore();
  });

  it('steps: numbered cards with the count, the share of all who signed up, and the drop between them', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const steps = [...host!.querySelectorAll('[data-step]')];
    expect(steps.map((s) => s.getAttribute('data-step'))).toEqual(['registered', 'created_case', 'exported', 'paid']);
    expect(steps[0]!.textContent).toContain('Signed up');
    expect(steps[0]!.textContent).toContain('48');
    expect(steps[0]!.textContent).toContain('dentists in this period');
    expect(steps[1]!.textContent).toContain('64.6% of all who signed up');
    expect(steps[3]!.textContent).toContain('14.6% of all who signed up');
    const connectors = [...host!.querySelectorAll('ol[data-journey="steps"] > li > div:not([data-step])')].map((c) => c.textContent);
    expect(connectors[0]).toContain('64.6% continue');
    expect(connectors[0]).toContain('−17 lost');
    expect(connectors[1]).toContain('77.4% continue');
    expect(connectors[1]).toContain('−7 lost');
  });

  it('steps: marks the biggest leak in words on the connector, and frames the card after it', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const leakCard = host!.querySelector('[data-leak="true"]')!;
    expect(leakCard.getAttribute('data-step')).toBe('paid');
    expect(leakCard.textContent).not.toContain('biggest leak'); // the words are on the connector; the card carries the red frame and the mark
    expect(leakCard.querySelector('svg.text-danger')).not.toBeNull();
    expect(leakCard.className).toContain('border-danger');
    const connector = host!.querySelector('[data-connector="leak"]')!;
    expect(connector.textContent).toContain('29.2% continue');
    expect(connector.textContent).toContain('−17 lost');
    expect(connector.textContent).toContain('biggest leak');
    expect(host!.querySelectorAll('[data-leak="true"]')).toHaveLength(1);
  });

  it('steps: marks no leak when nobody was lost, and flips the arrows in Arabic', async () => {
    insights.mockResolvedValue(makeInsights(funnel([10, 10, 10, 10])));
    await show();
    expect(host!.querySelector('[data-leak]')).toBeNull();
    expect(host!.textContent).not.toContain('biggest leak');
    const arrow = host!.querySelector('[data-journey="steps"] svg.lucide-arrow-right, [data-journey="steps"] svg[class*="lucide-arrow-right"]')!;
    expect(arrow.getAttribute('class')).toContain('rtl:rotate-180');
  });

  it('out of 100: a hundred squares coloured by the furthest step, and the legend with whole numbers and the real counts', async () => {
    window.localStorage.setItem(JOURNEY_KEY, '["hundred"]');
    insights.mockResolvedValue(makeInsights());
    await show();
    const hundred = host!.querySelector('[data-journey="hundred"]')!;
    expect(hundred.textContent).toContain('Out of every 100 dentists who sign up…');
    const squares = [...hundred.querySelectorAll('[data-level]')];
    expect(squares).toHaveLength(100);
    const count = (level: number) => squares.filter((s) => s.getAttribute('data-level') === String(level)).length;
    expect([count(0), count(1), count(2), count(3)]).toEqual([35, 15, 35, 15]); // 100 / 65 / 50 / 15 out of 100
    expect(squares[0]!.getAttribute('data-level')).toBe('3'); // filled from the first square, paid first
    expect(squares[99]!.getAttribute('data-level')).toBe('0');
    const legend = [...hundred.querySelectorAll('ol li')].map((li) => li.textContent);
    expect(legend[0]).toContain('Signed up');
    expect(legend[0]).toContain('100');
    expect(legend[0]).toContain('(48 dentists)');
    expect(legend[1]).toContain('65');
    expect(legend[1]).toContain('(31 dentists)');
    expect(legend[3]).toContain('15');
    expect(legend[3]).toContain('(7 dentists)');
    expect(hundred.getAttribute('aria-hidden')).toBe('true');
  });

  it('river: one band, the counts above it, the lost part under it, and the leak in words', async () => {
    window.localStorage.setItem(JOURNEY_KEY, '["river"]');
    insights.mockResolvedValue(makeInsights());
    await show();
    const river = host!.querySelector('[data-journey="river"]')!;
    const texts = [...river.querySelectorAll('text')].map((x) => x.textContent);
    for (const label of ['Signed up', 'Made a first case', 'Exported a case', 'Paid', '48', '31', '24', '7', '−17 lost', '−7 lost']) expect(texts).toContain(label);
    expect(river.querySelectorAll('circle')).toHaveLength(4);
    const leak = river.querySelector('[data-drop="leak"]')!;
    expect(leak.textContent).toContain('−17 lost');
    expect(leak.textContent).toContain('biggest leak');
    expect(river.getAttribute('aria-hidden')).toBe('true');
    // sideways scroll on a phone instead of a tiny drawing
    expect(river.className).toContain('overflow-x-auto');
    expect(river.querySelector('svg')!.getAttribute('class')).toContain('min-w-[640px]');
  });

  it('river: step names never share a spot (distinct, well-spaced x positions)', async () => {
    window.localStorage.setItem(JOURNEY_KEY, '["river"]');
    insights.mockResolvedValue(makeInsights());
    await show();
    const names = [...host!.querySelectorAll('[data-journey="river"] text')].filter((x) => x.getAttribute('y') === '20');
    const xs = names.map((x) => Number(x.getAttribute('x'))).sort((a, b) => a - b);
    expect(xs).toHaveLength(4);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(150);
  });

  it('has one hidden table with the same numbers, whichever drawings are on', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    await click(chip('River'));
    const tables = section('The dentist’s journey').querySelectorAll('table.sr-only');
    expect(tables).toHaveLength(1);
    const header = [...tables[0]!.querySelectorAll('thead th')].map((h) => h.textContent);
    expect(header).toEqual(['Step', 'Dentists', 'Of all who signed up', 'Continuing from the step before', 'Lost']);
    const rows = [...tables[0]!.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(rows).toEqual([
      ['Signed up', '48', '100%', '—', '—'],
      ['Made a first case', '31', '64.6%', '64.6%', '17'],
      ['Exported a case', '24', '50%', '77.4%', '7'],
      ['Paid', '7', '14.6%', '29.2%', '17'],
    ]);
  });

  it('says where the new dentists came from: four items, their counts and shares, one proportional bar', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const strip = host!.querySelector('[data-sources]')!;
    expect(strip.textContent).toContain('Where new dentists came from');
    const item = (id: string) => strip.querySelector(`[data-source="${id}"]`)!.textContent!;
    expect(item('share')).toContain('A shared case link');
    expect(item('share')).toContain('6');
    expect(item('share')).toContain('12.5%');
    expect(item('file')).toContain('A file made with CaseCapture');
    expect(item('file')).toContain('18.8%');
    expect(item('invite')).toContain('Another dentist’s invite');
    expect(item('invite')).toContain('25%');
    expect(item('direct')).toContain('Found us themselves');
    expect(item('direct')).toContain('43.8%');
    const widths = [...strip.querySelectorAll('[aria-hidden="true"] > span')].map((s) => (s as HTMLElement).style.width);
    expect(widths).toEqual(['12.5%', '18.75%', '25%', '43.75%']);
  });

  it('shows the nothing-to-show block, and no strip, when nobody registered in the range', async () => {
    insights.mockResolvedValue(makeInsights(funnel([0, 0, 0, 0])));
    await show();
    expect(section('The dentist’s journey').textContent).toContain('Nothing to show for this period yet.');
    expect(host!.querySelector('[data-sources]')).toBeNull();
    expect(host!.querySelector('button[aria-pressed]')).toBeNull();
  });
});

describe('Insights page: shared case links', () => {
  it('shows the five steps with their change and their share of the step before (none for the visitors)', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const lane = (id: string) => host!.querySelector(`[data-lane="${id}"]`)!.textContent!;
    expect(lane('linksCreated')).toContain('Links shared by dentists');
    expect(lane('linksCreated')).toContain('22');
    expect(lane('linksCreated')).toContain('+144.4%'); // 9 -> 22
    expect(lane('linksOpened')).toContain('Opened by someone');
    expect(lane('linksOpened')).toContain('77.3% of the step before'); // 17 of 22
    expect(lane('uniqueVisitors')).toContain('People who looked');
    expect(lane('uniqueVisitors')).toContain('54');
    expect(lane('uniqueVisitors')).not.toContain('of the step before'); // 54 visitors on 17 links is not 318 %
    expect(lane('ctaSignup')).toContain('Tapped the sign-up button');
    expect(lane('ctaSignup')).toContain('16.7% of the step before');
    expect(lane('signedUp')).toContain('66.7% of the step before');
    expect(lane('signedUp')).toContain('+500%');
  });

  it('says it in plain words, and keeps the privacy sentence', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const text = section('Before the journey: shared case links').textContent!;
    expect(text).toContain('In plain words');
    expect(text).toContain('Every opened link was looked at by about 3.2 people.');
    expect(text).toContain('Visitors stayed about 1 min 35 s; 32.8% read to the end.');
    expect(text).toContain('1 in 9 visitors became a dentist on CaseCapture.');
    expect(text).toContain('3 tapped “Log in”: they already have an account.');
    expect(text).toContain('Visitors are counted anonymously');
  });

  it('says where the sign-up taps came from (end of the case, reading bar, the rest from the top button) while the tile keeps the total', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const text = section('Before the journey: shared case links').textContent!;
    expect(text).toContain('Sign-up taps: 4 at the end of the case, 2 from the reading bar, the rest from the top button.');
    expect(host!.querySelector('[data-lane="ctaSignup"]')!.textContent).toContain('9'); // all three places together
  });

  it('shows that sentence when only one of the two places has taps, and hides it when both are zero', async () => {
    const base = makeInsights();
    await remount(makeInsights({ shareFunnel: { ...base.shareFunnel, ctaSignupEnd: 0, ctaSignupNudge: 3 } }));
    expect(section('Before the journey: shared case links').textContent!).toContain('0 at the end of the case, 3 from the reading bar');
    await remount(makeInsights({ shareFunnel: { ...base.shareFunnel, ctaSignupEnd: 0, ctaSignupNudge: 0 } }));
    const text = section('Before the journey: shared case links').textContent!;
    expect(text).not.toContain('at the end of the case');
    expect(text).toContain('In plain words'); // the other sentences stay
  });

  it('says how many tapped "Forward" in one plain sentence of its own, and the sign-up tile stays the sign-up taps only', async () => {
    const base = makeInsights();
    await remount(makeInsights({ shareFunnel: { ...base.shareFunnel, ctaForward: 7 } }));
    const text = section('Before the journey: shared case links').textContent!;
    expect(text).toContain('7 tapped “Forward” to pass the case on to a colleague.');
    expect(host!.querySelector('[data-lane="ctaSignup"]')!.textContent).toContain('9'); // unchanged: Forward is not a sign-up tap
    await remount(makeInsights({ shareFunnel: { ...base.shareFunnel, ctaForward: 0 } }));
    expect(section('Before the journey: shared case links').textContent!).not.toContain('“Forward”');
  });

  it('leaves out the sentences it cannot work out', async () => {
    const base = makeInsights();
    insights.mockResolvedValue(makeInsights({ shareFunnel: { ...base.shareFunnel, linksOpened: 0, medianSeconds: 0, signedUp: 0, ctaLogin: 0, ctaSignupEnd: 0, ctaSignupNudge: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, visits: 0 } }));
    await show();
    const text = section('Before the journey: shared case links').textContent!;
    expect(text).not.toContain('looked at by about');
    expect(text).not.toContain('Visitors stayed');
    expect(text).not.toContain('read to the end');
    expect(text).not.toContain('1 in');
    expect(text).not.toContain('Log in');
  });

  it('keeps the reading-depth bars in a closed fold inside the section', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const read = fold('read');
    expect(section('Before the journey: shared case links').contains(read)).toBe(true);
    expect(read.querySelector('button')!.getAttribute('aria-expanded')).toBe('false');
    expect(read.textContent).not.toContain('More than 75%');
    await click(read.querySelector('button'));
    const rows = [...read.querySelectorAll('figure ul[aria-hidden] li')].map((li) => li.textContent!);
    expect(rows.some((r) => r.includes('More than 75%') && r.includes('20') && r.includes('33%'))).toBe(true);
  });

  it('has an empty state when nobody has made or opened a link', async () => {
    insights.mockResolvedValue(makeInsights({ shareFunnel: emptyInsights().shareFunnel }));
    await show();
    const sec = section('Before the journey: shared case links');
    expect(sec.textContent).toContain('No share links yet');
    expect(sec.querySelector('[data-lane]')).toBeNull();
  });
});

describe('Insights page: what the numbers say', () => {
  it('writes each conclusion with a tone icon, a hidden tone word, a title and a body', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const items = [...host!.querySelectorAll('[data-conclusion]')];
    expect(items.map((i) => i.getAttribute('data-conclusion'))).toEqual(['leak_pay', 'quiet', 'planEnds', 'sharingWorks', 'moneyUp', 'bestSpecialty', 'geography']);
    expect(items.map((i) => i.getAttribute('data-tone'))).toEqual(['fix', 'fix', 'fix', 'keep', 'keep', 'grow', 'grow']);
    expect(conclusion('leak_pay').textContent).toContain('Fix this');
    expect(conclusion('leak_pay').textContent).toContain('17 of 24 dentists who exported a case never paid');
    expect(conclusion('leak_pay').textContent).toContain('Only 29% of the dentists who exported a case went on to pay');
    expect(conclusion('leak_pay').querySelector('p.font-bold')!.textContent).toBe('17 of 24 dentists who exported a case never paid');
    expect(conclusion('quiet').textContent).toContain('Quiet for two weeks: 17 of your dentists');
    expect(conclusion('planEnds').textContent).toContain('Plans ending this week: 3');
    expect(conclusion('sharingWorks').textContent).toContain('Keep doing this');
    expect(conclusion('sharingWorks').textContent).toContain('New dentists from shared case links: 6');
    expect(conclusion('sharingWorks').textContent).toContain('That is 13% of the new dentists.');
    expect(conclusion('sharingWorks').textContent).toContain('about 3.2 people');
    expect(conclusion('sharingWorks').textContent).toContain('1 in 9 visitors signed up.');
    expect(conclusion('moneyUp').textContent).toContain('Money is up 10% on last month');
    expect(flat(conclusion('moneyUp'))).toContain('EGP 9,500');
    expect(conclusion('moneyUp').textContent).toContain('Plans are the biggest part: 82% of it.');
    // the good news beyond its two places gives way to the ideas to grow
    expect(host!.querySelector('[data-conclusion="week4Good"]')).toBeNull();
    expect(conclusion('bestSpecialty').textContent).toContain('Idea to grow');
    expect(conclusion('bestSpecialty').textContent).toContain('is your most active specialty');
    expect(conclusion('geography').textContent).toMatch(/\d+% of dentists are in /);
    expect(host!.textContent).not.toMatch(/console\.insights/);
  });

  it('writes the ideas (best specialty, places, best time) when there is room for them', async () => {
    const calm = makeInsights({ ...funnel([48, 48, 48, 48]), opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: 0 })), signupSources: { share: 0, file: 0, invite: 0, direct: 48, prev: { share: 0, file: 0, invite: 0, direct: 0 } }, revenue: months(1000, 1000) });
    calm.shareFunnel = { ...calm.shareFunnel, signedUp: 0 };
    insights.mockResolvedValue({ ...calm, retention: { weeks: 12, cohorts: [{ weekStart: '2026-08-03', size: 50, active: [50, 40, 30, 25, 15, null] }] } });
    await show();
    expect([...host!.querySelectorAll('[data-conclusion]')].map((i) => i.getAttribute('data-conclusion'))).toEqual(['bestSpecialty', 'geography', 'bestTime']);
    expect(conclusion('bestSpecialty').textContent).toContain('Idea to grow');
    expect(conclusion('bestSpecialty').textContent).toContain('is your most active specialty');
    expect(conclusion('geography').textContent).toContain('78% of dentists are in Cairo and Giza');
    expect(conclusion('bestTime').textContent).toContain('Dentists are busiest on Sunday, 21:00-22:00 (Cairo time)');
  });

  it('says so calmly when there is nothing to say', async () => {
    insights.mockResolvedValue(emptyInsights({ totals: { dentists: 3 } }));
    await show();
    expect(section('What the numbers say').textContent).toContain('Not enough activity yet to say anything useful.');
    expect(host!.querySelector('[data-conclusion]')).toBeNull();
  });

  it('gives no buttons to someone who may not message or open lists', async () => {
    setPermissions(['insights.view']);
    insights.mockResolvedValue(makeInsights());
    await show();
    for (const id of ['leak_pay', 'quiet', 'planEnds']) expect(conclusion(id).querySelector('a, button')).toBeNull();
  });

  it('gives the same buttons an opportunity card has, with the same permission checks', async () => {
    setPermissions(['insights.view', 'messaging.send', 'subscriptions.view']);
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(conclusion('leak_pay').querySelector('a')?.getAttribute('href')).toBe('/admin/messaging?segment=trial_used_up_unpaid');
    expect(conclusion('leak_pay').querySelector('a')?.textContent).toBe('Message these dentists');
    expect(conclusion('quiet').querySelector('a')).toBeNull(); // the WhatsApp list also needs users.view
    const links = [...conclusion('planEnds').querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent]);
    expect(links).toEqual([
      ['/admin/messaging?segment=plan_ends_7d', 'Message these dentists'],
      ['/admin/subscriptions?expiring=7&status=active', 'See the list'],
    ]);
    await remount(makeInsights());
    setPermissions(['insights.view', 'messaging.send', 'users.view']);
    await remount(makeInsights());
    expect(conclusion('quiet').querySelector('a')?.getAttribute('href')).toBe('/admin/messaging?tab=whatsapp&list=quiet_14d');
    expect(conclusion('quiet').querySelector('a')?.textContent).toBe('Open the WhatsApp list');
    expect(conclusion('planEnds').querySelector('a[href^="/admin/subscriptions"]')).toBeNull();
  });

  it('shows a plain link action only to people who hold its permission', async () => {
    const c = { id: 'quiet', tone: 'fix' as const, params: { n: 2 }, action: { kind: 'link' as const, to: '/admin/users', permission: 'users.view' as const, labelKey: 'console.insights.opp.seeList' } };
    const render = async (permissions: string[]) => {
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root!.render(<MemoryRouter><ul><ConclusionItem conclusion={c} count={0} permissions={permissions} lang="en" /></ul></MemoryRouter>));
    };
    await render(['users.view']);
    expect(host!.querySelector('a')?.getAttribute('href')).toBe('/admin/users');
    expect(host!.querySelector('a')?.textContent).toBe('See the list');
    act(() => root?.unmount());
    host?.remove();
    await render([]);
    expect(host!.querySelector('a')).toBeNull();
  });
});

describe('Insights page: more details', () => {
  it('writes a title and a one-line summary on each closed card', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const summary = (id: string) => fold(id).querySelector('button > span span:nth-child(2)')!.textContent;
    expect(summary('money')?.replace(/\s/g, ' ')).toBe('EGP 9,500 this month · plans 83.1% of the last 12 months');
    expect(summary('back')).toBe('47.2% still using it 4 weeks after joining');
    expect(summary('use')).toBe('Most used: Before/after picture made and Clinical tool filled in');
    expect(summary('places')).toMatch(/ · Cairo and Giza · 77\.1% on phones$/);
    expect(summary('when')).toBe('Busiest: Sunday, 21:00-22:00');
    expect(summary('groups')).toBe('9 used every free case · 3 plans ending soon · 4 would save on the monthly plan · 5 almost out of credits · 17 quiet · 11 never made a case');
  });

  it('opens the money card by default, builds a body only while a card is open, and wires aria-expanded / aria-controls', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const toggle = (id: string) => fold(id).querySelector('button')!;
    expect(toggle('money').getAttribute('aria-expanded')).toBe('true');
    expect(host!.querySelector(`#${CSS.escape(toggle('money').getAttribute('aria-controls')!)}`)).not.toBeNull();
    expect(fold('money').querySelector('figure')).not.toBeNull(); // the trend chart
    expect(toggle('back').getAttribute('aria-expanded')).toBe('false');
    expect(fold('back').querySelector('figure')).toBeNull();
    expect(host!.querySelector('[data-opportunity]')).toBeNull();
    await click(toggle('groups'));
    expect(toggle('groups').getAttribute('aria-expanded')).toBe('true');
    expect(host!.querySelectorAll('[data-opportunity]')).toHaveLength(6);
    await click(toggle('groups'));
    expect(host!.querySelector('[data-opportunity]')).toBeNull();
    expect(toggle('groups').className).toContain('min-h-14'); // every section header is 56 px or taller
  });

  it('remembers which cards are open in this browser', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    await openFold('when');
    await click(fold('money').querySelector('button'));
    expect(JSON.parse(window.localStorage.getItem(FOLDS_KEY)!)).toEqual(['when']);
    await remount(makeInsights());
    expect(fold('when').querySelector('button')!.getAttribute('aria-expanded')).toBe('true');
    expect(fold('money').querySelector('button')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('money: the existing totals and the trend chart', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const text = fold('money').textContent!;
    expect(text).toContain('Plans');
    expect(text).toContain('Top-ups');
    expect(text).toContain('Packs');
    expect(text).toContain('Total');
  });

  it('who comes back: bars out of 100 for 1, 2, 4 and 8 weeks, and a switch for the week-by-week table', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const body = await openFold('back');
    const rows = [...body.querySelectorAll('figure ul[aria-hidden] li')].map((li) => li.textContent!);
    expect(rows).toHaveLength(4); // no signup week is 12 weeks old yet
    expect(rows[0]).toContain('1 week');
    expect(rows[2]).toContain('4 weeks');
    expect(rows[2]).toContain('47.2%');
    expect(body.querySelector('[role="img"], svg[aria-label]')).toBeNull();
    expect(body.textContent).toContain('Of every 100 dentists who joined, how many were still using the app after…');
    // the table is behind the switch
    const sw = body.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(body.textContent).not.toContain('Weeks since signing up');
    await click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(body.textContent).toContain('Each row is the dentists who joined in the same week.');
    expect(body.textContent).toContain('Weeks since signing up');
    expect(body.querySelectorAll('table tbody tr').length).toBeGreaterThan(12);
  });

  it('who comes back: says so when no signup week is old enough', async () => {
    insights.mockResolvedValue(makeInsights({ retention: { weeks: 12, cohorts: [] } }));
    await show();
    const body = await openFold('back');
    expect(body.textContent).toContain('needs dentists who joined at least 4 weeks ago');
    expect(body.querySelector('figure')).toBeNull();
  });

  it('what they use: export formats, the top features and the adoption table', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const body = await openFold('use');
    expect(body.textContent).toContain('PowerPoint');
    const bars = [...body.querySelectorAll('figure ul[aria-hidden] li')].map((li) => li.textContent!);
    expect(bars.some((r) => r.includes('Before/after picture made') && r.includes('61') && r.includes('19 dentists'))).toBe(true);
  });

  it('specialties, places and devices: the three existing blocks', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const body = await openFold('places');
    const rows = [...body.querySelectorAll('table:not(.sr-only) tbody tr')].map((r) => r.textContent);
    expect(rows).toHaveLength(4);
    expect(body.textContent).toContain('21 dentists have not chosen a main specialty.');
    expect(body.textContent).toContain('Cairo');
    expect(body.textContent).toContain('Did not say');
    expect(body.textContent).toContain('iPhone');
    expect(body.textContent).toContain('96 dentists signed in in this range.');
  });

  it('when they work: the busiest day and hour', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    const body = await openFold('when');
    expect(body.textContent).toContain('Busiest day: Sunday');
    expect(body.textContent).toContain('Busiest hour: 21:00-22:00');
  });

  it('groups worth a message: the six cards keep their attributes, counts and permission rules', async () => {
    insights.mockResolvedValue(makeInsights());
    await show();
    await openFold('groups');
    expect(card('trial_used_up_unpaid').textContent).toContain('Used every free case, never paid');
    expect(card('trial_used_up_unpaid').textContent).toContain('9 dentists');
    expect(card('plan_ends_7d').textContent).toContain('3 dentists');
    for (const id of OPPORTUNITY_IDS) {
      expect([...card(id).querySelectorAll('button')].some((b) => b.textContent === 'Message these dentists')).toBe(false);
      expect(card(id).textContent).not.toContain('Coming soon');
      expect(card(id).querySelector('a[href^="/admin/messaging"]')).toBeNull();
    }
    expect(card('plan_ends_7d').querySelector('a')?.getAttribute('href')).toBe('/admin/subscriptions?expiring=7&status=active');
    expect(card('quiet_14d').querySelector('a')).toBeNull();
  });

  it('groups: says plainly when a group is empty, singular for one', async () => {
    const data = makeInsights();
    data.opportunities = data.opportunities.map((o) => (o.id === 'plan_ends_7d' ? { ...o, count: 1 } : o.id === 'quiet_14d' ? { ...o, count: 0 } : o));
    insights.mockResolvedValue(data);
    await show();
    await openFold('groups');
    expect(card('plan_ends_7d').textContent).toContain('1 dentist');
    expect(card('plan_ends_7d').textContent).not.toContain('1 dentists');
    expect(card('quiet_14d').textContent).toContain('Nobody in this group right now.');
  });

  it('groups: message links for people who may send messages, WhatsApp lists need the phone-number permission too', async () => {
    setPermissions(['insights.view', 'messaging.send']);
    insights.mockResolvedValue(makeInsights());
    await show();
    await openFold('groups');
    expect(card('trial_used_up_unpaid').querySelector('a[href="/admin/messaging?segment=trial_used_up_unpaid"]')?.textContent).toBe('Message these dentists');
    expect(card('quiet_14d').querySelector('a')).toBeNull();
    setPermissions(['insights.view', 'messaging.send', 'users.view']);
    await remount(makeInsights());
    await openFold('groups');
    expect(card('quiet_14d').querySelector('a[href="/admin/messaging?tab=whatsapp&list=quiet_14d"]')?.textContent).toBe('Open the WhatsApp list');
    expect(card('never_created_case').querySelector('a[href="/admin/messaging?tab=whatsapp&list=never_created_case"]')).not.toBeNull();
    expect(card('trial_used_up_unpaid').querySelector('a[href="/admin/messaging?segment=trial_used_up_unpaid"]')).not.toBeNull();
    const empty = makeInsights();
    empty.opportunities = empty.opportunities.map((o) => (o.id === 'one_credit_left' ? { ...o, count: 0 } : o));
    await remount(empty);
    await openFold('groups');
    expect(card('one_credit_left').querySelector('a[href^="/admin/messaging"]')).toBeNull(); // nobody in the group: nothing to message
  });
});

describe('Insights page: feature adoption (inside "What they use")', () => {
  const adoption = () =>
    makeInsights({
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
  const bodyRows = () => [...fold('use').querySelectorAll('table:not(.sr-only) tbody tr')];
  const labelOf = (i: number) => bodyRows()[i]!.querySelector('td, th')!.textContent;

  it('lists every feature that was used in either range, most dentists first, with the change against the previous range', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    await openFold('use');
    expect(bodyRows()).toHaveLength(4);
    expect(labelOf(0)).toBe('Web page export');
    const first = bodyRows()[1]!.textContent!;
    expect(first).toContain('Read text from a photo (OCR)');
    expect(first).toContain('-50%');
    expect(first).toContain('+200%');
    const dropped = bodyRows().find((r) => r.textContent!.includes('Duplicate a case'))!;
    expect(dropped.querySelector('[data-change="down"]')).not.toBeNull();
    expect(dropped.textContent).toContain('-100%');
  });

  it('hides features with 0 in both ranges behind a "Show unused" switch', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    await openFold('use');
    const sw = fold('use').querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(fold('use').textContent).toContain(`Show ${FEATURES.length - 4} unused features`);
    expect(fold('use').textContent).not.toContain('Share dialog opened');
    await click(sw);
    expect(bodyRows()).toHaveLength(FEATURES.length);
    expect(fold('use').textContent).toContain('Share dialog opened');
  });

  it('sorts by dentists, uses and name when a header is pressed', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    await openFold('use');
    const header = (label: string) => [...fold('use').querySelectorAll('table:not(.sr-only) th button')].find((b) => b.textContent!.includes(label)) as HTMLButtonElement;
    expect(labelOf(0)).toBe('Web page export');
    await click(header('Uses'));
    expect(labelOf(0)).toBe('Read text from a photo (OCR)');
    await click(header('Dentists'));
    await click(header('Dentists'));
    expect(labelOf(3)).toBe('Web page export');
  });

  it('draws the top 8 by uses as bars (only features with uses)', async () => {
    insights.mockResolvedValue(adoption());
    await show();
    await openFold('use');
    const rows = [...fold('use').querySelectorAll('figure ul[aria-hidden] li')].map((li) => li.textContent!).filter((r) => r.includes('dentist'));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('Read text from a photo (OCR)');
    expect(rows[0]).toContain('30');
    expect(rows[0]).toContain('2 dentists');
    expect(fold('use').textContent).toContain('The 8 most used');
  });

  it('says so when nothing was used, and offers no switch when every feature is in use', async () => {
    insights.mockResolvedValue(makeInsights({ featureAdoption: { items: FEATURES.map((feature) => ({ feature, dentists: 0, uses: 0, prevDentists: 0, prevUses: 0 })) } }));
    await show();
    await openFold('use');
    expect(fold('use').textContent).toContain('No feature was used in this range.');
    expect(fold('use').querySelector('button')!.textContent).toContain('Nothing used yet in this range');
    await remount(makeInsights({ featureAdoption: { items: FEATURES.map((feature) => ({ feature, dentists: 1, uses: 2, prevDentists: 1, prevUses: 1 })) } }));
    await openFold('use');
    expect(fold('use').querySelector('[role="switch"]')).toBeNull();
  });
});

describe('Insights page: Arabic', () => {
  const latin = /[A-Za-z]{2,}/;

  it('reads right to left with Arabic words, Arabic digits and no leftover keys', async () => {
    await i18n.changeLanguage('ar');
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(host!.querySelector('h1')?.textContent).toBe('التحليلات');
    expect([...host!.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['رحلة الطبيب', 'قبل الرحلة: روابط الحالات المشاركة', 'ماذا تقول الأرقام', 'مزيد من التفاصيل']);
    expect(host!.textContent).not.toMatch(/console\.insights/);
    expect([...host!.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(['٣٠ يومًا', '٩٠ يومًا', '٣٦٥ يومًا']);
    expect(i18n.dir('ar')).toBe('rtl');
  });

  it('has no English left in the new sections (the brand and file types aside)', async () => {
    await i18n.changeLanguage('ar');
    window.localStorage.setItem(JOURNEY_KEY, '["steps","hundred","river"]');
    insights.mockResolvedValue(makeInsights());
    await show();
    for (const el of [...host!.querySelectorAll('[data-tile]'), section('رحلة الطبيب'), section('قبل الرحلة: روابط الحالات المشاركة'), section('ماذا تقول الأرقام')]) {
      const text = (el.textContent ?? '').replace(/\s+/g, ' ');
      expect(text.match(latin)).toBeNull();
    }
  });

  it('writes the scoreboard, the drop and the sentences with Arabic digits and money', async () => {
    await i18n.changeLanguage('ar');
    insights.mockResolvedValue(makeInsights());
    await show();
    expect(tile('newDentists').querySelector('.tnum')!.textContent).toBe('٤٨');
    expect(tile('firstCase').textContent).toContain('٣١ من أصل ٤٨ من الأطباء الجدد');
    expect(tile('firstCase').textContent).toContain('جيد');
    expect(tile('money').querySelector('.tnum')!.textContent).toContain('٩٬٥٠٠');
    expect(host!.querySelector('[data-connector="leak"]')!.textContent).toContain('أكبر خسارة');
    expect(conclusion('leak_pay').textContent).toContain('لم يدفع ١٧ من أصل ٢٤ من الأطباء الذين صدّروا حالة');
    expect(conclusion('quiet').textContent).toContain('١٧ من أطبائك');
    expect(conclusion('moneyUp').textContent).toContain('٪');
  });

  it('flips the arrows and the river: step 1 is on the right', async () => {
    await i18n.changeLanguage('ar');
    window.localStorage.setItem(JOURNEY_KEY, '["steps","river"]');
    insights.mockResolvedValue(makeInsights());
    await show();
    const circles = [...host!.querySelectorAll('[data-journey="river"] circle')].map((c) => Number(c.getAttribute('cx')));
    expect(circles).toHaveLength(4);
    expect(circles[0]!).toBeGreaterThan(circles[3]!);
    expect([...circles].sort((a, b) => b - a)).toEqual(circles);
    expect(host!.querySelector('[data-journey="steps"] svg[class*="lucide-arrow-right"]')!.getAttribute('class')).toContain('rtl:rotate-180');
  });

  it('writes the groups with the right plural forms', async () => {
    await i18n.changeLanguage('ar');
    const data = makeInsights();
    data.opportunities = OPPORTUNITY_IDS.map((id, i) => ({ id, count: [0, 1, 2, 3, 11, 100][i]! }));
    insights.mockResolvedValue(data);
    await show();
    await openFold('groups');
    const unit = (id: string) => card(id).querySelector('p')!.textContent;
    expect(unit('plan_ends_7d')).toBe('طبيب واحد');
    expect(unit('credits_would_save_on_monthly')).toBe('طبيبان');
    expect(unit('one_credit_left')).toContain('أطباء');
    expect(unit('quiet_14d')).toContain('طبيبًا');
    expect(unit('never_created_case')).toContain('طبيب');
    expect(card('trial_used_up_unpaid').textContent).toContain('لا أحد في هذه المجموعة الآن.');
    for (const id of OPPORTUNITY_IDS) expect(card(id).textContent).not.toContain('قريبًا'); // messaging is live now: no "coming soon" on the cards
  });

  it('writes the shared-links lane and the folds in Arabic', async () => {
    await i18n.changeLanguage('ar');
    insights.mockResolvedValue(makeInsights());
    await show();
    const lane = section('قبل الرحلة: روابط الحالات المشاركة').textContent!;
    expect(lane).toContain('أشخاص شاهدوها');
    expect(lane).toContain('بكلمات بسيطة');
    expect(lane).toContain('٣٫٢');
    expect(lane).toContain('الضغطات على زر إنشاء الحساب: ٤ في نهاية الحالة، و٢ من شريط القراءة، والباقي من الزر العلوي.');
    expect(fold('back').querySelector('button')!.textContent).toContain('ما زالوا يستخدمونه بعد 4 أسابيع');
    const body = await openFold('back');
    expect(body.textContent).toContain('أسبوع واحد');
    expect(host!.textContent).not.toMatch(/console\.insights/);
  });
});
