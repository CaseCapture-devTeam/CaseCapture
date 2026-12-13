import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@casecapture/shared';

/**
 * Opening the bell marks EVERY unread notice read (on the server too), not just the 30 the device keeps: the badge goes to 0 and stays
 * there through the next refresh, a notice that arrives later shows 1, and no refresh that is still on its way can bring the old count back.
 */

const server = vi.hoisted(() => ({
  rows: [] as { id: string; createdAt: string; readAt: string | null }[],
  calls: [] as Array<{ upTo: string }>,
  /** When set, the "mark" request waits for this promise (it fails if the promise rejects). */
  gate: null as Promise<void> | null,
  /** When set, a list request takes its snapshot now and answers only once this promise is done. */
  listGate: null as Promise<void> | null,
}));
const device = vi.hoisted(() => ({ kv: new Map<string, unknown>(), toast: vi.fn() }));

vi.mock('@/storage/db', async (orig) => ({
  ...(await orig<typeof import('@/storage/db')>()),
  kvGet: async (k: string, d: unknown) => (device.kv.has(k) ? device.kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void device.kv.set(k, v),
}));
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: device.toast }));
vi.mock('./api', () => ({
  billingApi: {
    notifications: async () => {
      const snapshot = [...server.rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => ({ ...r }));
      const wait = server.listGate;
      if (wait) await wait;
      return {
        notifications: snapshot.slice(0, 50).map((r) => ({ id: r.id, type: 'subscription_expiring', data: {}, readAt: r.readAt, createdAt: r.createdAt })),
        unreadCount: snapshot.filter((r) => !r.readAt).length,
      };
    },
    markAllRead: async (upTo: string) => {
      server.calls.push({ upTo });
      if (server.gate) await server.gate;
      for (const r of server.rows) if (!r.readAt && r.createdAt <= upTo) r.readAt = new Date().toISOString();
      return { marked: 0 };
    },
    markRead: async () => {
      throw new Error('the old per-id request must not be used');
    },
  },
}));

import { useBilling } from './store';

const stamp = (i: number) => new Date(Date.UTC(2026, 9, 8, 8, 0, 0) + i * 1000).toISOString();
const addNotice = (i: number) => server.rows.push({ id: `n${String(i).padStart(3, '0')}`, createdAt: stamp(i), readAt: null });
const deferred = () => {
  let release!: () => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    release = res;
    fail = rej;
  });
  return { promise, release, fail };
};

const store = () => useBilling.getState();
const notices = (): NotificationDto[] => store().notifications;

beforeEach(() => {
  device.kv.clear();
  device.toast.mockClear();
  server.rows = [];
  server.calls = [];
  server.gate = null;
  server.listGate = null;
  store().reset();
  useBilling.setState({ notifications: [], unreadCount: 0 });
});

async function sixtyUnread() {
  for (let i = 0; i < 60; i++) addNotice(i);
  await store().loadNotifications();
}

describe('opening the bell with more unread notices than the device keeps', () => {
  it('shows all 60 as unread, though only 30 are on the device', async () => {
    await sixtyUnread();
    expect(notices()).toHaveLength(30);
    expect(store().unreadCount).toBe(60);
  });

  it('sets the badge to 0 at once, sends ONE { all } request, and the badge is still 0 after the next refresh', async () => {
    await sixtyUnread();
    await store().markAllRead();
    expect(store().unreadCount).toBe(0);
    expect(notices().every((n) => n.readAt)).toBe(true);
    expect(server.calls).toHaveLength(1);
    expect(server.rows.every((r) => r.readAt)).toBe(true);

    await store().loadNotifications();
    expect(store().unreadCount).toBe(0);
    await store().loadNotifications();
    expect(store().unreadCount).toBe(0);
  });

  it('marks only up to the newest notice the device has seen: one that arrives afterwards shows 1', async () => {
    await sixtyUnread();
    await store().markAllRead();
    addNotice(61);
    await store().loadNotifications();
    expect(store().unreadCount).toBe(1);
    expect(notices()[0]!.readAt).toBeNull();
    // Opening the bell again takes that one too.
    await store().markAllRead();
    expect(store().unreadCount).toBe(0);
    await store().loadNotifications();
    expect(store().unreadCount).toBe(0);
    expect(server.calls).toHaveLength(2);
  });

  it('does nothing (no request) when there is nothing unread', async () => {
    await store().markAllRead();
    expect(server.calls).toHaveLength(0);
  });
});

