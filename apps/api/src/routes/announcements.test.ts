import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyLicence, type AnnouncementDto } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { appSettings, campaignDeliveries, campaigns, users, walletLedger } from '../db/schema.js';
import { ANNOUNCEMENT_EVENT_LIMIT_PER_MINUTE } from './announcements.js';

const CONTENT = {
  display: 'banner',
  titleEn: 'Spring offer',
  titleAr: 'عرض الربيع',
  bodyEn: 'Recharge today',
  bodyAr: 'اشحن اليوم',
  cta: { kind: 'recharge' },
  dismissible: true,
};

describe('in-app announcements and gifts, delivered by the dentist\'s own sync', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let marketing: TestUser;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    owner = await makeUser(ctx, 'owner');
    marketing = await makeUser(ctx, 'marketing');
    // These tests are about delivery, not about how often one dentist may get a new message: the cap is lifted here (it has its own tests in autopilot.test.ts).
    await ctx.db.insert(appSettings).values({ key: 'messaging', value: { frequencyHours: 24, maxPopups: 5, maxBanners: 5, whatsappRecentDays: 7 } });
  });
  afterAll(() => ctx.close());

  const sync = async (token: string): Promise<{ status: number; body: any }> => {
    const res = await api(ctx, token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } });
    return { status: res.status, body: await json(res) };
  };
  const announcementsOf = async (token: string): Promise<AnnouncementDto[]> => (await sync(token)).body.announcements;
  const post = (token: string, path: string, body?: unknown) => api(ctx, token, path, { method: 'POST', body: body ?? {} });

  /** Create and activate a campaign; returns its id. */
  async function launch(who: TestUser, body: Record<string, unknown>): Promise<string> {
    const made = await post(who.token, '/v1/admin/campaigns', { kind: 'announcement', name: 'Campaign', segmentId: null, content: CONTENT, ...body });
    expect(made.status).toBe(201);
    const id = (await json(made)).campaign.id as string;
    expect((await post(who.token, `/v1/admin/campaigns/${id}/activate`)).status).toBe(200);
    return id;
  }
  const end = (id: string) => post(marketing.token, `/v1/admin/campaigns/${id}/end`);
  const deliveries = (campaignId: string) => ctx.db.select().from(campaignDeliveries).where(eq(campaignDeliveries.campaignId, campaignId));
  const giftRows = (userId: string) => ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));
  const balanceOf = async (userId: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;

  it('sends nothing, and an empty list, when no campaign is live', async () => {
    const dentist = await makeUser(ctx, 'user');
    const { status, body } = await sync(dentist.token);
    expect(status).toBe(200);
    expect(body.announcements).toEqual([]);
  });

  it('delivers an announcement to everyone, with both languages, once, until the dentist dismisses it', async () => {
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    const id = await launch(marketing, { name: 'To everyone' });

    const first = await announcementsOf(a.token);
    expect(first).toEqual([
      {
        id,
        display: 'banner',
        title: { en: 'Spring offer', ar: 'عرض الربيع' },
        body: { en: 'Recharge today', ar: 'اشحن اليوم' },
        cta: { kind: 'recharge' },
        dismissible: true,
        gift: null,
        deliveredAt: ctx.now(),
      },
    ]);
    // a second sync gives the same message and no second delivery row
    expect((await announcementsOf(a.token)).map((x) => x.id)).toEqual([id]);
    expect((await announcementsOf(b.token)).map((x) => x.id)).toEqual([id]);
    expect(await deliveries(id)).toHaveLength(2);

    expect((await post(a.token, `/v1/announcements/${id}/event`, { type: 'dismissed' })).status).toBe(200);
    expect(await announcementsOf(a.token)).toEqual([]); // dismissed: gone for good
    expect((await announcementsOf(b.token)).map((x) => x.id)).toEqual([id]);
    expect(await deliveries(id)).toHaveLength(2);
    await end(id);
  });

  it('delivers only to dentists in the segment (custom rule), and not to the others', async () => {
    const cairo = await makeUser(ctx, 'user', { governorate: 'cairo' });
    const giza = await makeUser(ctx, 'user', { governorate: 'giza' });
    const unknown = await makeUser(ctx, 'user');
    const segment = (await json(await api(ctx, marketing.token, '/v1/admin/segments', { body: { name: 'Cairo', rule: { all: [{ field: 'governorate', op: 'eq', value: 'cairo' }] } } }))).segment;
    const id = await launch(marketing, { segmentId: segment.id });

    expect((await announcementsOf(cairo.token)).map((x) => x.id)).toEqual([id]);
    expect(await announcementsOf(giza.token)).toEqual([]);
    expect(await announcementsOf(unknown.token)).toEqual([]);
    expect((await deliveries(id)).map((d) => d.userId)).toEqual([cairo.id]);
    await end(id);
  });

  it('delivers to a built-in segment (dentists with one credit left)', async () => {
    const low = await makeUser(ctx, 'user', { walletBalance: 1000 });
    await ctx.db.insert(walletLedger).values({ userId: low.id, kind: 'topup', amount: 1000 });
    const other = await makeUser(ctx, 'user');
    const builtin = (await json(await api(ctx, marketing.token, '/v1/admin/segments'))).builtin.find((s: any) => s.builtinId === 'one_credit_left');
    const id = await launch(marketing, { segmentId: builtin.id });
    expect((await announcementsOf(low.token)).map((x) => x.id)).toEqual([id]);
    expect(await announcementsOf(other.token)).toEqual([]);
    await end(id);
  });

  it('does not return a campaign that is paused, ended, not started yet, or past its end; picks it up again when resumed', async () => {
    const dentist = await makeUser(ctx, 'user');
    const id = await launch(marketing, {});
    expect(await announcementsOf(dentist.token)).toHaveLength(1);

    // pausing drops the cached list: effective on the very next sync
    await post(marketing.token, `/v1/admin/campaigns/${id}/pause`);
    expect(await announcementsOf(dentist.token)).toEqual([]);
    await post(marketing.token, `/v1/admin/campaigns/${id}/activate`);
    expect(await announcementsOf(dentist.token)).toHaveLength(1);
    await end(id);
    expect(await announcementsOf(dentist.token)).toEqual([]);

    // starts later / ends soon
    const later = await launch(marketing, { startsAt: new Date(ctx.now() + 3_600_000).toISOString() });
    const soon = await launch(marketing, { endsAt: new Date(ctx.now() + 10 * 60_000).toISOString() });
    const ids = (await announcementsOf(dentist.token)).map((x) => x.id);
    expect(ids).toEqual([soon]);
    ctx.advance(11 * 60_000);
    expect(await announcementsOf(dentist.token)).toEqual([]); // past its end, even though the cached list still holds it
    ctx.advance(3_600_000);
    expect((await announcementsOf(dentist.token)).map((x) => x.id)).toEqual([later]);
    await end(later);
    await end(soon);
  });

  it('does not deliver to a suspended dentist or a staff account', async () => {
    const suspended = await makeUser(ctx, 'user', { status: 'suspended' });
    const id = await launch(marketing, {});
    // a suspended account cannot sync at all (403); staff syncing get nothing
    expect((await api(ctx, suspended.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } })).status).toBe(403);
    expect((await announcementsOf(owner.token)).map((x) => x.id)).toEqual([]);
    expect(await deliveries(id)).toHaveLength(0);
    await end(id);
  });

  describe('gifts', () => {
    const giftBody = (extra: Record<string, unknown> = {}) => ({ kind: 'gift', name: 'Gift', giftCredits: 2, maxRecipients: 100, ...extra });

    it('pays the gift once, in the same response, as a bonus ledger row "campaign:<id>"', async () => {
      const dentist = await makeUser(ctx, 'user');
      const id = await launch(owner, giftBody());
      const { body } = await sync(dentist.token);
      expect(body.announcements).toHaveLength(1);
      expect(body.announcements[0]).toMatchObject({ id, gift: { credits: 2 } });

      // the licence of THAT response already carries the money (2 cases x 10 EGP)
      const claims = await verifyLicence(body.licence, ctx.config.LICENCE_PUBLIC_JWK!);
      expect(claims.wallet).toMatchObject({ balance: 2000, pricePerCase: 1000 });

      const rows = await giftRows(dentist.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'bonus', amount: 2000, reason: `campaign:${id}` });
      expect(await balanceOf(dentist.id)).toBe(2000);
      const [delivery] = await deliveries(id);
      expect(delivery).toMatchObject({ userId: dentist.id, giftAmount: 2000 });
      expect(delivery!.giftedAt).not.toBeNull();

      // later syncs pay nothing more, even after the dentist dismissed the message
      await sync(dentist.token);
      await post(dentist.token, `/v1/announcements/${id}/event`, { type: 'dismissed' });
      await sync(dentist.token);
      expect(await giftRows(dentist.id)).toHaveLength(1);
      expect(await balanceOf(dentist.id)).toBe(2000);

      // the console's numbers
      const stats = (await json(await api(ctx, owner.token, `/v1/admin/campaigns/${id}`))).campaign.stats;
      expect(stats).toMatchObject({ delivered: 1, seen: 1, dismissed: 1, gifted: 1, giftTotal: 2000 });
      await end(id);
    });

    it('two devices syncing at the same moment get exactly one gift', async () => {
      const dentist = await makeUser(ctx, 'user');
      const id = await launch(owner, giftBody());
      const results = await Promise.all(Array.from({ length: 6 }, () => sync(dentist.token)));
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(await giftRows(dentist.id)).toHaveLength(1);
      expect(await balanceOf(dentist.id)).toBe(2000);
      expect(await deliveries(id)).toHaveLength(1);
      // every response lists the message (the race loser reads the winner's delivery)
      expect(results.filter((r) => r.body.announcements.length === 1).length).toBeGreaterThanOrEqual(1);
      await end(id);
    });

    it('never goes past max_recipients, even when many dentists sync at once', async () => {
      const crowd = await Promise.all(Array.from({ length: 8 }, () => makeUser(ctx, 'user')));
      const id = await launch(owner, giftBody({ maxRecipients: 3, giftCredits: 1 }));
      await Promise.all(crowd.map((d) => sync(d.token)));
      await Promise.all(crowd.map((d) => sync(d.token)));
      expect(await deliveries(id)).toHaveLength(3);
      const paid = (await Promise.all(crowd.map((d) => giftRows(d.id)))).flat().filter((r) => r.reason === `campaign:${id}`);
      expect(paid).toHaveLength(3);
      expect(paid.every((r) => r.amount === 1000)).toBe(true);
      // the ones who missed out are told nothing
      const winners = new Set((await deliveries(id)).map((d) => d.userId));
      for (const d of crowd) expect((await announcementsOf(d.token)).length).toBe(winners.has(d.id) ? 1 : 0);
      const stats = (await json(await api(ctx, owner.token, `/v1/admin/campaigns/${id}`))).campaign.stats;
      expect(stats).toMatchObject({ delivered: 3, gifted: 3, giftTotal: 3000 });
      await end(id);
    });

    it('pays nothing once the campaign is paused, even from a stale cached list', async () => {
      const dentist = await makeUser(ctx, 'user');
      const id = await launch(owner, giftBody());
      await announcementsOf(owner.token); // warms the cache with the live list
      // pause WITHOUT dropping the cache (as if another edge still held the 60 s copy)
      await ctx.db.update(campaigns).set({ status: 'paused' }).where(eq(campaigns.id, id));
      const { body } = await sync(dentist.token);
      expect(body.announcements).toEqual([]);
      expect(await giftRows(dentist.id)).toHaveLength(0);
      expect(await deliveries(id)).toHaveLength(0);
      await ctx.db.update(campaigns).set({ status: 'ended' }).where(eq(campaigns.id, id));
      await ctx.cache.delete('campaigns:active:v1');
    });

    it('does not pay a suspended dentist (the delivery guard is inside the database)', async () => {
      const dentist = await makeUser(ctx, 'user');
      const id = await launch(owner, giftBody());
      // the account is suspended after the sync passed its own check but before the delivery batch ran
      const real = ctx.db.batch.bind(ctx.db);
      let calls = 0;
      const spy = vi.spyOn(ctx.db, 'batch').mockImplementation(async (items: any) => {
        calls += 1;
        const out = await real(items);
        // the first batch of the delivery flow is the read; suspend right after it
        if (calls === 1) await ctx.db.update(users).set({ status: 'suspended' }).where(eq(users.id, dentist.id));
        return out;
      });
      // call the service the way sync does, on its own: the first batch in a sync is the delivery's read when no events are sent
      const { deliverAnnouncements } = await import('../services/announcements.js');
      const out = await deliverAnnouncements(ctx.db, ctx.cache, dentist.id, { trialCases: 2, pricePerCase: 1000, levelTiers: null, referralsEnabled: true }, ctx.now());
      spy.mockRestore();
      expect(out).toEqual([]);
      expect(await giftRows(dentist.id)).toHaveLength(0);
      expect(await deliveries(id)).toHaveLength(0);
      expect(await balanceOf(dentist.id)).toBe(0);
      await end(id);
    });

    it('re-reads the price when the owner changes it between our read and our write (guard + retry), and pays the new price once', async () => {
      const dentist = await makeUser(ctx, 'user');
      const id = await launch(owner, giftBody({ giftCredits: 2 }));
      const settings = await json(await api(ctx, owner.token, '/v1/admin/settings'));
      const real = ctx.db.batch.bind(ctx.db);
      let calls = 0;
      const spy = vi.spyOn(ctx.db, 'batch').mockImplementation(async (items: any) => {
        calls += 1;
        const out = await real(items);
        // the read has happened: now the owner doubles the price
        if (calls === 1) await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: { ...settings.credits, pricePerCase: 2000, topupAmounts: [5000, 10000, 20000] } });
        return out;
      });
      const { deliverAnnouncements } = await import('../services/announcements.js');
      const out = await deliverAnnouncements(ctx.db, ctx.cache, dentist.id, { trialCases: 2, pricePerCase: 1000, levelTiers: null, referralsEnabled: true }, ctx.now());
      spy.mockRestore();
      expect(out).toHaveLength(1);
      const rows = await giftRows(dentist.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.amount).toBe(4000); // 2 cases at the NEW price of 20 EGP
      expect(await balanceOf(dentist.id)).toBe(4000);
      await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: settings.credits });
      await end(id);
    });
  });

  describe('POST /v1/announcements/:id/event', () => {
    it('records seen, clicked and dismissed once each (the first time wins) and is idempotent', async () => {
      const dentist = await makeUser(ctx, 'user');
      const id = await launch(marketing, {});
      await sync(dentist.token);
      const read = async () => (await deliveries(id)).find((d) => d.userId === dentist.id)!;

      expect((await post(dentist.token, `/v1/announcements/${id}/event`, { type: 'seen' })).status).toBe(200);
      const seen1 = (await read()).seenAt!;
      expect(seen1).toBeInstanceOf(Date);
      ctx.advance(5000);
      expect((await post(dentist.token, `/v1/announcements/${id}/event`, { type: 'seen' })).status).toBe(200);
      expect((await read()).seenAt).toEqual(seen1); // the first timestamp stays

      expect((await post(dentist.token, `/v1/announcements/${id}/event`, { type: 'clicked' })).status).toBe(200);
      const clicked1 = (await read()).clickedAt!;
      ctx.advance(5000);
      await post(dentist.token, `/v1/announcements/${id}/event`, { type: 'clicked' });
      expect((await read()).clickedAt).toEqual(clicked1);
      expect((await read()).dismissedAt).toBeNull();

      // a dismissal on its own also counts as seen
      const other = await makeUser(ctx, 'user');
      await sync(other.token);
      await post(other.token, `/v1/announcements/${id}/event`, { type: 'dismissed' });
      const row = (await deliveries(id)).find((d) => d.userId === other.id)!;
      expect(row.dismissedAt).not.toBeNull();
      expect(row.seenAt).not.toBeNull();
      await end(id);
    });

    it('answers 404 for an unknown id, a campaign this dentist never received, and a malformed id; 422 for a bad type; 401 without a login', async () => {
      const dentist = await makeUser(ctx, 'user', { governorate: 'giza' });
      const segment = (await json(await api(ctx, marketing.token, '/v1/admin/segments', { body: { name: 'Cairo only', rule: { all: [{ field: 'governorate', op: 'eq', value: 'cairo' }] } } }))).segment;
      const id = await launch(marketing, { segmentId: segment.id });
      await sync(dentist.token);
      expect((await post(dentist.token, `/v1/announcements/${id}/event`, { type: 'seen' })).status).toBe(404);
      expect((await post(dentist.token, `/v1/announcements/${randomUUID()}/event`, { type: 'seen' })).status).toBe(404);
      expect((await post(dentist.token, '/v1/announcements/nope/event', { type: 'seen' })).status).toBe(404);
      expect((await post(dentist.token, `/v1/announcements/${id}/event`, { type: 'liked' })).status).toBe(422);
      expect((await api(ctx, null, `/v1/announcements/${id}/event`, { body: { type: 'seen' } })).status).toBe(401);
      await end(id);
    });

    it('is rate limited per dentist', async () => {
      const dentist = await makeUser(ctx, 'user');
      let last = 200;
      for (let i = 0; i < ANNOUNCEMENT_EVENT_LIMIT_PER_MINUTE + 1; i++) last = (await post(dentist.token, `/v1/announcements/${randomUUID()}/event`, { type: 'seen' })).status;
      expect(last).toBe(429);
    });
  });
});
