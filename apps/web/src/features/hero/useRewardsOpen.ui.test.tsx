import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { ALMOST_SEEN_KEY, REWARDS_OPEN_KEY, useRewardsOpen } from './useRewards';

// The real storage, except that a test can make the save slow or failing.
vi.mock('@/storage/db', async (orig) => {
  const actual = await orig<typeof import('@/storage/db')>();
  return { ...actual, kvSet: vi.fn(actual.kvSet) };
});
const realKvSet = (await vi.importActual<typeof import('@/storage/db')>('@/storage/db')).kvSet;
const kvSetMock = vi.mocked(kvSet);

interface Reasons {
  gifts: number;
  medal: number | null;
  almost: string | null;
}
const NONE: Reasons = { gifts: 0, medal: null, almost: null };

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
/** Every state the body was drawn in, one entry per commit (so "never rendered open while loading" can be asserted). */
let bodySeen: boolean[] = [];

function Probe({ r }: { r: Reasons }) {
  const { open, toggle } = useRewardsOpen(r.gifts, r.medal, r.almost);
  useLayoutEffect(() => {
    bodySeen.push(open); // committed states only (a render that React throws away and redoes does not count)
  });
  return (
    <section>
      <button type="button" data-testid="toggle" aria-expanded={open} onClick={toggle} />
      {open && <div data-testid="body" />}
    </section>
  );
}

const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const expanded = () => $('toggle')!.getAttribute('aria-expanded');
const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
/** A tap exactly as a finger does it: no waiting for anything afterwards. */
const tap = () => act(() => $('toggle')!.click());
async function show(r: Reasons) {
  if (!root) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(<Probe r={r} />));
}
async function showAndSettle(r: Reasons) {
  await show(r);
  await wait(60);
}
async function remount(r: Reasons) {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  bodySeen = [];
  await showAndSettle(r);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `rewards-open-${++n}`;
  await openUserDb(userId);
  bodySeen = [];
  kvSetMock.mockReset();
  kvSetMock.mockImplementation(realKvSet);
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

describe('useRewardsOpen: the tap answers on the same frame', () => {
  it('open by default; a tap flips aria-expanded synchronously (no waiting), and again on the next tap', async () => {
    await showAndSettle(NONE);
    expect(expanded()).toBe('true');
    expect($('body')).not.toBeNull();
    tap();
    expect(expanded()).toBe('false');
    expect($('body')).toBeNull();
    tap();
    expect(expanded()).toBe('true');
    expect($('body')).not.toBeNull();
  });

  it('a double tap (open and close again) lands back where it started, and the saved value is the last one', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await showAndSettle(NONE);
    expect(expanded()).toBe('false');
    tap();
    tap();
    expect(expanded()).toBe('false');
    await wait(80);
    expect(expanded()).toBe('false');
    expect(await kvGet(REWARDS_OPEN_KEY, true)).toBe(false);
    tap();
    tap();
    tap();
    expect(expanded()).toBe('true');
    await wait(80);
    expect(expanded()).toBe('true');
    expect(await kvGet(REWARDS_OPEN_KEY, false)).toBe(true);
  });

  it('a slow save (500 ms): the screen is already toggled, a second tap during the wait toggles again correctly, and the screen never jumps back', async () => {
    kvSetMock.mockImplementation(async (key, value) => {
      await new Promise((r) => setTimeout(r, 500));
      return realKvSet(key, value);
    });
    await showAndSettle(NONE);
    tap();
    expect(expanded()).toBe('false');
    await wait(100);
    expect(expanded()).toBe('false');
    tap(); // still waiting for the first save
    expect(expanded()).toBe('true');
    await wait(100);
    expect(expanded()).toBe('true');
    await wait(900);
    expect(expanded()).toBe('true');
    expect(await kvGet(REWARDS_OPEN_KEY, false)).toBe(true);
  });

  it('a save that fails: the screen still toggles and nothing is thrown unhandled', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      kvSetMock.mockImplementation(() => Promise.reject(new Error('disk full')));
      await showAndSettle(NONE);
      tap();
      expect(expanded()).toBe('false');
      await wait(60);
      expect(expanded()).toBe('false');
      tap();
      expect(expanded()).toBe('true');
      await wait(60);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('remembered across a remount (and a saved choice is where the next visit starts)', async () => {
    await showAndSettle(NONE);
    tap();
    await wait(80);
    await remount(NONE);
    expect(expanded()).toBe('false');
    tap();
    await wait(80);
    await remount(NONE);
    expect(expanded()).toBe('true');
  });
});

describe('useRewardsOpen: no flash while the saved choice is being read', () => {
  it('a saved "closed" is never drawn open, not even for one commit', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await remount(NONE);
    expect(expanded()).toBe('false');
    expect(bodySeen.length).toBeGreaterThan(1);
    expect(bodySeen.every((o) => o === false)).toBe(true);
  });

  it('a tap while it is still loading works and wins over the saved value', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await show(NONE); // first commit only: the saved value has not come back yet
    expect(expanded()).toBe('false');
    expect($('toggle')).not.toBeNull(); // the row is there, so nothing jumps
    tap();
    expect(expanded()).toBe('true');
    await wait(100);
    expect(expanded()).toBe('true'); // the saved "closed" arriving does not undo the tap
    expect(await kvGet(REWARDS_OPEN_KEY, false)).toBe(true);
  });
});

