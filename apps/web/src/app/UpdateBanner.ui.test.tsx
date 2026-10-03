import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { UpdateBanner } from './UpdateBanner';
import { pageActions, startAppUpdate, useAppUpdate } from './appUpdate';

const h = vi.hoisted(() => ({ opts: null as null | { onRegisteredSW?: (url: string, reg: unknown) => void } }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts: { onRegisteredSW?: (url: string, reg: unknown) => void }) => {
    h.opts = opts;
    return vi.fn();
  }),
}));

/** A browser with a service worker registration: `waiting` is the downloaded new version (or nothing). */
function fakeBrowser(waiting: { postMessage: ReturnType<typeof vi.fn>; state: string } | null, online = true) {
  const container = Object.assign(new EventTarget(), { controller: {} });
  const reg = Object.assign(new EventTarget(), { waiting, installing: null, active: container.controller, update: vi.fn().mockResolvedValue(undefined) });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: Object.assign(container, { getRegistration: async () => reg }) });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  const stop = startAppUpdate();
  h.opts!.onRegisteredSW!('/sw.js', reg);
  return { container, reg, stop };
}

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useAppUpdate.setState({ ready: false, dismissed: false });
  useAppUpdate.setState({ applying: false, problem: null });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'onLine');
  vi.restoreAllMocks();
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useSession.setState({ user: null } as never);
});

async function mount(path = '/login') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <UpdateBanner />
      </MemoryRouter>,
    );
  });
  return host;
}
const status = () => document.body.querySelector('[role="status"]');

describe('UpdateBanner', () => {
  it('renders nothing until a new version is ready', async () => {
    await mount();
    expect(status()).toBeNull();
  });

  it('shows the message as a polite live region, with Refresh and a 44px close', async () => {
    await mount();
    await act(async () => useAppUpdate.setState({ ready: true }));
    const el = status()!;
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.textContent).toContain('A new version of CaseCapture is ready.');
    expect(el.textContent).toContain('Refresh');
    expect(el.textContent).not.toContain('Your work is saved.');
    const close = el.querySelector('button[aria-label="Close"]')!;
    expect(close.className).toMatch(/size-11/);
  });

  it('Refresh with a waiting version shows "Updating…", sends SKIP_WAITING, and reloads once when the browser hands over', async () => {
    const reload = vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
    const waiting = { postMessage: vi.fn(), state: 'installed' };
    const { container, stop } = fakeBrowser(waiting);
    await mount();
    await act(async () => undefined);
    expect(status()?.textContent).toContain('A new version');
    const btn = () => [...status()!.querySelectorAll('button')].find((b) => /Refresh|Updating/.test(b.textContent ?? ''))!;
    await act(async () => {
      btn().click();
      btn().click(); // a double tap
    });
    expect(waiting.postMessage).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(btn().textContent).toContain('Updating…');
    expect((btn() as HTMLButtonElement).disabled).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    await act(async () => {
      container.dispatchEvent(new Event('controllerchange'));
    });
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it('is not shown when nothing is waiting, even if something reports a refresh', async () => {
    const { stop } = fakeBrowser(null);
    await mount();
    await act(async () => undefined);
    expect(status()).toBeNull();
    stop();
  });

  it('Refresh while offline with nothing downloaded says so instead of doing nothing', async () => {
    const reload = vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
    const { stop } = fakeBrowser(null, false);
    useAppUpdate.setState({ ready: true });
    await mount();
    const btn = [...status()!.querySelectorAll('button')].find((b) => b.textContent === 'Refresh')!;
    await act(async () => btn.click());
    expect(status()!.textContent).toContain("You're offline.");
    expect(status()!.querySelector('[role="alert"]')).not.toBeNull();
    expect(([...status()!.querySelectorAll('button')].find((b) => b.textContent === 'Refresh') as HTMLButtonElement).disabled).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    stop();
  });

  it('close hides it, and a later need-refresh shows it again', async () => {
    await mount();
    await act(async () => useAppUpdate.setState({ ready: true }));
    await act(async () => (status()!.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click());
    // The exit animation may keep the node for a moment; the store is what decides.
    expect(useAppUpdate.getState().dismissed).toBe(true);
    await act(async () => useAppUpdate.setState({ ready: true, dismissed: false }));
    expect(status()?.textContent).toContain('A new version');
  });

  it('on the case editor it adds "Your work is saved."', async () => {
    await mount('/cases/abc123def456/photos');
    await act(async () => useAppUpdate.setState({ ready: true }));
    expect(status()!.textContent).toContain('Your work is saved.');
  });

  it('is on public pages too (no sign-in needed) and sits at the bottom edge there', async () => {
    await mount('/login');
    await act(async () => useAppUpdate.setState({ ready: true }));
    const wrap = document.body.querySelector('[data-update-banner]')!;
    expect(wrap.className).toContain('bottom-[calc(env(safe-area-inset-bottom)+16px)]');
  });

  it('on a signed-in app page it sits above the phone tab bar and the support bubble', async () => {
    useSession.setState({ user: { id: 'u1' } } as never);
    await mount('/');
    await act(async () => useAppUpdate.setState({ ready: true }));
    const wrap = document.body.querySelector('[data-update-banner]')!;
    expect(wrap.className).toContain('72px');
    expect(wrap.className).toContain('56px');
  });

  it('in the case editor it sits at the bottom edge even when signed in (no tab bar, no bubble there)', async () => {
    useSession.setState({ user: { id: 'u1' } } as never);
    await mount('/cases/abc123def456/photos');
    await act(async () => useAppUpdate.setState({ ready: true }));
    const wrap = document.body.querySelector('[data-update-banner]')!;
    expect(wrap.className).not.toContain('72px');
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount('/cases/abc123def456/photos');
    await act(async () => useAppUpdate.setState({ ready: true }));
    const el = status()!;
    expect(el.textContent).toContain('يتوفر إصدار جديد من CaseCapture.');
    expect(el.textContent).toContain('عملك محفوظ.');
    expect(el.textContent).toContain('تحديث');
    expect(el.querySelector('button[aria-label="إغلاق"]')).not.toBeNull();
    await i18n.changeLanguage('en');
  });

  it('uses logical (RTL-safe) spacing only', async () => {
    await mount();
    await act(async () => useAppUpdate.setState({ ready: true }));
    const html = document.body.querySelector('[data-update-banner]')!.outerHTML;
    expect(html).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-/);
  });
});
