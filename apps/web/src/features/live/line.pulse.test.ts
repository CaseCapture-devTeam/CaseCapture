import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PULSE_DEFAULT_MS, LIVE_SAFETY_EVERY_MS, type PulseResponse } from '@casecapture/shared';
import { FakeSocket } from './fakeSocket';

/** The live line together with the REAL pulse and the REAL per-part refresh: what a message does, and how the pulse's pace switches. */
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  call: vi.fn(),
  noteServerBuild: vi.fn(),
  pullPrefs: vi.fn(),
  pullLibrary: vi.fn(),
  refresh: vi.fn(),
  loadNotifications: vi.fn(),
  onTeamPulse: vi.fn(),
  look: vi.fn(),
}));
vi.mock('@/features/pulse/api', () => ({ pulseApi: { get: mocks.get } }));
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: mocks.call }));
vi.mock('@/app/appUpdate', () => ({ noteServerBuild: mocks.noteServerBuild }));
vi.mock('@/features/prefs/sync', () => ({ pullNow: mocks.pullPrefs }));
vi.mock('@/features/library/sync', () => ({ pullLibraryNow: mocks.pullLibrary }));
vi.mock('@/features/auth/session', () => ({ useSession: { getState: () => ({ refresh: mocks.refresh }) } }));
vi.mock('@/features/team/lifecycle', () => ({ onTeamPulse: mocks.onTeamPulse }));
vi.mock('@/features/team/device', () => ({ currentDeviceId: () => null }));
vi.mock('@/features/billing/store', () => ({ useBilling: { getState: () => ({ loadNotifications: mocks.loadNotifications }) } }));

import { setDriveLook, resetBeat } from '@/features/drive/beat';
import { PULSE_MIN_GAP_MS, startPulse, stopPulse } from '@/features/pulse/start';
import { resetSupport } from '@/features/support/store';
import { startLive, stopLive } from './line';
import { useLive } from './store';

const answer = (over: Partial<PulseResponse> = {}): PulseResponse => ({
  build: 'build-1',
  prefs: 'p1',
  profile: 'f1',
  licence: 'l1',
  bell: 'b1',
  support: { unread: 0, enabled: true, whatsapp: null },
  casesElsewhere: 0,
  ...over,
});
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const calls = () => mocks.get.mock.calls.length;
const sock = () => FakeSocket.last();
/** Time passes while the server keeps answering the pings (so the line stays up). */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 20_000) {
    await advance(Math.min(20_000, left));
    sock().serve('pong');
  }
}
const changed = (part: string) => ({ type: 'changed', part, at: Date.now() });
let n = 0;

async function startBoth() {
  startPulse('u1');
  await advance(0);
  startLive('u1');
  await advance(0);
  sock().open();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  vi.spyOn(Math, 'random').mockReturnValue(0);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  FakeSocket.all = [];
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
  resetSupport();
  resetBeat();
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.get.mockResolvedValue(answer());
  mocks.call.mockImplementation(async () => ({ ticket: `ticket-number-${++n}-abcdefghijkl`, expiresAt: 1 }));
  setDriveLook(mocks.look);
  mocks.look.mockReturnValue(true);
});
afterEach(() => {
  stopLive();
  stopPulse();
  resetBeat();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
});

describe('hello tells which build the server runs', () => {
  it('passes the build to the updater at once (a device that is behind starts downloading the moment the line comes back after a deploy)', async () => {
    await startBoth();
    sock().serve({ type: 'hello', at: 1, everyMs: LIVE_SAFETY_EVERY_MS, build: 'build-2' });
    await advance(0);
    expect(mocks.noteServerBuild).toHaveBeenCalledWith('build-2');
  });

  it('an older server with no build in hello: the updater is told nothing is known (it ignores that), and the line still works', async () => {
    await startBoth();
    sock().serve({ type: 'hello', at: 1, everyMs: LIVE_SAFETY_EVERY_MS });
    await advance(0);
    expect(mocks.noteServerBuild).toHaveBeenCalledWith(undefined);
    expect(useLive.getState().state).toBe('open');
  });
});

