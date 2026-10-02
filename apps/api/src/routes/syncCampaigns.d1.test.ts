import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { appSettings, campaigns, quotaLedger, segments } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';

const CONTENT = { display: 'banner', titleEn: 'Hello', titleAr: 'مرحبا', bodyEn: 'A message', bodyAr: 'رسالة', dismissible: true };

/**
 * Cloudflare's free plan allows about 50 D1 calls per request, and a whole `batch` is one call. Messages ride on POST /v1/sync, which
 * every dentist's app calls all day, so what they add to a sync is pinned here, through a fake D1 that counts calls:
 *   - no live campaign: NOTHING (the live list comes from the cache, which is KV on Cloudflare - not D1),
 *   - live campaigns, nothing new for this dentist: ONE batched read (settings + facts + deliveries + full campaigns),
 *   - something new to deliver: that read plus ONE guarded write batch (delivery rows, gifts and the wallet balance together),
 *   - plus ONE read to refill the cache after a campaign changed (once per minute at most).
 */
describe('what live campaigns add to POST /v1/sync, in Cloudflare D1 calls', () => {
  const meter: D1Meter = { calls: 0 };
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    // These tests are about delivery, not about how often one dentist may get a new message: the cap is lifted here (it has its own tests in autopilot.test.ts).
    await ctx.db.insert(appSettings).values({ key: 'messaging', value: { frequencyHours: 24, maxPopups: 5, maxBanners: 5, whatsappRecentDays: 7 } });
  });
  afterAll(() => ctx.close());

  /** D1 calls one sync costs. */
  async function syncCalls(token: string): Promise<{ calls: number; announcements: unknown[] }> {
    meter.calls = 0;
    const res = await api(ctx, token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } });
    expect(res.status).toBe(200);
    const body = await json(res);
    return { calls: meter.calls, announcements: body.announcements };
  }

  const launch = async (kind: 'announcement' | 'gift', extra: Record<string, unknown> = {}) => {
    const id = randomUUID();
    await ctx.db.insert(campaigns).values({
      id,
      kind,
      name: `c-${kind}`,
      status: 'active',
      content: CONTENT,
      giftCredits: kind === 'gift' ? 1 : 0,
      maxRecipients: kind === 'gift' ? 50 : null,
      startsAt: new Date(ctx.now() - 1000),
      ...extra,
    });
    await ctx.cache.delete('campaigns:active:v1'); // what every campaign write from the console does
    return id;
  };

  it('0 live campaigns: no extra D1 call; 1 campaign: +1 read (+1 write the first time, +1 to refill the cache); 3 campaigns: still one read and one write', async () => {
    const dentist = await makeUser(ctx, 'user');
    await syncCalls(dentist.token); // warm-up (also fills the cache with an EMPTY list)
    const base = (await syncCalls(dentist.token)).calls;
    expect(base).toBeGreaterThan(0);
    expect(base).toBe(30); // what a sync already costs today (the licence alone reads a dozen settings): see the report

    // ---- one live campaign (a message to everyone)
    const first = await launch('announcement');
    const fresh = await makeUser(ctx, 'user');
    const firstSync = await syncCalls(fresh.token);
    expect(firstSync.announcements).toHaveLength(1);
    expect(firstSync.calls - base).toBe(3); // refill the cache + the batched read + the delivery batch
    const again = await syncCalls(fresh.token);
    expect(again.announcements).toHaveLength(1);
    expect(again.calls - base).toBe(1); // cache hit + the batched read; nothing to write
    // a dentist who has nothing to receive and nothing delivered still pays the same single read
    await ctx.db.update(campaigns).set({ status: 'ended' }).where((await import('drizzle-orm')).eq(campaigns.id, first));
    await ctx.cache.delete('campaigns:active:v1');
    expect((await syncCalls(fresh.token)).calls - base).toBe(1); // the refill finds an empty list; no batched read at all after that
    expect((await syncCalls(fresh.token)).calls - base).toBe(0);

    // ---- three live campaigns: an announcement, a gift, and a segment-only message the dentist does not match
    const [segment] = await ctx.db
      .insert(segments)
      .values({ name: 'Only Alexandria', rule: { all: [{ field: 'governorate', op: 'eq', value: 'alexandria' }] } })
      .returning();
    await launch('announcement', { segmentId: segment!.id });
    await launch('announcement');
    await launch('gift');
    const other = await makeUser(ctx, 'user', { governorate: 'cairo' });
    const threeFirst = await syncCalls(other.token);
    expect(threeFirst.announcements).toHaveLength(2); // the announcement and the gift (not the Alexandria one)
    expect(threeFirst.calls - base).toBe(3); // the same as for one campaign: refill + read + ONE write for both deliveries and the gift
    const threeAgain = await syncCalls(other.token);
    expect(threeAgain.announcements).toHaveLength(2);
    expect(threeAgain.calls - base).toBe(1);
    // a dentist in Alexandria matches all three live campaigns: cache already warm, so one read and one write
    const alex = await makeUser(ctx, 'user', { governorate: 'alexandria' });
    const alexFirst = await syncCalls(alex.token);
    expect(alexFirst.announcements).toHaveLength(3);
    expect(alexFirst.calls - base).toBe(2); // cache already warm: read + write
  });
});

