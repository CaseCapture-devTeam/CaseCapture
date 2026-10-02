import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnnouncementDto } from '@casecapture/shared';
import i18n from '@/i18n';

const openTopupCheckout = vi.fn();
const openRenewCheckout = vi.fn();
vi.mock('@/features/billing/checkoutStore', () => ({
  openTopupCheckout: (...a: unknown[]) => openTopupCheckout(...a),
  // The real rule lives in checkoutStore (and its own tests): a plan dentist renews in the pop-up, anyone else goes where the caller says.
  hasPaidPlan: (c: { quota?: { isTrial?: boolean } } | null) => !!c?.quota && !c.quota.isTrial,
  openPlansOrRenew: async (hasPlan: boolean, go: () => void) => (hasPlan ? openRenewCheckout() : go()),
}));

let invite = { data: { code: 'X' } as unknown, visible: true, refresh: vi.fn(async () => undefined) };
vi.mock('@/features/referral/useInviteData', () => ({ useInviteData: () => invite }));
vi.mock('@/features/referral/InviteDialog', () => ({ InviteDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="invite-dialog" role="dialog" /> : null) }));
vi.mock('@/features/billing/store', () => ({ useBilling: { getState: () => ({ loadWallet: vi.fn() }) } }));
vi.mock('@/features/engagement/celebrate', () => ({ celebrate: vi.fn(async () => true) }));

import { useSession } from '@/features/auth/session';
import { AnnouncementsHost, POPUP_DELAY_MS, SEEN_AFTER_MS } from './Host';
import { announcementsApi, useAnnouncements } from './store';

const make = (id: string, over: Partial<AnnouncementDto> = {}): AnnouncementDto => ({
  id,
  display: 'banner',
  title: { en: `Title ${id}`, ar: `عنوان ${id}` },
  body: { en: `Body ${id}`, ar: `نص ${id}` },
  cta: null,
  dismissible: true,
  gift: null,
  deliveredAt: 1000,
  ...over,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
let navigateTo: (path: string) => void = () => undefined;
let event: { mock: { calls: unknown[][] } };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  await i18n.changeLanguage('en');
  openTopupCheckout.mockClear();
  openRenewCheckout.mockClear();
  invite = { data: { code: 'X' }, visible: true, refresh: vi.fn(async () => undefined) };
  useSession.setState({ user: { id: 'u1', role: 'user' } as never, online: true, licence: null });
  useAnnouncements.getState().reset();
  event = vi.spyOn(announcementsApi, 'event').mockResolvedValue({ ok: true });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  document.querySelectorAll('[data-fake-dialog]').forEach((n) => n.remove());
  root = host = null;
  useAnnouncements.getState().reset();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Probe() {
  const loc = useLocation();
  const nav = useNavigate();
  navigateTo = (p) => nav(p);
  return <div data-testid="path">{loc.pathname}</div>;
}

async function mount(items: AnnouncementDto[], path = '/', extra: Partial<ReturnType<typeof useAnnouncements.getState>> = {}) {
  useAnnouncements.setState({ userId: 'u1', ready: true, items, ...extra });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Probe />
        <AnnouncementsHost />
      </MemoryRouter>,
    ),
  );
}
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const banner = () => host!.querySelector<HTMLElement>('[data-announcement-banner]');
const popup = () => document.querySelector<HTMLElement>('[role="dialog"]:not([data-fake-dialog])');
const path = () => host!.querySelector('[data-testid="path"]')!.textContent;
const reported = (): string[] => event.mock.calls.map((c) => `${String(c[0])}:${String(c[1])}`);