describe('the pulse as the safety check', () => {
  it('while the line is open the pulse asks once at hello and then only every 5 minutes; when the line drops it is 20 seconds again', async () => {
    await startBoth();
    expect(calls()).toBe(1); // the pulse's own first look
    await advance(PULSE_MIN_GAP_MS + 100); // so the hello ask is not held back by the 5-second gap
    sock().serve({ type: 'hello', at: 1, everyMs: LIVE_SAFETY_EVERY_MS });
    await advance(0);
    expect(calls()).toBe(2); // the look at once on hello
    await pass(PULSE_DEFAULT_MS * 5);
    expect(calls()).toBe(2); // quiet: no 20-second asking
    await pass(LIVE_SAFETY_EVERY_MS);
    expect(calls()).toBe(3); // the safety check
    sock().drop(1006);
    await advance(PULSE_DEFAULT_MS + 100);
    expect(calls()).toBeGreaterThanOrEqual(4); // back to the 20 seconds
    const before = calls();
    await advance(PULSE_DEFAULT_MS + 100);
    expect(calls()).toBe(before + 1);
  });

  it('follows the server\'s own pace from hello', async () => {
    await startBoth();
    sock().serve({ type: 'hello', at: 1, everyMs: 60_000 });
    await advance(0);
    const before = calls();
    await advance(59_000);
    expect(calls()).toBe(before);
    await advance(2_000);
    expect(calls()).toBe(before + 1);
  });

  it('the pulse still asks at once when the tab comes back or the internet returns', async () => {
    await startBoth();
    sock().serve({ type: 'hello', at: 1, everyMs: LIVE_SAFETY_EVERY_MS });
    await advance(PULSE_MIN_GAP_MS + 100);
    const before = calls();
    window.dispatchEvent(new Event('online'));
    await advance(0);
    expect(calls()).toBe(before + 1);
  });

  it('with the line stopped (sign-out) the pulse is back to 20 seconds', async () => {
    await startBoth();
    sock().serve({ type: 'hello', at: 1, everyMs: LIVE_SAFETY_EVERY_MS });
    await advance(0);
    stopLive();
    const before = calls();
    await advance(PULSE_DEFAULT_MS * 2 + 100);
    expect(calls()).toBeGreaterThanOrEqual(before + 2);
  });
});

describe('a message runs the pulse\'s own refresh', () => {
  beforeEach(async () => {
    await startBoth();
    sock().serve({ type: 'hello', at: 1, everyMs: LIVE_SAFETY_EVERY_MS });
    await advance(PULSE_MIN_GAP_MS + 100);
  });

  it('prefs: preferences and the library; profile or licence: the account; bell: notifications; team: shared cases', async () => {
    sock().serve(changed('prefs'));
    await advance(0);
    expect(mocks.pullPrefs).toHaveBeenCalledTimes(1);
    expect(mocks.pullLibrary).toHaveBeenCalledTimes(1);
    sock().serve(changed('licence'));
    await advance(0);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    sock().serve(changed('profile'));
    await advance(0);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    sock().serve(changed('bell'));
    await advance(0);
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
    sock().serve(changed('team'));
    await advance(0);
    expect(mocks.onTeamPulse).toHaveBeenCalledTimes(1);
  });

  it('build, support and casesElsewhere: the pulse is asked now, past its 5-second gap, and applies its own answer', async () => {
    const before = calls();
    mocks.get.mockResolvedValue(answer({ build: 'build-2', support: { unread: 3, enabled: true, whatsapp: null }, casesElsewhere: 7 }));
    sock().serve(changed('build'));
    await advance(0);
    expect(calls()).toBe(before + 1);
    expect(mocks.noteServerBuild).toHaveBeenLastCalledWith('build-2');
    // a second change right after: allowed at once (a live ask is not held back), never two at the same time
    sock().serve(changed('support'));
    await advance(0);
    expect(calls()).toBe(before + 2);
  });

  it('an ask made while a look is on its way earns one more look afterwards (its answer may be older than the change)', async () => {
    let release!: (a: PulseResponse) => void;
    mocks.get.mockImplementationOnce(() => new Promise<PulseResponse>((r) => (release = r)));
    const before = calls();
    sock().serve(changed('support'));
    await advance(0);
    sock().serve(changed('casesElsewhere'));
    sock().serve(changed('build'));
    await advance(0);
    expect(calls()).toBe(before + 1);
    release(answer());
    await advance(0);
    expect(calls()).toBe(before + 2);
  });

  it('drive: a quiet look at Drive, not repeated by the pulse that shows the same beat a moment later; a message from this device\'s own beat does nothing', async () => {
    sock().serve(changed('drive'));
    expect(mocks.look).toHaveBeenCalledTimes(1);
    // the pulse's next answer carries the new beat time: its look is the one the line already made
    mocks.get.mockResolvedValue(answer({ drive: '1700000000000' }));
    await pass(LIVE_SAFETY_EVERY_MS + 100);
    expect(mocks.look).toHaveBeenCalledTimes(1);
    // a later beat that only the pulse sees (the line was down) still earns its look
    sock().drop(1006);
    mocks.get.mockResolvedValue(answer({ drive: '1700000009999' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.look).toHaveBeenCalledTimes(2);
  });

  it('after a message the state shows the time of the last one', async () => {
    const t = Date.now();
    await advance(1_000);
    sock().serve(changed('bell'));
    expect(useLive.getState().lastMessageAt).toBe(t + 1_000);
  });
});
