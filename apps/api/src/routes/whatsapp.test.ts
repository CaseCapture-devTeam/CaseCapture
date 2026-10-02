import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_WHATSAPP_TEMPLATES, STAFF_ROLES, type WhatsappListResponse } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, appSettings, campaignDeliveries, campaigns, users, walletLedger } from '../db/schema.js';
import { setRolePermissions } from '../services/permissions.js';
import { DAY_MS } from '../lib/billingMath.js';
import { firstNameOf } from '../services/whatsapp.js';

describe('WhatsApp outreach lists', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let marketing: TestUser;
  let support: TestUser;
  let oneCredit: string; // the built-in "one credit left" segment
  let quiet: string;
  let custom: string; // everyone with a plan "none" (a saved rule)

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    owner = await makeUser(ctx, 'owner');
    marketing = await makeUser(ctx, 'marketing');
    support = await makeUser(ctx, 'support');
    const builtin = (await json(await api(ctx, marketing.token, '/v1/admin/segments'))).builtin;
    oneCredit = builtin.find((s: any) => s.builtinId === 'one_credit_left').id;
    quiet = builtin.find((s: any) => s.builtinId === 'quiet_14d').id;
    custom = (await json(await api(ctx, marketing.token, '/v1/admin/segments', { body: { name: 'Cairo dentists', rule: { all: [{ field: 'governorate', op: 'eq', value: 'cairo' }] } } }))).segment.id;
  });
  afterAll(() => ctx.close());

  const list = async (who: TestUser, segmentId: string, query = ''): Promise<WhatsappListResponse> => {
    const res = await api(ctx, who.token, `/v1/admin/whatsapp/list?segmentId=${segmentId}${query}`);
    expect(res.status).toBe(200);
    return json(res);
  };
  const contact = (who: TestUser, segmentId: string, userId: string) => api(ctx, who.token, `/v1/admin/whatsapp/lists/${segmentId}/contacted`, { body: { userId } });
  const credit = async (name: string, over: Partial<typeof users.$inferInsert> = {}) => {
    const u = await makeUser(ctx, 'user', { name, walletBalance: 1000, createdAt: new Date(ctx.now() - 30 * DAY_MS), ...over });
    await ctx.db.update(users).set({ name }).where(eq(users.id, u.id));
    await ctx.db.insert(walletLedger).values({ userId: u.id, kind: 'topup', amount: 1000 });
    return u;
  };

  it('needs messaging.send AND users.view: phone numbers only go to people who may see them on the Users page', async () => {
    expect((await api(ctx, support.token, `/v1/admin/whatsapp/list?segmentId=${oneCredit}`)).status).toBe(403); // support can see users but has no messaging
    expect((await api(ctx, null, `/v1/admin/whatsapp/list?segmentId=${oneCredit}`)).status).toBe(401);
    // a messaging person who may NOT open the Users page is refused too
    await setRolePermissions(ctx.db, 'marketing', ['messaging.send', 'insights.view'], ctx.now());
    const refused = await api(ctx, marketing.token, `/v1/admin/whatsapp/list?segmentId=${oneCredit}`);
    expect(refused.status).toBe(403);
    expect((await json(refused)).error.code).toBe('forbidden');
    expect((await contact(marketing, oneCredit, randomUUID())).status).toBe(403);
    expect((await api(ctx, marketing.token, `/v1/admin/whatsapp/lists/${oneCredit}/template`, { method: 'PUT', body: { templateEn: 'x', templateAr: 'y', language: 'en' } })).status).toBe(403);
    await setRolePermissions(ctx.db, 'marketing', ['insights.view', 'messaging.send', 'users.view', 'overview.view'], ctx.now());
    expect((await api(ctx, marketing.token, `/v1/admin/whatsapp/list?segmentId=${oneCredit}`)).status).toBe(200);
    expect(STAFF_ROLES).toContain('marketing');
  });

  it('lists the dentists in the segment with phone, specialty, governorate, last active and the values the template needs; hides suspended and opted-out dentists', async () => {
    const mona = await credit('Dr Mona Ali', { governorate: 'cairo', mainSpecialty: 'ortho', lastLoginAt: new Date(ctx.now() - 20 * DAY_MS) });
    const omar = await credit('Omar Hassan');
    const hidden = await credit('Hidden Hani');
    const suspended = await credit('Suspended Sami', { status: 'suspended' });
    await makeUser(ctx, 'user', { name: 'Not in the group' });
    await api(ctx, support.token, `/v1/admin/users/${hidden.id}/whatsapp-block`, { body: { blocked: true } });

    const body = await list(marketing, oneCredit);
    expect(body.segment).toMatchObject({ id: oneCredit, builtinId: 'one_credit_left' });
    const names = body.items.map((i) => i.name);
    expect(names).toContain('Dr Mona Ali');
    expect(names).toContain('Omar Hassan');
    expect(names).not.toContain('Hidden Hani');
    expect(names).not.toContain('Suspended Sami');
    expect(names).not.toContain('Not in the group');
    const m = body.items.find((i) => i.userId === mona.id)!;
    expect(m).toMatchObject({ phone: mona.phone, specialty: 'ortho', governorate: 'cairo', contacted: null, recent: null });
    expect(m.lastActiveAt).not.toBeNull();
    expect(m.vars).toMatchObject({ name: 'Dr Mona Ali', firstName: 'Mona', casesLeft: '1', planEnds: '' });
    expect(m.vars.inviteLink).toBe('http://localhost:5173/register');
    expect(body.total).toBe(body.items.length);
    expect(body.recentDays).toBe(7);
    expect(omar.id).toBeDefined();
    expect(suspended.id).toBeDefined();
    // never a download: the same address with a csv request still answers JSON, and there is no CSV address
    const csv = await api(ctx, marketing.token, `/v1/admin/whatsapp/list?segmentId=${oneCredit}&format=csv`);
    expect(csv.headers.get('content-type')).toContain('application/json');
    expect((await api(ctx, marketing.token, `/v1/admin/whatsapp/list.csv?segmentId=${oneCredit}`)).status).toBe(404);
  });

  it('works for the quiet groups that cannot be reached in the app (WhatsApp is how they are reached) and for saved segments', async () => {
    const q = await makeUser(ctx, 'user', { name: 'Quiet Qamar', createdAt: new Date(ctx.now() - 90 * DAY_MS), lastLoginAt: new Date(ctx.now() - 40 * DAY_MS) });
    const { caseFingerprints } = await import('../db/schema.js');
    await ctx.db.insert(caseFingerprints).values({ userId: q.id, caseUuid: randomUUID(), createdAt: new Date(ctx.now() - 80 * DAY_MS), firstExportedAt: new Date(ctx.now() - 80 * DAY_MS), exportCount: 1 });
    expect((await list(marketing, quiet)).items.map((i) => i.userId)).toContain(q.id);
    const c = await makeUser(ctx, 'user', { name: 'Cairo Cora', governorate: 'cairo' });
    expect((await list(marketing, custom)).items.map((i) => i.userId)).toContain(c.id);
  });

  it('pages through a long list (25 by default), with the total, and unknown segments are 404', async () => {
    const own = await createTestContext({ simpleCatalogue: true });
    const staff = await makeUser(own, 'owner');
    const seg = (await json(await api(own, staff.token, '/v1/admin/segments', { body: { name: 'Cairo', rule: { all: [{ field: 'governorate', op: 'eq', value: 'cairo' }] } } }))).segment.id;
    for (let i = 0; i < 7; i++) await makeUser(own, 'user', { name: `Dr Person ${i}`, governorate: 'cairo' });
    const first = await json(await api(own, staff.token, `/v1/admin/whatsapp/list?segmentId=${seg}&limit=3`));
    expect(first.items).toHaveLength(3);
    expect(first.total).toBe(7);
    expect(first.nextCursor).not.toBeNull();
    const second = await json(await api(own, staff.token, `/v1/admin/whatsapp/list?segmentId=${seg}&limit=3&cursor=${first.nextCursor}`));
    const third = await json(await api(own, staff.token, `/v1/admin/whatsapp/list?segmentId=${seg}&limit=3&cursor=${second.nextCursor}`));
    expect(third.items).toHaveLength(1);
    expect(third.nextCursor).toBeNull();
    const all = [...first.items, ...second.items, ...third.items].map((i: any) => i.userId);
    expect(new Set(all).size).toBe(7);
    expect((await api(own, staff.token, `/v1/admin/whatsapp/list?segmentId=${randomUUID()}`)).status).toBe(404);
    expect((await api(own, staff.token, '/v1/admin/whatsapp/list')).status).toBe(422);
    await own.close();
  });

  describe('message templates', () => {
    it('starts from a sensible default for the group, and keeps what the owner saves, per list', async () => {
      const before = await list(marketing, oneCredit);
      expect(before.templateSaved).toBe(false);
      expect(before.template).toEqual({ templateEn: DEFAULT_WHATSAPP_TEMPLATES.one_credit_left!.en, templateAr: DEFAULT_WHATSAPP_TEMPLATES.one_credit_left!.ar, language: 'ar' });
      const input = { templateEn: 'Hi Dr {{firstName}}, {{casesLeft}} left. {{inviteLink}}', templateAr: 'مرحبًا دكتور {{firstName}} تبقّى {{casesLeft}}', language: 'en' };
      const saved = await api(ctx, marketing.token, `/v1/admin/whatsapp/lists/${oneCredit}/template`, { method: 'PUT', body: input });
      expect(saved.status).toBe(200);
      const after = await list(marketing, oneCredit);
      expect(after.templateSaved).toBe(true);
      expect(after.template).toEqual(input);
      // another list is untouched
      expect((await list(marketing, custom)).templateSaved).toBe(false);
      // saving again changes the same list row (one list per segment)
      await api(ctx, marketing.token, `/v1/admin/whatsapp/lists/${oneCredit}/template`, { method: 'PUT', body: { ...input, language: 'ar' } });
      expect((await ctx.db.select().from(campaigns).where(eq(campaigns.kind, 'whatsapp'))).filter((c) => c.segmentId === oneCredit)).toHaveLength(1);
      const [log] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'whatsapp.template'));
      expect(log).toMatchObject({ actorId: marketing.id, targetType: 'segment', targetId: oneCredit });
    });

    it('refuses an unknown variable with a plain code, and bad shapes', async () => {
      const put = (body: unknown) => api(ctx, marketing.token, `/v1/admin/whatsapp/lists/${oneCredit}/template`, { method: 'PUT', body });
      const bad = await put({ templateEn: 'Hi {{surname}}', templateAr: 'مرحبا', language: 'en' });
      expect(bad.status).toBe(422);
      expect((await json(bad)).error.fields).toContainEqual({ path: 'templateEn', code: 'template_unknown_variable' });
      expect((await put({ templateEn: 'ok', templateAr: '{{x}}', language: 'en' })).status).toBe(422);
      expect((await put({ templateEn: '', templateAr: 'ok', language: 'en' })).status).toBe(422);
      expect((await put({ templateEn: 'ok', templateAr: 'ok', language: 'fr' })).status).toBe(422);
      expect((await put({ templateEn: 'ok', templateAr: 'ok', language: 'en', extra: 1 })).status).toBe(422);
    });

    it('knows how to take a dentist\'s first name', () => {
      expect(firstNameOf('Dr Mona Ali')).toBe('Mona');
      expect(firstNameOf('dr. Omar Hassan')).toBe('Omar');
      expect(firstNameOf('Omar')).toBe('Omar');
      expect(firstNameOf('د. منى علي')).toBe('منى');
      expect(firstNameOf('دكتور أحمد')).toBe('أحمد');
      expect(firstNameOf('  ')).toBe('');
    });
  });

  describe('contacted marks', () => {
    it('marks a dentist once; marking again changes nothing; the list shows who and when; "not contacted yet" hides them', async () => {
      const u = await credit('Contact Candidate');
      const first = await contact(marketing, oneCredit, u.id);
      expect(first.status).toBe(200);
      const a = await json(first);
      expect(a.created).toBe(true);
      expect(a.contacted.by).toEqual({ id: marketing.id, name: expect.any(String) });
      ctx.advance(60_000); // a minute later
      const again = await json(await contact(marketing, oneCredit, u.id));
      expect(again.created).toBe(false);
      expect(again.contacted).toEqual(a.contacted);
      // a different staff member cannot take it over
      const other = await json(await contact(owner, oneCredit, u.id));
      expect(other.created).toBe(false);
      expect(other.contacted.by.id).toBe(marketing.id);

      const row = (await list(marketing, oneCredit)).items.find((i) => i.userId === u.id)!;
      expect(row.contacted).toMatchObject({ by: { id: marketing.id } });
      expect(new Date(row.contacted!.at).getTime()).toBe(new Date(a.contacted.at).getTime());
      expect((await list(marketing, oneCredit, '&filter=not_contacted')).items.map((i) => i.userId)).not.toContain(u.id);
      expect((await list(marketing, oneCredit, '&filter=all')).items.map((i) => i.userId)).toContain(u.id);
      const filtered = await list(marketing, oneCredit, '&filter=not_contacted');
      expect(filtered.total).toBe(filtered.items.length);

      // audited exactly once
      const log = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, u.id))).filter((r) => r.action === 'whatsapp.contacted');
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ actorId: marketing.id, targetType: 'user' });
    });

    it('two staff members tapping at the same moment: one wins, both are told who, one audit row, one mark', async () => {
      const u = await credit('Race Candidate');
      const [x, y] = await Promise.all([contact(marketing, oneCredit, u.id), contact(owner, oneCredit, u.id)]);
      const [a, b] = [await json(x), await json(y)];
      expect(a.contacted.by.id).toBe(b.contacted.by.id);
      expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
      const rows = (await ctx.db.select().from(campaignDeliveries).where(eq(campaignDeliveries.userId, u.id))).filter((r) => r.contactedAt !== null);
      expect(rows).toHaveLength(1);
      expect((await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, u.id))).filter((r) => r.action === 'whatsapp.contacted')).toHaveLength(1);
    });

    it('refuses a dentist who is not in the list, who asked not to be contacted, or who is not an active dentist', async () => {
      const stranger = await makeUser(ctx, 'user', { name: 'Stranger' });
      const refused = await contact(marketing, oneCredit, stranger.id);
      expect(refused.status).toBe(409);
      expect((await json(refused)).error.code).toBe('not_in_list');
      const blocked = await credit('Blocked Bella');
      await api(ctx, support.token, `/v1/admin/users/${blocked.id}/whatsapp-block`, { body: { blocked: true } });
      const b = await contact(marketing, oneCredit, blocked.id);
      expect(b.status).toBe(409);
      expect((await json(b)).error.code).toBe('whatsapp_blocked');
      expect((await contact(marketing, oneCredit, randomUUID())).status).toBe(404);
      expect((await contact(marketing, oneCredit, owner.id)).status).toBe(404); // staff are not dentists
      expect((await api(ctx, marketing.token, `/v1/admin/whatsapp/lists/${oneCredit}/contacted`, { body: { userId: 'nope' } })).status).toBe(422);
      expect((await contact(marketing, randomUUID(), blocked.id)).status).toBe(404);
    });

    it('warns when a dentist was contacted from ANOTHER list lately, only inside the window the owner set', async () => {
      const u = await credit('Double Dora', { governorate: 'cairo' }); // in "one credit left" AND in "Cairo dentists"
      expect((await json(await contact(marketing, custom, u.id))).created).toBe(true);
      const view = (await list(marketing, oneCredit)).items.find((i) => i.userId === u.id)!;
      expect(view.contacted).toBeNull();
      expect(view.recent).toMatchObject({ list: 'Cairo dentists' });
      // the list that made the mark shows the mark, not a warning
      expect((await list(marketing, custom)).items.find((i) => i.userId === u.id)).toMatchObject({ recent: null, contacted: { by: { id: marketing.id } } });
      // outside the window: no warning
      ctx.advance(8 * DAY_MS);
      expect((await list(marketing, oneCredit)).items.find((i) => i.userId === u.id)!.recent).toBeNull();
      // switched off (0 days): never a warning
      await ctx.db.insert(appSettings).values({ key: 'messaging', value: { frequencyHours: 24, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 0 } });
      ctx.advance(-8 * DAY_MS);
      const off = await list(marketing, oneCredit);
      expect(off.items.find((i) => i.userId === u.id)!.recent).toBeNull();
      expect(off.recentDays).toBe(0);
      await ctx.db.delete(appSettings).where(eq(appSettings.key, 'messaging'));
    });
  });

  describe('"do not contact on WhatsApp" flag', () => {
    it('is set on the dentist\'s page by someone who may edit users, is audited, shows on the profile, and hides the dentist from every list', async () => {
      const u = await credit('Flag Fiona', { governorate: 'cairo' });
      expect((await list(marketing, oneCredit)).items.map((i) => i.userId)).toContain(u.id);
      expect((await api(ctx, marketing.token, `/v1/admin/users/${u.id}/whatsapp-block`, { body: { blocked: true } })).status).toBe(403); // marketing has no users.edit
      const set = await api(ctx, support.token, `/v1/admin/users/${u.id}/whatsapp-block`, { body: { blocked: true } });
      expect(set.status).toBe(200);
      expect(await json(set)).toEqual({ blocked: true });
      expect((await json(await api(ctx, support.token, `/v1/admin/users/${u.id}`))).profile.whatsappBlocked).toBe(true);
      for (const seg of [oneCredit, custom]) expect((await list(marketing, seg)).items.map((i) => i.userId)).not.toContain(u.id);
      const [log] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, u.id));
      expect(log).toMatchObject({ action: 'user.whatsapp_block', actorId: support.id, before: { blocked: false }, after: { blocked: true } });
      // allowed again
      await api(ctx, support.token, `/v1/admin/users/${u.id}/whatsapp-block`, { body: { blocked: false } });
      expect((await list(marketing, oneCredit)).items.map((i) => i.userId)).toContain(u.id);
      expect((await api(ctx, support.token, `/v1/admin/users/${u.id}/whatsapp-block`, { body: { blocked: 'yes' } })).status).toBe(422);
      expect((await api(ctx, support.token, `/v1/admin/users/${randomUUID()}/whatsapp-block`, { body: { blocked: true } })).status).toBe(404);
    });
  });
});