describe('banner', () => {
  it('shows one banner at a time, newest first; closing it shows the next and tells the server', async () => {
    await mount([make('old', { deliveredAt: 1 }), make('new', { deliveredAt: 5 })]);
    expect(banner()!.getAttribute('data-announcement-banner')).toBe('new');
    expect(host!.querySelectorAll('[data-announcement-banner]')).toHaveLength(1);
    expect(banner()!.textContent).toContain('Title new');
    await act(async () => host!.querySelector<HTMLButtonElement>('button[aria-label="Dismiss this message"]')!.click());
    expect(banner()!.getAttribute('data-announcement-banner')).toBe('old');
    expect(reported()).toContain('new:dismissed');
  });

  it('has no close button when the owner did not allow closing', async () => {
    await mount([make('a', { dismissible: false })]);
    expect(banner()).not.toBeNull();
    expect(host!.querySelector('button[aria-label="Dismiss this message"]')).toBeNull();
  });

  it('is not shown inside the case editor, and comes back when the dentist leaves it', async () => {
    await mount([make('a')], '/cases/abc/photos');
    expect(banner()).toBeNull();
    await act(async () => navigateTo('/cases'));
    expect(banner()).not.toBeNull();
    await act(async () => navigateTo('/cases/xyz/export'));
    expect(banner()).toBeNull();
  });

  it('shows nothing before this dentist\'s saved messages are loaded', async () => {
    await mount([make('a')], '/', { ready: false });
    expect(banner()).toBeNull();
  });

  it('close and call-to-action buttons are at least 44 px tall', async () => {
    await mount([make('a', { cta: { kind: 'recharge' } })]);
    for (const b of host!.querySelectorAll('button')) expect(b.className).toMatch(/min-h-11|size-11|pointer-coarse:size-11|h-11/);
  });

  it('reports "seen" only after one second on screen, once', async () => {
    await mount([make('a')]);
    await tick(SEEN_AFTER_MS - 100);
    expect(reported()).toEqual([]);
    await tick(200);
    expect(reported()).toEqual(['a:seen']);
    await tick(5000);
    expect(reported()).toEqual(['a:seen']);
  });

  it('does not count a banner as seen when the dentist leaves before a second, or while the tab is hidden', async () => {
    await mount([make('a')]);
    await tick(500);
    await act(async () => navigateTo('/cases/abc/photos')); // into the editor: the banner goes away
    await tick(2000);
    expect(reported()).toEqual([]);

    // hidden tab: the clock does not run
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => navigateTo('/'));
    await tick(3000);
    expect(reported()).toEqual([]);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await tick(SEEN_AFTER_MS + 50);
    expect(reported()).toEqual(['a:seen']);
  });
});

