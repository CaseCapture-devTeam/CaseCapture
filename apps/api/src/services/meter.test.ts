import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { USAGE_ANONYMOUS, USAGE_FEATURES, USAGE_METER_FEATURE } from '@casecapture/shared';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';
import { runMigrations } from '../db/migrate.js';
import * as schema from '../db/schema.js';
import type { DbHandle } from '../db/client.js';
import { MemoryFileStorage, newStorageKey } from './files.js';
import { MeteredFileStorage, UsageCollector, currentRequestMeter, meterMiddleware, utcDay } from './meter.js';

interface UsageRow {
  user_id: string;
  day: string;
  feature: string;
  requests: number;
  d1_reads: number;
  d1_writes: number;
  rows_read: number;
  rows_written: number;
  kv_reads: number;
  kv_writes: number;
  kv_deletes: number;
  kv_bytes: number;
  bytes_in: number;
  bytes_out: number;
  cpu_ms: number;
}

const rows = (db: { all: <T>(q: ReturnType<typeof sql>) => Promise<T[]> }) => db.all<UsageRow>(sql`select * from usage_daily order by user_id, day, feature`);
const find = (all: UsageRow[], userId: string, feature: string) => all.find((r) => r.user_id === userId && r.feature === feature);

const EMPTY_LIBRARY = JSON.stringify({ v: 1, templates: [], learned: [], pairs: [], corrections: [] });

async function memoryDb(): Promise<DbHandle> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const handle: DbHandle = { db: drizzle(client, { schema }), kind: 'libsql', client, close: async () => client.close() };
  await runMigrations(handle);
  return handle;
}