describe('a refresh that disagrees while the mark is on its way', () => {
  it('a refresh during the request does not bring the badge back', async () => {
    await sixtyUnread();
    const gate = deferred();
    server.gate = gate.promise;
    const marking = store().markAllRead();
    expect(store().unreadCount).toBe(0);
    // The server has not marked anything yet, so this answer still says 60 unread.
    await store().loadNotifications();
    expect(store().unreadCount).toBe(0);
    expect(notices().every((n) => n.readAt)).toBe(true);
    gate.release();
    await marking;
    expect(store().unreadCount).toBe(0);
    await store().loadNotifications();
    expect(store().unreadCount).toBe(0);
  });

  it('a refresh asked before the request finished, answered after it, does not bring the badge back either', async () => {
    await sixtyUnread();
    const listGate = deferred();
    server.listGate = listGate.promise;
    const loading = store().loadNotifications(); // its snapshot says 60 unread
    await Promise.resolve();
    server.listGate = null;
    await store().markAllRead(); // finishes before the old answer arrives
    expect(store().unreadCount).toBe(0);
    listGate.release();
    await loading;
    expect(store().unreadCount).toBe(0);
    expect(notices().every((n) => n.readAt)).toBe(true);
    // The next answer is the truth again.
    await store().loadNotifications();
    expect(store().unreadCount).toBe(0);
  });

  it('a notice that arrives during the request still counts', async () => {
    await sixtyUnread();
    const gate = deferred();
    server.gate = gate.promise;
    const marking = store().markAllRead();
    addNotice(70);
    await store().loadNotifications();
    expect(store().unreadCount).toBe(1);
    gate.release();
    await marking;
    await store().loadNotifications();
    expect(store().unreadCount).toBe(1);
  });
});

describe('when the request fails (offline)', () => {
  it('puts back the unread marks and the previous count, then tries again the next time', async () => {
    await sixtyUnread();
    const gate = deferred();
    server.gate = gate.promise;
    const marking = store().markAllRead();
    expect(store().unreadCount).toBe(0);
    gate.fail(new Error('offline'));
    await marking;
    expect(store().unreadCount).toBe(60);
    expect(notices().every((n) => !n.readAt)).toBe(true);
    expect(server.rows.every((r) => !r.readAt)).toBe(true);

    // Back online: a refresh keeps the count, and the next opening marks everything.
    server.gate = null;
    await store().loadNotifications();
    expect(store().unreadCount).toBe(60);
    await store().markAllRead();
    expect(store().unreadCount).toBe(0);
    await store().loadNotifications();
    expect(store().unreadCount).toBe(0);
    expect(server.calls).toHaveLength(2);
  });

  it('keeps the ones that were already read, and counts a notice that arrived meanwhile', async () => {
    for (let i = 0; i < 3; i++) addNotice(i);
    server.rows[0]!.readAt = stamp(100);
    await store().loadNotifications();
    expect(store().unreadCount).toBe(2);
    const gate = deferred();
    server.gate = gate.promise;
    const marking = store().markAllRead();
    addNotice(9);
    await store().loadNotifications();
    gate.fail(new Error('offline'));
    await marking;
    expect(store().unreadCount).toBe(3);
    expect(notices().filter((n) => n.readAt).map((n) => n.id)).toEqual(['n000']);
  });
});
