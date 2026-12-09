import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/features/auth/api';
import { FakeSocket } from './fakeSocket';

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  attach: vi.fn(),
  detach: vi.fn(),
  receive: vi.fn(),
  reset: vi.fn(),
}));
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: mocks.call }));
vi.mock('@/features/pulse/parts', async (orig) => ({ ...(await orig<typeof import('@/features/pulse/parts')>()), refreshPart: vi.fn(async () => undefined) }));
vi.mock('@/features/pulse/start', () => ({ askPulseNow: vi.fn(), setPulseLiveEveryMs: vi.fn() }));
vi.mock('@/features/drive/beat', () => ({ onLiveDrive: vi.fn(), forgetLiveDriveLook: vi.fn() }));
vi.mock('@/features/team/device', () => ({ currentDeviceId: () => 'dev1234abcd' }));
vi.mock('./caseSignal', () => ({ applyCaseSignal: vi.fn(async () => 'applied') }));
vi.mock('./mirror', () => ({ attachMirrorLine: mocks.attach, detachMirrorLine: mocks.detach, receiveMirror: mocks.receive, resetMirror: mocks.reset }));

import { startLive, stopLive } from './line';
import { useLive } from './store';

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const sock = () => FakeSocket.last();
const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
const mirrorMessage = { type: 'mirror', box: 'QUJD-_xyz0123', code: CODE, at: 5, from: 'otherdevice1' };
let n = 0;

async function startOpen(helloExtra: object = {}) {
  startLive('u1');
  await advance(0);
  sock().open();
  sock().serve({ type: 'hello', at: Date.now(), everyMs: 300_000, ...helloExtra });
  await advance(0);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  vi.spyOn(Math, 'random').mockReturnValue(0);
  FakeSocket.all = [];
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
  setAccessToken(null);
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.call.mockImplementation(async () => ({ ticket: `ticket-number-${++n}-abcdefghijkl`, expiresAt: Date.now() + 60_000 }));
});
afterEach(() => {
  stopLive();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
});

describe('the live line and the instant mirror', () => {
  it('offers the line to the mirror on hello, and says whether the server relays it', async () => {
    await startOpen({ mirror: true });
    expect(mocks.attach).toHaveBeenCalledTimes(1);
    expect(mocks.attach.mock.calls[0]![1]).toBe(true);
    stopLive();
    FakeSocket.all = [];
    await startOpen(); // an older server: its hello has no `mirror`
    expect(mocks.attach).toHaveBeenCalledTimes(2);
    expect(mocks.attach.mock.calls[1]![1]).toBe(false);
  });

  it('the mirror sends through the open socket, and a closed line takes nothing', async () => {
    await startOpen({ mirror: true });
    const send = mocks.attach.mock.calls[0]![0] as (frame: string) => boolean;
    const before = sock().sent.length;
    expect(send('{"type":"mirror"}')).toBe(true);
    expect(sock().sent).toHaveLength(before + 1);
    expect(sock().sent.at(-1)).toBe('{"type":"mirror"}');
    sock().drop(1006);
    expect(mocks.detach).toHaveBeenCalled();
    expect(send('x')).toBe(false);
    expect(useLive.getState().state).toBe('retry');
  });

  it('a mirror message goes to the mirror and nothing else; the line stays open and the next messages work', async () => {
    await startOpen({ mirror: true });
    sock().serve(mirrorMessage);
    expect(mocks.receive).toHaveBeenCalledTimes(1);
    expect(mocks.receive.mock.calls[0]![0]).toMatchObject({ type: 'mirror', code: CODE, at: 5, from: 'otherdevice1' });
    expect(useLive.getState().state).toBe('open');
    // A message of a type this app does not know (a newer server) is skipped; so is a broken mirror.
    sock().serve({ type: 'future', x: 1 });
    sock().serve({ type: 'mirror', box: 'has space', code: CODE, at: 5, from: 'otherdevice1' });
    expect(mocks.receive).toHaveBeenCalledTimes(1);
    expect(useLive.getState().state).toBe('open');
  });

  it('leaving the page and stopping the line let the mirror go', async () => {
    await startOpen({ mirror: true });
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.detach).toHaveBeenCalled();
    stopLive();
    expect(mocks.reset).toHaveBeenCalled();
  });
});
