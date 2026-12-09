import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PULSE_DEFAULT_MS, PULSE_IDLE_AFTER_MS, PULSE_IDLE_MS, PULSE_MIN_MS, type AppConfigResponse, type PulseResponse } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';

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

import { useAppConfig } from '@/features/appconfig/store';
import { resetSupport, useSupport } from '@/features/support/store';
import { PULSE_BACKOFF_MAX_MS, PULSE_MIN_GAP_MS, startPulse, stopPulse } from './start';
import { usePulse } from './store';

const answer = (over: Partial<PulseResponse> = {}): PulseResponse => ({
  build: 'build-1',
  prefs: 'p1',
  profile: 'f1',
  licence: 'l1',
  bell: 'b1',
  support: { unread: 2, enabled: true, whatsapp: '0100' },
  casesElsewhere: 4,
  ...over,
});

const setVisible = (visible: boolean) => Object.defineProperty(document, 'visibilityState', { value: visible ? 'visible' : 'hidden', configurable: true });
const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
const setInterval_ = (pulseEveryMs?: number) => useAppConfig.setState({ config: pulseEveryMs === undefined ? ({} as AppConfigResponse) : ({ pulseEveryMs } as AppConfigResponse) });
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const calls = () => mocks.get.mock.calls.length;
let stop: (() => void) | null = null;
const start = async () => {
  stop = startPulse('u1');
  await advance(0);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  setVisible(true);
  setOnline(true);
  setInterval_(undefined);
  resetSupport();
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.get.mockResolvedValue(answer());
});
afterEach(() => {
  stop?.();
  stop = null;
  stopPulse();
  vi.useRealTimers();
});

