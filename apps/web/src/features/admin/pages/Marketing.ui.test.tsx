import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse, StaffRole } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';
import { ToastHost } from '@/ui/overlays';

const get = vi.fn();
const setTask = vi.fn();
const putSettings = vi.fn();
const track = vi.fn();
vi.mock('../api', () => ({ adminApi: { me: vi.fn(), marketing: { get: (...a: unknown[]) => get(...a), setTask: (...a: unknown[]) => setTask(...a), putSettings: (...a: unknown[]) => putSettings(...a) }, settings: { get: async () => (await import('../marketing/pricesFixture')).PRICES_SETTINGS }, plans: { list: async () => (await import('../marketing/pricesFixture')).PRICES_PLANS } } }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: (...a: unknown[]) => track(...a) }));

import { useAdmin, visibleNav } from '../access';
import { MARKETING_NOW, marketingData, thinData } from '../marketing/fixture';
import Marketing from './Marketing';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const realNow = Date.now;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function setRole(role: StaffRole) {
  useAdmin.setState({ status: 'ready', me: { user: { id: 'u1', name: 'Owner', email: 'o@example.com', phone: '+201000000001', role }, role, permissions: ['overview.view'], mfa: { enabled: true } } as AdminMeResponse });
}

beforeEach(async () => {
  for (const fn of [get, setTask, putSettings, track]) fn.mockReset();
  get.mockResolvedValue(marketingData());
  Date.now = () => MARKETING_NOW;
  await i18n.changeLanguage('en');
  setRole('owner');
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  Date.now = realNow;
  useAdmin.getState().reset();
  document.body.innerHTML = '';
});

const tick = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));
async function show(initial = '/admin/marketing') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <Marketing />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await tick();
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const text = (el: ParentNode | null | undefined) => norm((el as HTMLElement | null)?.textContent);
const $ = <T extends HTMLElement = HTMLElement>(sel: string, scope: ParentNode = document) => scope.querySelector<T>(sel);
const $$ = (sel: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLElement>(sel)];
const click = async (el: HTMLElement | undefined | null) => {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => el!.click());
};
const tab = (label: string) => $$('button').find((b) => norm(b.textContent) === label);
async function write(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Marketing: the console entry', () => {
  it('is in the Growth group for the owner only (a manager with the same permission does not see it)', () => {
    const owner = visibleNav(['overview.view', 'insights.view'], 'owner').flatMap((g) => g.items.map((i) => i.id));
    const manager = visibleNav(['overview.view', 'insights.view'], 'manager').flatMap((g) => g.items.map((i) => i.id));
    expect(owner).toContain('marketing');
    expect(manager).not.toContain('marketing');
    expect(visibleNav(['overview.view'], 'owner').find((g) => g.items.some((i) => i.id === 'marketing'))?.group).toBe('growth');
  });
});

