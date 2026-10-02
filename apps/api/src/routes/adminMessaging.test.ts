import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OPPORTUNITY_IDS } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { NOW, seedInsightsFixture } from '../test/insightsFixture.js';
import { adminAuditLog, campaigns, segments } from '../db/schema.js';
import { ACTIVE_CAMPAIGNS_CACHE_KEY } from '@casecapture/shared';
import { SEGMENT_COUNTS_CACHE_KEY } from '../services/segments.js';
import { getInsights } from '../services/adminInsights.js';

const CONTENT = {
  display: 'banner',
  titleEn: 'Hello',
  titleAr: 'مرحبا',
  bodyEn: 'A message for you',
  bodyAr: 'رسالة لك',
  dismissible: true,
};
const RULE = { all: [{ field: 'governorate', op: 'eq', value: 'cairo' }] };

const newCampaign = (overrides: Record<string, unknown> = {}) => ({ kind: 'announcement', name: 'Spring offer', segmentId: null, content: CONTENT, ...overrides });
const newGift = (overrides: Record<string, unknown> = {}) => newCampaign({ kind: 'gift', name: 'Gift', giftCredits: 1, maxRecipients: 10, ...overrides });

describe('Owner Console messaging: segments', () => {
  let ctx: TestContext;
  let marketing: TestUser;
  let support: TestUser;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    marketing = await makeUser(ctx, 'marketing');
    support = await makeUser(ctx, 'support');
  });
  afterAll(() => ctx.close());

  const create = (token: string, body: unknown) => api(ctx, token, '/v1/admin/segments', { body });

  it('lists the six built-in groups first, with live counts, and no custom segments yet', async () => {
    const res = await api(ctx, marketing.token, '/v1/admin/segments');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.builtin.map((s: any) => s.builtinId)).toEqual([...OPPORTUNITY_IDS]);
    expect(body.custom).toEqual([]);
    expect(body.builtin.every((s: any) => s.count === 0)).toBe(true);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('needs messaging.send', async () => {
    expect((await api(ctx, support.token, '/v1/admin/segments')).status).toBe(403);
    expect((await create(support.token, { name: 'x', rule: RULE })).status).toBe(403);
    expect((await api(ctx, null, '/v1/admin/segments')).status).toBe(401);
  });

  it('creates, updates, previews, caches counts for a minute and soft-deletes a custom segment, auditing every change', async () => {
    const made = await create(marketing.token, { name: 'Cairo dentists', description: 'Everyone in Cairo', rule: RULE });
    expect(made.status).toBe(201);
    const segment = (await json(made)).segment;
    expect(segment).toMatchObject({ name: 'Cairo dentists', description: 'Everyone in Cairo', builtinId: null, count: 0, rule: RULE });

    // The list counts it; adding a Cairo dentist is not seen until the cache is dropped by a write or expires
    const first = await json(await api(ctx, marketing.token, '/v1/admin/segments'));
    expect(first.custom).toHaveLength(1);
    expect(await ctx.cache.get(SEGMENT_COUNTS_CACHE_KEY)).not.toBeNull();
    await makeUser(ctx, 'user', { governorate: 'cairo' });
    expect((await json(await api(ctx, marketing.token, '/v1/admin/segments'))).custom[0].count).toBe(0);
    ctx.advance(61_000);
    expect((await json(await api(ctx, marketing.token, '/v1/admin/segments'))).custom[0].count).toBe(1);

    // preview: a rule that is not saved, a built-in group and a saved segment
    const preview = await json(await api(ctx, marketing.token, '/v1/admin/segments/preview', { body: { rule: RULE } }));
    expect(preview.count).toBe(1);
    expect(preview.sample).toHaveLength(1);
    expect((await json(await api(ctx, marketing.token, '/v1/admin/segments/preview', { body: { segmentId: segment.id } }))).count).toBe(1);
    expect((await json(await api(ctx, marketing.token, '/v1/admin/segments/preview', { body: { builtinId: 'never_created_case' } }))).count).toBeGreaterThanOrEqual(0);

    // update drops the cached counts
    const patched = await api(ctx, marketing.token, `/v1/admin/segments/${segment.id}`, { method: 'PATCH', body: { name: 'Cairo and Giza', rule: { all: [{ field: 'governorate', op: 'in', value: ['cairo', 'giza'] }] } } });
    expect(patched.status).toBe(200);
    expect(await ctx.cache.get(SEGMENT_COUNTS_CACHE_KEY)).toBeNull();
    expect((await json(patched)).segment.name).toBe('Cairo and Giza');

    // delete
    expect((await api(ctx, marketing.token, `/v1/admin/segments/${segment.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await json(await api(ctx, marketing.token, '/v1/admin/segments'))).custom).toEqual([]);
    expect((await api(ctx, marketing.token, `/v1/admin/segments/${segment.id}`, { method: 'DELETE' })).status).toBe(404);
    const [row] = await ctx.db.select().from(segments).where(eq(segments.id, segment.id));
    expect(row!.deletedAt).not.toBeNull();

    const log = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, segment.id));
    expect(log.map((r) => r.action).sort()).toEqual(['segment.create', 'segment.delete', 'segment.update']);
    expect(log.every((r) => r.actorId === marketing.id)).toBe(true);
  });

  it('refuses rules that do not validate (422) and never lets them reach SQL', async () => {
    const bad: unknown[] = [
      { all: [] },
      { all: [{ field: 'password_hash', op: 'eq', value: 'x' }] },
      { all: [{ field: 'governorate', op: 'contains', value: 'c' }] },
      { all: [{ field: 'governorate', op: 'eq', value: "cairo' or 1=1 --" }] },
      { all: [{ field: 'creditsLeft', op: 'eq', value: 1 }] },
      { all: [{ field: 'creditsLeft', op: 'between', value: [5, 1] }] },
      { all: Array.from({ length: 13 }, () => ({ field: 'trialUsedUp', op: 'eq', value: true })) },
      { all: [{ any: [{ all: [{ field: 'trialUsedUp', op: 'eq', value: true }] }] }] },
      { not: [] },
      'all',
      null,
    ];
    for (const rule of bad) {
      const res = await create(marketing.token, { name: 'Bad', rule });
      expect([res.status, JSON.stringify(rule).slice(0, 60)]).toEqual([422, JSON.stringify(rule).slice(0, 60)]);
      expect((await api(ctx, marketing.token, '/v1/admin/segments/preview', { body: { rule } })).status).toBe(422);
    }
    expect((await create(marketing.token, { name: '', rule: RULE })).status).toBe(422);
    expect((await create(marketing.token, { name: 'x', rule: RULE, extra: 1 })).status).toBe(422);
  });

  it('keeps the built-in segments read-only', async () => {
    const builtin = (await json(await api(ctx, marketing.token, '/v1/admin/segments'))).builtin[0];
    expect((await api(ctx, marketing.token, `/v1/admin/segments/${builtin.id}`, { method: 'PATCH', body: { name: 'Mine' } })).status).toBe(409);
    expect((await api(ctx, marketing.token, `/v1/admin/segments/${builtin.id}`, { method: 'DELETE' })).status).toBe(409);
    expect((await api(ctx, marketing.token, '/v1/admin/segments/not-a-uuid', { method: 'PATCH', body: { name: 'Mine' } })).status).toBe(404);
  });

  it('will not delete a segment that an unfinished campaign still uses', async () => {
    const segment = (await json(await create(marketing.token, { name: 'Used', rule: RULE }))).segment;
    const campaign = (await json(await api(ctx, marketing.token, '/v1/admin/campaigns', { body: newCampaign({ segmentId: segment.id }) }))).campaign;
    const refused = await api(ctx, marketing.token, `/v1/admin/segments/${segment.id}`, { method: 'DELETE' });
    expect(refused.status).toBe(409);
    expect((await json(refused)).error.code).toBe('segment_in_use');
    await api(ctx, marketing.token, `/v1/admin/campaigns/${campaign.id}/end`, { method: 'POST' });
    expect((await api(ctx, marketing.token, `/v1/admin/segments/${segment.id}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('limits saved segments to 50', async () => {
    const own = await createTestContext({ simpleCatalogue: true });
    const staff = await makeUser(own, 'marketing');
    for (let i = 0; i < 50; i++) expect((await api(own, staff.token, '/v1/admin/segments', { body: { name: `S${i}`, rule: RULE } })).status).toBe(201);
    const res = await api(own, staff.token, '/v1/admin/segments', { body: { name: 'One too many', rule: RULE } });
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('segment_limit');
    await own.close();
  });
});

describe('built-in segment counts are the Insights counts', () => {
  it('shows the same numbers as the Insights opportunities', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await seedInsightsFixture(ctx.db);
    // The login is made with the real clock (jose checks it), the app then runs on the fixture's "now".
    const staff = await makeUser(ctx, 'marketing');
    ctx.setNow(NOW);
    const segmentsBody = await json(await api(ctx, staff.token, '/v1/admin/segments'));
    const insights = await getInsights(ctx.db, ctx.now(), 30);
    expect(segmentsBody.builtin.map((s: any) => [s.builtinId, s.count])).toEqual(insights.opportunities.map((o) => [o.id, o.count]));
    expect(segmentsBody.builtin.map((s: any) => s.count)).toEqual([2, 1, 1, 2, 2, 2]);
    // and the preview of a built-in lists exactly that many names (at most 20)
    for (const s of segmentsBody.builtin) {
      const p = await json(await api(ctx, staff.token, '/v1/admin/segments/preview', { body: { builtinId: s.builtinId } }));
      expect(p.count).toBe(s.count);
      expect(p.sample).toHaveLength(Math.min(20, s.count));
    }
    await ctx.close();
  });
});

describe('Owner Console messaging: campaigns', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let manager: TestUser;
  let marketing: TestUser;
  let viewer: TestUser;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    owner = await makeUser(ctx, 'owner');
    manager = await makeUser(ctx, 'manager');
    marketing = await makeUser(ctx, 'marketing');
    viewer = await makeUser(ctx, 'viewer');
  });
  afterAll(() => ctx.close());

  const post = (token: string, path: string, body?: unknown) => api(ctx, token, path, { method: 'POST', body: body ?? {} });
  const auditOf = async (id: string) => (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, id))).map((r) => r.action);

  it('a marketing person can run a whole announcement: draft, edit, activate, pause, end, duplicate - each step audited', async () => {
    const res = await post(marketing.token, '/v1/admin/campaigns', newCampaign());
    expect(res.status).toBe(201);
    const c = (await json(res)).campaign;
    expect(c).toMatchObject({ kind: 'announcement', status: 'draft', name: 'Spring offer', segment: null, giftCredits: 0, maxRecipients: null, stats: { delivered: 0, gifted: 0, giftTotal: 0 } });

    const edited = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}`, { method: 'PATCH', body: { name: 'Spring offer v2', content: { ...CONTENT, display: 'popup' } } });
    expect(edited.status).toBe(200);
    expect((await json(edited)).campaign).toMatchObject({ name: 'Spring offer v2', content: { display: 'popup' } });

    // activating puts it in the live list the sync reads (the cache is dropped by every write)
    expect((await post(marketing.token, `/v1/admin/campaigns/${c.id}/activate`)).status).toBe(200);
    expect(await ctx.cache.get(ACTIVE_CAMPAIGNS_CACHE_KEY)).toBeNull();
    // an active campaign cannot be edited: pause it first
    const blocked = await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}`, { method: 'PATCH', body: { name: 'Nope' } });
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.code).toBe('campaign_not_editable');

    expect((await post(marketing.token, `/v1/admin/campaigns/${c.id}/pause`)).status).toBe(200);
    expect((await post(marketing.token, `/v1/admin/campaigns/${c.id}/pause`)).status).toBe(409); // only an active one can be paused
    expect((await post(marketing.token, `/v1/admin/campaigns/${c.id}/activate`)).status).toBe(200);
    const copy = await post(marketing.token, `/v1/admin/campaigns/${c.id}/duplicate`);
    expect(copy.status).toBe(201);
    const copyBody = await json(copy);
    expect(copyBody.campaign).toMatchObject({ status: 'draft', name: 'Spring offer v2 (copy)', content: { display: 'popup' } });
    const ended = await post(marketing.token, `/v1/admin/campaigns/${c.id}/end`);
    expect((await json(ended)).campaign.status).toBe('ended');
    expect((await post(marketing.token, `/v1/admin/campaigns/${c.id}/activate`)).status).toBe(409); // an ended campaign stays ended

    expect(await auditOf(c.id)).toEqual(expect.arrayContaining(['campaign.create', 'campaign.update', 'campaign.activate', 'campaign.pause', 'campaign.end']));
    const log = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, c.id));
    expect(log.every((r) => r.actorId === marketing.id)).toBe(true);
    expect(log.filter((r) => r.action === 'campaign.activate')).toHaveLength(2);
    const copyId = copyBody.campaign.id;
    expect(await auditOf(copyId)).toEqual(['campaign.duplicate']);
  });

  it('lists and reads campaigns, newest first, with the price of a case for the cost line', async () => {
    const res = await api(ctx, viewer.token, '/v1/admin/campaigns');
    expect(res.status).toBe(403); // a viewer has no messaging.send
    const body = await json(await api(ctx, marketing.token, '/v1/admin/campaigns'));
    expect(body.pricePerCase).toBe(1000);
    expect(body.items.length).toBeGreaterThanOrEqual(2);
    const only = await json(await api(ctx, marketing.token, '/v1/admin/campaigns?status=draft'));
    expect(only.items.every((c: any) => c.status === 'draft')).toBe(true);
    expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${body.items[0].id}`)).status).toBe(200);
    expect((await api(ctx, marketing.token, '/v1/admin/campaigns/not-a-uuid')).status).toBe(404);
    expect((await api(ctx, marketing.token, '/v1/admin/campaigns?status=bogus')).status).toBe(422);
  });

  it('validates a campaign (content, link, dates, gift rules) and says which field is wrong', async () => {
    const fields = async (body: unknown) => {
      const res = await post(owner.token, '/v1/admin/campaigns', body);
      expect(res.status).toBe(422);
      return (await json(res)).error.fields as { path: string; code: string }[];
    };
    expect(await fields(newCampaign({ content: { ...CONTENT, titleEn: '' } }))).toContainEqual({ path: 'content.titleEn', code: 'title_invalid' });
    expect(await fields(newCampaign({ content: { ...CONTENT, bodyAr: 'x'.repeat(601) } }))).toContainEqual({ path: 'content.bodyAr', code: 'body_invalid' });
    expect(await fields(newCampaign({ content: { ...CONTENT, cta: { kind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'javascript:alert(1)' } } }))).toContainEqual({ path: 'content.cta.url', code: 'url_invalid' });
    expect(await fields(newCampaign({ content: { ...CONTENT, cta: { kind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'http://example.com' } } }))).toContainEqual({ path: 'content.cta.url', code: 'url_invalid' });
    expect(await fields(newCampaign({ startsAt: '2030-01-02T00:00:00Z', endsAt: '2030-01-01T00:00:00Z' }))).toContainEqual({ path: 'endsAt', code: 'end_before_start' });
    expect(await fields(newCampaign({ giftCredits: 2 }))).toContainEqual({ path: 'giftCredits', code: 'gift_not_allowed' });
    expect(await fields(newGift({ giftCredits: 0 }))).toContainEqual({ path: 'giftCredits', code: 'gift_required' });
    expect(await fields(newGift({ maxRecipients: null }))).toContainEqual({ path: 'maxRecipients', code: 'cap_required' });
    expect(await fields(newCampaign({ kind: 'whatsapp' }))).toContainEqual({ path: 'kind', code: 'kind_invalid' });
    expect(await fields(newCampaign({ segmentId: '5e6d0c00-0000-4000-8000-0000000000ff' }))).toContainEqual({ path: 'segmentId', code: 'segment_invalid' });
    const ok = await post(owner.token, '/v1/admin/campaigns', newCampaign({ content: { ...CONTENT, cta: { kind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'https://example.com/offer?x=1' } } }));
    expect(ok.status).toBe(201);
  });

  it('only the owner can create, edit, activate or duplicate a gift campaign; anyone with messaging.send can pause or end one', async () => {
    for (const who of [marketing, manager]) {
      const res = await post(who.token, '/v1/admin/campaigns', newGift());
      expect(res.status).toBe(403);
      expect((await json(res)).error.code).toBe('owner_required');
    }
    const gift = (await json(await post(owner.token, '/v1/admin/campaigns', newGift()))).campaign;
    expect(gift).toMatchObject({ kind: 'gift', giftCredits: 1, maxRecipients: 10, status: 'draft' });
    expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${gift.id}`, { method: 'PATCH', body: { giftCredits: 50 } })).status).toBe(403);
    expect((await post(marketing.token, `/v1/admin/campaigns/${gift.id}/activate`)).status).toBe(403);
    expect((await post(manager.token, `/v1/admin/campaigns/${gift.id}/duplicate`)).status).toBe(403);
    expect((await post(owner.token, `/v1/admin/campaigns/${gift.id}/activate`)).status).toBe(200);
    expect((await post(marketing.token, `/v1/admin/campaigns/${gift.id}/pause`)).status).toBe(200);
    expect((await post(marketing.token, `/v1/admin/campaigns/${gift.id}/end`)).status).toBe(200);
    // the audit trail says how much the gift could cost at most
    const [row] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'campaign.activate'));
    const activation = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, gift.id))).find((r) => r.action === 'campaign.activate')!;
    expect(row).toBeDefined();
    expect(activation.data).toMatchObject({ kind: 'gift', giftCredits: 1, maxRecipients: 10, pricePerCase: 1000, maxCost: 10_000 });
    expect(activation.actorId).toBe(owner.id);
  });

  it('refuses to activate a campaign whose end is already past, and a gift while the wallet is off', async () => {
    const past = (await json(await post(owner.token, '/v1/admin/campaigns', newCampaign({ startsAt: new Date(ctx.now() - 2 * 86_400_000).toISOString(), endsAt: new Date(ctx.now() - 86_400_000).toISOString() })))).campaign;
    const res = await post(owner.token, `/v1/admin/campaigns/${past.id}/activate`);
    expect(res.status).toBe(422);
    expect((await json(res)).error.fields).toContainEqual({ path: 'endsAt', code: 'end_in_past' });
    expect((await ctx.db.select().from(campaigns).where(eq(campaigns.id, past.id)))[0]!.status).toBe('draft');

    const gift = (await json(await post(owner.token, '/v1/admin/campaigns', newGift()))).campaign;
    const settings = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    expect((await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: { ...settings.credits, enabled: false } })).status).toBe(200);
    const off = await post(owner.token, `/v1/admin/campaigns/${gift.id}/activate`);
    expect(off.status).toBe(409);
    expect((await json(off)).error.code).toBe('credits_disabled');
    await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: { ...settings.credits, enabled: true } });
  });

  it('cannot edit "kind"; patch needs at least one field; unknown fields are refused', async () => {
    const c = (await json(await post(marketing.token, '/v1/admin/campaigns', newCampaign()))).campaign;
    expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}`, { method: 'PATCH', body: { kind: 'gift' } })).status).toBe(422);
    expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}`, { method: 'PATCH', body: {} })).status).toBe(422);
    expect((await api(ctx, marketing.token, `/v1/admin/campaigns/${c.id}`, { method: 'PATCH', body: { giftCredits: 3 } })).status).toBe(422); // an announcement gives nothing away
  });
});