describe('what an enabled Autopilot rule adds to POST /v1/sync, in Cloudflare D1 calls', () => {
  const meter: D1Meter = { calls: 0 };
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    await ctx.db.insert(appSettings).values({ key: 'messaging', value: { frequencyHours: 24, maxPopups: 5, maxBanners: 5, whatsappRecentDays: 7 } });
  });
  afterAll(() => ctx.close());

  const syncCalls = async (token: string) => {
    meter.calls = 0;
    const res = await api(ctx, token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } });
    expect(res.status).toBe(200);
    return { calls: meter.calls, announcements: (await json(res)).announcements as unknown[] };
  };

  it('is just a live campaign: nothing while off, +3 the first time something is delivered, +1 afterwards, like a campaign', async () => {
    const owner = await makeUser(ctx, 'owner');
    const trialUsedUp = async () => {
      const u = await makeUser(ctx, 'user', { createdAt: new Date(ctx.now() - 60 * DAY_MS) });
      for (let i = 0; i < 3; i++) await ctx.db.insert(quotaLedger).values({ userId: u.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'trial', countedAt: new Date(ctx.now() - DAY_MS) });
      return u;
    };
    // the five rules exist (switched off): the live list is empty, so syncing costs nothing extra
    expect((await api(ctx, owner.token, '/v1/admin/autopilot')).status).toBe(200);
    const matching = await trialUsedUp();
    await syncCalls(matching.token); // warm-up: fills the cache with an empty list
    const base = (await syncCalls(matching.token)).calls;
    expect(base).toBe(30);

    expect((await api(ctx, owner.token, '/v1/admin/autopilot/trial_finished', { method: 'PATCH', body: { enabled: true } })).status).toBe(200);
    const first = await syncCalls(matching.token);
    expect(first.announcements).toHaveLength(1);
    expect(first.calls - base).toBe(3); // refill the cache + the batched read + the delivery batch
    const again = await syncCalls(matching.token);
    expect(again.announcements).toHaveLength(1);
    expect(again.calls - base).toBe(1);

    // a dentist the rule does not match: the refill is already done, so it is the one read, never a write
    const other = await makeUser(ctx, 'user');
    const nothing = await syncCalls(other.token);
    expect(nothing.announcements).toHaveLength(0);
    expect(nothing.calls - base).toBe(1);

    // switching it off drops the cached list: the next sync is back to base + one refill, then nothing extra at all
    expect((await api(ctx, owner.token, '/v1/admin/autopilot/trial_finished', { method: 'PATCH', body: { enabled: false } })).status).toBe(200);
    expect((await syncCalls(other.token)).calls - base).toBe(1);
    expect((await syncCalls(other.token)).calls - base).toBe(0);
  });
});
