import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real "virtual:pwa-register" only exists in a built app; here it just hands us the callbacks.
interface RegisterOpts {
  onNeedRefresh?: () => void;
  onRegisteredSW?: (url: string, reg: ServiceWorkerRegistration | undefined) => void;
}
const h = vi.hoisted(() => ({ opts: null as null | RegisterOpts }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts: RegisterOpts) => {
    h.opts = opts;
    return vi.fn();
  }),
}));

import {
  AUTO_NOTICE_ELSEWHERE_MS,
  AUTO_NOTICE_MS,
  AUTO_RECHECK_MS,
  AUTO_RELOAD_GAP_MS,
  AUTO_RELOAD_KEY,
  CHECK_THROTTLE_MS,
  POINTER_STALE_MS,
  SNOOZE_MS,
  TYPING_QUIET_MS,
  pageActions,
  setCurrentPath,
  startAppUpdate,
  useAppUpdate,
} from './appUpdate';
import { useDrive } from '@/features/drive/store';
import { beginBusy, resetBusy } from './busy';
import { useEditor } from './stores';

class FakeWorker extends EventTarget {
  postMessage = vi.fn();
  constructor(public state: string = 'installed') {
    super();
  }
}
class FakeRegistration extends EventTarget {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  active: FakeWorker | null = new FakeWorker('activated');
  update = vi.fn().mockResolvedValue(undefined);
}
class FakeContainer extends EventTarget {
  controller: FakeWorker | null = null;
  registration: FakeRegistration | undefined;
  getRegistration = vi.fn(async () => this.registration);
}

let stop: (() => void) | undefined;
let reg: FakeRegistration;
let container: FakeContainer;
let reload: ReturnType<typeof vi.fn>;
let online = true;
let extras: HTMLElement[] = [];

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}
const settle = () => vi.advanceTimersByTimeAsync(0);
async function boot(controlled = true) {
  if (controlled) container.controller = reg.active;
  stop = startAppUpdate();
  h.opts!.onRegisteredSW!('/sw.js', reg as unknown as ServiceWorkerRegistration);
  await settle();
}
function newVersionWaiting() {
  const w = new FakeWorker('installed');
  reg.waiting = w;
  return w;
}
function add<T extends HTMLElement>(el: T): T {
  document.body.appendChild(el);
  extras.push(el);
  return el;
}
const state = () => useAppUpdate.getState();
/** Lets the one-second notice run out. */
const runNotice = () => vi.advanceTimersByTimeAsync(AUTO_NOTICE_MS);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  online = true;
  container = new FakeContainer();
  reg = new FakeRegistration();
  container.registration = reg;
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  setVisibility('visible');
  h.opts = null;
  reload = vi.fn();
  vi.spyOn(pageActions, 'reload').mockImplementation(reload as () => void);
  window.sessionStorage.clear();
  useAppUpdate.setState({ ready: false, snoozedUntil: 0, behind: false, serverBuild: null, snoozedBehindFor: null, applying: false, autoUpdating: false, problem: null });
  useDrive.setState({ status: 'idle' });
  useEditor.setState({ c: null, save: 'idle' });
  resetBusy();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  extras.forEach((e) => e.remove());
  extras = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'visibilityState');
  window.sessionStorage.clear();
});

