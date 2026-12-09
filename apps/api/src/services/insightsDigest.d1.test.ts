import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createD1Db, type D1Meter } from '../db/d1.js';
import type { DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import * as schema from '../db/schema.js';
import { users } from '../db/schema.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { fakeD1 } from '../test/fakeD1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { seedInsightsFixture } from '../test/insightsFixture.js';
import { CapturingMailer } from './mailer.js';
import { runWeeklyDigest } from './insightsDigest.js';

/** Sunday 4 Oct 2026, 05:00 UTC = 08:00 in Cairo (summer time). */
const SUNDAY_8 = Date.UTC(2026, 9, 4, 5, 0, 0);

/**
 * Cloudflare's free plan allows about 50 D1 calls per request or cron run (a whole `batch` counts as ONE). The weekly e-mail is built to need only
 * a handful, and the number does not grow with the number of owners: the owners are read inside the claim batch and every send is one mail call.
 */
describe('what the weekly e-mail costs, in Cloudflare D1 calls (cron run)', () => {
  let client: Client;
  let db: DbHandle['db'];
  let d1: DbHandle['db'];
  const meter: D1Meter = { calls: 0 };
  const config = { APP_URL: 'https://app.example' };
  let mailer: CapturingMailer;

  beforeEach(async () => {
    client = createClient({ url: ':memory:' });
    await client.execute('PRAGMA foreign_keys = ON');
    db = drizzle(client, { schema });
    const handle: DbHandle = { db, kind: 'libsql', close: async () => client.close() };
    await runMigrations(handle);
    d1 = createD1Db(fakeD1(client), meter);
    mailer = new CapturingMailer();
  });
  afterEach(() => client.close());

  let serial = 0;
  const owners = async (n: number) => {
    for (let i = 0; i < n; i++) {
      serial += 1;
      await db.insert(users).values({ name: `Owner ${serial}`, email: `owner${serial}@example.com`, phone: `+2010000${String(1000 + serial)}`, passwordHash: 'x', role: 'owner' });
    }
  };
  const run = async (now: number, opts?: { force?: boolean }) => {
    meter.calls = 0;
    const result = await runWeeklyDigest({ db: d1, mailer, config }, now, opts);
    return { result, calls: meter.calls };
  };

  it('a run that sends is six calls for 1 owner and for 6: setting, the numbers (2), the issue line, the claim with the owners, the audit row', async () => {
    await seedInsightsFixture(db);
    await owners(1);
    const one = await run(SUNDAY_8);
    expect(one.result.sent).toBe(1);
    expect(one.calls).toBe(6);
    // the same run next week with more owners
    await owners(5);
    const six = await run(SUNDAY_8 + 7 * 86_400_000);
    expect(six.result.sent).toBe(6);
    expect(six.calls).toBe(6);
    expect(mailer.sent).toHaveLength(7);
  });

  it('a run at the wrong hour or day costs nothing', async () => {
    await owners(2);
    expect(await run(SUNDAY_8 + 3_600_000)).toEqual({ result: { sent: 0, skipped: 'not_time', delivered: true }, calls: 0 });
    expect(await run(SUNDAY_8 + 86_400_000)).toMatchObject({ calls: 0 });
  });

  it('a run for a week that was already sent, or while switched off, is one call', async () => {
    await owners(2);
    await run(SUNDAY_8);
    expect(await run(SUNDAY_8)).toEqual({ result: { sent: 0, skipped: 'already_sent', delivered: true }, calls: 1 });
    await client.execute(`update app_settings set value = '{"enabled":false,"lastWeek":null,"lastSentAt":null}' where key = 'insights_digest'`);
    expect(await run(SUNDAY_8 + 7 * 86_400_000)).toEqual({ result: { sent: 0, skipped: 'disabled', delivered: true }, calls: 1 });
  });

  it('a run with nobody to send to reads the numbers, the issue line and the claim, then stops (5 calls) and claims nothing', async () => {
    expect(await run(SUNDAY_8)).toEqual({ result: { sent: 0, skipped: 'no_owners', delivered: true }, calls: 5 });
    const rows = await client.execute(`select count(*) as n from app_settings where key = 'insights_digest'`);
    expect(Number(rows.rows[0]!.n)).toBe(0);
  });

  it('a run where every send fails still takes 6 calls (the claim is given back inside the audit batch)', async () => {
    await owners(3);
    mailer.failWhen = () => true;
    expect(await run(SUNDAY_8)).toMatchObject({ result: { sent: 0, skipped: null }, calls: 6 });
  });
});

describe('what the digest routes cost, in Cloudflare D1 calls (a request, sign-in check included)', () => {
  const meter: D1Meter = { calls: 0 };
  let ctx: TestContext;
  let owner: Awaited<ReturnType<typeof makeUser>>;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    owner = await makeUser(ctx, 'owner');
    await seedInsightsFixture(ctx.db);
  });
  afterAll(() => ctx.close());

  const call = async (path: string, init: { method?: string; body?: unknown } = {}) => {
    meter.calls = 0;
    const res = await api(ctx, owner.token, path, init);
    return { res, calls: meter.calls };
  };

  it('GET status, PUT switch and POST send', async () => {
    await call('/v1/admin/insights/digest'); // warm-up (permission cache)
    const get = await call('/v1/admin/insights/digest');
    expect(get.res.status).toBe(200);
    expect(await json(get.res)).toEqual({ enabled: true, lastSentAt: null, mailReady: true, owners: 1 });
    const put = await call('/v1/admin/insights/digest', { method: 'PUT', body: { enabled: false } });
    expect(put.res.status).toBe(200);
    expect(await json(put.res)).toMatchObject({ enabled: false });
    const send = await call('/v1/admin/insights/digest/send', { method: 'POST', body: {} });
    expect(send.res.status).toBe(200);
    expect(await json(send.res)).toEqual({ delivered: true, to: owner.email });
    // the sign-in check is the same for all three; the work on top of it is 1 (status), 1 (switch), 5 (read the address, the numbers x2, the issue line, the audit row)
    const base = get.calls - 1;
    expect(put.calls - base).toBe(1);
    expect(send.calls - base).toBe(5);
    expect(get.calls).toBeLessThanOrEqual(5);
    expect(send.calls).toBeLessThanOrEqual(10);
    expect(ctx.mailer.sent).toHaveLength(1);
  });
});
