import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const h = vi.hoisted(() => ({
  probe: vi.fn(),
  safe: vi.fn(() => true),
  home: vi.fn(() => true),
  inPlace: vi.fn(async () => false),
  reload: vi.fn(),
  toast: vi.fn(),
  track: vi.fn(),
}));
vi.mock('./probe', async (orig) => ({ ...(await orig<typeof import('./probe')>()), probeDevice: h.probe }));
vi.mock('@/app/appUpdate', () => ({ isSafeToAutoUpdate: h.safe, isOnHomeScreens: h.home, pageActions: { reload: h.reload } }));
vi.mock('@/ui/overlays', () => ({ toast: h.toast }));
vi.mock('@/features/sync/caseEvents', () => ({ trackPhotoHealth: h.track }));
const reportStuck = vi.hoisted(() => vi.fn());
vi.mock('@/features/issues/reporting', () => ({ reportPicturesStuck: reportStuck }));

import { PICTURE_NOTICE_MS, PICTURE_RELOAD_GAP_MS, PICTURE_RELOAD_KEY, startRepair, stopRepair } from './repair';
import { RECHECK_DELAY_MS, resetPhotoHealth, usePhotoHealth } from './store';
import { deviceKnownStuck, requestHealthCheck } from './signal';

const state = () => usePhotoHealth.getState();
/** Runs a check and lets the timers it waits on (the 2 s second look, the 2 s notice) run out. */
async function checkAndSettle(reason = 'test') {
  const done = state().check(reason);
  await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS + PICTURE_NOTICE_MS + 50);
  await done;
}
const probes = (...answers: string[]) => answers.forEach((a) => h.probe.mockResolvedValueOnce(a));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-08T12:00:00Z'));
  await i18n.changeLanguage('en');
  h.probe.mockReset();
  h.safe.mockReset().mockReturnValue(true);
  h.home.mockReset().mockReturnValue(true);
  h.inPlace.mockReset().mockResolvedValue(false);
  h.reload.mockReset();
  h.toast.mockReset();
  h.track.mockReset();
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetPhotoHealth();
  startRepair({ inPlace: h.inPlace });
});
afterEach(() => {
  stopRepair();
  resetPhotoHealth();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a check', () => {
  it('says ok when the pictures can be read, with nothing shown', async () => {
    probes('ok');
    await state().check('test');
    expect(state().state).toBe('ok');
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
  });

  it('treats a device with no pictures as fine', async () => {
    probes('empty');
    await state().check('test');
    expect(state().state).toBe('ok');
  });

  it('treats one damaged picture as no device-wide fault: no banner, no reload, said once in the console without patient data', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    probes('mixed', 'mixed');
    await state().check('test');
    await state().check('test');
    expect(state().state).toBe('ok');
    expect(h.reload).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('runs one at a time: a second call joins the first', async () => {
    probes('ok');
    const a = state().check('one');
    const b = state().check('two');
    await Promise.all([a, b]);
    expect(h.probe).toHaveBeenCalledTimes(1);
  });

  it('leaves everything as it was when the probe itself fails', async () => {
    h.probe.mockRejectedValueOnce(new Error('db closed'));
    await state().check('test');
    expect(state().state).toBe('unknown');
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('is ignored when the dentist signed out while it was running', async () => {
    probes('stuck', 'stuck');
    const done = state().check('test');
    resetPhotoHealth();
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS + 50);
    await done;
    expect(state().state).toBe('unknown');
    expect(h.track).not.toHaveBeenCalled();
  });
});

describe('problem reports', () => {
  beforeEach(() => reportStuck.mockClear());

  it('a device found stuck is reported ONCE (not at every later check while it stays stuck), with the counts', async () => {
    probes('stuck', 'stuck', 'stuck', 'stuck');
    await checkAndSettle();
    await vi.waitFor(() => expect(reportStuck).toHaveBeenCalledTimes(1));
    expect(reportStuck.mock.calls[0]![0]).toMatchObject({ healed: 0 });
    await checkAndSettle();
    expect(reportStuck).toHaveBeenCalledTimes(1);
  });

  it('a brief hiccup that clears, a fine device and a device without pictures report nothing', async () => {
    probes('stuck', 'ok', 'ok', 'empty');
    await checkAndSettle();
    await checkAndSettle();
    await checkAndSettle();
    expect(reportStuck).not.toHaveBeenCalled();
  });
});

describe('the repair ladder', () => {
  it('a brief hiccup clears itself: looked at again after 2 seconds, nothing said, nothing counted, no reload', async () => {
    probes('stuck', 'ok');
    const done = state().check('test');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS - 1);
    expect(h.probe).toHaveBeenCalledTimes(1);
    expect(state().state).toBe('unknown');
    await vi.advanceTimersByTimeAsync(2);
    await done;
    expect(h.probe).toHaveBeenCalledTimes(2);
    expect(state().state).toBe('ok');
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('still stuck after 2 seconds: stuck is counted, a short notice shows, and the app reloads once when it is safe', async () => {
    probes('stuck', 'stuck');
    const done = state().check('test');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS + 1);
    expect(state().state).toBe('stuck');
    expect(state().refreshing).toBe(true);
    expect(h.track).toHaveBeenCalledWith('photos_stuck');
    expect(h.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PICTURE_NOTICE_MS);
    await done;
    expect(h.reload).toHaveBeenCalledTimes(1);
    // The time of the reload is kept in both places.
    for (const area of [window.sessionStorage, window.localStorage]) expect(Math.abs(Number(area.getItem(PICTURE_RELOAD_KEY)) - Date.now())).toBeLessThan(5000);
  });

  it('does not reload while it is not safe (typing, a dialog, a long job); the banner state stays and the next check tries again', async () => {
    h.safe.mockReturnValue(false);
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(state().state).toBe('stuck');
    expect(state().refreshing).toBe(false);
    expect(h.reload).not.toHaveBeenCalled();

    h.safe.mockReturnValue(true);
    probes('stuck');
    await checkAndSettle();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload in the middle of a task (not on the home screen or the case list): the banner stays, and the reload comes once the dentist is back on the home screen', async () => {
    h.home.mockReturnValue(false);
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(state().state).toBe('stuck');
    expect(state().refreshing).toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(PICTURE_RELOAD_KEY)).toBeNull();

    h.home.mockReturnValue(true);
    probes('stuck');
    await checkAndSettle();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('cancels the reload when the dentist leaves the home screen during the notice', async () => {
    probes('stuck', 'stuck');
    const done = state().check('test');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS + 1);
    expect(state().refreshing).toBe(true);
    h.home.mockReturnValue(false); // opened a case
    await vi.advanceTimersByTimeAsync(PICTURE_NOTICE_MS + 1);
    await done;
    expect(h.reload).not.toHaveBeenCalled();
    expect(state().refreshing).toBe(false);
  });

  it('repairs in place first: when that brings the pictures back, nothing reloads and nothing is shown', async () => {
    h.inPlace.mockImplementation(async () => {
      state().markRecovered();
      return true;
    });
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(h.inPlace).toHaveBeenCalledTimes(1);
    expect(state().state).toBe('ok');
    expect(state().healed).toBe(1);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('the repair in place is tried once per stuck period, and only at a safe moment', async () => {
    h.safe.mockReturnValue(false);
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(h.inPlace).not.toHaveBeenCalled();
    h.safe.mockReturnValue(true);
    probes('stuck');
    await checkAndSettle();
    expect(h.inPlace).toHaveBeenCalledTimes(1);
    h.home.mockReturnValue(false);
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(h.inPlace).toHaveBeenCalledTimes(1);
  });

  it('cancels the reload quietly when something comes up during the notice', async () => {
    probes('stuck', 'stuck');
    const done = state().check('test');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS + 1);
    expect(state().refreshing).toBe(true);
    h.safe.mockReturnValue(false); // a dialog opened
    await vi.advanceTimersByTimeAsync(PICTURE_NOTICE_MS + 1);
    await done;
    expect(h.reload).not.toHaveBeenCalled();
    expect(state().refreshing).toBe(false);
    expect(state().state).toBe('stuck');
  });

  it('cancels the reload when the pictures came back during the notice', async () => {
    probes('stuck', 'stuck');
    const done = state().check('test');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS + 1);
    usePhotoHealth.setState({ state: 'ok' });
    await vi.advanceTimersByTimeAsync(PICTURE_NOTICE_MS + 1);
    await done;
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('never reloads a second time within 10 minutes, and not at all after a reload that did not help (this page)', async () => {
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(h.reload).toHaveBeenCalledTimes(1);

    // Same page, still stuck 30 s later and an hour later: the banner stays, no more reloads.
    probes('stuck');
    await vi.advanceTimersByTimeAsync(30_000);
    await checkAndSettle();
    probes('stuck');
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    await checkAndSettle();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(state().state).toBe('stuck');
  });

  it('after the reload, the page that comes back and is still stuck keeps the banner and tries nothing else', async () => {
    // The page after the reload: a fresh store and a fresh ladder, with the remembered time of the reload one minute old.
    window.sessionStorage.setItem(PICTURE_RELOAD_KEY, String(Date.now() - 60_000));
    stopRepair();
    resetPhotoHealth();
    startRepair({ inPlace: h.inPlace });
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(state().state).toBe('stuck');
    expect(state().refreshing).toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('also sees a reload that only the other storage remembers', async () => {
    window.localStorage.setItem(PICTURE_RELOAD_KEY, String(Date.now() - 60_000));
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('allows one more reload once 10 minutes have passed since the last one, on a fresh page', async () => {
    window.sessionStorage.setItem(PICTURE_RELOAD_KEY, String(Date.now() - PICTURE_RELOAD_GAP_MS - 1000));
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('when the pictures can be read again: state ok, a quiet "back" message, counted once', async () => {
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(state().state).toBe('stuck');
    probes('ok');
    await state().check('later');
    expect(state().state).toBe('ok');
    expect(state().since).toBeNull();
    expect(h.toast).toHaveBeenCalledTimes(1);
    expect(h.toast).toHaveBeenCalledWith('Your pictures are back.', { tone: 'ok' });
    expect(h.track).toHaveBeenCalledWith('photos_healed');
    // A device that was fine all along says nothing.
    probes('ok');
    await state().check('again');
    expect(h.toast).toHaveBeenCalledTimes(1);
  });

  it('a stuck device that is checked again does not wait another 2 seconds, and does not count "stuck" again', async () => {
    h.safe.mockReturnValue(false);
    probes('stuck', 'stuck');
    await checkAndSettle();
    h.probe.mockClear();
    probes('stuck');
    await state().check('again');
    expect(h.probe).toHaveBeenCalledTimes(1);
    expect(h.track.mock.calls.filter((c) => c[0] === 'photos_stuck')).toHaveLength(1);
  });

  it('after the pictures came back, a later fault gets the ladder again', async () => {
    window.sessionStorage.setItem(PICTURE_RELOAD_KEY, String(Date.now() - 60_000));
    probes('stuck', 'stuck');
    await checkAndSettle(); // gives up on this page
    probes('ok');
    await state().check('ok');
    vi.setSystemTime(Date.now() + PICTURE_RELOAD_GAP_MS + 1000);
    probes('stuck', 'stuck');
    await checkAndSettle();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });
});

describe('what the guards can ask', () => {
  it('knows when the device is stuck, and a guard can ask for a check', async () => {
    expect(deviceKnownStuck()).toBe(false);
    h.safe.mockReturnValue(false);
    probes('stuck', 'stuck');
    requestHealthCheck('guard');
    await vi.advanceTimersByTimeAsync(RECHECK_DELAY_MS + 100);
    expect(deviceKnownStuck()).toBe(true);
  });
});
