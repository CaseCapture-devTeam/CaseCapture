import { describe, expect, it, vi } from 'vitest';
import { createSyncEngine, type SyncRequest, type SyncResponse } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import type { OutboxRow } from '@/storage/db';
import { createSend } from './send';

const row = (id: string, over: Partial<OutboxRow> = {}): OutboxRow => ({
  id,
  type: 'app_opened',
  at: 1_800_000_000_000,
  data: {},
  attempts: 3,
  lastError: 'old error',
  ...over,
});

const ok = (accepted: string[]): SyncResponse => ({ accepted, licence: 'new-licence-token', notifications: [] });
const deps = (post: (b: SyncRequest) => Promise<SyncResponse>) => ({ post, deviceId: async () => 'device-1', isOnline: () => true });

describe('createSend()', () => {
  it('passes the newest content version from the server along, so the app knows when to download it', async () => {
    const post = vi.fn(async (b: SyncRequest) => ({ ...ok(b.events.map((e) => e.id)), contentVersion: 7 }));
    const res = await createSend(deps(post))([row('a')]);
    expect(res.contentVersion).toBe(7);
  });

  it('passes the owner\'s messages from the server along (and nothing when an older server sends none)', async () => {
    const message = { id: 'm1', display: 'banner', title: { en: 'Hi', ar: 'مرحبا' }, body: { en: 'B', ar: 'ن' }, cta: null, dismissible: true, gift: null, deliveredAt: 1 };
    const withMessages = vi.fn(async (b: SyncRequest) => ({ ...ok(b.events.map((e) => e.id)), announcements: [message] }) as SyncResponse);
    expect((await createSend(deps(withMessages))([row('a')])).announcements).toEqual([message]);
    const older = vi.fn(async (b: SyncRequest) => ok(b.events.map((e) => e.id)));
    expect((await createSend(deps(older))([row('a')])).announcements).toBeUndefined();
  });

  it('posts only the four event fields plus the device id, and returns accepted ids and the fresh licence', async () => {
    const post = vi.fn(async (b: SyncRequest) => ok(b.events.map((e) => e.id)));
    const res = await createSend(deps(post))([row('a'), row('b')]);
    const body = post.mock.calls[0][0];
    expect(body.deviceId).toBe('device-1');
    expect(body.events.map((e) => Object.keys(e).sort())).toEqual([
      ['at', 'data', 'id', 'type'],
      ['at', 'data', 'id', 'type'],
    ]);
    expect(res).toMatchObject({ accepted: ['a', 'b'], licence: 'new-licence-token' });
  });

  it('maps a 422 invalid_event to a rejected id (the poison event), not a failure', async () => {
    const post = vi.fn(async () => {
      throw new ApiError(422, 'invalid_event', 'An event in the batch is not allowed.', {}, 1);
    });
    const res = await createSend(deps(post))([row('a'), row('poison'), row('c')]);
    expect(res).toEqual({ accepted: [], rejected: ['poison'] });
  });

  it('keeps every other failure as a thrown error so the engine retries with backoff', async () => {
    await expect(createSend(deps(async () => Promise.reject(new ApiError(0, 'offline'))))([row('a')])).rejects.toMatchObject({ code: 'offline' });
    await expect(createSend(deps(async () => Promise.reject(new ApiError(500, 'offline'))))([row('a')])).rejects.toBeInstanceOf(ApiError);
    // a 422 that is not about one event (or has no usable index) is not treated as poison
    await expect(createSend(deps(async () => Promise.reject(new ApiError(422, 'validation_failed'))))([row('a')])).rejects.toBeInstanceOf(ApiError);
    await expect(createSend(deps(async () => Promise.reject(new ApiError(422, 'invalid_event', 'x', {}, null))))([row('a')])).rejects.toBeInstanceOf(ApiError);
    await expect(createSend(deps(async () => Promise.reject(new ApiError(422, 'invalid_event', 'x', {}, 9))))([row('a')])).rejects.toBeInstanceOf(ApiError);
  });

  it('does not even try the network while the browser is offline', async () => {
    const post = vi.fn();
    await expect(createSend({ ...deps(post), isOnline: () => false })([row('a')])).rejects.toMatchObject({ code: 'offline' });
    expect(post).not.toHaveBeenCalled();
  });
});

describe('with the shared engine', () => {
  function memoryStore(initial: OutboxRow[]) {
    let rows = [...initial];
    return {
      rows: () => rows,
      peek: async (limit: number) => rows.slice(0, limit),
      remove: async (ids: string[]) => {
        rows = rows.filter((r) => !ids.includes(r.id));
      },
      markAttempt: async () => undefined,
      count: async () => rows.length,
    };
  }

  it('drops the poison event, then sends the rest on the next run', async () => {
    const store = memoryStore([row('a'), row('poison'), row('c')]);
    const post = vi.fn(async (b: SyncRequest) => {
      const bad = b.events.findIndex((e) => e.id === 'poison');
      if (bad >= 0) throw new ApiError(422, 'invalid_event', 'x', {}, bad);
      return ok(b.events.map((e) => e.id));
    });
    const licences: (string | undefined)[] = [];
    const engine = createSyncEngine<OutboxRow>({
      store,
      send: createSend(deps(post)),
      onResult: (r) => void licences.push(r.licence),
    });

    await engine.flush();
    expect(store.rows().map((r) => r.id)).toEqual(['a', 'c']);
    await engine.flush();
    expect(store.rows()).toEqual([]);
    expect(licences.at(-1)).toBe('new-licence-token');
  });
});