describe('the usage meter through real requests', () => {
  it('is OFF by default: a request leaves no tally and no row', async () => {
    const ctx = await createTestContext();
    expect(ctx.meter).toBeUndefined();
    const u = await makeUser(ctx);
    expect((await api(ctx, u.token, '/v1/me/pulse')).status).toBe(200);
    expect(await rows(ctx.db)).toEqual([]);
    await ctx.close();
  });

  it('counts requests, bytes, file-store operations and database statements per dentist and feature', async () => {
    const ctx = await createTestContext({ meter: true });
    const u = await makeUser(ctx);
    const auth = { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' };

    const put = await ctx.app.request('/v1/me/library', { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth, 'Content-Length': String(EMPTY_LIBRARY.length) }, body: EMPTY_LIBRARY });
    expect(put.status).toBe(200);
    await put.text();
    const get = await ctx.app.request('/v1/me/library', { headers: auth });
    expect(get.status).toBe(200);
    const served = (await get.arrayBuffer()).byteLength;
    expect(served).toBeGreaterThan(0);
    await ctx.meter!.flush();

    const library = find(await rows(ctx.db), u.id, 'library')!;
    expect(library).toBeDefined();
    expect(library.day).toBe(utcDay(ctx.now()));
    expect(library.requests).toBe(2);
    expect(library.bytes_in).toBe(EMPTY_LIBRARY.length);
    expect(library.bytes_out).toBeGreaterThan(served - 1);
    expect(library.kv_writes).toBe(1);
    expect(library.kv_reads).toBe(1);
    expect(library.kv_bytes).toBeGreaterThan(0);
    expect(library.d1_reads + library.d1_writes).toBeGreaterThanOrEqual(1);
    expect(library.d1_writes).toBeGreaterThanOrEqual(1);
    // the fake D1 reports rows like the real one does
    expect(library.rows_written).toBeGreaterThanOrEqual(1);
    expect(library.rows_read).toBeGreaterThanOrEqual(1);
    expect(library.cpu_ms).toBe(0);
    // the memory store really holds what the route kept (the wrapper changed nothing)
    expect(ctx.storage.files.size).toBe(1);
    await ctx.close();
  });

  it('files a request nobody is signed in for under "-", and a console call under "console"', async () => {
    const ctx = await createTestContext({ meter: true });
    expect((await api(ctx, null, '/v1/plans')).status).toBe(200);
    expect((await api(ctx, null, '/v1/me/pulse')).status).toBe(401);
    const admin = await makeUser(ctx, 'owner');
    expect((await api(ctx, admin.token, '/v1/admin/overview')).status).toBe(200);
    await ctx.meter!.flush();
    const all = await rows(ctx.db);
    expect(find(all, USAGE_ANONYMOUS, 'payments')?.requests).toBe(1);
    expect(find(all, USAGE_ANONYMOUS, 'live')?.requests).toBe(1);
    expect(find(all, admin.id, 'console')?.requests).toBe(1);
    await ctx.close();
  });

  it('stores only numbers, a day, a dentist id and a feature word: no path and no id of anything else', async () => {
    const ctx = await createTestContext({ meter: true });
    const u = await makeUser(ctx);
    await api(ctx, u.token, '/v1/team-cases/AbCdEfGh12345678/body');
    await api(ctx, u.token, '/v1/patient-pages/AbCdEfGh12345678');
    await api(ctx, null, '/v1/public/share/AbCdEfGh12345678');
    await api(ctx, u.token, '/v1/me/pulse?secret=1');
    await ctx.meter!.flush();
    const all = await rows(ctx.db);
    expect(all.length).toBeGreaterThan(2);
    const allowed = new Set<string>([...USAGE_FEATURES, USAGE_METER_FEATURE]);
    for (const row of all) {
      expect(allowed.has(row.feature)).toBe(true);
      expect(row.user_id === USAGE_ANONYMOUS || row.user_id === u.id).toBe(true);
      expect(row.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const text = JSON.stringify(all);
    expect(text).not.toContain('AbCdEfGh12345678');
    expect(text).not.toContain('/v1');
    expect(text).not.toContain('secret');
    // the table has no column that could hold text beyond those three
    const columns = await ctx.db.all<{ name: string; type: string }>(sql`select name, type from pragma_table_info('usage_daily')`);
    expect(columns.filter((c) => c.type.toLowerCase() === 'text').map((c) => c.name)).toEqual(['user_id', 'day', 'feature']);
    await ctx.close();
  });

  it('flushes once for everything that waits, and what a second flush writes adds to the same rows', async () => {
    const ctx = await createTestContext({ meter: true });
    const u = await makeUser(ctx);
    const batch = vi.spyOn(ctx.db, 'batch');
    await api(ctx, u.token, '/v1/me/pulse');
    await api(ctx, u.token, '/v1/me/pulse');
    await api(ctx, u.token, '/v1/me');
    expect(await rows(ctx.db)).toEqual([]);
    expect(ctx.meter!.size).toBe(2);

    await ctx.meter!.flush();
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0]![0] as unknown as unknown[]).length).toBe(2);
    let all = await rows(ctx.db);
    expect(find(all, u.id, 'live')?.requests).toBe(2);
    expect(find(all, u.id, 'account')?.requests).toBe(1);
    // the meter's own work is kept as a row of its own, written with the next flush
    expect(find(all, USAGE_ANONYMOUS, USAGE_METER_FEATURE)).toBeUndefined();

    await api(ctx, u.token, '/v1/me/pulse');
    await ctx.meter!.flush();
    all = await rows(ctx.db);
    expect(find(all, u.id, 'live')?.requests).toBe(3);
    expect(find(all, u.id, 'account')?.requests).toBe(1);
    const own = find(all, USAGE_ANONYMOUS, USAGE_METER_FEATURE)!;
    expect(own.requests).toBe(1);
    expect(own.d1_writes).toBe(2);
    expect(own.rows_written).toBeGreaterThanOrEqual(2);
    await ctx.close();
  });

  it('writes after the answer, at most once a minute (the flush is handed to the runtime, never run inside the request)', async () => {
    const tasks: Promise<unknown>[] = [];
    const ctx = await createTestContext({ meter: true, defer: (t) => tasks.push(t) });
    const u = await makeUser(ctx);
    await api(ctx, u.token, '/v1/me/pulse');
    expect(tasks).toHaveLength(0);
    ctx.advance(30_000);
    await api(ctx, u.token, '/v1/me/pulse');
    expect(tasks).toHaveLength(0);
    ctx.advance(31_000);
    await api(ctx, u.token, '/v1/me/pulse');
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    expect(find(await rows(ctx.db), u.id, 'live')?.requests).toBe(3);
    // a minute must pass again
    await api(ctx, u.token, '/v1/me/pulse');
    expect(tasks).toHaveLength(1);
    await ctx.close();
  });
});

