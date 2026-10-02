import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useBilling } from '@/features/billing/store';
import { useSyncStatus } from '@/features/sync/engine';
import { NotificationBell } from '@/features/billing/NotificationBell';
import { PhoneStatus } from './PhoneStatus';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const mockWidth = (phone: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: phone && /max-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
};
/**
 * A matchMedia that does what a browser does with width queries: `px` is a pixel count, `rem` counts the browser's DEFAULT font
 * size (not the page's), which is also what Tailwind's `md` (48rem) breakpoint, and so the side rail, goes by.
 */
const mockViewport = (width: number, defaultFontPx = 16) => {
  const px = (value: string, unit: string) => parseFloat(value) * (unit === 'rem' ? defaultFontPx : 1);
  window.matchMedia = ((q: string) => {
    const max = /max-width:\s*([\d.]+)(px|rem)/.exec(q);
    const min = /min-width:\s*([\d.]+)(px|rem)/.exec(q);
    const matches = !!(max || min) && (!max || width <= px(max[1]!, max[2]!)) && (!min || width >= px(min[1]!, min[2]!));
    return { matches, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false };
  }) as unknown as typeof window.matchMedia;
};
function remount(ui: React.ReactNode) {
  act(() => root?.unmount());
  host?.remove();
  mount(ui);
}
function mount(ui: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useSyncStatus.setState({ pending: 0, syncing: false });
  useBilling.setState({ notifications: [], unreadCount: 0 });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  window.matchMedia = realMatchMedia;
});

describe('PhoneStatus', () => {
  it('on a phone: the quiet sync icon and the borderless bell, side by side, each with a 44px touch box', () => {
    mockWidth(true);
    mount(<PhoneStatus />);
    const box = host!.querySelector('[data-testid="phone-status"]')!;
    const buttons = [...box.querySelectorAll('button')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.getAttribute('data-sync-state')).toBe('synced');
    expect(buttons[0]!.className).toContain('h-11');
    expect(buttons[0]!.className).toContain('min-w-11');
    expect(buttons[1]!.getAttribute('data-bell')).toBe('bare');
    expect(buttons[1]!.className).toContain('size-11');
    // Borderless: no frame, no fill behind the bell.
    const resting = buttons[1]!.className.split(/\s+/).filter((c) => !c.includes(':')); // what it looks like when nothing is hovered or open
    expect(resting.some((c) => c === 'border' || c.startsWith('border-') || c.startsWith('bg-') || c.startsWith('ring'))).toBe(false);
    expect(box.className).toContain('shrink-0');
  });

  it('from 768px up it draws nothing (the rail has both)', () => {
    mockWidth(false);
    mount(<PhoneStatus />);
    expect(host!.querySelector('[data-testid="phone-status"]')).toBeNull();
    expect(host!.querySelector('button')).toBeNull();
  });

  it('the surface tone (page headers) and the dark tone (the navy box) differ only in colour', () => {
    mockWidth(true);
    mount(<PhoneStatus />);
    expect(host!.querySelector('[data-sync-state] > span')!.className).toContain('text-ink-3');
    expect(host!.querySelector('[data-bell]')!.className).toContain('text-ink-2');
    act(() => root?.unmount());
    host!.remove();
    mount(<PhoneStatus tone="onDark" />);
    expect(host!.querySelector('[data-sync-state] > span')!.className).toContain('text-white/75');
    expect(host!.querySelector('[data-bell]')!.className).toContain('text-white');
  });

  it('the bell keeps its unread badge, hung off the corner so the bell stays readable, with a navy ring on the dark box', () => {
    mockWidth(true);
    useBilling.setState({ unreadCount: 3, notifications: [] });
    mount(<PhoneStatus tone="onDark" />);
    const bell = host!.querySelector('[data-bell]')!;
    expect(bell.getAttribute('aria-label')).toContain('3');
    const badge = bell.querySelector<HTMLElement>('span[aria-hidden]')!;
    expect(badge.textContent).toBe('3');
    expect(badge.className).toContain('-top-1.5');
    expect(badge.className).toContain('ring-rail');
    // On a light page header (the surface tone) the badge has no navy ring.
    remount(<PhoneStatus />);
    expect(host!.querySelector('[data-bell] span[aria-hidden]')!.className).not.toContain('ring-rail');
  });

  it('the rail and the round header button keep their own badge position (on the corner of the icon), with no navy ring', () => {
    mockWidth(true);
    useBilling.setState({ unreadCount: 3, notifications: [] });
    for (const variant of ['rail', 'icon'] as const) {
      remount(<NotificationBell variant={variant} />);
      const badge = host!.querySelector<HTMLElement>('button span[aria-hidden]')!;
      expect(badge.textContent, variant).toBe('3');
      expect(badge.classList.contains('-top-1'), variant).toBe(true);
      expect(badge.classList.contains('end-0'), variant).toBe(true);
      expect(badge.classList.contains('-top-1.5'), variant).toBe(false); // that one is the borderless bell's
      expect(badge.classList.contains('-end-2'), variant).toBe(false);
      expect(badge.className, variant).not.toContain('ring-rail');
    }
  });

  it('follows the side rail, not a pixel count: with a larger default font size the cluster shows wherever the bottom bar does', () => {
    // Tailwind's md is 48rem: with the browser's default font at 20px the rail only appears from 960px, so an 800px window still has
    // the bottom bar (and no rail), and there the cluster is the only place for the sync icon and the bell.
    mockViewport(800, 20);
    mount(<PhoneStatus />);
    expect(host!.querySelector('[data-testid="phone-status"]')).not.toBeNull();
    // The usual default font: 800px is a tablet with the rail, and the cluster is not drawn.
    mockViewport(800, 16);
    remount(<PhoneStatus />);
    expect(host!.querySelector('[data-testid="phone-status"]')).toBeNull();
    // The edge itself: 767px is a phone, 768px is not.
    mockViewport(767, 16);
    remount(<PhoneStatus />);
    expect(host!.querySelector('[data-testid="phone-status"]')).not.toBeNull();
    mockViewport(768, 16);
    remount(<PhoneStatus />);
    expect(host!.querySelector('[data-testid="phone-status"]')).toBeNull();
  });
});
