import { randomUUID } from 'node:crypto';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTOPILOT_KEYS, AUTOPILOT_TEMPLATES, DEFAULT_ENGAGEMENT_SETTINGS, type AnnouncementDto, type AutopilotKey } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, appSettings, automationRules, campaignDeliveries, campaigns, caseFingerprints, plans, quotaLedger, subscriptions, usageEvents, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';

const titleOf = (key: AutopilotKey) => AUTOPILOT_TEMPLATES[key].content.titleEn;
const LIFTED = { frequencyHours: 24, maxPopups: 5, maxBanners: 5, whatsappRecentDays: 7 };
const CONTENT = { display: 'banner', titleEn: 'Campaign', titleAr: 'حملة', bodyEn: 'Body', bodyAr: 'نص', dismissible: true };

describe('Autopilot: standing rules delivered through the dentist\'s own sync', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let marketing: TestUser;
  let planId: string;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    owner = await makeUser(ctx, 'owner');
    marketing = await makeUser(ctx, 'marketing');
    [{ id: planId }] = (await ctx.db.select({ id: plans.id }).from(plans).where(eq(plans.code, 'monthly'))) as [{ id: string }];
  });
  afterAll(() => ctx.close());

  /** Every test starts from "nothing live": campaigns ended, rules off and back to their defaults, the shipped limits. */
  beforeEach(async () => {
    await ctx.db.update(campaigns).set({ status: 'ended' }).where(and(inArray(campaigns.kind, ['announcement', 'gift']), ne(campaigns.status, 'ended')));
    for (const key of AUTOPILOT_KEYS) {
      const t = AUTOPILOT_TEMPLATES[key];
      const [rule] = await ctx.db.select().from(automationRules).where(eq(automationRules.key, key));
      if (!rule) continue;
      await ctx.db.update(automationRules).set({ enabled: false, content: t.content, cooldownDays: t.cooldownDays, giftCredits: 0, monthlyGiftCap: null }).where(eq(automationRules.id, rule.id));
      await ctx.db.update(campaigns).set({ status: 'paused', content: t.content }).where(eq(campaigns.id, rule.campaignId!));
    }
    await ctx.db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
    await ctx.cache.delete('campaigns:active:v1');
  });

  const get =(who: TestUser, path: string) => api(ctx, who.token, path);
  const patch = (who: TestUser, key: string, body: unknown) => api(ctx, who.token, `/v1/admin/autopilot/${key}`, { method: 'PATCH', body });
  const post = (who: TestUser, path: string, body?: unknown) => api(ctx, who.token, path, { method: 'POST', body: body ?? {} });
  const setLimits = (value: unknown) => ctx.db.insert(appSettings).values({ key: 'messaging', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
  const sync = async (token: string): Promise<AnnouncementDto[]> => {
    const res = await api(ctx, token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } });
    expect(res.status).toBe(200);
    return (await json(res)).announcements;
  };
  const titles = (list: AnnouncementDto[]) => list.map((a) => a.title.en).sort();
  const enable = async (...keys: AutopilotKey[]) => {
    for (const key of keys) expect((await patch(owner, key, { enabled: true })).status).toBe(200);
  };
  const disableAll = async () => {
    for (const key of AUTOPILOT_KEYS) await patch(owner, key, { enabled: false });
  };
  const hiddenCampaign = async (key: string) => {
    const [rule] = await ctx.db.select().from(automationRules).where(eq(automationRules.key, key));
    return rule!.campaignId!;
  };
  const deliveriesOf = (campaignId: string, userId?: string) =>
    ctx.db.select().from(campaignDeliveries).where(userId ? and(eq(campaignDeliveries.campaignId, campaignId), eq(campaignDeliveries.userId, userId)) : eq(campaignDeliveries.campaignId, campaignId));
  const ledgerOf = (userId: string) => ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));

  // ---- the people the rules are about
  const old = () => ({ createdAt: new Date(ctx.now() - 60 * DAY_MS) });
  const trialUsedUp = async () => {
    const u = await makeUser(ctx, 'user', old());
    for (let i = 0; i < 3; i++) await ctx.db.insert(quotaLedger).values({ userId: u.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'trial', countedAt: new Date(ctx.now() - 20 * DAY_MS) });
    return u;
  };
  const withPlanEnding = async (inDays: number, queuedUntilDays?: number) => {
    const u = await makeUser(ctx, 'user', old());
    const sub = (status: 'active' | 'scheduled', start: number, end: number) =>
      ctx.db.insert(subscriptions).values({ userId: u.id, planId, billing: 'monthly', status, startsAt: new Date(start), endsAt: new Date(end), pricePaid: 10_000 });
    await sub('active', ctx.now() - 20 * DAY_MS, ctx.now() + inDays * DAY_MS);
    if (queuedUntilDays) await sub('scheduled', ctx.now() + inDays * DAY_MS, ctx.now() + queuedUntilDays * DAY_MS);
    return u;
  };
  const oneCredit = async () => {
    const u = await makeUser(ctx, 'user', { ...old(), walletBalance: 1000 });
    await ctx.db.insert(walletLedger).values({ userId: u.id, kind: 'topup', amount: 1000 });
    return u;
  };
  const firstExported = async (daysAgo: number, opts: { invited?: boolean } = {}) => {
    const u = await makeUser(ctx, 'user', old());
    await ctx.db.insert(caseFingerprints).values({ userId: u.id, caseUuid: randomUUID(), createdAt: new Date(ctx.now() - (daysAgo + 1) * DAY_MS), firstExportedAt: new Date(ctx.now() - daysAgo * DAY_MS), lastExportedAt: new Date(ctx.now() - daysAgo * DAY_MS), exportCount: 1 });
    if (opts.invited) await makeUser(ctx, 'user', { referredBy: u.id });
    return u;
  };
  const heavyExporter = async () => {
    const u = await makeUser(ctx, 'user', old());
    for (let i = 0; i < 11; i++) {
      await ctx.db.insert(usageEvents).values({ userId: u.id, eventId: randomUUID(), type: 'case_exported', occurredAt: new Date(ctx.now() - 5 * DAY_MS), deviceId: 'd', data: { caseId: randomUUID(), specialty: 'ortho', caseTypeIndex: 1, formats: ['pptx'], slideCount: 5, photoCount: 10 } });
    }
    return u;
  };

  it('creates the five rules on first use, switched off, with the default texts; the two groups that do not open the app have no rule', async () => {
    const res = await get(marketing, '/v1/admin/autopilot');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.rules.map((r: any) => r.key)).toEqual([...AUTOPILOT_KEYS]);
    for (const r of body.rules) {
      expect(r).toMatchObject({ enabled: false, giftCredits: 0, monthlyGiftCap: null, isDefault: true });
      expect(r.content).toEqual(AUTOPILOT_TEMPLATES[r.key as AutopilotKey].content);
      expect(r.cooldownDays).toBe(AUTOPILOT_TEMPLATES[r.key as AutopilotKey].cooldownDays);
    }
    expect(body.rules.find((r: any) => r.key === 'first_export_invite').needsInvites).toBe(true);
    expect(body.rules.find((r: any) => r.key === 'trial_finished').builtinId).toBe('trial_used_up_unpaid');
    expect(body.whatsappOnly.map((w: any) => w.id)).toEqual(['quiet_14d', 'never_created_case']);
    expect(body.settings).toEqual({ frequencyHours: 24, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 7 });
    expect(body.referralsEnabled).toBe(true);
    // a second call does not make more
    expect((await json(await get(marketing, '/v1/admin/autopilot'))).rules).toHaveLength(5);
    expect((await ctx.db.select().from(automationRules))).toHaveLength(5);
    expect((await ctx.db.select().from(campaigns).where(eq(campaigns.kind, 'autopilot')))).toHaveLength(5);
  });

  it('refuses to make an in-app rule for the dentists who do not open the app, and never lists the hidden campaigns', async () => {
    for (const key of ['quiet_14d', 'never_created_case', 'made_up']) expect((await patch(owner, key, { enabled: true })).status).toBe(404);
    const list = await json(await get(marketing, '/v1/admin/campaigns'));
    expect(list.items.some((c: any) => c.kind === 'autopilot')).toBe(false);
    // and a campaign cannot be aimed at those groups either
    const builtin = (await json(await get(marketing, '/v1/admin/segments'))).builtin;
    for (const id of ['quiet_14d', 'never_created_case']) {
      const seg = builtin.find((s: any) => s.builtinId === id);
      const res = await post(marketing, '/v1/admin/campaigns', { kind: 'announcement', name: 'x', segmentId: seg.id, content: CONTENT });
      expect(res.status).toBe(422);
      expect((await json(res)).error.fields).toContainEqual({ path: 'segmentId', code: 'segment_whatsapp_only' });
    }
  });

  it('a rule that is switched off delivers nothing', async () => {
    await disableAll();
    const dentist = await trialUsedUp();
    expect(await sync(dentist.token)).toEqual([]);
    expect(await deliveriesOf(await hiddenCampaign('trial_finished'))).toEqual([]);
  });

  it('each template reaches exactly the dentists it is meant for (and the two quiet groups reach nobody in-app)', async () => {
    await disableAll();
    await setLimits(LIFTED);
    const people = {
      trial: await trialUsedUp(),
      ending: await withPlanEnding(2),
      endingQueued: await withPlanEnding(2, 40), // a renewal is waiting: nothing to remind about
      endingLater: await withPlanEnding(10),
      credit: await oneCredit(),
      freshExport: await firstExported(3),
      freshExportInvited: await firstExported(3, { invited: true }),
      oldExport: await firstExported(20),
      saver: await heavyExporter(),
      quiet: await makeUser(ctx, 'user', { createdAt: new Date(ctx.now() - 90 * DAY_MS), lastLoginAt: new Date(ctx.now() - 40 * DAY_MS) }),
      neverCreated: await makeUser(ctx, 'user', { createdAt: new Date(ctx.now() - 10 * DAY_MS) }),
    };
    // a quiet dentist who exported long ago is exactly the "quiet_14d" group
    await ctx.db.insert(caseFingerprints).values({ userId: people.quiet.id, caseUuid: randomUUID(), createdAt: new Date(ctx.now() - 80 * DAY_MS), firstExportedAt: new Date(ctx.now() - 80 * DAY_MS), exportCount: 1 });
    await enable(...AUTOPILOT_KEYS);
    const got = async (u: TestUser) => titles(await sync(u.token));
    expect(await got(people.trial)).toEqual([titleOf('trial_finished')]);
    expect(await got(people.ending)).toEqual([titleOf('plan_ending_3d')]);
    expect(await got(people.endingQueued)).toEqual([]);
    expect(await got(people.endingLater)).toEqual([]);
    expect(await got(people.credit)).toEqual([titleOf('one_credit_left')]);
    expect(await got(people.freshExport)).toEqual([titleOf('first_export_invite')]);
    expect(await got(people.freshExportInvited)).toEqual([]);
    expect(await got(people.oldExport)).toEqual([]);
    expect(await got(people.saver)).toEqual([titleOf('would_save_on_monthly')]);
    expect(await got(people.quiet)).toEqual([]);
    expect(await got(people.neverCreated)).toEqual([]);
    await disableAll();
  });

  it('a rule whose button is "invite" waits while the owner has invites switched off', async () => {
    await disableAll();
    await setLimits(LIFTED);
    const u = await firstExported(2);
    await enable('first_export_invite');
    await ctx.db.insert(appSettings).values({ key: 'engagement', value: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, enabled: false } } });
    expect(await sync(u.token)).toEqual([]);
    await ctx.db.insert(appSettings).values({ key: 'engagement', value: DEFAULT_ENGAGEMENT_SETTINGS }).onConflictDoUpdate({ target: appSettings.key, set: { value: DEFAULT_ENGAGEMENT_SETTINGS } });
    expect(titles(await sync(u.token))).toEqual([titleOf('first_export_invite')]);
    await disableAll();
  });

  it('shows the owner\'s edited text and button at once, and the right words in both languages', async () => {
    await disableAll();
    await setLimits(LIFTED);
    const u = await oneCredit();
    const content = { display: 'popup', titleEn: 'Almost out!', titleAr: 'على وشك النفاد!', bodyEn: 'Top up now.', bodyAr: 'اشحن الآن.', cta: { kind: 'recharge', labelEn: 'Top up', labelAr: 'اشحن' }, dismissible: false };
    expect((await patch(marketing, 'one_credit_left', { content, enabled: true })).status).toBe(200);
    const [a] = await sync(u.token);
    expect(a).toMatchObject({ display: 'popup', title: { en: 'Almost out!', ar: 'على وشك النفاد!' }, body: { en: 'Top up now.', ar: 'اشحن الآن.' }, cta: { kind: 'recharge', label: { en: 'Top up', ar: 'اشحن' } }, dismissible: false, gift: null });
    // an edit while live is picked up straight away (the cached list is dropped by the write)
    await post(owner, '/v1/admin/segments', { name: 'unused', rule: { all: [{ field: 'planState', op: 'eq', value: 'none' }] } });
    expect((await patch(marketing, 'one_credit_left', { content: { ...content, titleEn: 'Changed' } })).status).toBe(200);
    ctx.advance(15 * DAY_MS); // past the cooldown: the same rule comes again with the new text
    expect((await sync(u.token)).map((x) => x.title.en)).toContain('Changed');
    await disableAll();
  });

  describe('cooldown: once per window while the dentist matches', () => {
    it('delivers once, not again inside the cooldown (even with several devices at once), again after it, and never to a dentist who stopped matching', async () => {
      await disableAll();
      await setLimits(LIFTED);
      const u = await oneCredit();
      await enable('one_credit_left');
      const rule = await hiddenCampaign('one_credit_left');
      const results = await Promise.all(Array.from({ length: 6 }, () => sync(u.token)));
      expect(results.every((r) => r.length === 1)).toBe(true);
      expect(await deliveriesOf(rule, u.id)).toHaveLength(1);

      // dismissed: gone, and not back inside the cooldown (14 days)
      const id = results[0]![0]!.id;
      expect((await post(u, `/v1/announcements/${id}/event`, { type: 'dismissed' })).status).toBe(200);
      expect(await sync(u.token)).toEqual([]);
      ctx.advance(13 * DAY_MS);
      expect(await sync(u.token)).toEqual([]);
      expect(await deliveriesOf(rule, u.id)).toHaveLength(1);

      // after the cooldown, while they still match: a second delivery (a new window), with its own seen / dismissed marks
      ctx.advance(2 * DAY_MS);
      const again = await Promise.all(Array.from({ length: 4 }, () => sync(u.token)));
      expect(again.every((r) => r.length === 1)).toBe(true);
      const rows = await deliveriesOf(rule, u.id);
      expect(rows).toHaveLength(2);
      expect(rows.filter((r) => r.dismissedAt !== null)).toHaveLength(1);
      expect(new Set(rows.map((r) => r.windowStart)).size).toBe(2);
      await post(u, `/v1/announcements/${id}/event`, { type: 'seen' });
      expect((await deliveriesOf(rule, u.id)).filter((r) => r.seenAt !== null && r.dismissedAt === null)).toHaveLength(1); // the event went to the newest delivery

      // stops matching (credits topped up): nothing more, even after another cooldown
      await ctx.db.update(users).set({ walletBalance: 50_000 }).where(eq(users.id, u.id));
      await ctx.db.insert(walletLedger).values({ userId: u.id, kind: 'topup', amount: 49_000 });
      await post(u, `/v1/announcements/${id}/event`, { type: 'dismissed' });
      ctx.advance(15 * DAY_MS);
      expect(await sync(u.token)).toEqual([]);
    });
  });

  describe('frequency cap: at most one new banner and one new pop-up per dentist per 24 hours, across campaigns and rules', () => {
    const launch = async (name: string, display: 'banner' | 'popup') => {
      const res = await post(owner, '/v1/admin/campaigns', { kind: 'announcement', name, segmentId: null, content: { ...CONTENT, display, titleEn: name } });
      const id = (await json(res)).campaign.id as string;
      expect((await post(owner, `/v1/admin/campaigns/${id}/activate`)).status).toBe(200);
      ctx.advance(1000); // a later one starts later: "newest first" is then unambiguous
      return id;
    };
    const end = (id: string) => post(owner, `/v1/admin/campaigns/${id}/end`);

    it('hands out one banner and one pop-up, the next banner only after 24 hours, and campaigns before rules', async () => {
      await disableAll();
      await ctx.db.delete(appSettings).where(eq(appSettings.key, 'messaging')); // the shipped defaults
      const u = await oneCredit();
      await enable('one_credit_left');
      const a = await launch('Banner A', 'banner');
      const b = await launch('Banner B', 'banner');
      const c = await launch('Popup C', 'popup');
      const first = await sync(u.token);
      expect(titles(first)).toEqual(['Banner B', 'Popup C']); // the newest banner and the pop-up; A and the rule wait
      expect(await sync(u.token).then(titles)).toEqual(['Banner B', 'Popup C']); // nothing new inside the window

      ctx.advance(25 * 3_600_000);
      expect(titles(await sync(u.token))).toEqual(['Banner A', 'Banner B', 'Popup C']); // one more banner, no second pop-up
      ctx.advance(25 * 3_600_000);
      expect(titles(await sync(u.token))).toEqual(['Banner A', 'Banner B', 'Popup C', titleOf('one_credit_left')]); // finally the rule
      await Promise.all([a, b, c].map(end));
    });

    it('holds under concurrency: many devices at once still get one banner', async () => {
      await disableAll();
      await ctx.db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
      const ids = [await launch('One', 'banner'), await launch('Two', 'banner'), await launch('Three', 'banner')];
      const u = await makeUser(ctx, 'user');
      const results = await Promise.all(Array.from({ length: 5 }, () => sync(u.token)));
      expect(results.every((r) => r.length === 1)).toBe(true);
      const rows = (await Promise.all(ids.map((id) => deliveriesOf(id)))).flat().filter((r) => r.userId === u.id);
      expect(rows).toHaveLength(1);
      await Promise.all(ids.map(end));
    });

    it('follows the limits the owner sets (PUT /admin/autopilot/settings), which any messaging person may change and which are audited', async () => {
      await disableAll();
      await ctx.db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
      const bad = await api(ctx, marketing.token, '/v1/admin/autopilot/settings', { method: 'PUT', body: { frequencyHours: 0, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 7 } });
      expect(bad.status).toBe(422);
      const ok = await api(ctx, marketing.token, '/v1/admin/autopilot/settings', { method: 'PUT', body: { frequencyHours: 12, maxPopups: 0, maxBanners: 2, whatsappRecentDays: 3 } });
      expect(ok.status).toBe(200);
      const ids = [await launch('X1', 'banner'), await launch('X2', 'banner'), await launch('X3', 'banner'), await launch('P1', 'popup')];
      const u = await makeUser(ctx, 'user');
      expect(titles(await sync(u.token))).toEqual(['X2', 'X3']); // two banners, no pop-up at all
      ctx.advance(13 * 3_600_000);
      expect(titles(await sync(u.token))).toEqual(['X1', 'X2', 'X3']); // 12 hours later one more
      const [log] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'messaging.settings'));
      expect(log).toMatchObject({ actorId: marketing.id });
      expect(log!.after).toEqual({ frequencyHours: 12, maxPopups: 0, maxBanners: 2, whatsappRecentDays: 3 });
      expect((log!.before as any).frequencyHours).toBe(24);
      await Promise.all(ids.map(end));
      await ctx.db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
    });
  });

  describe('gifts: owner only, once per dentist, with a monthly cap on the rule', () => {
    it('only the owner can set or change a gift, or switch on a rule that gives one; anyone with messaging.send may edit its text or switch it off', async () => {
      await disableAll();
      expect((await patch(marketing, 'trial_finished', { giftCredits: 1, monthlyGiftCap: 5 })).status).toBe(403);
      expect((await json(await patch(marketing, 'trial_finished', { giftCredits: 1, monthlyGiftCap: 5 }))).error.code).toBe('owner_required');
      const noCap = await patch(owner, 'trial_finished', { giftCredits: 1 });
      expect(noCap.status).toBe(422);
      expect((await json(noCap)).error.fields).toContainEqual({ path: 'monthlyGiftCap', code: 'cap_required' });
      expect((await patch(owner, 'trial_finished', { giftCredits: 1, monthlyGiftCap: 5 })).status).toBe(200);
      // the rule has a gift now: marketing cannot switch it on, but can edit text and switch it off
      expect((await patch(marketing, 'trial_finished', { enabled: true })).status).toBe(403);
      expect((await patch(marketing, 'trial_finished', { content: { ...AUTOPILOT_TEMPLATES.trial_finished.content, titleEn: 'Free cases finished' } })).status).toBe(200);
      expect((await patch(owner, 'trial_finished', { enabled: true })).status).toBe(200);
      expect((await patch(marketing, 'trial_finished', { enabled: false })).status).toBe(200);
      // a rule without a gift is open to marketing
      expect((await patch(marketing, 'plan_ending_3d', { enabled: true })).status).toBe(200);
      expect((await patch(marketing, 'plan_ending_3d', { enabled: false })).status).toBe(200);
      // removing the gift (credits 0) also drops the cap
      const removed = await json(await patch(owner, 'trial_finished', { giftCredits: 0 }));
      expect(removed.rule).toMatchObject({ giftCredits: 0, monthlyGiftCap: null });
    });

    it('pays each dentist once, never more than the monthly cap even under concurrency, and starts again the next month', async () => {
      await disableAll();
      await setLimits(LIFTED);
      expect((await patch(owner, 'trial_finished', { giftCredits: 2, monthlyGiftCap: 2, enabled: true })).status).toBe(200);
      const rule = await hiddenCampaign('trial_finished');
      const dentists = await Promise.all([trialUsedUp(), trialUsedUp(), trialUsedUp()]);
      const results = await Promise.all([...dentists, ...dentists].map((d) => sync(d.token)));
      expect(results.filter((r) => r.length > 0 && r[0]!.gift !== null).length).toBeGreaterThanOrEqual(2);
      const rows = (await Promise.all(dentists.map((d) => deliveriesOf(rule, d.id)))).flat();
      expect(rows).toHaveLength(2); // the third dentist got nothing this month
      expect(rows.every((r) => r.giftAmount === 2000 && r.giftedAt !== null)).toBe(true);
      const paid = (await Promise.all(dentists.map((d) => ledgerOf(d.id)))).flat().filter((r) => r.reason === `campaign:${rule}`);
      expect(paid).toHaveLength(2);
      expect(paid.every((r) => r.kind === 'bonus' && r.amount === 2000)).toBe(true);
      const winners = new Set(rows.map((r) => r.userId));
      const loser = dentists.find((d) => !winners.has(d.id))!;
      expect(await sync(loser.token)).toEqual([]);

      // the winners' gifts are once ever: a new month never pays them again
      ctx.advance(35 * DAY_MS);
      const next = await sync(loser.token);
      expect(next).toHaveLength(1);
      expect(next[0]!.gift).toEqual({ credits: 2 });
      for (const d of dentists.filter((x) => winners.has(x.id))) expect((await ledgerOf(d.id)).filter((r) => r.reason === `campaign:${rule}`)).toHaveLength(1);
      expect((await Promise.all(dentists.map((d) => deliveriesOf(rule, d.id)))).flat().length).toBe(3);
      expect((await ledgerOf(loser.id)).filter((r) => r.reason === `campaign:${rule}`)).toHaveLength(1);

      // audit: who switched the gift on, and what it can cost at most
      const enabled = (await ctx.db.select().from(adminAuditLog).where(and(eq(adminAuditLog.action, 'autopilot.update'), eq(adminAuditLog.targetId, 'trial_finished')))).find((r) => (r.data as any).giftCredits === 2)!;
      expect(enabled.actorId).toBe(owner.id);
      expect(enabled.data).toMatchObject({ key: 'trial_finished', giftCredits: 2, monthlyGiftCap: 2, pricePerCase: 1000, maxMonthlyCost: 4000 });
      await disableAll();
      await patch(owner, 'trial_finished', { giftCredits: 0 });
    });

    it('refuses to switch on a gift while the wallet is off', async () => {
      await disableAll();
      await patch(owner, 'one_credit_left', { giftCredits: 1, monthlyGiftCap: 5 });
      const settings = await json(await api(ctx, owner.token, '/v1/admin/settings'));
      await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: { ...settings.credits, enabled: false } });
      const res = await patch(owner, 'one_credit_left', { enabled: true });
      expect(res.status).toBe(409);
      expect((await json(res)).error.code).toBe('credits_disabled');
      await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: settings.credits });
      await patch(owner, 'one_credit_left', { giftCredits: 0 });
    });
  });

  it('audits every change: who switched what, with before and after', async () => {
    await disableAll();
    const known = new Set((await ctx.db.select().from(adminAuditLog)).map((r) => r.id));
    await patch(marketing, 'would_save_on_monthly', { enabled: true });
    await patch(marketing, 'would_save_on_monthly', { cooldownDays: 21, content: { ...AUTOPILOT_TEMPLATES.would_save_on_monthly.content, titleEn: 'Save with a plan' } });
    await patch(marketing, 'would_save_on_monthly', { enabled: false });
    const rows = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, 'would_save_on_monthly'))).filter((r) => !known.has(r.id)).sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime());
    expect(rows.map((r) => r.action)).toEqual(['autopilot.enable', 'autopilot.update', 'autopilot.disable']);
    expect(rows.every((r) => r.actorId === marketing.id && r.targetType === 'autopilot')).toBe(true);
    expect(rows[0]).toMatchObject({ before: expect.objectContaining({ enabled: false }), after: expect.objectContaining({ enabled: true }) });
    expect(rows[1]!.after).toMatchObject({ cooldownDays: 21 });
    const dto = (await json(await get(marketing, '/v1/admin/autopilot'))).rules.find((r: any) => r.key === 'would_save_on_monthly');
    expect(dto).toMatchObject({ cooldownDays: 21, isDefault: false, enabled: false });
  });

  it('shows what each rule did in the last 30 days', async () => {
    await disableAll();
    await setLimits(LIFTED);
    const statsNow = async () => (await json(await get(marketing, '/v1/admin/autopilot'))).rules.find((r: any) => r.key === 'one_credit_left');
    const before = (await statsNow()).stats;
    const u = await oneCredit();
    await enable('one_credit_left');
    const [a] = await sync(u.token);
    await post(u, `/v1/announcements/${a!.id}/event`, { type: 'seen' });
    await post(u, `/v1/announcements/${a!.id}/event`, { type: 'clicked' });
    const rule = await statsNow();
    const delta = (k: string) => rule.stats[k] - before[k];
    expect([delta('delivered'), delta('seen'), delta('clicked'), delta('dismissed'), delta('gifted'), delta('giftTotal')]).toEqual([1, 1, 1, 0, 0, 0]);
    expect(rule.audienceCount).toBeGreaterThanOrEqual(1);
    await disableAll();
  });

  it('validates a rule\'s text, button and cooldown with plain codes', async () => {
    const bad = async (body: unknown) => (await json(await patch(owner, 'one_credit_left', body))).error.fields as { path: string; code: string }[];
    expect(await bad({ cooldownDays: 0 })).toContainEqual({ path: 'cooldownDays', code: 'cooldown_invalid' });
    expect(await bad({ content: { ...AUTOPILOT_TEMPLATES.one_credit_left.content, titleEn: '' } })).toContainEqual({ path: 'content.titleEn', code: 'title_invalid' });
    const link = await patch(owner, 'one_credit_left', { content: { ...AUTOPILOT_TEMPLATES.one_credit_left.content, cta: { kind: 'link', labelEn: 'Go', labelAr: 'اذهب', url: 'https://example.com' } } });
    expect(link.status).toBe(422);
    expect((await json(link)).error.fields).toContainEqual({ path: 'content.cta.kind', code: 'cta_invalid' });
    expect((await patch(owner, 'one_credit_left', {})).status).toBe(422);
    expect((await patch(owner, 'one_credit_left', { key: 'x', enabled: true })).status).toBe(422);
  });
});
