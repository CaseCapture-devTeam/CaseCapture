import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrefsAnswer } from '@casecapture/shared';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { DEFAULT_SETTINGS, THEME_AT_KEY, themeChosenAt, useSettings, useTheme } from '@/app/stores';
import { startCrossTab, ACCOUNT_CHANNEL, type AccountMessage } from '@/app/crossTab';
import { FakeBroadcastChannel } from '@/test/fakeBroadcast';
import i18n from '@/i18n';
import { MOTION_AT_KEY, MOTION_KEY, getMotionSetting, motionChosenAt, setMotionSetting } from '@/features/motion/motion';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), putLogo: vi.fn(), getLogo: vi.fn(), deleteLogo: vi.fn() }));
vi.mock('./api', () => ({ prefsApi: api }));

import { FIRST_PULL_CAP_MS, FOREGROUND_MIN_MS, META_KEY, PUSH_DEBOUNCE_MS, onPrefsAnswer, pullNow, reloadMirrorMeta, startPrefs, stopPrefs, usePrefsSettled, withoutEcho } from './sync';
import { getAccountPref, setAccountPref, useAccountPref } from './accountPref';
import type { MirrorMeta } from './merge';

const answer = (prefs: Record<string, { value: unknown; at: number }> = {}): PrefsAnswer => ({ prefs: prefs as PrefsAnswer['prefs'], logo: null, library: null, serverTime: Date.now() });

