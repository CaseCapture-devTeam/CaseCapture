import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { UpdateBanner } from './UpdateBanner';
import { AUTO_NOTICE_ELSEWHERE_MS, AUTO_NOTICE_MS, SNOOZE_MS, noteServerBuild, pageActions, startAppUpdate, useAppUpdate } from './appUpdate';

const h = vi.hoisted(() => ({ opts: null as null | { onRegisteredSW?: (url: string, reg: unknown) => void } }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts: { onRegisteredSW?: (url: string, reg: unknown) => void }) => {
    h.opts = opts;
    return vi.fn();
  }),
}));

let go: (to: string) => void = () => undefined;
function Nav() {
  const navigate = useNavigate();
  go = (to) => navigate(to);
  return null;
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let stop: (() => void) | null = null;
let waiting: { postMessage: ReturnType<typeof vi.fn>; state: string };
let reload: ReturnType<typeof vi.fn>;
let reg: EventTarget & { update: ReturnType<typeof vi.fn> };
let extras: HTMLElement[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  window.sessionStorage.clear();
  await i18n.changeLanguage('en');
  useAppUpdate.setState({ ready: false, snoozedUntil: 0, behind: false, serverBuild: null, snoozedBehindFor: null, applying: false, autoUpdating: false, problem: null });
  reload = vi.fn();
  vi.spyOn(pageActions, 'reload').mockImplementation(reload as () => void);
  waiting = { postMessage: vi.fn(), state: 'installed' };
  const container = Object.assign(new EventTarget(), { controller: {} });
  reg = Object.assign(new EventTarget(), { waiting, installing: null, active: container.controller, update: vi.fn().mockResolvedValue(undefined) });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: Object.assign(container, { getRegistration: async () => reg }) });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  stop = startAppUpdate();
  h.opts!.onRegisteredSW!('/sw.js', reg);
});
afterEach(() => {
  act(() => root?.unmount());
  stop?.();
  host?.remove();
  extras.forEach((e) => e.remove());
  extras = [];
  root = host = stop = null;
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'onLine');
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function mount(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Nav />
        <UpdateBanner />
      </MemoryRouter>,
    );
  });
}
/** A dialog on the page: the app does not update itself meanwhile, so the bar with its buttons stays. */
function openDialog() {
  const dlg = document.createElement('div');
  dlg.setAttribute('role', 'dialog');
  document.body.appendChild(dlg);
  extras.push(dlg);
  return dlg;
}
const status = () => document.body.querySelector('[role="status"]');
const buttons = () => [...(status()?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
const button = (label: string) => [...(status()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
/** "Later" is running (the bar is hidden). */
const snoozed = () => useAppUpdate.getState().snoozedUntil > Date.now();
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe('UpdateBanner: automatic update on Home', () => {
  it('on Home it shows "Updating to the latest version…" (no buttons) and then switches the version on', async () => {
    await mount('/');
    expect(status()).not.toBeNull(); // the version is waiting (found at start)
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    expect(status()!.getAttribute('aria-live')).toBe('polite');
    expect(buttons()).not.toContain('Refresh');
    expect(buttons()).not.toContain('Later');
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await wait(AUTO_NOTICE_MS + 10);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount('/');
    await wait(0);
    expect(status()!.textContent).toContain('جارٍ التحديث إلى أحدث إصدار…');
  });

  it('a dialog open on Home keeps the normal banner until it is closed', async () => {
    const dlg = openDialog();
    await mount('/');
    await wait(AUTO_NOTICE_MS * 3);
    expect(status()!.textContent).toContain('A new version of CaseCapture is ready.');
    expect(waiting.postMessage).not.toHaveBeenCalled();
    dlg.remove();
    await wait(3000);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    await wait(AUTO_NOTICE_MS + 10);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
  });
});

describe('UpdateBanner: automatic update on other pages', () => {
  it.each(['/cases', '/settings', '/login'])('on %s it shows the notice for three seconds, then switches on', async (path) => {
    await mount(path);
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    expect(buttons()).toEqual([]);
    await wait(AUTO_NOTICE_ELSEWHERE_MS - 100);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await wait(200);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
  });

  it('in the case editor the notice carries the reassurance line', async () => {
    await mount('/cases/abc123def456/photos');
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    expect(status()!.textContent).toContain('Your work is saved.');
  });

  it('while the dentist is typing, the bar shows Refresh and Later and nothing reloads by itself', async () => {
    await mount('/cases');
    document.dispatchEvent(new Event('keydown'));
    await wait(0);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    // The notice may already have started a moment before the key: a key during it stops it at the end of the notice.
    await wait(AUTO_NOTICE_ELSEWHERE_MS + 100);
    expect(status()!.textContent).toContain('A new version of CaseCapture is ready.');
    expect(buttons()).toEqual(['Refresh', 'Later']);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('moving from another page to Home restarts the notice with the one-second time', async () => {
    await mount('/cases');
    await wait(2000);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await act(async () => go('/'));
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    await wait(AUTO_NOTICE_MS + 10);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
  });

  it('moving from Home into the case editor restarts the notice with the three-second time and the reassurance line', async () => {
    await mount('/');
    await wait(500);
    await act(async () => go('/cases/abc123def456/photos'));
    await wait(AUTO_NOTICE_MS + 100);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(status()!.textContent).toContain('Your work is saved.');
    await wait(AUTO_NOTICE_ELSEWHERE_MS);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
  });

  it('every page change looks for a new version', async () => {
    await mount('/cases');
    reg.update.mockClear();
    await wait(60_000);
    await act(async () => go('/settings'));
    await wait(0);
    expect(reg.update).toHaveBeenCalledTimes(1);
  });
});

describe('UpdateBanner: Later', () => {
  it('hides the bar, and it comes back by itself after 10 minutes', async () => {
    openDialog();
    await mount('/cases');
    await wait(0);
    expect(buttons()).toEqual(['Refresh', 'Later']);
    await act(async () => button('Later')!.click());
    // The leaving animation may keep the node for a moment (it runs on the browser clock); the store is what decides.
    expect(snoozed()).toBe(true);
    await wait(SNOOZE_MS - 1000);
    expect(snoozed()).toBe(true);
    await wait(1100);
    expect(useAppUpdate.getState().snoozedUntil).toBe(0);
    expect(status()!.textContent).toContain('A new version of CaseCapture is ready.');
    expect(buttons()).toEqual(['Refresh', 'Later']); // not behind: Later is there again
  });

  it('also comes back on a page change once the time has passed (a phone that paused its timer)', async () => {
    openDialog();
    await mount('/cases');
    await wait(0);
    await act(async () => button('Later')!.click());
    expect(snoozed()).toBe(true);
    // The timer did not fire: put the end of "Later" in the past by hand.
    useAppUpdate.setState({ snoozedUntil: Date.now() - 1 });
    await act(async () => go('/settings'));
    await wait(0);
    expect(useAppUpdate.getState().snoozedUntil).toBe(0);
    expect(snoozed()).toBe(false);
    expect(status()!.textContent).toContain('A new version');
  });

  it('a page change inside the 10 minutes does not bring it back', async () => {
    openDialog();
    await mount('/cases');
    await wait(0);
    await act(async () => button('Later')!.click());
    await act(async () => go('/settings'));
    await wait(1000);
    expect(snoozed()).toBe(true);
  });

  it('while the server says the app is behind, Later works once per version; then the bar stays, says so, and has no Later', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    openDialog();
    await mount('/cases');
    await act(async () => noteServerBuild('b2'));
    await wait(0);
    expect(buttons()).toEqual(['Refresh', 'Later']);
    expect(status()!.textContent).not.toContain('out of date');
    await act(async () => button('Later')!.click());
    expect(snoozed()).toBe(true);
    await wait(SNOOZE_MS + 100);
    expect(status()!.textContent).toContain('A new version of CaseCapture is ready.');
    expect(status()!.textContent).toContain('This version is out of date. Please refresh.');
    expect(buttons()).toEqual(['Refresh']);
    // A still newer version gets its own Later.
    await act(async () => noteServerBuild('b3'));
    expect(buttons()).toEqual(['Refresh', 'Later']);
  });

  it('the server catching up (same build) takes the "out of date" line away', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    openDialog();
    await mount('/cases');
    await act(async () => noteServerBuild('b2'));
    await act(async () => button('Later')!.click());
    await wait(SNOOZE_MS + 100);
    expect(status()!.textContent).toContain('out of date');
    await act(async () => noteServerBuild('b1'));
    expect(status()!.textContent).not.toContain('out of date');
    expect(buttons()).toEqual(['Refresh', 'Later']);
  });

  it('speaks Arabic, with 44px buttons', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'b1');
    await i18n.changeLanguage('ar');
    openDialog();
    await mount('/cases');
    await act(async () => noteServerBuild('b2'));
    await wait(0);
    expect(buttons()).toEqual(['تحديث', 'لاحقًا']);
    for (const b of status()!.querySelectorAll('button')) expect(b.className).toMatch(/min-h-11/);
    await act(async () => button('لاحقًا')!.click());
    await wait(SNOOZE_MS + 100);
    expect(status()!.textContent).toContain('هذا الإصدار قديم. يرجى التحديث.');
    expect(buttons()).toEqual(['تحديث']);
  });
});
