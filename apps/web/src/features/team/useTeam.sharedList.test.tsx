import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nudgeTeam } from './cache';
import { SampleTeamStore, type SharedCase, type SharedCaseSummary, type TeamStore } from './store';
import { setTeamStore, useSharedCase, useSharedList } from './useTeam';

/**
 * The list of shared cases on a slow device. A look at the server can take long there (every case that changed is read and opened), and while it runs the
 * app nudges the list several times (the pulse, the team engine, a key that arrived). The list used to throw the running look's answer away at every nudge
 * and start another on top of it, so the answer never came and the page stayed on its grey cards.
 */
const summary = (id: string, title = id): SharedCaseSummary => ({
  id,
  title,
  sample: false,
  lead: { userId: 'u1', name: 'Dr Lead' },
  specialtyId: 'cosmetic',
  role: 'lead',
  stepsDone: 0,
  stepsTotal: 3,
  commentCount: 0,
  openProposals: 0,
  lastActivity: null,
  locked: false,
  endsAt: null,
  unread: 0,
});

/** A store whose looks finish only when the test says so. */
function slowStore(known?: SharedCaseSummary[]) {
  const waiting: Array<(data: SharedCaseSummary[]) => void> = [];
  let calls = 0;
  const store = {
    listShared: () => {
      calls++;
      return new Promise<SharedCaseSummary[]>((resolve) => waiting.push(resolve));
    },
    ...(known ? { knownShared: async () => known } : {}),
  } as unknown as TeamStore;
  return { store, calls: () => calls, finish: (data: SharedCaseSummary[]) => waiting.shift()?.(data), running: () => waiting.length };
}

let root: Root | null = null;
let host: HTMLElement | null = null;
/** Mounts a component that only runs the hook; `result.current` is what it returned last. */
function renderHook<T>(use: () => T): { result: { current: T } } {
  const result = {} as { current: T };
  function Probe() {
    result.current = use();
    return null;
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Probe />));
  return { result };
}
/** Wait (letting the page work) until the check passes. */
async function waitFor(check: () => void): Promise<void> {
  let last: unknown;
  for (let i = 0; i < 100; i++) {
    try {
      check();
      return;
    } catch (e) {
      last = e;
    }
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
  }
  throw last;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  setTeamStore(null);
});

describe('useSharedList: a slow look and nudges in a row', () => {
  it('shows the answer of a look that finished, however many nudges came while it ran', async () => {
    const s = slowStore();
    setTeamStore(s.store);
    const { result } = renderHook(() => useSharedList());
    await waitFor(() => expect(s.calls()).toBe(1));
    expect(result.current.state.kind).toBe('loading');
    // The pulse, the engine and a key arrive while the first look is still reading the cases.
    for (let i = 0; i < 4; i++) await act(async () => nudgeTeam());
    expect(s.calls()).toBe(1); // no second look on top of the first
    await act(async () => s.finish([summary('a')]));
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'ready', data: [summary('a')] }));
  });

  it('after it, the nudges that came meanwhile cost exactly ONE more look, and what is on screen stays until that one answers', async () => {
    const s = slowStore();
    setTeamStore(s.store);
    const { result } = renderHook(() => useSharedList());
    await waitFor(() => expect(s.calls()).toBe(1));
    for (let i = 0; i < 4; i++) await act(async () => nudgeTeam());
    await act(async () => s.finish([summary('a')]));
    await waitFor(() => expect(s.calls()).toBe(2));
    expect(result.current.state).toEqual({ kind: 'ready', data: [summary('a')] });
    await act(async () => s.finish([summary('a'), summary('b')]));
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'ready', data: [summary('a'), summary('b')] }));
    // nothing is left running, and nothing starts by itself
    await new Promise((r) => setTimeout(r, 30));
    expect(s.calls()).toBe(2);
    expect(s.running()).toBe(0);
  });

  it('shows at once what this device already knows, and replaces it when the look answers', async () => {
    const s = slowStore([summary('a', 'As it was last time')]);
    setTeamStore(s.store);
    const { result } = renderHook(() => useSharedList());
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'ready', data: [summary('a', 'As it was last time')] }));
    expect(s.running()).toBe(1); // the look is still on its way
    await act(async () => s.finish([summary('a', 'Fresh')]));
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'ready', data: [summary('a', 'Fresh')] }));
  });

  it('a device that knows nothing yet waits for the look (the grey cards), then shows it', async () => {
    const s = slowStore([]);
    setTeamStore(s.store);
    const { result } = renderHook(() => useSharedList());
    await waitFor(() => expect(s.calls()).toBe(1));
    expect(result.current.state.kind).toBe('loading');
    await act(async () => s.finish([]));
    await waitFor(() => expect(result.current.state).toEqual({ kind: 'ready', data: [] }));
  });

  it('with the list switched off the store is never asked', async () => {
    const s = slowStore([summary('a')]);
    setTeamStore(s.store);
    renderHook(() => useSharedList(false));
    await new Promise((r) => setTimeout(r, 30));
    expect(s.calls()).toBe(0);
  });
});

describe('useSharedCase: opening a case on a slow device', () => {
  /** A real sample case behind a store whose `open` finishes only when the test says so. */
  async function slowCase() {
    const base = new SampleTeamStore({ userId: 'local', name: 'Dr. You' });
    const id = (await base.listShared())[0]!.id;
    const real = await base.open(id);
    const waiting: Array<(c: SharedCase) => void> = [];
    let calls = 0;
    const store = new Proxy(base, {
      get: (target, prop, receiver) =>
        prop === 'open'
          ? () => {
              calls++;
              return new Promise<SharedCase>((resolve) => waiting.push(resolve));
            }
          : (Reflect.get(target, prop, receiver) as unknown),
    }) as unknown as TeamStore;
    return { store, id, real, calls: () => calls, finish: (c: SharedCase) => waiting.shift()?.(c), running: () => waiting.length };
  }

  it('shows the case when its load finishes, however many nudges came while it ran (opening a case causes nudges itself)', async () => {
    const s = await slowCase();
    setTeamStore(s.store);
    const { result } = renderHook(() => useSharedCase(s.id));
    await waitFor(() => expect(s.calls()).toBe(1));
    expect(result.current.state.kind).toBe('loading');
    for (let i = 0; i < 4; i++) await act(async () => nudgeTeam());
    expect(s.calls()).toBe(1); // no second load on top of the first
    await act(async () => s.finish(s.real));
    await waitFor(() => expect(result.current.state.kind).toBe('ready'));
    expect(result.current.view).not.toBeNull();
  });

  it('then looks exactly once more for what the nudges announced, keeping the case on screen meanwhile', async () => {
    const s = await slowCase();
    setTeamStore(s.store);
    const { result } = renderHook(() => useSharedCase(s.id));
    await waitFor(() => expect(s.calls()).toBe(1));
    for (let i = 0; i < 4; i++) await act(async () => nudgeTeam());
    await act(async () => s.finish(s.real));
    await waitFor(() => expect(s.calls()).toBe(2));
    expect(result.current.state.kind).toBe('ready'); // never back to the empty loading frame
    await act(async () => s.finish(s.real));
    await new Promise((r) => setTimeout(r, 30));
    expect(s.calls()).toBe(2);
    expect(s.running()).toBe(0);
    expect(result.current.state.kind).toBe('ready');
  });
});