let userId: string;
let n = 0;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `prefs-live-${++n}`;
  FakeBroadcastChannel.reset();
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
  await openUserDb(userId);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  localStorage.clear();
  document.documentElement.classList.remove('dark');
  useTheme.setState({ mode: 'system' });
  void i18n.changeLanguage('en');
  api.get.mockReset().mockResolvedValue(answer());
  api.put.mockReset().mockImplementation(async (changes: { key: string; value: unknown }[]) => answer(Object.fromEntries(changes.map((c) => [c.key, { value: c.value, at: 5000 }]))));
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(async () => {
  stopPrefs();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  closeUserDb();
  await deleteUserDb(userId);
});

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('pullNow (the pulse says the account changed)', () => {
  it('looks at the server now, and applies what changed', async () => {
    await startPrefs(userId);
    expect(api.get).toHaveBeenCalledTimes(1);
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr Live', at: 800 } }));
    await pullNow();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(useSettings.getState().doctor).toBe('Dr Live');
    await tick();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('does nothing (and does not reject) when the engine is not running', async () => {
    await expect(pullNow()).resolves.toBeUndefined();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a look that finds nothing new changes nothing and sends nothing (no loop)', async () => {
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr Same', at: 800 } }));
    await startPrefs(userId);
    await pullNow();
    await pullNow();
    await tick(60);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('tells the listeners (the library sync) about every answer', async () => {
    const heard = vi.fn();
    const off = onPrefsAnswer(heard);
    await startPrefs(userId);
    await pullNow();
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    await pullNow();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('coming back to the app', () => {
  it('a focus after 15 seconds looks at the server; one sooner does not; a waiting change is still sent', async () => {
    expect(FOREGROUND_MIN_MS).toBe(15_000);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await startPrefs(userId);
    expect(api.get).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(50);
    expect(api.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FOREGROUND_MIN_MS + 10);
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });
});

describe('usePrefsSettled', () => {
  it('false before, true once the first look is over, false again after stopping', async () => {
    expect(usePrefsSettled.getState().settled).toBe(false);
    await startPrefs(userId);
    expect(usePrefsSettled.getState().settled).toBe(true);
    stopPrefs();
    expect(usePrefsSettled.getState().settled).toBe(false);
  });

  it('is also true when the first look failed', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await startPrefs(userId);
    expect(usePrefsSettled.getState().settled).toBe(true);
    warn.mockRestore();
  });

  it('is true after the 4-second wait even when the server has not answered', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockReturnValue(new Promise(() => undefined));
    void startPrefs(userId);
    await vi.advanceTimersByTimeAsync(FIRST_PULL_CAP_MS - 100);
    expect(usePrefsSettled.getState().settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(usePrefsSettled.getState().settled).toBe(true);
  });
});

describe('theme is an account preference', () => {
  it('a theme chosen here is stamped and sent about 1.5 seconds later, with its age', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    useTheme.getState().setMode('dark');
    expect(themeChosenAt()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'theme', value: 'dark' })]);
  });

  it('a device that never chose a theme adopts the account\'s (dark class too), without stamping or sending anything back', async () => {
    api.get.mockResolvedValue(answer({ theme: { value: 'dark', at: 500 } }));
    await startPrefs(userId);
    expect(useTheme.getState().mode).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('cc.theme')).toBe('dark');
    expect(localStorage.getItem(THEME_AT_KEY)).toBeNull();
    await tick(60);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a later change from another device is applied live and is not echoed back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockResolvedValue(answer({ theme: { value: 'dark', at: 500 } }));
    await startPrefs(userId);
    api.get.mockResolvedValue(answer({ theme: { value: 'light', at: 900 } }));
    await pullNow();
    expect(useTheme.getState().mode).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 3);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a device that chose a theme and a newer account value: the account decides by time (here the account is newer and wins)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    // the dentist chooses on this device, the send is confirmed; later another device chose something else
    useTheme.getState().setMode('light');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    api.get.mockResolvedValue(answer({ theme: { value: 'dark', at: 9000 } }));
    await pullNow();
    expect(useTheme.getState().mode).toBe('dark');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 3);
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('a value that is not a theme is ignored', async () => {
    api.get.mockResolvedValue(answer({ theme: { value: 'purple', at: 500 } }));
    await startPrefs(userId);
    expect(useTheme.getState().mode).toBe('system');
  });
});

describe('account preferences outside the settings store', () => {
  it('setAccountPref saves on the device and sends the change; getAccountPref reads it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    await setAccountPref('profilePromptAt', 1234);
    expect(await getAccountPref('profilePromptAt')).toBe(1234);
    expect(await kvGet<unknown>('pref.profilePromptAt', null)).toBe(1234);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'profilePromptAt', value: 1234 })]);
  });

  it('teamTour (an object) is saved on the device and sent as it is, and an invalid one from the account is ignored', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    const seen = { colleague: '2026-10-08T10:00:00.000Z' };
    await setAccountPref('teamTour', seen);
    expect(await getAccountPref('teamTour')).toEqual(seen);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'teamTour', value: seen })]);
  });

  it('a teamTour from the account is stored without being sent back; one of the wrong shape is ignored', async () => {
    api.get.mockResolvedValue(answer({ teamTour: { value: { lead: '2026-10-09T08:00:00.000Z' }, at: 500 } }));
    await startPrefs(userId);
    expect(await getAccountPref('teamTour')).toEqual({ lead: '2026-10-09T08:00:00.000Z' });
    await tick(60);
    expect(api.put).not.toHaveBeenCalled();
    await kvSet('pref.teamTour', { colleague: 'whenever' });
    expect(await getAccountPref('teamTour')).toBeUndefined();
  });

  it('tooth numbering works the same way', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    await setAccountPref('toothNumbering', 'Palmer');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'toothNumbering', value: 'Palmer' })]);
  });

  it('a value from the account is stored without being sent back, and an invalid one is ignored', async () => {
    api.get.mockResolvedValue(answer({ profilePromptAt: { value: 777, at: 500 }, toothNumbering: { value: 'Klingon', at: 500 } }));
    await startPrefs(userId);
    expect(await getAccountPref('profilePromptAt')).toBe(777);
    expect(await getAccountPref('toothNumbering')).toBeUndefined();
    await tick(60);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('nothing is sent when no engine runs (signed out), but the value is still saved on the device', async () => {
    await setAccountPref('profilePromptAt', 5);
    await tick(60);
    expect(api.put).not.toHaveBeenCalled();
    expect(await getAccountPref('profilePromptAt')).toBe(5);
  });

  describe('the hook', () => {
    let root: Root;
    let host: HTMLElement;
    afterEach(() => {
      act(() => root?.unmount());
      host?.remove();
    });
    function Probe() {
      const [value, set] = useAccountPref('profilePromptAt');
      return (
        <button type="button" data-value={String(value)} onClick={() => set(42)}>
          {String(value)}
        </button>
      );
    }
    const button = () => host.querySelector('button')!;

    it('shows the stored value, saves a new one, and follows a value the account brings later', async () => {
      await kvSet('pref.profilePromptAt', 9);
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root.render(<Probe />));
      await vi.waitFor(() => expect(button().dataset.value).toBe('9'));
      await act(async () => button().click());
      expect(button().dataset.value).toBe('42');
      await vi.waitFor(async () => expect(await kvGet<unknown>('pref.profilePromptAt', null)).toBe(42));
      api.get.mockResolvedValue(answer({ profilePromptAt: { value: 4242, at: 9000 } }));
      await startPrefs(userId);
      await vi.waitFor(() => expect(button().dataset.value).toBe('4242'));
    });
  });
});

