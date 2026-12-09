import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { closeUserDb, deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { RewardsBox } from './RewardsBox';
import { REWARDS_OPEN_KEY } from './useRewards';
import type { HeroModel } from './heroModel';
import type { NextReward } from './nextReward';
import type { UnseenGifts } from './rewardSignals';

/** The phone's rewards row, closed (a bar under one line) and open (the ring in the card), with a hand-made model so every kind of reward can be shown. */

const NO_GIFTS: UnseenGifts = { total: 0, items: [], lines: [], more: 0, ids: [], latestAt: 0 };
const level = (cases: number, goal = 25): NextReward => ({ kind: 'level', name: 'Silver', cases, goal, remaining: goal - cases, prize: 2 });

function model(nextReward: NextReward | null, extra: Partial<HeroModel> = {}): HeroModel {
  return {
    total: 12,
    totalTone: 'normal',
    sources: [],
    detail: [],
    next: 'plan',
    notices: [],
    level: null,
    giftsEarned: null,
    streak: null,
    weekly: null,
    badges: null,
    nextReward,
    ...extra,
  };
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `rewards-box-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

async function show(m: HeroModel, opts: { open?: boolean } = {}) {
  await kvSet(REWARDS_OPEN_KEY, !!opts.open);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<RewardsBox compact model={m} gifts={NO_GIFTS} glow={false} shineMedal={null} onGotIt={() => undefined} />));
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}
const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe('the phone rewards row: closed = a bar, open = the ring', () => {
  it('closed: line 1 is the trophy, the one-line text, the flame with the streak and the chevron; line 2 is a slim bar with its count at the end', async () => {
    await show(model(level(12), { streak: { weeks: 3, doneThisWeek: true, gift: null } }));
    const toggle = $('rewards-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const lines = [...toggle.children];
    expect(lines).toHaveLength(2);
    // Line 1.
    const line1 = lines[0]!;
    expect(line1.firstElementChild!.getAttribute('class')).toContain('lucide-trophy');
    expect(line1.querySelector('[data-testid="reward-ring-mini"]')).toBeNull();
    expect($('reward-row')!.textContent).toBe('13 to Silver · +2 free');
    expect($('streak-mini')!.textContent).toBe('3');
    expect(line1.querySelector('svg.lucide-chevron-down')).not.toBeNull();
    // Line 2: the bar and "12/25" at its end.
    const bar = $('reward-bar')!;
    expect(lines[1]).toBe(bar);
    expect(bar.getAttribute('data-pct')).toBe('48');
    expect(bar.getAttribute('aria-hidden')).toBe('true'); // the button's own name says it
    expect(bar.lastElementChild!.textContent).toBe('12/25');
    expect(bar.lastElementChild!.getAttribute('dir')).toBe('ltr');
    const track = bar.firstElementChild as HTMLElement;
    expect(track.className).toContain('h-1.5'); // 6px
    expect(($('reward-bar-fill') as HTMLElement).style.width).toBe('48%');
    // The ring of the open card is not drawn while closed.
    expect($('rewards-body')).toBeNull();
    expect(toggle.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('the whole closed row is ONE touch target of 44px or more, with the same accordion behaviour', async () => {
    await show(model(level(12)));
    const toggle = $('rewards-toggle')!;
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.className).toContain('w-full');
    expect(toggle.className).toContain('min-h-11');
    expect(host!.querySelectorAll('button')).toHaveLength(1); // the bar is not a second control
    await act(async () => toggle.click());
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect($('rewards-toggle')!.getAttribute('aria-expanded')).toBe('true');
    expect($('rewards-body')).not.toBeNull();
  });

  it('open: no bar (the big ring in the card says it), and the row keeps its 44px touch area', async () => {
    await show(model(level(12)), { open: true });
    expect($('rewards-toggle')!.getAttribute('aria-expanded')).toBe('true');
    expect($('reward-bar')).toBeNull();
    expect($('rewards-toggle')!.children).toHaveLength(1); // just line 1
    expect($('rewards-body')!.querySelector('[data-testid="reward-ring"]')).not.toBeNull();
    expect($('rewards-toggle')!.className).toContain('min-h-8');
    expect($('rewards-toggle')!.className).toContain('after:-inset-y-1.5');
  });

  it('closing and opening again swaps the bar and the ring', async () => {
    await show(model(level(12)), { open: true });
    await act(async () => $('rewards-toggle')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect($('reward-bar')).not.toBeNull();
    expect($('rewards-body')).toBeNull();
    await act(async () => $('rewards-toggle')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect($('reward-bar')).toBeNull();
    expect($('rewards-body')).not.toBeNull();
  });

  it('nothing to count (an invite, a thank-you without a medal, no reward): no bar, a gift icon, and the row is the slim one-line row', async () => {
    for (const next of [{ kind: 'invite', prize: 2 } as NextReward, { kind: 'top', medal: null } as NextReward, null]) {
      await show(model(next));
      expect($('reward-bar'), String(next?.kind)).toBeNull();
      expect($('rewards-toggle')!.children).toHaveLength(1);
      expect($('rewards-toggle')!.className).toContain('min-h-8');
      expect($('reward-icon')!.getAttribute('class'), String(next?.kind)).toContain('lucide-gift');
      await act(async () => root?.unmount());
      host?.remove();
      root = host = null;
    }
  });

  it('almost there keeps its tone on the bar (the text says it too)', async () => {
    await show(model(level(23)));
    expect($('reward-bar')!.getAttribute('data-tone')).toBe('amber');
    expect($('reward-row')!.textContent).toBe('2 to Silver · +2 free');
  });

  it('a streak reward counts weeks: "2/3"', async () => {
    await show(model({ kind: 'streak', everyWeeks: 3, prize: 1 }));
    expect($('reward-bar')!.lastElementChild!.textContent).toBe('2/3');
  });

  it('in Arabic the bar fills from the inline start (the right) and the count keeps its digits in order at the end', async () => {
    await i18n.changeLanguage('ar');
    await show(model(level(12)));
    const fill = $('reward-bar-fill')!;
    expect(fill.className).toContain('start-0'); // logical: the right edge in a right-to-left page
    expect(fill.className).not.toMatch(/\b(left|right)-0\b/);
    const count = $('reward-bar-count')!;
    expect(count.textContent).toBe('12/25');
    expect(count.getAttribute('dir')).toBe('ltr');
    expect($('reward-bar')!.className).not.toMatch(/\b(ml|mr|pl|pr)-/);
  });
});