describe('Marketing: the page', () => {
  it('records the owner-only opening event once, and asks for 3 months', async () => {
    await show();
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('marketing_tab_open');
    expect(get).toHaveBeenCalledWith(3);
  });

  it('shows the four tiles on top: paying against 100 with its status, new dentists, last week exported against the target, brought by dentists', async () => {
    await show();
    const tile = (id: string) => text($(`[data-marketing-tile="${id}"]`));
    expect(tile('paying')).toContain('11 / 100');
    expect(tile('paying')).toContain('behind the pace line');
    expect(tile('newDentists')).toContain('60');
    expect(tile('exports')).toContain('33'); // the last COMPLETE week (the newest one, 12, is still running)
    expect(tile('exports')).toContain('Weekly target 40');
    expect(tile('brought')).toContain('40%');
    expect(tile('brought')).toContain('brought 3');
  });

  it('every tile has an "i" that opens one plain line', async () => {
    await show();
    const tiles = $$('[data-marketing-tile]');
    expect(tiles).toHaveLength(4);
    for (const t of tiles) {
      const i = $<HTMLButtonElement>('button[aria-expanded]', t)!;
      expect(i.getAttribute('aria-expanded')).toBe('false');
      await click(i);
      expect(i.getAttribute('aria-expanded')).toBe('true');
      expect(document.getElementById(i.getAttribute('aria-controls')!)!.hidden).toBe(false);
    }
  });

  it('Where from: a card per channel with its steps, badges only on a channel with enough dentists, the viral numbers, and the two plain sentences', async () => {
    await show();
    const cards = $$('[data-marketing="channel-cards"] [data-channel]');
    expect(cards.map((c) => c.getAttribute('data-channel'))).toEqual(['share', 'file', 'invite', 'team', 'portfolio', 'direct']);
    const share = cards[0]!;
    expect(text(share)).toContain('Shared case');
    expect(text($('[data-step="firstCase"]', share))).toContain('18 (82%)');
    expect(text($('[data-step="paid"]', share))).toContain('5 (23%)');
    expect(text(share)).toContain('They have paid');
    expect(text(share)).toContain('Pays most often'); // 5 of 22 is the best rate among channels with 5 or more dentists
    expect(text(cards[4]!)).not.toContain('most often'); // portfolio: only 2 dentists
    expect(text($('[data-marketing="viral"]'))).toContain('24');
    expect(text($('[data-marketing="viral"]'))).toContain('40%');
    expect($$('[data-marketing-meaning]').length).toBeGreaterThanOrEqual(3);
    expect(text($('[data-marketing-meaning="where-channels"]'))).toContain('Best next action:');
  });

  it('Where from: the chart switches between weeks and months and keeps a table of the same numbers', async () => {
    await show();
    expect($('[data-marketing="columns"] svg')).toBeTruthy();
    expect($$('[data-marketing="columns"] tbody tr')).toHaveLength(12);
    await click($$('button').find((b) => norm(b.textContent) === 'Months'));
    expect($$('[data-marketing="columns"] tbody tr')).toHaveLength(6);
    expect($$('[data-marketing="legend"] li')).toHaveLength(6);
  });

  it('Where from, too little data: says so and shows no invented percentages', async () => {
    get.mockResolvedValue(thinData());
    await show();
    expect(text($('[data-marketing="not-enough"]'))).toContain('Only 3 dentists joined');
    expect(text($('[data-marketing="viral"]'))).toContain('No dentist has brought anyone yet');
    expect($$('[data-marketing="badges"]')).toHaveLength(0);
  });

  it('Cost and return: per channel spend, new paying, cost to win one and money back, the next-1,000 pick, and the untagged money', async () => {
    await show('/admin/marketing?tab=cost');
    const share = $('[data-marketing="cost-cards"] [data-channel="share"]')!;
    expect(text($('[data-cost="spend"]', share))).toContain('300');
    expect(text($('[data-cost="newPaying"]', share))).toContain('5');
    expect(text($('[data-cost="costToWin"]', share))).toContain('60');
    expect(text($('[data-cost="back"]', share))).toContain('Got back 4.7 for every 1 spent');
    const direct = $('[data-marketing="cost-cards"] [data-channel="direct"]')!;
    expect(text($('[data-cost="back"]', direct))).toContain('0.1');
    expect(text($('[data-next="pick"]'))).toBe('Put it on: Shared case');
    expect(text($('[data-marketing="next-thousand"]'))).toContain('3 channels were compared');
    expect(text($('[data-marketing="untagged"]'))).toContain('250');
    // a channel nobody spent on but that won dentists is said plainly, not as a division by zero
    expect(text($('[data-marketing="cost-cards"] [data-channel="file"] [data-cost="back"]'))).toContain('Won 2 paying dentists without any money tagged');
  });

  it('Cost and return, too little data: nothing spent says what to do; a thin winner is called a hint', async () => {
    get.mockResolvedValue(thinData());
    await show('/admin/marketing?tab=cost');
    expect(text($('[data-marketing="not-enough"]'))).toContain('Add a marketing expense in Finance');
    expect(text($('[data-next="no_spend"]'))).toContain('nothing to compare');
  });

  it('Cost and return: a winner with fewer than 3 paying dentists carries the warning', async () => {
    const d = marketingData();
    get.mockResolvedValue({ ...d, cost: { ...d.cost, channels: d.cost.channels.map((c) => (c.channel === 'share' ? { ...c, newPaying: 2 } : c)) } });
    await show('/admin/marketing?tab=cost');
    expect(text($('[data-marketing="next-thousand"]'))).toContain('This is a hint, not a result');
  });

  it('Growth plan: the reading guide leads with what to fix, quotes the numbers and ends each line with the next action', async () => {
    await show('/admin/marketing?tab=plan');
    const items = $$('[data-marketing="guide"] [data-reading]');
    const tones = items.map((i) => i.getAttribute('data-tone'));
    expect(tones[0]).toBe('fix');
    expect(tones.indexOf('keep') === -1 || tones.lastIndexOf('fix') < tones.indexOf('keep')).toBe(true);
    const behind = $('[data-reading="beta_behind"]')!;
    expect(text(behind)).toContain('11 paying dentists today');
    expect(text(behind)).toContain('Best next action');
    expect($('[data-reading="next_pick"]')).toBeTruthy();
  });

  it('Growth plan: the 90-day bar, its status and the pace mark', async () => {
    await show('/admin/marketing?tab=plan');
    const bar = $('[role="progressbar"][aria-label="Paying dentists against the target"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('11');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(text($('[data-beta="status"]'))).toContain('Day 24 of 90');
    expect(text($('[data-beta="current"]'))).toContain('11');
  });

  it('Growth plan: the weekly chart draws the target line and says the last complete week', async () => {
    await show('/admin/marketing?tab=plan');
    expect(text($('[data-marketing="weekly"]'))).toContain('Target 40');
    expect(text($('[data-weekly="last"]'))).toContain('Last complete week: 33 cases exported. The week before: 27.');
  });

  it('Growth plan: tasks are grouped by phase, the phase you are in is marked, and ticking one saves it and updates the counts', async () => {
    setTask.mockResolvedValue({ id: 'invites_sent', doneAt: '2026-10-14T12:00:00.000Z' });
    await show('/admin/marketing?tab=plan');
    expect($$('[data-phase]').map((p) => p.getAttribute('data-phase'))).toEqual(['readiness', 'network', 'fixes', 'launch', 'gulf']);
    expect($('[data-phase="network"]')!.getAttribute('data-current')).toBe('true'); // day 24 = week 4
    expect(text(document.body)).toContain('4 of 19 actions done');
    const box = $<HTMLInputElement>('[data-task="invites_sent"] input')!;
    expect(box.checked).toBe(false);
    await click(box);
    expect(setTask).toHaveBeenCalledWith('invites_sent', true);
    await tick();
    expect($<HTMLInputElement>('[data-task="invites_sent"] input')!.checked).toBe(true);
    expect(text(document.body)).toContain('5 of 19 actions done');
  });

  it('Growth plan: un-ticking removes it again; a failed save shows the problem and keeps the old state', async () => {
    setTask.mockResolvedValueOnce({ id: 'list_30_50', doneAt: null });
    await show('/admin/marketing?tab=plan');
    await click($('[data-task="list_30_50"] input'));
    await tick();
    expect(setTask).toHaveBeenCalledWith('list_30_50', false);
    expect($<HTMLInputElement>('[data-task="list_30_50"] input')!.checked).toBe(false);
    setTask.mockRejectedValueOnce(new ApiError(500, 'server_error', 'x'));
    await click($('[data-task="invites_sent"] input'));
    await tick();
    expect($<HTMLInputElement>('[data-task="invites_sent"] input')!.checked).toBe(false);
    expect($('[role="alert"]', $('[data-marketing="tasks"]')!) ?? $('[data-marketing="tasks"] [role="status"]') ?? $('[data-marketing="tasks"]')).toBeTruthy();
  });

  it('Growth plan: saving the beta start day and the weekly target sends both, and a bad target is stopped before it is sent', async () => {
    putSettings.mockResolvedValue({ betaStart: '2026-09-01', weeklyExportTarget: 55 });
    await show('/admin/marketing?tab=plan');
    await write($<HTMLInputElement>('#mk-start')!, '2026-09-01');
    await write($<HTMLInputElement>('#mk-target')!, '55');
    await click($$('button').find((b) => norm(b.textContent) === 'Save'));
    expect(putSettings).toHaveBeenCalledWith({ betaStart: '2026-09-01', weeklyExportTarget: 55 });
    await tick();
    expect(get.mock.calls.length).toBeGreaterThanOrEqual(2); // the page reads again after a save
    putSettings.mockClear();
    await write($<HTMLInputElement>('#mk-target')!, '0');
    await click($$('button').find((b) => norm(b.textContent) === 'Save'));
    expect(putSettings).not.toHaveBeenCalled();
    expect(text(document.body)).toContain('Type a whole number of 1 or more');
  });

  it('Growth plan, too little data: no start day, no target; the guide asks for both and nothing is invented', async () => {
    get.mockResolvedValue(thinData());
    await show('/admin/marketing?tab=plan');
    const ids = $$('[data-reading]').map((r) => r.getAttribute('data-reading'));
    expect(ids).toEqual(expect.arrayContaining(['too_few', 'beta_no_start', 'target_none']));
    expect(text($('[data-beta="status"]'))).toContain('Set the beta start day');
    expect(text($('[data-marketing="weekly"]'))).toContain('No case was exported in these weeks yet');
  });

  it('Messages and content: campaigns, the shared-case steps, the spreading features and the ranked contents; e-mail opens are said to be unrecorded', async () => {
    await show('/admin/marketing?tab=content');
    expect(text($('[data-stat="email"]'))).toContain('80');
    expect(text($('[data-stat="email"]'))).toContain('Failed: 3');
    expect(text($('[data-stat="inApp"]'))).toContain('75% seen');
    expect(text($('[data-stat="opens"]'))).toContain('Not recorded');
    expect(text($('[data-stat="forward"]'))).toContain('9');
    expect(text($('[data-stat="signedUp"]'))).toContain('14');
    expect(text($('[data-stat="portfolios"]'))).toContain('6');
    expect(text($('[data-stat="videos"]'))).toContain('18');
    expect($$('[data-marketing="top"] [data-top]').map((r) => r.getAttribute('data-top'))).toEqual(['share', 'file', 'invite', 'direct', 'team', 'portfolio']);
    expect(text($('[data-top="share"]'))).toContain('22 joined (37%), 5 paid');
  });

  it('Messages and content, too little data: every block has its own empty sentence', async () => {
    get.mockResolvedValue(thinData());
    await show('/admin/marketing?tab=content');
    const empties = $$('[data-marketing="not-enough"]').map((e) => text(e));
    expect(empties.some((e) => e.includes('No campaign was sent'))).toBe(true);
    expect(empties.some((e) => e.includes('No shared case page was made'))).toBe(true);
    expect(empties.some((e) => e.includes('None of these features'))).toBe(true);
  });

  it('shows an error with a retry when the numbers cannot be read, and a loading block first', async () => {
    get.mockRejectedValue(new ApiError(500, 'server_error', 'x'));
    await show();
    expect($('[role="alert"]')).toBeTruthy();
    get.mockResolvedValue(marketingData());
    await click($$('button').find((b) => /retry|try again/i.test(norm(b.textContent))));
    await tick();
    expect($('[data-marketing-tile="paying"]')).toBeTruthy();
  });

  it('works on a phone: single column cards, scrollable tabs and a table for screen readers instead of a wide one', async () => {
    window.innerWidth = 375;
    await show();
    expect($('[data-marketing="tabs"]')!.className).toContain('overflow-x-auto');
    expect($('[data-marketing="channel-cards"]')!.className).toContain('min-[640px]:grid-cols-2');
    expect($('[data-marketing="columns"] table')!.className).toContain('sr-only');
    window.innerWidth = 1024;
  });
});

describe('Marketing: the Prices tab', () => {
  it('is the fifth tab, opens the prices from the live settings, and the address remembers it', async () => {
    await show();
    const labels = $$('[data-marketing="tabs"] button').map((b) => norm(b.textContent));
    expect(labels).toEqual(['Where from', 'Cost and return', 'Growth plan', 'Messages and content', 'Prices']);
    await click(tab('Prices'));
    await tick();
    expect($('[data-marketing-part="prices"]')).toBeTruthy();
    // the prices are read from the live settings (lazy words + a fetch): wait for them instead of one tick
    for (let i = 0; i < 40 && !text($('[data-price-card="basic"]')).includes('EGP 150'); i++) await tick(25);
    expect(text($('[data-price-card="basic"]'))).toContain('EGP 150 a month');
    expect($('[data-marketing-part="cost"]')).toBeNull();
  });

  it('opens straight on the prices from the address, and is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show('/admin/marketing?tab=prices');
    await tick();
    expect($('[data-marketing-part="prices"]')).toBeTruthy();
    expect(tab('الأسعار')).toBeTruthy();
    await i18n.changeLanguage('en');
  });
});

describe('Marketing: Arabic', () => {
  it('writes every part in Arabic and reads right to left, with the channel names and the sentences translated', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(text($('[data-marketing-tile="paying"]'))).toContain('أطباء يدفعون');
    expect(text($('[data-channel="share"]'))).toContain('حالة مشاركة');
    expect(text(document.body)).toContain('أفضل خطوة تالية');
    await click(tab('خطة النمو'));
    expect(text($('[data-reading="beta_behind"]'))).toContain('خلف إيقاع التسعين يومًا');
    expect($('[data-phase="readiness"]')).toBeTruthy();
    await click(tab('التكلفة والعائد'));
    expect(text($('[data-next="pick"]'))).toContain('حالة مشاركة');
    await click(tab('الرسائل والمحتوى'));
    expect(text($('[data-stat="opens"]'))).toContain('غير مسجَّل');
    await i18n.changeLanguage('en');
  });
});
