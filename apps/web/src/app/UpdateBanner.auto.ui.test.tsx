import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { UpdateBanner } from './UpdateBanner';
import { AUTO_NOTICE_MS, pageActions, startAppUpdate, useAppUpdate } from './appUpdate';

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

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  window.sessionStorage.clear();
  await i18n.changeLanguage('en');
  useAppUpdate.setState({ ready: false, dismissed: false, applying: false, autoUpdating: false, problem: null });
  reload = vi.fn();
  vi.spyOn(pageActions, 'reload').mockImplementation(reload as () => void);
  waiting = { postMessage: vi.fn(), state: 'installed' };
  const container = Object.assign(new EventTarget(), { controller: {} });
  const reg = Object.assign(new EventTarget(), { waiting, installing: null, active: container.controller, update: vi.fn().mockResolvedValue(undefined) });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: Object.assign(container, { getRegistration: async () => reg }) });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  stop = startAppUpdate();
  h.opts!.onRegisteredSW!('/sw.js', reg);
});
afterEach(() => {
  act(() => root?.unmount());
  stop?.();
  host?.remove();
  root = host = stop = null;
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'onLine');
  vi.useRealTimers();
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
const status = () => document.body.querySelector('[role="status"]');
const buttons = () => [...(status()?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe('UpdateBanner: automatic update on Home', () => {
  it('on Home it shows "Updating to the latest version…" (no buttons) and then switches the version on', async () => {
    await mount('/');
    expect(status()).not.toBeNull(); // the version is waiting (found at start)
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    expect(status()!.getAttribute('aria-live')).toBe('polite');
    expect(buttons()).not.toContain('Refresh');
    expect(status()!.querySelector('button[aria-label="Close"]')).toBeNull();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await wait(AUTO_NOTICE_MS + 10);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('the notice is also shown after the dentist had closed the banner', async () => {
    useAppUpdate.setState({ dismissed: true });
    await mount('/');
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount('/');
    await wait(0);
    expect(status()!.textContent).toContain('جارٍ التحديث إلى أحدث إصدار…');
  });

  it.each(['/cases', '/cases/abc123def456/photos', '/settings', '/login'])('on %s only the Refresh banner shows; nothing reloads by itself', async (path) => {
    await mount(path);
    await wait(AUTO_NOTICE_MS * 5);
    expect(status()!.textContent).toContain('A new version of CaseCapture is ready.');
    expect(buttons()).toContain('Refresh');
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('navigating from another page to Home takes the waiting version', async () => {
    await mount('/cases');
    await wait(AUTO_NOTICE_MS * 3);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await act(async () => go('/'));
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    await wait(AUTO_NOTICE_MS + 10);
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
  });

  it('leaving Home during the notice puts the normal banner back', async () => {
    await mount('/');
    await wait(0);
    expect(status()!.textContent).toContain('Updating to the latest version…');
    await act(async () => go('/cases/abc123def456/photos'));
    await wait(AUTO_NOTICE_MS * 3);
    expect(status()!.textContent).toContain('A new version of CaseCapture is ready.');
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it('a dialog open on Home keeps the normal banner until it is closed', async () => {
    const dlg = document.createElement('div');
    dlg.setAttribute('role', 'dialog');
    document.body.appendChild(dlg);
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