describe('the schedule', () => {
  it('asks at once, then every 20 seconds while the app is visible', async () => {
    await start();
    expect(calls()).toBe(1);
    await advance(PULSE_DEFAULT_MS - 100);
    expect(calls()).toBe(1);
    await advance(200);
    expect(calls()).toBe(2);
    await advance(PULSE_DEFAULT_MS);
    expect(calls()).toBe(3);
  });

  it('follows the owner\'s interval; an older cached config without it means 20 seconds; the shortest allowed is 5 seconds', async () => {
    setInterval_(60_000);
    await start();
    await advance(59_000);
    expect(calls()).toBe(1);
    await advance(1_100);
    expect(calls()).toBe(2);
    stop!();
    setInterval_(1_000); // below the limit: forced up to 5 s
    mocks.get.mockClear();
    await start();
    await advance(PULSE_MIN_MS - 100);
    expect(calls()).toBe(1);
    await advance(200);
    expect(calls()).toBe(2);
  });

  it('a change of the owner\'s interval is picked up by the next wait', async () => {
    await start();
    setInterval_(120_000);
    await advance(PULSE_DEFAULT_MS + 100);
    expect(calls()).toBe(2);
    await advance(PULSE_DEFAULT_MS * 3);
    expect(calls()).toBe(2);
    await advance(120_000);
    expect(calls()).toBe(3);
  });

  it('asks nothing while the tab is hidden, asks at once when it comes back, and goes quiet again when hidden', async () => {
    setVisible(false);
    await start();
    await advance(5 * 60_000);
    expect(calls()).toBe(0);
    setVisible(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    expect(calls()).toBe(1);
    setVisible(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(5 * 60_000);
    expect(calls()).toBe(1);
  });

  it('asks nothing offline, and asks when the internet is back', async () => {
    setOnline(false);
    await start();
    await advance(5 * 60_000);
    expect(calls()).toBe(0);
    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await advance(0);
    expect(calls()).toBe(1);
  });

  it('after 10 minutes without a touch it asks only every 2 minutes; activity brings one look at once and the normal pace back', async () => {
    // Timeline (default 20 s pace): looks at 0, 20 ... 600 s (31 of them); the wait set at 600 s is the 2-minute one, so the next looks are at 720 and 840 s.
    await start();
    await advance(PULSE_IDLE_AFTER_MS + 500);
    expect(calls()).toBe(31);
    await advance(100_000); // 700 s
    expect(calls()).toBe(31);
    await advance(PULSE_IDLE_MS - 99_500); // 720.5 s
    expect(calls()).toBe(32);
    await advance(110_000); // 830 s: 110 s after the last look, still quiet
    expect(calls()).toBe(32);
    // The dentist touches the screen: the last look is older than the normal pace, so one look at once ...
    window.dispatchEvent(new Event('pointerdown'));
    await advance(0);
    expect(calls()).toBe(33);
    // ... and the normal pace is back.
    await advance(PULSE_DEFAULT_MS + 100);
    expect(calls()).toBe(34);
    await advance(PULSE_DEFAULT_MS);
    expect(calls()).toBe(35);
  });

  it('activity that is not after a long quiet asks nothing extra', async () => {
    await start();
    for (let i = 0; i < 20; i++) {
      window.dispatchEvent(new Event('keydown'));
      window.dispatchEvent(new Event('pointermove'));
      window.dispatchEvent(new Event('wheel'));
    }
    await advance(1000);
    expect(calls()).toBe(1);
  });

  it('returning from a quiet spell right after a look does not look again at once: the next look is at the normal pace after that one', async () => {
    await start();
    await advance(PULSE_IDLE_AFTER_MS + PULSE_IDLE_MS + 500); // the look at 720 s is the 32nd
    expect(calls()).toBe(32);
    await advance(5_500); // 726 s
    window.dispatchEvent(new Event('scroll'));
    await advance(0);
    expect(calls()).toBe(32);
    await advance(13_000); // 739 s
    expect(calls()).toBe(32);
    await advance(1_500); // 740.5 s: 20 s after the look at 720
    expect(calls()).toBe(33);
  });
});

describe('never too many', () => {
  it('tab shown + focus + page restored together make ONE look, and never two within 5 seconds', async () => {
    await start();
    expect(calls()).toBe(1);
    await advance(1_000);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('online'));
    await advance(0);
    expect(calls()).toBe(1);
    await advance(PULSE_MIN_GAP_MS);
    expect(calls()).toBe(2);
    await advance(100);
    expect(calls()).toBe(2);
  });

  it('only one look is on its way at a time', async () => {
    let release!: (a: PulseResponse) => void;
    mocks.get.mockReturnValueOnce(new Promise<PulseResponse>((r) => (release = r)));
    await start();
    await advance(10_000);
    window.dispatchEvent(new Event('focus'));
    await advance(10_000);
    expect(calls()).toBe(1);
    release(answer());
    await advance(0);
    expect(calls()).toBe(1);
    await advance(PULSE_DEFAULT_MS + 100);
    expect(calls()).toBe(2);
  });
});

describe('when it goes wrong', () => {
  it('a 429 or a network failure doubles the wait (up to 2 minutes) and the next good answer returns to normal', async () => {
    await start();
    mocks.get.mockRejectedValue(new ApiError(429, 'rate_limited'));
    await advance(PULSE_DEFAULT_MS + 100); // second look fails -> next wait 40 s
    expect(calls()).toBe(2);
    await advance(39_000);
    expect(calls()).toBe(2);
    await advance(1_100);
    expect(calls()).toBe(3); // fails -> 80 s
    await advance(79_000);
    expect(calls()).toBe(3);
    await advance(1_100);
    expect(calls()).toBe(4); // fails -> capped at 120 s
    await advance(PULSE_BACKOFF_MAX_MS - 1_000);
    expect(calls()).toBe(4);
    await advance(1_100);
    expect(calls()).toBe(5);
    mocks.get.mockResolvedValue(answer());
    await advance(PULSE_BACKOFF_MAX_MS + 100);
    expect(calls()).toBe(6);
    await advance(PULSE_DEFAULT_MS + 100); // good again: back to 20 s
    expect(calls()).toBe(7);
  });

  it('no internet (the request cannot be made) backs off the same way, without any message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.get.mockRejectedValue(new ApiError(0, 'offline'));
    await start();
    await advance(PULSE_DEFAULT_MS * 2 + 100);
    expect(calls()).toBe(2);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('an answer that does not look right counts as a failure', async () => {
    mocks.get.mockRejectedValue(new Error('pulse_answer_invalid'));
    await start();
    await advance(PULSE_DEFAULT_MS * 2 + 100);
    expect(calls()).toBe(2);
    expect(mocks.noteServerBuild).not.toHaveBeenCalled();
  });

  it('a 401 stops it for good (the session layer signs the dentist out)', async () => {
    mocks.get.mockRejectedValue(new ApiError(401, 'unauthorized'));
    await start();
    expect(calls()).toBe(1);
    await advance(10 * 60_000);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    await advance(10_000);
    expect(calls()).toBe(1);
  });

  it('after stopping, a late answer is ignored and nothing is scheduled', async () => {
    let release!: (a: PulseResponse) => void;
    mocks.get.mockReturnValueOnce(new Promise<PulseResponse>((r) => (release = r)));
    await start();
    stop!();
    stop = null;
    release(answer({ bell: 'changed' }));
    await advance(5 * 60_000);
    expect(calls()).toBe(1);
    expect(mocks.noteServerBuild).not.toHaveBeenCalled();
    expect(usePulse.getState().last).toBeNull();
  });
});

describe('what an answer does', () => {
  it('the FIRST answer only stores the values: it triggers no refresh at all', async () => {
    await start();
    expect(mocks.noteServerBuild).toHaveBeenCalledWith('build-1');
    expect(usePulse.getState()).toMatchObject({ casesElsewhere: 4, last: expect.objectContaining({ prefs: 'p1' }) });
    expect(usePulse.getState().at).toBeTypeOf('number');
    expect(mocks.pullPrefs).not.toHaveBeenCalled();
    expect(mocks.pullLibrary).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.loadNotifications).not.toHaveBeenCalled();
  });

  it('an answer with nothing changed refreshes nothing, but still reports the build and the support values', async () => {
    await start();
    await advance(PULSE_DEFAULT_MS + 100);
    expect(calls()).toBe(2);
    expect(mocks.noteServerBuild).toHaveBeenCalledTimes(2);
    expect(mocks.pullPrefs).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.loadNotifications).not.toHaveBeenCalled();
  });

  it('preferences changed: the preferences and the library are read once, nothing else', async () => {
    await start();
    mocks.get.mockResolvedValue(answer({ prefs: 'p2' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.pullPrefs).toHaveBeenCalledTimes(1);
    expect(mocks.pullLibrary).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.loadNotifications).not.toHaveBeenCalled();
    // the same answer again is no change
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.pullPrefs).toHaveBeenCalledTimes(1);
  });

  it('profile OR licence changed: the account is refreshed once, even if both changed', async () => {
    await start();
    mocks.get.mockResolvedValue(answer({ profile: 'f2' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    mocks.get.mockResolvedValue(answer({ profile: 'f2', licence: 'l2' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    mocks.get.mockResolvedValue(answer({ profile: 'f3', licence: 'l3' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
    expect(mocks.pullPrefs).not.toHaveBeenCalled();
  });

  it('the bell changed: the notifications are read once', async () => {
    await start();
    mocks.get.mockResolvedValue(answer({ bell: 'b2' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.pullPrefs).not.toHaveBeenCalled();
  });

  it('the shared team cases changed: the team engine and the open screens are told once, and a missing fingerprint (an older server) is no change', async () => {
    mocks.get.mockResolvedValue(answer({ team: '1:100:3' }));
    await start();
    expect(mocks.onTeamPulse).not.toHaveBeenCalled();
    mocks.get.mockResolvedValue(answer({ team: '1:200:4' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.onTeamPulse).toHaveBeenCalledTimes(1);
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.onTeamPulse).toHaveBeenCalledTimes(1);
    expect(mocks.pullPrefs).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    // The server stops sending it (an older build): both undefined... a change from a value to nothing is a change, nothing to nothing is not.
    mocks.get.mockResolvedValue(answer());
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.onTeamPulse).toHaveBeenCalledTimes(2);
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.onTeamPulse).toHaveBeenCalledTimes(2);
  });

  it('several parts changed at once: each is refreshed exactly once', async () => {
    await start();
    mocks.get.mockResolvedValue(answer({ prefs: 'p2', profile: 'f2', licence: 'l2', bell: 'b2' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.pullPrefs).toHaveBeenCalledTimes(1);
    expect(mocks.pullLibrary).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
  });

  it('a refresh that fails never stops the pulse', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.pullPrefs.mockRejectedValue(new Error('boom'));
    mocks.refresh.mockImplementation(() => {
      throw new Error('sync boom');
    });
    await start();
    mocks.get.mockResolvedValue(answer({ prefs: 'p2', licence: 'l2', bell: 'b2' }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(mocks.loadNotifications).toHaveBeenCalledTimes(1);
    await advance(PULSE_DEFAULT_MS + 100);
    expect(calls()).toBe(3);
    warn.mockRestore();
  });

  it('the support values land in the support store with every answer', async () => {
    await start();
    expect(useSupport.getState()).toMatchObject({ unread: 2, enabled: true, whatsapp: '0100', userId: 'u1', online: true });
    mocks.get.mockResolvedValue(answer({ support: { unread: 5, enabled: false, whatsapp: null } }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(useSupport.getState()).toMatchObject({ unread: 5, enabled: false, whatsapp: null });
  });

  it('while the chat panel is open the pulse does not overwrite the unread count', async () => {
    await start();
    useSupport.setState({ open: true, unread: 0 });
    mocks.get.mockResolvedValue(answer({ support: { unread: 9, enabled: true, whatsapp: null } }));
    await advance(PULSE_DEFAULT_MS + 100);
    expect(useSupport.getState().unread).toBe(0);
  });

  it('stopping clears what the pulse stored', async () => {
    await start();
    expect(usePulse.getState().last).not.toBeNull();
    stop!();
    stop = null;
    expect(usePulse.getState()).toEqual({ last: null, casesElsewhere: null, at: null });
  });

  it('starting again (a new sign-in) treats the next first answer as a first answer', async () => {
    await start();
    stop!();
    mocks.get.mockResolvedValue(answer({ prefs: 'other', bell: 'other' }));
    vi.setSystemTime(Date.now() + 60_000);
    await start();
    expect(mocks.pullPrefs).not.toHaveBeenCalled();
    expect(mocks.loadNotifications).not.toHaveBeenCalled();
  });
});
