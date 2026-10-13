import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_PING_EVERY_MS, LIVE_RECONNECT_MAX_MS, LIVE_SAFETY_EVERY_MS } from '@casecapture/shared';
import { ApiError, setAccessToken } from '@/features/auth/api';
import { FakeSocket } from './fakeSocket';

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  refreshPart: vi.fn(),
  askPulseNow: vi.fn(),
  setPulseEvery: vi.fn(),
  onLiveDrive: vi.fn(),
  forgetLiveDriveLook: vi.fn(),
  deviceId: vi.fn(),
  applyCase: vi.fn(),
}));
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: mocks.call }));
vi.mock('@/features/pulse/parts', async (orig) => ({ ...(await orig<typeof import('@/features/pulse/parts')>()), refreshPart: mocks.refreshPart }));
vi.mock('@/features/pulse/start', () => ({ askPulseNow: mocks.askPulseNow, setPulseLiveEveryMs: mocks.setPulseEvery }));
vi.mock('@/features/drive/beat', () => ({ onLiveDrive: mocks.onLiveDrive, forgetLiveDriveLook: mocks.forgetLiveDriveLook }));
vi.mock('@/features/team/device', () => ({ currentDeviceId: mocks.deviceId }));
vi.mock('./caseSignal', () => ({ applyCaseSignal: mocks.applyCase }));

import { LIVE_HELLO_TIMEOUT_MS, backoffMs, liveUrl, startLive, stopLive } from './line';
import { useLive } from './store';

const setVisible = (visible: boolean) => Object.defineProperty(document, 'visibilityState', { value: visible ? 'visible' : 'hidden', configurable: true });
const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const live = () => useLive.getState();
const sockets = () => FakeSocket.all;
const sock = () => FakeSocket.last();
const hello = (everyMs = LIVE_SAFETY_EVERY_MS) => ({ type: 'hello', at: Date.now(), everyMs });
const changed = (part: string) => ({ type: 'changed', part, at: Date.now() });

let n = 0;
/** Start the line and let the ticket request answer. */
async function start() {
  startLive('u1');
  await advance(0);
}
/** Start, open the socket and have the server say hello. */
async function startOpen() {
  await start();
  sock().open();
  sock().serve(hello());
  await advance(0);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  vi.spyOn(Math, 'random').mockReturnValue(0);
  FakeSocket.all = [];
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
  setVisible(true);
  setOnline(true);
  setAccessToken(null);
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.call.mockImplementation(async () => ({ ticket: `ticket-number-${++n}-abcdefghijkl`, expiresAt: Date.now() + 60_000 }));
  mocks.refreshPart.mockResolvedValue(undefined);
  mocks.applyCase.mockResolvedValue('applied');
  mocks.deviceId.mockReturnValue('dev1234abcd');
});
afterEach(() => {
  stopLive();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
});

