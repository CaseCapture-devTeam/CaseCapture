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

  it('words the round-7 notices and sends each to the right place (turn and suggested: Overview; mention: the comments of that stage)', async () => {
    const ID = 'AbCd_fGh-JkLmNoP';
    const at = (i: number) => new Date(Date.UTC(2026, 9, 8, 9, 0, i)).toISOString();
    useBilling.setState({
      unreadCount: 3,
      notifications: [
        { id: 'a', type: 'shared_suggested', data: { teamCaseId: ID, fromName: 'Nour' }, readAt: null, createdAt: at(3) },
        { id: 'b', type: 'shared_mention', data: { teamCaseId: ID, fromName: 'Sara', stageId: 'p:1' }, readAt: null, createdAt: at(2) },
        { id: 'c', type: 'shared_turn', data: { teamCaseId: ID, fromName: 'Omar' }, readAt: null, createdAt: at(1) },
      ] as never,
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<MemoryRouter><NotificationBell /></MemoryRouter>));
    await act(async () => {
      host!.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    const rows = [...document.body.querySelectorAll<HTMLAnchorElement>('a[href^="/cases/shared"]')].map((a) => [a.getAttribute('href'), a.textContent]);
    expect(rows.map((r) => r[0])).toEqual([`/cases/shared/${ID}?tab=overview`, `/cases/shared/${ID}?tab=journey&comments=p:1`, `/cases/shared/${ID}?tab=overview`]);
    expect(rows[0]![1]).toContain('Dr Nour suggests adding a colleague to your case.');
    expect(rows[1]![1]).toContain('Dr Sara mentioned you in a comment.');
    expect(rows[2]![1]).toContain("It's your turn. Dr Omar finished a stage on a shared case.");
  });
});
