import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { campaigns, segments } from '../db/schema.js';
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
    // a dentist nothing matches for costs one read per sync, nothing else (the Alexandria message is the only one they would match)
    const alex = await makeUser(ctx, 'user', { governorate: 'alexandria' });
    const alexFirst = await syncCalls(alex.token);
    expect(alexFirst.announcements).toHaveLength(3);
    expect(alexFirst.calls - base).toBe(2); // cache already warm: read + write
  });
});