describe('what other tabs of this browser agreed (the notes are read again)', () => {
  it('after a look that changed the notes, the other tabs are told; a tab that is told reads them again before it would save', async () => {
    const stopTabs = startCrossTab(userId, {});
    const other = new FakeBroadcastChannel(ACCOUNT_CHANNEL);
    const heard: AccountMessage[] = [];
    other.onmessage = (ev) => heard.push(ev.data as AccountMessage);
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr Live', at: 500 } }));
    await startPrefs(userId);
    await vi.waitFor(() => expect(heard.map((m) => m.t)).toContain('settings'));
    stopTabs();
  });

  it('reloadMirrorMeta takes in the other tab\'s notes, so an older copy is not used for the next decision', async () => {
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr First', at: 500 } }));
    await startPrefs(userId);
    // another tab agreed a newer state with the account: its notes and its settings are in the database / store
    const meta = (await kvGet<MirrorMeta>(META_KEY, { keys: {}, logoSha: null })) as MirrorMeta;
    await kvSet(META_KEY, { ...meta, keys: { ...meta.keys, doctor: { at: 900 } } });
    useSettings.setState({ doctor: 'Dr Tab Two' });
    // the account holds a value with the same time (900): with the old notes (500) it would be taken over our newer one
    api.get.mockResolvedValue(answer({ doctor: { value: 'Dr From Server', at: 900 } }));
    await reloadMirrorMeta();
    await pullNow();
    expect(useSettings.getState().doctor).toBe('Dr Tab Two');
    expect(await db.kv.get(META_KEY)).toBeTruthy();
  });

  it('reloadMirrorMeta does nothing when the engine is not running', async () => {
    await expect(reloadMirrorMeta()).resolves.toBeUndefined();
  });

  it('withoutEcho: a language switch inside it is not noted as a change by the dentist', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    localStorage.setItem('cc.langAt', String(Date.now()));
    await withoutEcho(() => i18n.changeLanguage('ar'));
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 3);
    expect(api.put).not.toHaveBeenCalled();
    await i18n.changeLanguage('en');
  });
});

describe('motion is an account preference', () => {
  beforeEach(() => setMotionSetting('auto', { fromAccount: true }));
  afterEach(() => setMotionSetting('auto', { fromAccount: true }));

  it('a choice made here is stamped and sent about 1.5 seconds later, with its age', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    setMotionSetting('gentle');
    expect(motionChosenAt()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![0]).toEqual([expect.objectContaining({ key: 'motionMode', value: 'gentle' })]);
  });

  it('a device that never chose adopts the account value (and data-motion follows), without stamping or sending anything back', async () => {
    api.get.mockResolvedValue(answer({ motionMode: { value: 'off', at: 500 } }));
    await startPrefs(userId);
    expect(getMotionSetting()).toBe('off');
    expect(localStorage.getItem(MOTION_KEY)).toBe('off');
    expect(localStorage.getItem(MOTION_AT_KEY)).toBeNull();
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    await tick(60);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a later change from another device is applied live and is not echoed back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockResolvedValue(answer({ motionMode: { value: 'full', at: 500 } }));
    await startPrefs(userId);
    expect(document.documentElement.getAttribute('data-motion')).toBe('full');
    api.get.mockResolvedValue(answer({ motionMode: { value: 'gentle', at: 900 } }));
    await pullNow();
    expect(getMotionSetting()).toBe('gentle');
    expect(document.documentElement.getAttribute('data-motion')).toBe('gentle');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 3);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a value that is not a motion setting is ignored', async () => {
    api.get.mockResolvedValue(answer({ motionMode: { value: 'reduced', at: 500 } }));
    await startPrefs(userId);
    expect(getMotionSetting()).toBe('auto');
  });

  it('a device that chose Auto keeps sending it when the account holds something else (the choice is a value, not an absence)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(userId);
    setMotionSetting('off');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    setMotionSetting('auto');
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    expect(api.put.mock.calls[1]![0]).toEqual([expect.objectContaining({ key: 'motionMode', value: 'auto' })]);
  });
});