describe('opening the line', () => {
  it('asks for a ticket with the normal login, opens a socket on the same address, and is open only after hello', async () => {
    expect(live().state).toBe('off');
    startLive('u1');
    expect(live().state).toBe('connecting');
    expect(live().tries).toBe(1);
    await advance(0);
    expect(mocks.call).toHaveBeenCalledTimes(1);
    expect(mocks.call).toHaveBeenCalledWith('POST', '/me/live-ticket');
    expect(sockets()).toHaveLength(1);
    expect(sock().url).toBe(`ws://${window.location.host}/v1/me/live?ticket=ticket-number-${n}-abcdefghijkl`);
    sock().open();
    expect(live().state).toBe('connecting');
    sock().serve(hello(300_000));
    expect(live().state).toBe('open');
    expect(live().tries).toBe(0);
    expect(live().since).toBe(Date.now());
    expect(live().lastMessageAt).toBe(Date.now());
  });

  it('uses wss: on an https page and carries only the ticket in the address', () => {
    expect(liveUrl('abc', { protocol: 'https:', host: 'casecapture.pro' })).toBe('wss://casecapture.pro/v1/me/live?ticket=abc');
    expect(liveUrl('abc', { protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/v1/me/live?ticket=abc');
  });

  it('on hello the pulse takes the server\'s pace and looks once at once; when the line goes down the pulse is back to normal', async () => {
    await start();
    sock().open();
    sock().serve(hello(180_000));
    expect(mocks.setPulseEvery).toHaveBeenLastCalledWith(180_000);
    expect(mocks.askPulseNow).toHaveBeenCalledTimes(1);
    sock().drop(1006);
    expect(mocks.setPulseEvery).toHaveBeenLastCalledWith(null);
    expect(live().state).toBe('retry');
    expect(live().lastClose).toEqual({ code: 1006, at: Date.now() });
  });

  it('tells the server which device this is (the id only) right after the socket opens, and nothing when the device has no id yet', async () => {
    await start();
    sock().open();
    expect(sock().sent).toEqual([JSON.stringify({ type: 'identify', deviceId: 'dev1234abcd' })]);
    stopLive();
    mocks.deviceId.mockReturnValue(null);
    await start();
    sock().open();
    expect(sock().sent).toEqual([]);
  });

  it('gives up on a socket that never says hello and tries again', async () => {
    await start();
    sock().open();
    await advance(LIVE_HELLO_TIMEOUT_MS + 10);
    expect(sock().closedWith).toBeDefined();
    expect(live().state).toBe('retry');
    await advance(1_000);
    expect(sockets()).toHaveLength(2);
  });

  it('a ticket that cannot be fetched is a failed try with back-off; a 401 stops for good', async () => {
    mocks.call.mockRejectedValueOnce(new ApiError(0, 'offline', 'Network unavailable'));
    await start();
    expect(sockets()).toHaveLength(0);
    expect(live().state).toBe('retry');
    await advance(1_000);
    expect(sockets()).toHaveLength(1);
    stopLive();
    mocks.call.mockRejectedValue(new ApiError(401, 'unauthorized', 'No'));
    await start();
    expect(live().state).toBe('off');
    await advance(5 * 60_000);
    expect(mocks.call).toHaveBeenCalledTimes(3); // the failed try, the good one, the 401
  });
});

describe('what a change does', () => {
  it('runs the same refresh the pulse runs for that part, once per message', async () => {
    await startOpen();
    for (const part of ['prefs', 'profile', 'licence', 'bell', 'team'] as const) {
      mocks.refreshPart.mockClear();
      sock().serve(changed(part));
      await advance(0);
      expect(mocks.refreshPart).toHaveBeenCalledTimes(1);
      expect(mocks.refreshPart).toHaveBeenCalledWith(part);
    }
  });

  it('drive looks at Drive; build, support and casesElsewhere ask the pulse (their data comes in its answer)', async () => {
    await startOpen();
    mocks.askPulseNow.mockClear();
    sock().serve(changed('drive'));
    expect(mocks.onLiveDrive).toHaveBeenCalledTimes(1);
    expect(mocks.askPulseNow).not.toHaveBeenCalled();
    for (const part of ['build', 'support', 'casesElsewhere']) sock().serve(changed(part));
    expect(mocks.askPulseNow).toHaveBeenCalledTimes(3);
    expect(mocks.refreshPart).not.toHaveBeenCalled();
  });

  it('a drive message that names cases, the library and the sending device hands exactly those to the Drive look; each one is handled as it comes (never folded into another)', async () => {
    await startOpen();
    const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
    const other = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    mocks.onLiveDrive.mockClear();
    sock().serve({ ...changed('drive'), cases: [{ code, at: 5 }], library: true, from: 'abcdef123456' });
    sock().serve({ ...changed('drive'), cases: [{ code: other, at: 6 }], from: 'zyxwvu654321' });
    sock().serve(changed('drive')); // an older app: no names
    expect(mocks.onLiveDrive).toHaveBeenCalledTimes(3);
    expect(mocks.onLiveDrive).toHaveBeenNthCalledWith(1, { cases: [{ code, at: 5 }], library: true, from: 'abcdef123456' });
    expect(mocks.onLiveDrive).toHaveBeenNthCalledWith(2, { cases: [{ code: other, at: 6 }], from: 'zyxwvu654321' });
    expect(mocks.onLiveDrive).toHaveBeenNthCalledWith(3, {});
    // A message whose case list is not a list of anonymous codes is not understood at all (and ignored, like any message from a newer server).
    sock().serve({ ...changed('drive'), cases: [{ code: 'Ahmed Ali', at: 1 }] });
    expect(mocks.onLiveDrive).toHaveBeenCalledTimes(3);
  });

  it('never runs two refreshes of one part at the same time: a message that arrives meanwhile earns exactly one more afterwards', async () => {
    let finish!: () => void;
    mocks.refreshPart.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    await startOpen();
    sock().serve(changed('prefs'));
    sock().serve(changed('prefs'));
    sock().serve(changed('prefs'));
    expect(mocks.refreshPart).toHaveBeenCalledTimes(1);
    finish();
    await advance(0);
    expect(mocks.refreshPart).toHaveBeenCalledTimes(2);
    await advance(1_000);
    expect(mocks.refreshPart).toHaveBeenCalledTimes(2);
  });

  it('profile and licence share one account refresh; other parts are independent', async () => {
    let finish!: () => void;
    mocks.refreshPart.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    await startOpen();
    sock().serve(changed('profile'));
    sock().serve(changed('licence'));
    sock().serve(changed('bell'));
    expect(mocks.refreshPart.mock.calls.map((c) => c[0])).toEqual(['profile', 'bell']);
    finish();
    await advance(0);
    expect(mocks.refreshPart.mock.calls.map((c) => c[0])).toEqual(['profile', 'bell', 'profile']); // the same account refresh, once more
  });

  it('a case message (a removal on another device) goes to the removal code and to no part refresh; a failure there is swallowed', async () => {
    await startOpen();
    const signal = { type: 'case', code: '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e', action: 'trashed', at: 7000, from: 'phone-1' };
    sock().serve(signal);
    expect(mocks.applyCase).toHaveBeenCalledTimes(1);
    expect(mocks.applyCase).toHaveBeenCalledWith(signal);
    mocks.applyCase.mockRejectedValue(new Error('boom'));
    sock().serve({ ...signal, action: 'restored', at: 8000 });
    await advance(0);
    expect(mocks.applyCase).toHaveBeenCalledTimes(2);
    expect(mocks.refreshPart).not.toHaveBeenCalled();
    expect(mocks.askPulseNow).toHaveBeenCalledTimes(1); // only the hello
    expect(live().state).toBe('open');
    // A malformed one (no code, a made-up action) is not passed on.
    sock().serve({ type: 'case', action: 'trashed', at: 1 });
    sock().serve({ type: 'case', code: signal.code, action: 'archived', at: 1 });
    expect(mocks.applyCase).toHaveBeenCalledTimes(2);
  });

  it('ignores pong, broken text, unknown messages, unknown parts and messages of a socket that was left', async () => {
    await startOpen();
    const old = sock();
    sock().serve('pong');
    sock().serve('{not json');
    sock().serve({ type: 'something-new', x: 1 });
    sock().serve({ type: 'changed', part: 'a-part-from-the-future', at: 1 });
    expect(mocks.refreshPart).not.toHaveBeenCalled();
    expect(mocks.askPulseNow).toHaveBeenCalledTimes(1); // only the hello
    old.drop(1006);
    old.serve(changed('prefs'));
    expect(mocks.refreshPart).not.toHaveBeenCalled();
  });
});

describe('keeping the line alive', () => {
  it('sends the text ping every 25 seconds while open, and only then', async () => {
    await startOpen();
    const s = sock();
    s.sent.length = 0;
    for (let i = 0; i < 3; i++) {
      await advance(LIVE_PING_EVERY_MS);
      s.serve('pong');
    }
    expect(s.sent).toEqual(['ping', 'ping', 'ping']);
  });

  it('treats a line that answers nothing for two ping periods as down', async () => {
    await startOpen();
    const s = sock();
    await advance(LIVE_PING_EVERY_MS * 3 + 100);
    expect(s.sent.filter((m) => m === 'ping').length).toBe(2);
    expect(s.closedWith).toBeDefined();
    expect(live().state).toBe('retry');
    expect(mocks.setPulseEvery).toHaveBeenLastCalledWith(null);
  });
});

describe('reconnecting', () => {
  it('waits 1 s, 2 s, 4 s ... up to 60 s between tries, a fresh one-use ticket each time', async () => {
    await start();
    const waits: number[] = [];
    for (let i = 0; i < 9; i++) {
      const before = sockets().length;
      sock().open();
      sock().drop(1006);
      const expected = backoffMs(i + 1);
      waits.push(expected);
      await advance(expected - 10);
      expect(sockets()).toHaveLength(before);
      await advance(20);
      expect(sockets()).toHaveLength(before + 1);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
    expect(Math.max(...waits)).toBe(LIVE_RECONNECT_MAX_MS);
    const urls = sockets().map((s) => new URL(s.url).searchParams.get('ticket'));
    expect(new Set(urls).size).toBe(urls.length);
    expect(mocks.call).toHaveBeenCalledTimes(sockets().length);
  });

  it('a hello puts the back-off back to 1 s', async () => {
    await start();
    for (let i = 0; i < 3; i++) {
      sock().drop(1006);
      await advance(backoffMs(i + 1) + 10);
    }
    sock().open();
    sock().serve(hello());
    expect(live().tries).toBe(0);
    const count = sockets().length;
    sock().drop(1006);
    await advance(990);
    expect(sockets()).toHaveLength(count);
    await advance(20);
    expect(sockets()).toHaveLength(count + 1);
  });

  it('an error event is a failed line too', async () => {
    await startOpen();
    sock().fail();
    expect(live().state).toBe('retry');
    await advance(1_010);
    expect(sockets()).toHaveLength(2);
  });

  it('code 4001 (replaced by a newer line): no reconnect for 60 s whatever happens, then one try', async () => {
    await startOpen();
    sock().drop(4001);
    expect(live().state).toBe('retry');
    expect(live().lastClose?.code).toBe(4001);
    await advance(30_000);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('pageshow'));
    await advance(29_000);
    expect(sockets()).toHaveLength(1);
    await advance(1_500);
    expect(sockets()).toHaveLength(2);
    // Replaced again: another full wait, not a fight.
    sock().open();
    sock().drop(4001);
    await advance(59_000);
    expect(sockets()).toHaveLength(2);
    await advance(1_500);
    expect(sockets()).toHaveLength(3);
  });
});

describe('the page, the tab and the internet', () => {
  it('a hidden tab does not connect; showing it connects at once', async () => {
    setVisible(false);
    startLive('u1');
    await advance(10 * 60_000);
    expect(mocks.call).not.toHaveBeenCalled();
    expect(live().state).toBe('retry');
    setVisible(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    expect(sockets()).toHaveLength(1);
  });

  it('a pending wait is cut short when the tab comes back', async () => {
    await start();
    sock().drop(1006);
    await advance(1_010);
    sock().drop(1006); // next wait: 2 s
    await advance(500);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    expect(sockets()).toHaveLength(3);
  });

  it('offline: nothing connects until the internet is back, then it connects at once; going offline drops an open line', async () => {
    setOnline(false);
    startLive('u1');
    await advance(5 * 60_000);
    expect(mocks.call).not.toHaveBeenCalled();
    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await advance(0);
    expect(sockets()).toHaveLength(1);
    sock().open();
    sock().serve(hello());
    expect(live().state).toBe('open');
    setOnline(false);
    window.dispatchEvent(new Event('offline'));
    expect(live().state).toBe('retry');
    expect(mocks.setPulseEvery).toHaveBeenLastCalledWith(null);
    await advance(5 * 60_000);
    expect(sockets()).toHaveLength(1);
    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await advance(0);
    expect(sockets()).toHaveLength(2);
  });

  it('pagehide closes the line cleanly (1000) without retrying; coming back from the cache connects again', async () => {
    await startOpen();
    const s = sock();
    window.dispatchEvent(new Event('pagehide'));
    expect(s.closedWith).toBe(1000);
    expect(live().state).toBe('off');
    expect(mocks.setPulseEvery).toHaveBeenLastCalledWith(null);
    await advance(5 * 60_000);
    expect(sockets()).toHaveLength(1);
    window.dispatchEvent(new Event('pageshow'));
    await advance(0);
    expect(sockets()).toHaveLength(2);
  });

  it('freeze closes it the same way, resume brings it back', async () => {
    await startOpen();
    const s = sock();
    document.dispatchEvent(new Event('freeze'));
    expect(s.closedWith).toBe(1000);
    expect(live().state).toBe('off');
    document.dispatchEvent(new Event('resume'));
    await advance(0);
    expect(sockets()).toHaveLength(2);
  });

  it('a page hidden and shown again while the ticket is on its way still ends up connected', async () => {
    let answer!: (v: unknown) => void;
    mocks.call.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    startLive('u1');
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pageshow'));
    answer({ ticket: 'ticket-late-abcdefghijkl', expiresAt: 1 });
    await advance(0);
    await advance(0);
    expect(sockets()).toHaveLength(1);
    expect(sock().url).not.toContain('ticket-late');
  });

  it('stopLive closes the socket (1000), puts the pulse back, empties the state and stops all retrying', async () => {
    await startOpen();
    const s = sock();
    stopLive();
    expect(s.closedWith).toBe(1000);
    expect(live().state).toBe('off');
    expect(live().lastMessageAt).toBeNull();
    expect(mocks.setPulseEvery).toHaveBeenLastCalledWith(null);
    s.drop(1006);
    await advance(5 * 60_000);
    expect(sockets()).toHaveLength(1);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    expect(sockets()).toHaveLength(1);
  });

  it('starting again replaces the old line instead of adding a second one', async () => {
    await startOpen();
    const first = sock();
    await start();
    expect(first.closedWith).toBe(1000);
    expect(sockets()).toHaveLength(2);
  });
});

describe('privacy: what this device puts on the line', () => {
  it('only identify (the device id) and ping ever leave; the login never goes in the address; nothing of the user or a case', async () => {
    setAccessToken('SECRET-ACCESS-TOKEN-123');
    await startOpen();
    mocks.deviceId.mockReturnValue('dev1234abcd');
    for (const part of ['prefs', 'profile', 'licence', 'bell', 'team', 'drive', 'build', 'support', 'casesElsewhere']) sock().serve(changed(part));
    // the server keeps answering, so the line stays up through all these pings
    for (let i = 0; i < 4; i++) {
      await advance(LIVE_PING_EVERY_MS);
      sock().serve('pong');
    }
    expect(sockets()).toHaveLength(1);
    for (const s of sockets()) {
      for (const m of s.sent) {
        if (m === 'ping') continue;
        expect(JSON.parse(m)).toEqual({ type: 'identify', deviceId: 'dev1234abcd' });
      }
      expect(s.url).not.toContain('SECRET');
      expect(s.url).not.toContain('Bearer');
      expect(new URL(s.url).search).toMatch(/^\?ticket=[A-Za-z0-9_.-]+$/);
    }
    expect(sockets().flatMap((s) => s.sent).join('|')).not.toMatch(/u1|SECRET|token|case|patient|name/i);
    // the ticket request is the only call, and it carries no body
    for (const c of mocks.call.mock.calls) expect(c).toEqual(['POST', '/me/live-ticket']);
  });
});
