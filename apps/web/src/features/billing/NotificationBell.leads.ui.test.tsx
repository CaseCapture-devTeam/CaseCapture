import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const mocks = vi.hoisted(() => ({ asks: vi.fn(), del: vi.fn(), open: vi.fn() }));
vi.mock('./api', () => ({ billingApi: { markAllRead: vi.fn(async () => ({ marked: 1 })), markRead: vi.fn(), notifications: vi.fn() } }));
vi.mock('@/features/share/api', async (orig) => ({ ...(await orig<typeof import('@/features/share/api')>()), listShareAsks: mocks.asks, deleteShareAsk: mocks.del }));
vi.mock('@/features/share/leads', async (orig) => ({ ...(await orig<typeof import('@/features/share/leads')>()), openLeads: mocks.open }));

import { useBilling } from './store';
import { NotificationBell } from './NotificationBell';
import { describeNotification, noticeTarget } from './logic';
import { notificationText } from './notifications';

let root: Root | null = null;
let host: HTMLElement | null = null;

const lead = (id: string, over: Record<string, unknown> = {}) => ({ id, shareId: 'AbCdEfGhIjKlMnOp', v: 1, q: 'Is the treatment painful, and how long does it take?', phone: '+201012345678', consent: true, at: 1, receivedAt: Date.now() - 300_000, caseName: 'Class II case', ...over });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.asks.mockResolvedValue([{ id: 'a1', shareId: 'AbCdEfGhIjKlMnOp', box: 'locked', createdAt: 1 }]);
  mocks.open.mockResolvedValue([lead('a1')]);
  mocks.del.mockResolvedValue({ ok: true });
  useBilling.getState().reset();
  useBilling.setState({ notifications: [{ id: 'n1', type: 'share_ask', data: {}, readAt: null, createdAt: new Date().toISOString() }], unreadCount: 1 });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
});

async function openBell() {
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
  await act(async () => {
    host!.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
}

describe('a question about a shared case in the bell', () => {
  it('the notice itself is generic ("New question about a shared case") and leads to the cases', () => {
    const n = { id: 'n1', type: 'share_ask' as const, data: {}, readAt: null, createdAt: new Date().toISOString() };
    const view = describeNotification(n, 'en');
    expect(view.kind).toBe('share_ask');
    expect(notificationText(n, i18n.t.bind(i18n), 'en', 2000).title).toBe('New question about a shared case');
    expect(noticeTarget(view)).toBe('/cases');
  });

  it('the dentist\'s device opens the question: the case, the number, the words and "Reply on WhatsApp" with that number', async () => {
    await openBell();
    expect(mocks.open).toHaveBeenCalled();
    const card = document.querySelector('[data-testid="lead-card"]')!;
    expect(card.textContent).toContain('About Class II case');
    expect(card.textContent).toContain('+201012345678');
    expect(card.textContent).toContain('Is the treatment painful');
    const reply = card.querySelector('[data-testid="lead-reply"]') as HTMLAnchorElement;
    expect(reply.textContent).toContain('Reply on WhatsApp');
    expect(reply.href).toBe('https://wa.me/201012345678');
    expect(reply.target).toBe('_blank');
  });

  it('Remove forgets it on the server and takes it off the list', async () => {
    await openBell();
    await act(async () => void (document.querySelector('[data-testid="lead-remove"]') as HTMLElement).click());
    expect(mocks.del).toHaveBeenCalledWith('a1');
    expect(document.querySelector('[data-testid="lead-card"]')).toBeNull();
  });

  it('in Arabic the words are Arabic and the number stays left to right', async () => {
    await i18n.changeLanguage('ar');
    await openBell();
    const card = document.querySelector('[data-testid="lead-card"]')!;
    expect(card.textContent).toContain('عن Class II case');
    expect(card.textContent).toContain('الرد على واتساب');
    expect(card.querySelector('[dir="ltr"]')!.textContent).toContain('+201012345678');
  });

  it('no question notice, no look at the server', async () => {
    useBilling.setState({ notifications: [], unreadCount: 0 });
    await openBell();
    expect(mocks.asks).not.toHaveBeenCalled();
  });
});
