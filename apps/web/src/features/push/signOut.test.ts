// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createSessionStore, defaultSessionDeps, type SessionDeps } from '@/features/auth/session';
import { memoryMeta } from '@/test/memoryMeta';

const forget = vi.hoisted(() => ({ forgetForSignOut: vi.fn(async () => undefined) }));
vi.mock('./store', () => ({ usePush: { getState: () => forget } }));

function setup(over: Partial<SessionDeps> = {}) {
  const order: string[] = [];
  const deps: SessionDeps = {
    meta: memoryMeta({}),
    api: {
      login: vi.fn(),
      register: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(async () => void order.push('server-logout')),
    },
    publicJwk: undefined,
    now: () => Date.now(),
    openUserDb: vi.fn(async () => undefined),
    claimLegacy: vi.fn(async () => undefined),
    closeUserDb: vi.fn(),
    setAccessToken: vi.fn((t: string | null) => void order.push(t === null ? 'token-dropped' : 'token-set')),
    wait: vi.fn(async () => undefined),
    ...over,
  };
  return { store: createSessionStore(deps), deps, order };
}

describe('signing out removes this phone from the account first', () => {
  it('sends the removal while the session pass still works: before the server sign-out and before the token is dropped', async () => {
    const { store, order } = setup({
      forgetPush: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 5));
        order.push('push-removed');
      }),
    });
    await store.getState().logout();
    expect(order.indexOf('push-removed')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('push-removed')).toBeLessThan(order.indexOf('server-logout'));
    expect(order.indexOf('push-removed')).toBeLessThan(order.indexOf('token-dropped'));
  });

  it('runs together with the shared-case lock removal, and both finish before the sign-out call', async () => {
    const { store, order } = setup({
      forgetTeamDevice: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 10));
        order.push('team-device-forgotten');
      }),
      forgetPush: vi.fn(async () => void order.push('push-removed')),
    });
    await store.getState().logout();
    expect(order.indexOf('team-device-forgotten')).toBeLessThan(order.indexOf('server-logout'));
    expect(order.indexOf('push-removed')).toBeLessThan(order.indexOf('server-logout'));
  });

  it('signs out anyway when the removal fails', async () => {
    const { store, order } = setup({
      forgetPush: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    await store.getState().logout();
    expect(order).toContain('server-logout');
    expect(order).toContain('token-dropped');
  });

  it('the real sign-out hook removes this phone through the push store', async () => {
    forget.forgetForSignOut.mockClear();
    await defaultSessionDeps.forgetPush!();
    expect(forget.forgetForSignOut).toHaveBeenCalledTimes(1);
  });
});
