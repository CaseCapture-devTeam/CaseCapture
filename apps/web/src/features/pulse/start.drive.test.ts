import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PulseResponse } from '@casecapture/shared';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  noteServerBuild: vi.fn(),
  pullPrefs: vi.fn(),
  pullLibrary: vi.fn(),
  refresh: vi.fn(),
  loadNotifications: vi.fn(),
  onTeamPulse: vi.fn(),
}));
vi.mock('./api', () => ({ pulseApi: { get: mocks.get } }));
vi.mock('@/app/appUpdate', () => ({ noteServerBuild: mocks.noteServerBuild }));
vi.mock('@/features/prefs/sync', () => ({ pullNow: mocks.pullPrefs }));
vi.mock('@/features/library/sync', () => ({ pullLibraryNow: mocks.pullLibrary }));
vi.mock('@/features/auth/session', () => ({ useSession: { getState: () => ({ refresh: mocks.refresh }) } }));
vi.mock('@/features/team/lifecycle', () => ({ onTeamPulse: mocks.onTeamPulse }));
vi.mock('@/features/billing/store', () => ({ useBilling: { getState: () => ({ loadNotifications: mocks.loadNotifications }) } }));
// The beat module is the real one (its look is the Drive engine's quiet look, replaced here by a spy); only its two outside friends are cut off.
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: vi.fn() }));
vi.mock('@/storage/db', () => ({ db: { kv: { put: vi.fn(async () => undefined) } } }));

import { resetSupport } from '@/features/support/store';
import { resetBeat, setDriveLook } from '@/features/drive/beat';
import { PULSE_MIN_GAP_MS, startPulse, stopPulse } from './start';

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
const NEXT = 30_000; // past the usual pace
let stop: (() => void) | null = null;
const look = vi.fn(() => true);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  resetSupport();
  resetBeat();
  Object.values(mocks).forEach((m) => m.mockReset());
  look.mockClear();
  setDriveLook(look);
});
afterEach(() => {
  stop?.();
  stop = null;
  stopPulse();
  resetBeat();
  vi.useRealTimers();
});

const begin = async () => {
  stop = startPulse('u1');
  await advance(0);
};

describe('the pulse and the Drive beat of the dentist\'s other device', () => {
  it('the very first answer after sign-in only records the time: no look', async () => {
    mocks.get.mockResolvedValue(answer({ drive: '5000' }));
    await begin();
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(look).not.toHaveBeenCalled();
  });

  it('a later answer with a new time asks for ONE quiet look; the same time again does not; an even newer one does', async () => {
    mocks.get.mockResolvedValue(answer({ drive: '5000' }));
    await begin();
    mocks.get.mockResolvedValue(answer({ drive: '5000' }));
    await advance(NEXT);
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(look).not.toHaveBeenCalled();
    mocks.get.mockResolvedValue(answer({ drive: '6000' }));
    await advance(NEXT);
    expect(look).toHaveBeenCalledTimes(1);
    mocks.get.mockResolvedValue(answer({ drive: '6000' }));
    await advance(NEXT);
    expect(look).toHaveBeenCalledTimes(1);
    mocks.get.mockResolvedValue(answer({ drive: '7000' }));
    await advance(NEXT);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('a beat does not make this device pull its preferences (the prefs part did not move)', async () => {
    mocks.get.mockResolvedValue(answer({ drive: '5000' }));
    await begin();
    mocks.get.mockResolvedValue(answer({ drive: '6000' }));
    await advance(NEXT);
    expect(look).toHaveBeenCalledTimes(1);
    expect(mocks.pullPrefs).not.toHaveBeenCalled();
    expect(mocks.pullLibrary).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('an older server without the part, and a never-sent beat, do nothing', async () => {
    mocks.get.mockResolvedValue(answer());
    await begin();
    await advance(NEXT);
    mocks.get.mockResolvedValue(answer({ drive: '0' }));
    await advance(NEXT);
    expect(look).not.toHaveBeenCalled();
  });

  it('with Drive not connected on this device there is nothing to look with: nothing happens, and nothing breaks', async () => {
    setDriveLook(null);
    mocks.get.mockResolvedValue(answer({ drive: '5000' }));
    await begin();
    mocks.get.mockResolvedValue(answer({ drive: '6000' }));
    await advance(NEXT);
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(look).not.toHaveBeenCalled();
  });

  it('a failure of the look does not stop the pulse', async () => {
    setDriveLook(() => {
      throw new Error('x');
    });
    mocks.get.mockResolvedValue(answer({ drive: '5000' }));
    await begin();
    mocks.get.mockResolvedValue(answer({ drive: '6000', bell: 'b2' }));
    await advance(NEXT);
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
    await advance(PULSE_MIN_GAP_MS + NEXT);
    expect(mocks.get.mock.calls.length).toBeGreaterThan(2);
  });
});