describe('call to action', () => {
  const click = async (name: RegExp) => {
    const btn = [...host!.querySelectorAll('button')].find((b) => name.test(b.textContent ?? ''));
    expect(btn, String(name)).toBeDefined();
    await act(async () => btn!.click());
  };

  it('recharge opens the top-up checkout and reports the click', async () => {
    await mount([make('a', { cta: { kind: 'recharge' } })]);
    await click(/^Recharge$/);
    expect(openTopupCheckout).toHaveBeenCalledTimes(1);
    expect(reported()).toContain('a:clicked');
  });

  it('plans goes to the subscription page for a dentist who has no plan', async () => {
    await mount([make('a', { cta: { kind: 'plans', label: { en: 'See offers', ar: 'العروض' } } })]);
    await click(/^See offers$/);
    expect(path()).toBe('/subscription');
    expect(openRenewCheckout).not.toHaveBeenCalled();
  });

  it('plans opens the renew pop-up, right where the dentist is, when they are on a plan', async () => {
    useSession.setState({ licence: { quota: { isTrial: false } } as never });
    await mount([make('a', { cta: { kind: 'plans', label: { en: 'See offers', ar: 'العروض' } } })]);
    const before = path();
    await click(/^See offers$/);
    expect(openRenewCheckout).toHaveBeenCalledTimes(1);
    expect(path()).toBe(before);
  });

  it('invite opens the invite dialog (and is left out when invites are off)', async () => {
    await mount([make('a', { cta: { kind: 'invite' } })]);
    await click(/^Invite a colleague$/);
    expect(document.querySelector('[data-testid="invite-dialog"]')).not.toBeNull();
    expect(invite.refresh).toHaveBeenCalled();
    act(() => root?.unmount());
    host?.remove();
    invite = { ...invite, visible: false };
    await mount([make('a', { cta: { kind: 'invite' } })]);
    expect([...host!.querySelectorAll('button')].some((b) => /Invite/.test(b.textContent ?? ''))).toBe(false);
  });

  it('a link opens in a new tab without giving the page away; anything but https has no button', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await mount([make('a', { cta: { kind: 'link', url: 'https://example.com/offer', label: { en: 'Open offer', ar: 'افتح' } } })]);
    await click(/^Open offer$/);
    expect(open).toHaveBeenCalledWith('https://example.com/offer', '_blank', 'noopener,noreferrer');
    act(() => root?.unmount());
    host?.remove();
    for (const url of ['javascript:alert(1)', 'http://example.com', 'data:text/html,x']) {
      await mount([make('b', { cta: { kind: 'link', url, label: { en: 'Open offer', ar: 'افتح' } } })]);
      expect([...host!.querySelectorAll('button')].some((b) => /Open offer/.test(b.textContent ?? ''))).toBe(false);
      act(() => root?.unmount());
      host?.remove();
    }
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('pop-up', () => {
  it('appears shortly after the page, once; closing it is final and tells the server', async () => {
    await mount([make('p', { display: 'popup' })]);
    expect(popup()).toBeNull();
    await tick(POPUP_DELAY_MS + 50);
    expect(popup()!.textContent).toContain('Title p');
    expect(popup()!.textContent).toContain('Body p');
    await act(async () => [...popup()!.querySelectorAll('button')].find((b) => /Got it/.test(b.textContent ?? ''))!.click());
    expect(reported()).toContain('p:dismissed');
    expect(popup()).toBeNull();
    await tick(5000);
    expect(popup()).toBeNull();
    expect(useAnnouncements.getState().popupShown).toEqual(['p']);
  });

  it('is never shown again after a reload (it is remembered as shown)', async () => {
    await mount([make('p', { display: 'popup', dismissible: false })], '/', { popupShown: ['p'] });
    await tick(5000);
    expect(popup()).toBeNull();
  });

  it('never more than one pop-up per app session; the second waits for the next session', async () => {
    await mount([make('p1', { display: 'popup', deliveredAt: 2 }), make('p2', { display: 'popup', deliveredAt: 1 })]);
    await tick(POPUP_DELAY_MS + 50);
    expect(popup()!.textContent).toContain('Title p1');
    await act(async () => [...popup()!.querySelectorAll('button')].find((b) => /Got it/.test(b.textContent ?? ''))!.click());
    await tick(10_000);
    expect(popup()).toBeNull();
    // a new session (page load): the second one comes
    act(() => root?.unmount());
    host?.remove();
    useAnnouncements.setState({ popupThisSession: false });
    await mount([make('p2', { display: 'popup', deliveredAt: 1 })], '/', { popupShown: ['p1'], popupThisSession: false });
    await tick(POPUP_DELAY_MS + 50);
    expect(popup()!.textContent).toContain('Title p2');
  });

  it('waits until the dentist leaves the case editor', async () => {
    await mount([make('p', { display: 'popup' })], '/cases/abc/photos');
    await tick(10_000);
    expect(popup()).toBeNull();
    await act(async () => navigateTo('/'));
    await tick(POPUP_DELAY_MS + 50);
    expect(popup()).not.toBeNull();
  });

  it('never opens on top of another dialog: it waits until that one is closed', async () => {
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    other.setAttribute('data-fake-dialog', '');
    document.body.appendChild(other);
    await mount([make('p', { display: 'popup' })]);
    await act(async () => void (await Promise.resolve()));
    await tick(10_000);
    expect(popup()).toBeNull();
    await act(async () => other.remove());
    await act(async () => void (await Promise.resolve()));
    await tick(POPUP_DELAY_MS + 50);
    expect(popup()).not.toBeNull();
  });

  it('a pop-up button works like the banner button and closes the pop-up', async () => {
    await mount([make('p', { display: 'popup', cta: { kind: 'recharge' } })]);
    await tick(POPUP_DELAY_MS + 50);
    await act(async () => [...popup()!.querySelectorAll('button')].find((b) => /^Recharge$/.test(b.textContent ?? ''))!.click());
    expect(openTopupCheckout).toHaveBeenCalledTimes(1);
    expect(reported()).toContain('p:clicked');
    expect(popup()).toBeNull();
  });

  it('a pop-up the owner made non-dismissible is only hidden, not marked dismissed', async () => {
    await mount([make('p', { display: 'popup', dismissible: false })]);
    await tick(POPUP_DELAY_MS + 50);
    await act(async () => [...popup()!.querySelectorAll('button')].find((b) => /Got it/.test(b.textContent ?? ''))!.click());
    expect(reported().filter((r) => r.endsWith('dismissed'))).toEqual([]);
    expect(popup()).toBeNull();
  });

  it('a gift message says how many cases were added', async () => {
    await mount([make('g', { display: 'popup', gift: { credits: 2 } })]);
    await tick(POPUP_DELAY_MS + 50);
    expect(popup()!.textContent).toContain('2 free cases were added to your credits.');
  });
});

describe('Arabic', () => {
  it('shows the Arabic words, right to left, with Arabic default button wording', async () => {
    await i18n.changeLanguage('ar');
    await mount([make('a', { cta: { kind: 'recharge' }, gift: { credits: 1 } })]);
    const b = banner()!;
    expect(b.getAttribute('dir')).toBe('rtl');
    expect(b.getAttribute('lang')).toBe('ar');
    expect(b.textContent).toContain('عنوان a');
    expect(b.textContent).toContain('نص a');
    expect(b.textContent).toContain('اشحن الرصيد');
    expect(b.textContent).toContain('أُضيفت حالة مجانية واحدة إلى رصيدك.');
    expect(b.textContent).not.toContain('Title a');
    expect(host!.querySelector('button[aria-label="إخفاء هذه الرسالة"]')).not.toBeNull();
  });

  it('a pop-up in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount([make('p', { display: 'popup' })]);
    await tick(POPUP_DELAY_MS + 50);
    expect(popup()!.textContent).toContain('عنوان p');
    expect(popup()!.textContent).toContain('فهمت');
    expect(popup()!.querySelector('[dir="rtl"]')).not.toBeNull();
  });
});
