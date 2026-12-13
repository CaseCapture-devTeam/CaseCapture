import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import type { D1Meter } from '../db/d1.js';
import { createD1Db } from '../db/d1.js';
import * as schema from '../db/schema.js';
import { runMigrations } from '../db/migrate.js';
import type { DbHandle } from '../db/client.js';
import { fakeD1 } from '../test/fakeD1.js';
import { createTestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';
import { body, hist, postIssues, report } from '../test/issuesHelpers.js';
import { pruneIssues, weeklyIssueLine } from './issues.js';

/**
 * What the Issues endpoints cost, in Cloudflare D1 calls (a whole `batch` is ONE call; the free plan allows about 50 per request). A device sends from the background of every
 * dentist's app, so receiving must stay at ONE call whatever the size of the send. The staff check in front of a console route is `AUTH` (one call).
 */
const meter: D1Meter = { calls: 0 };
const AUTH = 1;

async function calls(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

describe('what the Issues endpoints cost, in Cloudflare D1 calls', () => {
  it('receiving is 1 call for one report, for ten reports with tallies, and for a repeat; a refused body is 0', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const dentist = await makeUser(ctx);
    const today = new Date(ctx.now()).toISOString().slice(0, 10);
    expect(await calls(() => postIssues(ctx, dentist.token, body()))).toEqual({ calls: 1, status: 200 });
    const big = body({
      reports: Array.from({ length: 10 }, (_, i) => report({ signature: `sig.number${i}` })),
      tallies: [{ day: today, kinds: { upload: { n: 5, failed: 1, slow: 0, hist: hist([1, 5]), codes: { '503': 1 } }, list: { n: 5, failed: 0, slow: 0, hist: hist([1, 5]), codes: {} } } }],
    });
    expect(await calls(() => postIssues(ctx, dentist.token, big))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => postIssues(ctx, dentist.token, big))).toEqual({ calls: 1, status: 200 });
    expect(await calls(() => postIssues(ctx, dentist.token, { ...body(), extra: true }))).toEqual({ calls: 0, status: 422 });
    expect(await calls(() => postIssues(ctx, null, body()))).toEqual({ calls: 0, status: 401 });
    ctx.close();
  });

  it('the console: list 1, a group 1, the overview 1 (2 when it names a worst place), a drill-down 1, the CSV 2, a change 3', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx);
    await postIssues(ctx, dentist.token, body());
    const own = async (path: string, init?: { method?: string; body?: unknown }) => {
      const r = await calls(() => api(ctx, owner.token, path, init));
      return { status: r.status, own: r.calls - AUTH };
    };
    expect(await own('/v1/admin/issues')).toEqual({ status: 200, own: 1 });
    expect(await own('/v1/admin/issues/sync.slow.send')).toEqual({ status: 200, own: 1 });
    expect(await own('/v1/admin/issues/overview')).toEqual({ status: 200, own: 1 });
    expect(await own('/v1/admin/issues/drill?dim=provider&value=1')).toEqual({ status: 200, own: 1 });
    expect(await own('/v1/admin/issues/export')).toEqual({ status: 200, own: 2 });
    expect(await own('/v1/admin/issues/sync.slow.send', { method: 'PATCH', body: { status: 'watching' } })).toEqual({ status: 200, own: 3 });
    ctx.close();
  });

  it('naming a worst place costs one more call (the overview is then 2)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'owner');
    const day = new Date(ctx.now()).toISOString().slice(0, 10);
    const put = (device: string, userId: string, n: number, failed: number, asn: number) =>
      ctx.db.run(sql`insert into issue_request_stats (device_id, day, kind, user_id, n, failed, slow, hist, codes, asn, as_org, updated_at) values (${device}, ${day}, 'upload', ${userId}, ${n}, ${failed}, 0, '[]', '{"timed_out":4}', ${asn}, 'X', 1)`);
    for (let i = 0; i < 3; i++) await put(`bad${i}`, (await makeUser(ctx)).id, 50, 10, 36935);
    for (let i = 0; i < 3; i++) await put(`ok${i}`, (await makeUser(ctx)).id, 100, 0, 8452);
    const r = await calls(() => api(ctx, owner.token, '/v1/admin/issues/overview'));
    expect(r).toEqual({ calls: AUTH + 2, status: 200 });
    ctx.close();
  });

  it('the daily clean-up is 1 call and the weekly e-mail line is 1 call', async () => {
    const client = createClient({ url: ':memory:' });
    await client.execute('PRAGMA foreign_keys = ON');
    const db = drizzle(client, { schema });
    const handle: DbHandle = { db, kind: 'libsql', close: async () => client.close() };
    await runMigrations(handle);
    const m: D1Meter = { calls: 0 };
    const d1 = createD1Db(fakeD1(client), m);
    await pruneIssues(d1, Date.now());
    expect(m.calls).toBe(1);
    m.calls = 0;
    await weeklyIssueLine(d1, Date.now());
    expect(m.calls).toBe(1);
    client.close();
  });
});