describe('automatic update', () => {
  it('ready + on Home + safe: shows the notice first, then switches the version on once and reloads once', async () => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath('/');
    // The notice comes first; nothing is switched yet.
    expect(state().autoUpdating).toBe(true);
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(AUTO_NOTICE_MS - 1);
    expect(w.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(state().applying).toBe(true);
    container.dispatchEvent(new Event('controllerchange'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a page without a controlling worker still ends in one reload (same fallback as the Refresh button)', async () => {
    const w = newVersionWaiting();
    await boot(false);
    setCurrentPath('/');
    await runNotice();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000); // the browser never hands the page over: the timeout reloads anyway
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a version that becomes ready while the dentist is already on Home is taken', async () => {
    await boot();
    setCurrentPath('/');
    expect(state().autoUpdating).toBe(false);
    const w = newVersionWaiting();
    h.opts!.onNeedRefresh!();
    expect(state().autoUpdating).toBe(true);
    await runNotice();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });

  it('leaving the page during the notice (the banner goes away) cancels it, and the normal banner stays', async () => {
    const w = newVersionWaiting();
    await boot();
    setCurrentPath('/');
    expect(state().autoUpdating).toBe(true);
    setCurrentPath(null);
    expect(state().autoUpdating).toBe(false);
    await runNotice();
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(state().ready).toBe(true);
  });

  it('no page known yet (the banner has not told us where the dentist is): nothing happens by itself', async () => {
    const w = newVersionWaiting();
    await boot();
    await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 5 + AUTO_NOTICE_ELSEWHERE_MS);
    expect(state()).toMatchObject({ ready: true, autoUpdating: false, applying: false });
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  describe('on any other page', () => {
    it.each(['/cases', '/settings', '/cases/abc123def456/photos', '/login'])('%s: a three-second notice first, then it switches on once', async (path) => {
      const w = newVersionWaiting();
      await boot();
      setCurrentPath(path);
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS - 1);
      expect(w.postMessage).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
      expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      container.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('the notice is longer than on Home, and Home keeps its one second', () => {
      expect(AUTO_NOTICE_MS).toBe(1000);
      expect(AUTO_NOTICE_ELSEWHERE_MS).toBe(3000);
    });

    it('moving to another page starts the notice again, with the new page\'s time', async () => {
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/cases');
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS - 500);
      setCurrentPath(null);
      setCurrentPath('/');
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_MS - 1);
      expect(w.postMessage).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a version that becomes ready while the dentist is on such a page is taken', async () => {
      await boot();
      setCurrentPath('/cases');
      const w = newVersionWaiting();
      h.opts!.onNeedRefresh!();
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('"Later"', () => {
    it('while it runs nothing is switched on by itself; when it is over the update goes ahead', async () => {
      const w = newVersionWaiting();
      await boot();
      const dlg = add(document.createElement('div'));
      dlg.setAttribute('role', 'dialog');
      setCurrentPath('/cases');
      expect(state().snooze()).toBe(true);
      dlg.remove();
      await vi.advanceTimersByTimeAsync(SNOOZE_MS - 1000);
      expect(state().autoUpdating).toBe(false);
      expect(w.postMessage).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000 + AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('"Later" during the notice stops it', async () => {
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/cases');
      expect(state().autoUpdating).toBe(true);
      state().snooze();
      expect(state().autoUpdating).toBe(false);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).not.toHaveBeenCalled();
    });
  });

  describe('waits while the dentist is busy, and applies once they are not', () => {
    it('something was typed less than 5 seconds ago (any key, any page)', async () => {
      const w = newVersionWaiting();
      await boot();
      document.dispatchEvent(new Event('keydown'));
      setCurrentPath('/cases');
      expect(state().autoUpdating).toBe(false);
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 2);
      expect(state().autoUpdating).toBe(false);
      expect(w.postMessage).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS); // 6 s after the key
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a paste (the "input" event) counts as typing too, and starts the wait again', async () => {
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/cases');
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS - 100);
      document.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(200); // the notice ends: not safe any more, so it stops quietly
      expect(w.postMessage).not.toHaveBeenCalled();
      expect(state().autoUpdating).toBe(false);
      await vi.advanceTimersByTimeAsync(TYPING_QUIET_MS + AUTO_RECHECK_MS + AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('typing is watched at document level with passive listeners (they never slow typing down)', async () => {
      const add = vi.spyOn(document, 'addEventListener');
      await boot();
      for (const type of ['keydown', 'input', 'pointerdown', 'pointerup']) {
        const call = add.mock.calls.find((c) => c[0] === type);
        expect(call, type).toBeTruthy();
        expect(call![2]).toMatchObject({ passive: true });
      }
    });

    it('a pointer is down (a drag in progress) blocks it until it is released', async () => {
      const w = newVersionWaiting();
      await boot();
      document.dispatchEvent(new Event('pointerdown'));
      setCurrentPath('/cases');
      await vi.advanceTimersByTimeAsync(TYPING_QUIET_MS * 3);
      expect(state().autoUpdating).toBe(false);
      expect(w.postMessage).not.toHaveBeenCalled();
      document.dispatchEvent(new Event('pointerup'));
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a cancelled pointer (the system took the touch) releases it too', async () => {
      newVersionWaiting();
      await boot();
      document.dispatchEvent(new Event('pointerdown'));
      setCurrentPath('/cases');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(false);
      document.dispatchEvent(new Event('pointercancel'));
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
    });

    it('a pointer whose release was never seen stops blocking after a minute', async () => {
      newVersionWaiting();
      await boot();
      document.dispatchEvent(new Event('pointerdown'));
      setCurrentPath('/cases');
      await vi.advanceTimersByTimeAsync(POINTER_STALE_MS - 1000);
      expect(state().autoUpdating).toBe(false);
      await vi.advanceTimersByTimeAsync(1000 + AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
    });

    it('a long job is running (the busy list), for as long as it runs', async () => {
      const w = newVersionWaiting();
      await boot();
      const end = beginBusy('export');
      setCurrentPath('/cases/abc123def456/export');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 5);
      expect(state().autoUpdating).toBe(false);
      expect(w.postMessage).not.toHaveBeenCalled();
      end();
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a job that starts during the notice stops the update', async () => {
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/cases');
      expect(state().autoUpdating).toBe(true);
      const end = beginBusy('photos');
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).not.toHaveBeenCalled();
      expect(state().autoUpdating).toBe(false);
      end();
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS + AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('the open case has a change waiting to be saved (the editor is "saving")', async () => {
      const w = newVersionWaiting();
      await boot();
      useEditor.setState({ c: { id: 'c1' } as never, save: 'saving' });
      setCurrentPath('/cases/c1/photos');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 5);
      expect(state().autoUpdating).toBe(false);
      expect(w.postMessage).not.toHaveBeenCalled();
      useEditor.setState({ save: 'saved' });
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a failed save is still unsaved work: it blocks too', async () => {
      newVersionWaiting();
      await boot();
      useEditor.setState({ c: { id: 'c1' } as never, save: 'error' });
      setCurrentPath('/cases/c1/photos');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 5);
      expect(state().autoUpdating).toBe(false);
    });

    it('no case open: an old "saving" flag does not hold it back', async () => {
      newVersionWaiting();
      await boot();
      useEditor.setState({ c: null, save: 'saving' });
      setCurrentPath('/cases');
      expect(state().autoUpdating).toBe(true);
    });

    it('an open dialog blocks it on any page, not only on Home', async () => {
      const w = newVersionWaiting();
      await boot();
      const dlg = add(document.createElement('div'));
      dlg.setAttribute('role', 'dialog');
      setCurrentPath('/settings');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 4);
      expect(state().autoUpdating).toBe(false);
      dlg.remove();
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + 10);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('the 60-second gap and a reload that did not help still apply off Home', async () => {
      window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ at: Date.now() - AUTO_RELOAD_GAP_MS - 5_000, pending: true }));
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/cases');
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_ELSEWHERE_MS + AUTO_RECHECK_MS * 3);
      expect(state()).toMatchObject({ ready: true, autoUpdating: false });
      expect(w.postMessage).not.toHaveBeenCalled();
    });
  });

  describe('waits while it is not safe, and applies once it is', () => {
    it('a dialog is open', async () => {
      const w = newVersionWaiting();
      await boot();
      const dlg = add(document.createElement('div'));
      dlg.setAttribute('role', 'dialog');
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
      expect(state().autoUpdating).toBe(false);
      expect(w.postMessage).not.toHaveBeenCalled();
      dlg.remove();
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS);
      expect(state().autoUpdating).toBe(true);
      await runNotice();
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('an open menu counts like a dialog', async () => {
      const w = newVersionWaiting();
      await boot();
      const menu = add(document.createElement('div'));
      menu.setAttribute('role', 'menu');
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 2 + AUTO_NOTICE_MS);
      expect(w.postMessage).not.toHaveBeenCalled();
    });

    it('a dialog that opens during the notice stops the update, which resumes when it closes', async () => {
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/');
      expect(state().autoUpdating).toBe(true);
      const dlg = add(document.createElement('div'));
      dlg.setAttribute('role', 'alertdialog');
      await runNotice();
      expect(w.postMessage).not.toHaveBeenCalled();
      expect(state().autoUpdating).toBe(false);
      dlg.remove();
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS + AUTO_NOTICE_MS);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a focused field with typed text', async () => {
      const w = newVersionWaiting();
      await boot();
      const input = add(document.createElement('input'));
      input.value = 'Dr. Ahmed';
      input.focus();
      expect(document.activeElement).toBe(input);
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
      expect(w.postMessage).not.toHaveBeenCalled();
      input.value = '';
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS + AUTO_NOTICE_MS);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a focused EMPTY field does not hold it back', async () => {
      const w = newVersionWaiting();
      await boot();
      add(document.createElement('textarea')).focus();
      setCurrentPath('/');
      await runNotice();
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('the document is hidden', async () => {
      const w = newVersionWaiting();
      await boot();
      setVisibility('hidden');
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
      expect(w.postMessage).not.toHaveBeenCalled();
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await runNotice();
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('the browser is offline', async () => {
      const w = newVersionWaiting();
      await boot();
      online = false;
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
      expect(w.postMessage).not.toHaveBeenCalled();
      online = true;
      window.dispatchEvent(new Event('online'));
      await runNotice();
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a Google Drive backup or restore is running', async () => {
      const w = newVersionWaiting();
      await boot();
      useDrive.setState({ status: 'backing_up' });
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 3);
      expect(w.postMessage).not.toHaveBeenCalled();
      useDrive.setState({ status: 'restoring' });
      await vi.advanceTimersByTimeAsync(AUTO_RECHECK_MS * 2);
      expect(w.postMessage).not.toHaveBeenCalled();
      useDrive.setState({ status: 'idle' });
      await runNotice();
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('no reload loops', () => {
    it('a second ready within 60 s after an automatic reload does not reload again', async () => {
      window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ at: Date.now() - 10_000, pending: false }));
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_MS + AUTO_RECHECK_MS);
      expect(state()).toMatchObject({ ready: true, autoUpdating: false });
      expect(w.postMessage).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });

    it('a reload that left the version still waiting right after load: the banner stays, even after 60 s', async () => {
      window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ at: Date.now() - AUTO_RELOAD_GAP_MS - 5_000, pending: true }));
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/');
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_MS + AUTO_RECHECK_MS * 3);
      expect(state()).toMatchObject({ ready: true, autoUpdating: false });
      expect(w.postMessage).not.toHaveBeenCalled();
    });

    it('after a reload that worked (nothing waiting), a later new version is taken again once 60 s have passed', async () => {
      window.sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ at: Date.now() - 10_000, pending: true }));
      await boot(); // nothing waiting right after load: it worked
      expect(JSON.parse(window.sessionStorage.getItem(AUTO_RELOAD_KEY)!).pending).toBe(false);
      setCurrentPath('/');
      const w = newVersionWaiting();
      h.opts!.onNeedRefresh!();
      await vi.advanceTimersByTimeAsync(AUTO_NOTICE_MS + AUTO_RECHECK_MS);
      expect(w.postMessage).not.toHaveBeenCalled(); // still inside the 60 s
      await vi.advanceTimersByTimeAsync(AUTO_RELOAD_GAP_MS);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('records the reload in sessionStorage before switching, and never tries the same waiting version twice', async () => {
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/');
      await runNotice();
      const rec = JSON.parse(window.sessionStorage.getItem(AUTO_RELOAD_KEY)!);
      expect(rec).toMatchObject({ pending: true });
      expect(rec.at).toBeLessThanOrEqual(Date.now());
      // The switch never finished (no controllerchange); nothing tries again meanwhile.
      await vi.advanceTimersByTimeAsync(AUTO_RELOAD_GAP_MS * 3);
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });

    it('a switch that fails is not retried by itself: the banner shows the reason', async () => {
      await boot();
      reg.update.mockRejectedValue(new Error('boom'));
      useAppUpdate.setState({ ready: true }); // ready, but nothing is actually waiting to switch on
      setCurrentPath('/');
      await runNotice();
      expect(state()).toMatchObject({ problem: 'failed', autoUpdating: false, applying: false });
      const calls = reg.update.mock.calls.length;
      await vi.advanceTimersByTimeAsync(AUTO_RELOAD_GAP_MS * 3);
      expect(reg.update.mock.calls.length).toBe(calls);
      expect(reload).not.toHaveBeenCalled();
    });

    it('still works when sessionStorage throws', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      const w = newVersionWaiting();
      await boot();
      setCurrentPath('/');
      await runNotice();
      expect(w.postMessage).toHaveBeenCalledTimes(1);
    });
  });

  it('is inert until the updater has started (nothing registered, e.g. plain dev)', async () => {
    useAppUpdate.setState({ ready: true });
    setCurrentPath('/');
    await vi.advanceTimersByTimeAsync(AUTO_NOTICE_MS * 3);
    expect(state().autoUpdating).toBe(false);
    setCurrentPath(null);
  });
});

describe('looking for a new version sooner', () => {
  it('arriving on any page checks the server, at most once every 30 seconds', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS + 1);
    setCurrentPath('/');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
    setCurrentPath(null);
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS - 5_000);
    setCurrentPath('/cases');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1); // too soon
    setCurrentPath(null);
    await vi.advanceTimersByTimeAsync(6_000);
    setCurrentPath('/settings');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it('an arrival right after the check on start does not ask again', async () => {
    await boot();
    expect(reg.update).toHaveBeenCalledTimes(1);
    setCurrentPath('/');
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('a page restored from the phone cache (pageshow persisted) checks; a normal pageshow does not', async () => {
    await boot();
    reg.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS + 1);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await settle();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('stop() removes the pageshow listener', async () => {
    await boot();
    reg.update.mockClear();
    stop?.();
    stop = undefined;
    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS + 1);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await settle();
    expect(reg.update).not.toHaveBeenCalled();
  });
});
