import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const api = vi.hoisted(() => ({ markAllRead: vi.fn(async () => ({ marked: 60 })) }));
vi.mock('./api', () => ({ billingApi: { markAllRead: api.markAllRead, markRead: vi.fn(), notifications: vi.fn() } }));

import { useBilling } from './store';
import { NotificationBell } from './NotificationBell';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  api.markAllRead.mockClear();
  useBilling.getState().reset();
  const notifications = Array.from({ length: 30 }, (_, i) => ({
    id: `n${i}`,
    type: 'subscription_expiring' as const,
    data: {},
    readAt: null,
    createdAt: new Date(Date.UTC(2026, 9, 8, 8, 0, i)).toISOString(),
  })).reverse();
  // 60 unread on the server, 30 of them on the device.
  useBilling.setState({ notifications, unreadCount: 60 });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
});

describe('the bell', () => {
  it('opening it clears the badge and sends one request for everything, not one per notice', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <MemoryRouter>
          <NotificationBell />
        </MemoryRouter>,
      ),
    );
    const bell = host.querySelector('button')!;
    expect(bell.getAttribute('aria-label')).toContain('60');
    expect(bell.querySelector('span[aria-hidden]')!.textContent).toBe('60');

    await act(async () => {
      bell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });

    expect(api.markAllRead).toHaveBeenCalledTimes(1);
    expect(useBilling.getState().unreadCount).toBe(0);
    expect(host.querySelector('button span[aria-hidden]')).toBeNull();
  });
});