describe('useRewardsOpen: opening by itself only when a reason ARRIVES', () => {
  it('a gift opens a saved "closed" box; when it is gone the box goes back to the saved choice', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await showAndSettle(NONE);
    expect(expanded()).toBe('false');
    await showAndSettle({ ...NONE, gifts: 1 });
    expect(expanded()).toBe('true');
    await showAndSettle(NONE);
    expect(expanded()).toBe('false');
  });

  it('a gift already there on the first draw opens it with no closed frame in between', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await show({ ...NONE, gifts: 1 });
    expect(bodySeen[0]).toBe(true);
    await wait(80);
    expect(expanded()).toBe('true');
  });

  it('gift + new medal, tap to close, the medal expires: it STAYS closed', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await showAndSettle({ gifts: 1, medal: 25, almost: null });
    expect(expanded()).toBe('true');
    tap();
    expect(expanded()).toBe('false');
    await showAndSettle({ gifts: 1, medal: null, almost: null }); // the 4 s medal timer fired
    expect(expanded()).toBe('false');
    await wait(100);
    expect(expanded()).toBe('false');
  });

  it('gift + almost-there, tap to close, the pointer expires: it STAYS closed', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await showAndSettle({ gifts: 1, medal: null, almost: 'Silver' });
    expect(expanded()).toBe('true');
    tap();
    expect(expanded()).toBe('false');
    await showAndSettle({ gifts: 1, medal: null, almost: null });
    expect(expanded()).toBe('false');
  });

  it('a NEW gift arriving after a close opens it again (and a still-waiting gift does not)', async () => {
    await showAndSettle({ ...NONE, gifts: 1 });
    tap();
    expect(expanded()).toBe('false');
    await showAndSettle({ ...NONE, gifts: 1 });
    expect(expanded()).toBe('false');
    await showAndSettle({ ...NONE, gifts: 2 });
    expect(expanded()).toBe('true');
  });

  it('a NEW medal, or a different almost-there level, after a close opens it again', async () => {
    await showAndSettle(NONE);
    tap();
    expect(expanded()).toBe('false');
    await showAndSettle({ ...NONE, medal: 10 });
    expect(expanded()).toBe('true');
    tap();
    await showAndSettle({ ...NONE, medal: 25 });
    expect(expanded()).toBe('true');
    tap();
    await showAndSettle(NONE);
    expect(expanded()).toBe('false');
    await showAndSettle({ ...NONE, almost: 'Silver' });
    expect(expanded()).toBe('true');
  });

  it('after a medal / almost-there open ends, the box returns to the saved choice (the open is not kept for ever)', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await showAndSettle({ gifts: 0, medal: 25, almost: null });
    expect(expanded()).toBe('true');
    await showAndSettle(NONE);
    expect(expanded()).toBe('false');
    await showAndSettle({ gifts: 0, medal: null, almost: 'Silver' });
    expect(expanded()).toBe('true');
    await showAndSettle(NONE);
    expect(expanded()).toBe('false');
  });

  it('a tap during an automatic open is the dentist\'s own choice and is remembered', async () => {
    await kvSet(REWARDS_OPEN_KEY, false);
    await showAndSettle({ ...NONE, gifts: 1 });
    tap();
    expect(expanded()).toBe('false');
    await wait(80);
    expect(await kvGet(REWARDS_OPEN_KEY, true)).toBe(false);
    await showAndSettle(NONE);
    expect(expanded()).toBe('false');
  });

  it('the almost-there level is marked as pointed out after it has been on screen a while', async () => {
    await showAndSettle({ ...NONE, almost: 'Silver' });
    expect(await kvGet(ALMOST_SEEN_KEY, null)).toBeNull();
    await wait(4_200);
    expect(await kvGet(ALMOST_SEEN_KEY, null)).toBe('Silver');
  }, 15_000);
});
