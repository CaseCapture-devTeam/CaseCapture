import { describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@casecapture/shared';
import { createNotificationHandler, notificationText } from './notifications';

const n = (id: string, type: NotificationDto['type'], over: Partial<NotificationDto> = {}): NotificationDto => ({
  id,
  type,
  data: {},
  readAt: null,
  createdAt: `2026-10-01T00:00:0${id.length}.000Z`,
  ...over,
});

function setup() {
  const seen = new Set<string>();
  const deps = {
    seen: { has: (id: string) => seen.has(id), add: (ids: string[]) => ids.forEach((i) => seen.add(i)) },
    refreshSession: vi.fn(async () => undefined),
    refreshBilling: vi.fn(async () => undefined),
    announce: vi.fn(),
  };
  return { deps, handle: createNotificationHandler(deps) };
}

describe('when notifications arrive', () => {
  it('an approval refreshes the licence and the plan screens, and shows a message', async () => {
    const { deps, handle } = setup();
    expect(await handle([n('a', 'payment_approved')])).toBe(1);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
    expect(deps.refreshBilling).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledTimes(1);
  });

  it('a rejection shows a message but does not touch the licence', async () => {
    const { deps, handle } = setup();
    await handle([n('a', 'payment_rejected')]);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(deps.refreshSession).not.toHaveBeenCalled();
  });

  it('the same notification (sync sends unread ones again and again) is handled only once', async () => {
    const { deps, handle } = setup();
    await handle([n('a', 'payment_approved')]);
    expect(await handle([n('a', 'payment_approved')])).toBe(0);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledTimes(1);
  });

  it('two overlapping calls (sync and the bell) do not double up', async () => {
    const { deps, handle } = setup();
    await Promise.all([handle([n('a', 'payment_approved')]), handle([n('a', 'payment_approved')])]);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('already-read notifications are ignored', async () => {
    const { deps, handle } = setup();
    expect(await handle([n('a', 'payment_approved', { readAt: '2026-10-01T01:00:00Z' })])).toBe(0);
    expect(deps.refreshSession).not.toHaveBeenCalled();
  });

  it('never buries the screen: at most the two newest messages, but every approval still refreshes once', async () => {
    const { deps, handle } = setup();
    await handle([n('a', 'payment_rejected'), n('bb', 'payment_approved'), n('ccc', 'payment_approved')]);
    expect(deps.announce).toHaveBeenCalledTimes(2);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('a failing refresh does not break the handler', async () => {
    const { deps, handle } = setup();
    deps.refreshSession.mockRejectedValueOnce(new Error('offline'));
    await expect(handle([n('a', 'payment_approved')])).resolves.toBe(1);
    expect(deps.refreshBilling).toHaveBeenCalled();
  });
});

describe('notificationText()', () => {
  // A stand-in for i18next's t(): shows the key and the values it was given.
  const t = ((key: string, o?: Record<string, unknown>) => `${key}${o ? ':' + JSON.stringify(o) : ''}`) as never;

  it('approved plan → "active until {date}"', () => {
    const r = notificationText({ type: 'payment_approved', data: { kind: 'plan', name: { en: 'Pro', ar: 'برو' }, endsAt: '2026-11-01T00:00:00Z' } }, t, 'en');
    expect(r.title).toContain('notice.planActive');
    expect(r.title).toContain('"name":"Pro"');
  });
  it('approved pack → "+5 cases added"', () => {
    const r = notificationText({ type: 'payment_approved', data: { kind: 'pack', cases: 5 } }, t, 'en');
    expect(r.title).toBe('notice.packAdded:{"count":5}');
  });
  it('rejected → the reason goes in the body', () => {
    const r = notificationText({ type: 'payment_rejected', data: { name: { en: 'Pro', ar: 'برو' }, note: 'Amount did not match' } }, t, 'en');
    expect(r.body).toBe('Amount did not match');
  });
});
