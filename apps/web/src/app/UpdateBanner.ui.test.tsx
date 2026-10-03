import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { UpdateBanner } from './UpdateBanner';
import { useAppUpdate } from './appUpdate';

const h = vi.hoisted(() => ({ updateSW: null as unknown as ReturnType<typeof import('vitest').vi.fn> }));
vi.mock('virtual:pwa-register', () => ({ registerSW: vi.fn(() => h.updateSW) }));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useAppUpdate.setState({ ready: false, dismissed: false });
  h.updateSW = vi.fn().mockResolvedValue(undefined);
});
afterEach(() => {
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

  it('Refresh calls updateSW(true)', async () => {
    const { registerSW } = await import('virtual:pwa-register');
    // refreshApp uses the function startAppUpdate got back from registerSW.
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
    const { startAppUpdate } = await import('./appUpdate');
    const stop = startAppUpdate();
    expect(registerSW).toHaveBeenCalled();
    await mount();
    await act(async () => useAppUpdate.setState({ ready: true }));
    const btn = [...status()!.querySelectorAll('button')].find((b) => b.textContent === 'Refresh')!;
    await act(async () => btn.click());
    expect(h.updateSW).toHaveBeenCalledWith(true);
    stop();
    Reflect.deleteProperty(navigator, 'serviceWorker');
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