describe('the collector', () => {
  it('flushes at once when more than maxKeys keys wait, even before a minute passed', async () => {
    const handle = await memoryDb();
    const collector = new UsageCollector({ db: handle.db, now: () => 1_000, maxKeys: 2 });
    collector.add('a', '2026-10-12', 'live', { requests: 1 });
    collector.add('b', '2026-10-12', 'live', { requests: 1 });
    expect(collector.due()).toBe(false);
    collector.add('c', '2026-10-12', 'live', { requests: 1 });
    expect(collector.due()).toBe(true);
    await collector.flush();
    expect(collector.due()).toBe(false);
    expect(await rows(handle.db)).toHaveLength(3);
    await handle.close();
  });

  it('sends at most 100 rows in one batch', async () => {
    const handle = await memoryDb();
    const collector = new UsageCollector({ db: handle.db, now: () => 1_000 });
    for (let i = 0; i < 230; i += 1) collector.add(`u${i}`, '2026-10-12', 'live', { requests: 1 });
    const batch = vi.spyOn(handle.db, 'batch');
    await collector.flush();
    expect(batch.mock.calls.map((c) => (c[0] as unknown as unknown[]).length)).toEqual([100, 100, 30]);
    expect(await rows(handle.db)).toHaveLength(230);
    await handle.close();
  });

  it('keeps the counts when the database refuses, and writes them with the next flush', async () => {
    const handle = await memoryDb();
    const collector = new UsageCollector({ db: handle.db, now: () => 1_000 });
    collector.add('a', '2026-10-12', 'live', { requests: 4, bytesOut: 10 });
    const batch = vi.spyOn(handle.db, 'batch').mockRejectedValueOnce(new Error('boom'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await collector.flush();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    expect(await rows(handle.db)).toEqual([]);
    expect(collector.size).toBe(1);
    collector.add('a', '2026-10-12', 'live', { requests: 1 });
    await collector.flush();
    batch.mockRestore();
    const row = find(await rows(handle.db), 'a', 'live')!;
    expect(row.requests).toBe(5);
    expect(row.bytes_out).toBe(10);
    await handle.close();
  });

  it('two flushes at once share one run', async () => {
    const handle = await memoryDb();
    const collector = new UsageCollector({ db: handle.db, now: () => 1_000 });
    collector.add('a', '2026-10-12', 'live', { requests: 1 });
    const batch = vi.spyOn(handle.db, 'batch');
    await Promise.all([collector.flush(), collector.flush()]);
    expect(batch).toHaveBeenCalledTimes(1);
    await handle.close();
  });
});

describe('who a count belongs to', () => {
  it('keeps two requests that interleave in one isolate apart', async () => {
    const handle = await memoryDb();
    const collector = new UsageCollector({ db: handle.db, now: () => Date.now() });
    const storage = new MeteredFileStorage(new MemoryFileStorage());
    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', meterMiddleware(collector, { now: () => Date.now() }));
    app.use('*', async (c, next) => {
      c.set('userId', c.req.header('x-user') ?? '');
      await next();
    });
    app.get('/v1/me/library', async (c) => {
      const key = newStorageKey();
      const times = Number(c.req.query('n'));
      for (let i = 0; i < times; i += 1) {
        await storage.put(key, new Uint8Array(10), 'application/json');
        await new Promise((r) => setTimeout(r, 1));
      }
      return c.text('ok');
    });
    const call = (user: string, n: number) => Promise.resolve(app.request(`/v1/me/library?n=${n}`, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'x-user': user } })).then((r) => r.text());
    await Promise.all([call('alice', 3), call('bob', 5), call('alice', 1)]);
    await collector.flush();
    const all = await rows(handle.db);
    expect(find(all, 'alice', 'library')).toMatchObject({ requests: 2, kv_writes: 4, kv_bytes: 40 });
    expect(find(all, 'bob', 'library')).toMatchObject({ requests: 1, kv_writes: 5, kv_bytes: 50 });
    await handle.close();
  });

  it('counts nothing outside a request (the cron, a plain service) and never throws there', async () => {
    expect(currentRequestMeter()).toBeUndefined();
    const storage = new MeteredFileStorage(new MemoryFileStorage());
    const key = newStorageKey();
    await storage.put(key, new Uint8Array(3), 'x');
    expect((await storage.get(key))?.length).toBe(3);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
  });

  it('counts work that runs after the answer (a waitUntil task) for the same request', async () => {
    const handle = await memoryDb();
    const collector = new UsageCollector({ db: handle.db, now: () => Date.now() });
    const storage = new MeteredFileStorage(new MemoryFileStorage());
    const app = new Hono<{ Variables: { userId: string } }>();
    app.use('*', meterMiddleware(collector, { now: () => Date.now() }));
    let later: Promise<unknown> = Promise.resolve();
    app.get('/v1/me/pulse', (c) => {
      c.set('userId', 'alice');
      later = (async () => {
        await new Promise((r) => setTimeout(r, 5));
        await storage.delete(newStorageKey());
      })();
      return c.text('ok');
    });
    await (await app.request('/v1/me/pulse')).text();
    await later;
    await collector.flush();
    expect(find(await rows(handle.db), 'alice', 'live')).toMatchObject({ requests: 1, kv_deletes: 1 });
    await handle.close();
  });
});
