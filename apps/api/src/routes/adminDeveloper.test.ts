import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, type Permission } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { PASSWORD, api, json, makeUser, submitPlanRequest, syncEvents, exportedEvent, type TestUser } from '../test/adminHelpers.js';
import { body as issuesBody, postIssues } from '../test/issuesHelpers.js';
import { staffRoleMarks, users } from '../db/schema.js';
import { setRolePermissions } from '../services/permissions.js';

/**
 * End-to-end simulation of the Developer staff role: how the account is made (invitation, promotion, role change), every console route it may use (200, and with no phone
 * number, e-mail address, plan or payment in anything it receives), every route it may not (403), the two-step login that stays required, and the roles editor.
 */

const SECRET_EMAIL = 'layla.secret@private-mail.example';
const SECRET_PHONE = '+201055566677';

const DENIED: { name: string; method: string; path: string; body?: unknown }[] = (() => {
  const id = randomUUID();
  return [
    { name: 'overview', method: 'GET', path: '/v1/admin/overview' },
    // payments
    { name: 'requests.list', method: 'GET', path: '/v1/admin/payment-requests' },
    { name: 'requests.approve', method: 'POST', path: `/v1/admin/payment-requests/${id}/approve`, body: {} },
    { name: 'requests.reject', method: 'POST', path: `/v1/admin/payment-requests/${id}/reject`, body: { reason: 'no' } },
    { name: 'requests.bulk', method: 'POST', path: '/v1/admin/payment-requests/bulk-approve', body: { ids: [id] } },
    { name: 'payments-auto.get', method: 'GET', path: '/v1/admin/settings/payments-auto' },
    { name: 'payments-auto.put', method: 'PUT', path: '/v1/admin/settings/payments-auto', body: {} },
    { name: 'reader-health', method: 'GET', path: '/v1/admin/payments/reader-health' },
    // plans, subscriptions, packs
    { name: 'subs.list', method: 'GET', path: '/v1/admin/subscriptions' },
    { name: 'subs.cancel', method: 'POST', path: `/v1/admin/subscriptions/${id}/cancel`, body: { reason: 'x' } },
    { name: 'plans.list', method: 'GET', path: '/v1/admin/plans' },
    { name: 'plans.create', method: 'POST', path: '/v1/admin/plans', body: {} },
    { name: 'plans.remove', method: 'DELETE', path: '/v1/admin/plans/ghost' },
    { name: 'packs.list', method: 'GET', path: '/v1/admin/packs' },
    { name: 'packs.remove', method: 'DELETE', path: '/v1/admin/packs/ghost' },
    // grants, deleting, account edits
    { name: 'users.grant', method: 'POST', path: `/v1/admin/users/${id}/grant-plan`, body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } },
    { name: 'users.extend', method: 'POST', path: `/v1/admin/users/${id}/extend`, body: { days: 3 } },
    { name: 'users.bonus', method: 'POST', path: `/v1/admin/users/${id}/bonus`, body: { cases: 2, reason: 'gift' } },
    { name: 'users.delete', method: 'DELETE', path: `/v1/admin/users/${id}`, body: { confirmEmail: 'x@example.com' } },
    { name: 'users.note', method: 'POST', path: `/v1/admin/users/${id}/notes`, body: { text: 'hello' } },
    { name: 'users.suspend', method: 'POST', path: `/v1/admin/users/${id}/suspend`, body: { reason: 'x' } },
    { name: 'users.reactivate', method: 'POST', path: `/v1/admin/users/${id}/reactivate`, body: {} },
    { name: 'users.logout-all', method: 'POST', path: `/v1/admin/users/${id}/logout-all`, body: {} },
    { name: 'users.reset-link', method: 'POST', path: `/v1/admin/users/${id}/reset-link`, body: {} },
    { name: 'users.email', method: 'POST', path: `/v1/admin/users/${id}/email`, body: { email: 'new@example.com' } },
    { name: 'users.trial-limit', method: 'POST', path: `/v1/admin/users/${id}/trial-limit`, body: { limit: 5 } },
    { name: 'users.referral-block', method: 'POST', path: `/v1/admin/users/${id}/referral-block`, body: { blocked: true } },
    { name: 'users.whatsapp-block', method: 'POST', path: `/v1/admin/users/${id}/whatsapp-block`, body: { blocked: true } },
    { name: 'wallet.get', method: 'GET', path: `/v1/admin/users/${id}/wallet` },
    { name: 'wallet.adjust', method: 'POST', path: `/v1/admin/users/${id}/wallet/adjust`, body: { amount: 100, reason: 'gift' } },
    { name: 'referrals', method: 'GET', path: '/v1/admin/referrals' },
    { name: 'portfolios', method: 'GET', path: '/v1/admin/portfolios' },
    { name: 'portfolios.take-down', method: 'POST', path: `/v1/admin/portfolios/${id}/take-down`, body: {} },
    // team and roles
    { name: 'team', method: 'GET', path: '/v1/admin/team' },
    { name: 'team.invite', method: 'POST', path: '/v1/admin/team/invite', body: { email: 'x@example.com', role: 'viewer', name: 'Xavier' } },
    { name: 'team.promote', method: 'POST', path: '/v1/admin/team/promote', body: { userId: id, role: 'viewer' } },
    { name: 'team.change', method: 'PATCH', path: `/v1/admin/team/${id}`, body: { role: 'viewer' } },
    { name: 'team.remove', method: 'DELETE', path: `/v1/admin/team/${id}` },
    { name: 'team.reset-mfa', method: 'POST', path: `/v1/admin/team/${id}/reset-mfa`, body: {} },
    { name: 'roles.get', method: 'GET', path: '/v1/admin/roles' },
    { name: 'roles.put', method: 'PUT', path: '/v1/admin/roles', body: { roles: { developer: ['users.view'] } } },
    // money pages
    { name: 'finance.summary', method: 'GET', path: '/v1/admin/finance/summary' },
    { name: 'finance.expenses', method: 'POST', path: '/v1/admin/finance/expenses', body: {} },
    { name: 'finance.export', method: 'GET', path: '/v1/admin/finance/export' },
    { name: 'marketing', method: 'GET', path: '/v1/admin/marketing' },
    // messaging and lists of phone numbers
    { name: 'insights', method: 'GET', path: '/v1/admin/insights' },
    { name: 'segments', method: 'GET', path: '/v1/admin/segments' },
    { name: 'campaigns', method: 'GET', path: '/v1/admin/campaigns' },
    { name: 'campaigns.create', method: 'POST', path: '/v1/admin/campaigns', body: { kind: 'announcement', name: 'x', segmentId: null, content: { display: 'banner', titleEn: 'a', titleAr: 'b', bodyEn: 'c', bodyAr: 'd', dismissible: true } } },
    { name: 'autopilot', method: 'GET', path: '/v1/admin/autopilot' },
    { name: 'email.status', method: 'GET', path: '/v1/admin/email/status' },
    { name: 'whatsapp.list', method: 'GET', path: `/v1/admin/whatsapp/list?segmentId=${id}` },
    // content and the settings (everything but the read-only feature switches)
    { name: 'content.draft', method: 'GET', path: '/v1/admin/content/draft' },
    { name: 'content.publish', method: 'POST', path: '/v1/admin/content/publish', body: {} },
    { name: 'settings.put.features', method: 'PUT', path: '/v1/admin/settings/features', body: { journey: true, patientPage: true, teams: true, cycle: true } },
    { name: 'settings.put.registration', method: 'PUT', path: '/v1/admin/settings/registration', body: { open: true, emailVerificationRequired: false } },
    { name: 'settings.put.payments', method: 'PUT', path: '/v1/admin/settings/payments', body: {} },
    { name: 'settings.put.maintenance', method: 'PUT', path: '/v1/admin/settings/maintenance', body: { active: true, messageEn: 'x', messageAr: 'y' } },
    { name: 'usage.prices.put', method: 'PUT', path: '/v1/admin/usage/prices', body: {} },
  ];
})();

describe('the Developer role (end to end)', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let developer: TestUser;
  let viewer: TestUser;
  let layla: TestUser;
  const dev = (path: string, init: { method?: string; body?: unknown } = {}) => api(ctx, developer.token, path, init);
  const own = (path: string, init: { method?: string; body?: unknown } = {}) => api(ctx, owner.token, path, init);

  beforeAll(async () => {
    ctx = await createTestContext();
    owner = await makeUser(ctx, 'owner');
    developer = await makeUser(ctx, 'developer', { name: 'Dina Developer' });
    viewer = await makeUser(ctx, 'viewer');
    layla = await makeUser(ctx, 'user', { name: 'Dr Layla Hassan', email: SECRET_EMAIL, phone: SECRET_PHONE });

    // A dentist with money history: a payment request the owner approves (a subscription and a payment on her timeline), a sync event, a support message, a problem report.
    const request = await submitPlanRequest(ctx, layla.token, 'basic', 'monthly');
    expect((await own(`/v1/admin/payment-requests/${request.id}/approve`, { method: 'POST', body: {} })).status).toBe(200);
    expect((await syncEvents(ctx, layla.token, [exportedEvent()])).status).toBe(200);
    expect((await api(ctx, layla.token, '/v1/support/messages', { body: { body: 'My photos do not load', clientId: randomUUID(), lang: 'en' } })).status).toBe(200);
    expect((await postIssues(ctx, layla.token, issuesBody())).status).toBe(200);
    // The owner corrects her e-mail: the audit log row carries the e-mail addresses.
    expect((await own(`/v1/admin/users/${layla.id}/email`, { body: { email: 'layla.fixed@private-mail.example' } })).status).toBe(200);
  }, 60_000);
  afterAll(() => ctx.close());

  describe('how the account is made', () => {
    it('an invitation to the Developer role works end to end and the account is a viewer plus a mark', async () => {
      const invited = await own('/v1/admin/team/invite', { body: { email: 'Dev@Example.com', role: 'developer', name: 'Dan Developer' } });
      expect(invited.status).toBe(201);
      expect((await json(invited)).invite).toMatchObject({ email: 'dev@example.com', role: 'developer' });
      const token = /staff-invite\?token=([\w-]+)/.exec(ctx.mailer.lastTo('dev@example.com')!.text)![1]!;
      const accepted = await api(ctx, null, '/v1/auth/accept-invite', { body: { token, name: 'Dan Developer', phone: '01012345678', password: PASSWORD } });
      expect(accepted.status).toBe(200);
      expect((await json(accepted)).user.role).toBe('developer');

      const [row] = await ctx.db.select().from(users).where(eq(users.email, 'dev@example.com'));
      expect(row!.role).toBe('viewer');
      expect(await ctx.db.select().from(staffRoleMarks).where(eq(staffRoleMarks.userId, row!.id))).toHaveLength(1);

      const team = await json(await own('/v1/admin/team'));
      expect(team.members.find((m: any) => m.email === 'dev@example.com').role).toBe('developer');
      // the invited developer signs in and the console knows the role
      const login = await json(await api(ctx, null, '/v1/auth/login', { body: { identifier: 'dev@example.com', password: PASSWORD } }));
      const me = await json(await api(ctx, login.accessToken, '/v1/admin/me'));
      expect(me.role).toBe('developer');
      expect(me.user.role).toBe('developer');
      expect(me.permissions).toEqual(expect.arrayContaining(DEFAULT_ROLE_PERMISSIONS.developer as Permission[]));
      expect(me.permissions).toHaveLength(DEFAULT_ROLE_PERMISSIONS.developer.length);
    });

    it('promoting a dentist, changing the role away and back, and removing the person all keep the mark in step', async () => {
      const colleague = await makeUser(ctx, 'user', { name: 'Dr Colleague' });
      const promoted = await own('/v1/admin/team/promote', { body: { userId: colleague.id, role: 'developer' } });
      expect(promoted.status).toBe(200);
      expect((await json(promoted)).member.role).toBe('developer');
      const roleOf = async () => (await json(await api(ctx, colleague.token, '/v1/admin/me'))).role;
      expect(await roleOf()).toBe('developer');

      expect((await own(`/v1/admin/team/${colleague.id}`, { method: 'PATCH', body: { role: 'manager' } })).status).toBe(200);
      expect(await roleOf()).toBe('manager');
      expect(await ctx.db.select().from(staffRoleMarks).where(eq(staffRoleMarks.userId, colleague.id))).toHaveLength(0);

      expect((await own(`/v1/admin/team/${colleague.id}`, { method: 'PATCH', body: { role: 'developer' } })).status).toBe(200);
      expect(await roleOf()).toBe('developer');
      // developer -> viewer keeps the stored role but drops the mark: the person is a plain viewer now
      expect((await own(`/v1/admin/team/${colleague.id}`, { method: 'PATCH', body: { role: 'viewer' } })).status).toBe(200);
      expect(await roleOf()).toBe('viewer');
      expect((await own(`/v1/admin/team/${colleague.id}`, { method: 'PATCH', body: { role: 'developer' } })).status).toBe(200);

      expect((await own(`/v1/admin/team/${colleague.id}`, { method: 'DELETE' })).status).toBe(204);
      expect((await api(ctx, colleague.token, '/v1/admin/me')).status).toBe(403);
      expect(await ctx.db.select().from(staffRoleMarks).where(eq(staffRoleMarks.userId, colleague.id))).toHaveLength(0);
      expect((await ctx.db.select().from(users).where(eq(users.id, colleague.id)))[0]!.role).toBe('user');
    });

    it('a leftover mark can never lift a plain dentist or another role into a different console role', async () => {
      const stray = await makeUser(ctx, 'user');
      await ctx.db.insert(staffRoleMarks).values({ userId: stray.id, role: 'developer' });
      expect((await api(ctx, stray.token, '/v1/admin/me')).status).toBe(403);
      const manager = await makeUser(ctx, 'manager');
      await ctx.db.insert(staffRoleMarks).values({ userId: manager.id, role: 'developer' });
      expect((await json(await api(ctx, manager.token, '/v1/admin/me'))).role).toBe('manager');
    });

    it('a suspended or removed developer is refused on the very next request', async () => {
      const temp = await makeUser(ctx, 'developer');
      expect((await api(ctx, temp.token, '/v1/admin/usage/summary')).status).toBe(200);
      await ctx.db.update(users).set({ status: 'suspended' }).where(eq(users.id, temp.id));
      expect((await api(ctx, temp.token, '/v1/admin/usage/summary')).status).toBe(403);
    });
  });

  describe('what the developer may open', () => {
    it('/admin/me lists exactly the developer permissions', async () => {
      const me = await json(await dev('/v1/admin/me'));
      expect(me.role).toBe('developer');
      expect([...me.permissions].sort()).toEqual([...DEFAULT_ROLE_PERMISSIONS.developer].sort());
      for (const p of ['users.contact', 'users.billing', 'users.edit', 'users.grant_plan', 'users.delete', 'team.manage', 'settings.view', 'settings.edit', 'overview.view', 'messaging.send', 'usage.edit']) {
        expect(me.permissions).not.toContain(p);
      }
    });

    it('the dentist list shows names and the technical columns but no phone, no e-mail, no plan', async () => {
      const res = await dev('/v1/admin/users?role=user');
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(SECRET_PHONE);
      expect(text).not.toContain(SECRET_EMAIL);
      expect(text).not.toContain('layla.fixed');
      const page = JSON.parse(text);
      const row = page.items.find((u: any) => u.id === layla.id);
      expect(row).toMatchObject({ name: 'Dr Layla Hassan', role: 'user', phone: '', planCode: '', billing: null, subEndsAt: null });
      expect(row.email).toMatch(/^l\*\*\*@/);
      expect(typeof row.casesTotal).toBe('number');
      expect(row).toHaveProperty('lastActiveAt');
      // the owner sees everything
      const full = (await json(await own('/v1/admin/users?role=user'))).items.find((u: any) => u.id === layla.id);
      expect(full).toMatchObject({ phone: SECRET_PHONE, planCode: 'basic' });
    });

    it('cannot find a dentist by e-mail or phone: the search looks at names only, the plan filter is ignored', async () => {
      const find = async (q: string) => (await json(await dev(`/v1/admin/users?role=user&q=${encodeURIComponent(q)}`))).items.map((u: any) => u.id);
      expect(await find('Layla')).toEqual([layla.id]);
      expect(await find('private-mail')).toEqual([]);
      expect(await find('layla.fixed')).toEqual([]);
      expect(await find('1055566677')).toEqual([]);
      const owned = async (q: string) => (await json(await own(`/v1/admin/users?role=user&q=${encodeURIComponent(q)}`))).items.map((u: any) => u.id);
      expect(await owned('private-mail')).toEqual([layla.id]);
      // plan=basic would narrow the list for someone who may see plans; for the developer it is ignored
      const withPlan = await json(await dev('/v1/admin/users?role=user&plan=basic'));
      expect(withPlan.items.length).toBeGreaterThan(1);
    });

    it('the user list shows the real role of a developer and filters by it (a developer is not listed as a viewer)', async () => {
      const ids = async (role: string) => (await json(await own(`/v1/admin/users?role=${role}`))).items.map((u: any) => u.id);
      expect(await ids('developer')).toContain(developer.id);
      expect(await ids('viewer')).toContain(viewer.id);
      expect(await ids('viewer')).not.toContain(developer.id);
      expect(await ids('staff')).toEqual(expect.arrayContaining([developer.id, viewer.id, owner.id]));
      const row = (await json(await own('/v1/admin/users?role=developer'))).items.find((u: any) => u.id === developer.id);
      expect(row.role).toBe('developer');
      expect((await json(await own(`/v1/admin/users/${developer.id}`))).profile.role).toBe('developer');
    });

    it('the CSV of the dentist list is cleaned the same way', async () => {
      const res = await dev('/v1/admin/users?format=csv');
      expect(res.status).toBe(200);
      const csv = await res.text();
      expect(csv).not.toContain(SECRET_PHONE);
      expect(csv).not.toContain(SECRET_EMAIL);
      expect(csv).toContain('Dr Layla Hassan');
    });

    it('the dentist page is technical only: no phone, e-mail, plan, payment, wallet, note or connection address', async () => {
      await own(`/v1/admin/users/${layla.id}/notes`, { body: { text: 'She prefers WhatsApp on 01055566677' } });
      const res = await dev(`/v1/admin/users/${layla.id}`);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(SECRET_PHONE);
      expect(text).not.toContain(SECRET_EMAIL);
      expect(text).not.toContain('layla.fixed@private-mail.example');
      expect(text).not.toContain('WhatsApp');
      const detail = JSON.parse(text);
      expect(detail.profile).toMatchObject({ name: 'Dr Layla Hassan', phone: '', role: 'user', trialLimitOverride: null });
      expect(detail.profile.email).toMatch(/^l\*\*\*@/);
      expect(detail.subscriptions).toEqual({ current: null, scheduled: [], history: [] });
      expect(detail.requests).toEqual([]);
      expect(detail.wallet).toEqual({ balance: 0, reuseFlags: 0 });
      expect(detail.notes).toEqual([]);
      expect(detail.quota).toMatchObject({ monthlyLimit: null, usedThisPeriod: 0, bonusGranted: 0 });
      expect(detail.referral).toMatchObject({ invitedBy: null, invited: 0, joined: 0, code: null });
      expect(detail.timeline.items.filter((i: any) => ['payment', 'subscription', 'bonus'].includes(i.source))).toEqual([]);
      for (const s of detail.sessions) expect(s.ip).toBeNull();
      expect(detail.cases).toHaveLength(1);
      // the owner still sees all of it
      const full = await json(await own(`/v1/admin/users/${layla.id}`));
      expect(full.profile.phone).toBe(SECRET_PHONE);
      expect(full.requests.length).toBeGreaterThan(0);
      expect(full.subscriptions.current).toBeTruthy();
      expect(full.notes).toHaveLength(1);
    });

    it('the technical view: devices with their app build, the latest problem reports and the sync figures', async () => {
      const res = await dev(`/v1/admin/users/${layla.id}/technical`);
      expect(res.status).toBe(200);
      const tech = await json(res);
      expect(tech.devices.length).toBeGreaterThan(0);
      expect(tech.devices.some((d: any) => d.build === 'bbbb222-' + Date.UTC(2026, 9, 18).toString(36) && d.formFactor === 'tablet')).toBe(true);
      for (const d of tech.devices) expect(d.deviceId).toHaveLength(6);
      expect(tech.reports).toHaveLength(1);
      expect(tech.reports[0]).toMatchObject({ kind: 'sync_slow', signature: 'sync.slow.send', formFactor: 'tablet' });
      expect(tech.sync).toMatchObject({ days: 7 });
      expect(typeof tech.sync.requests).toBe('number');
      expect(JSON.stringify(tech)).not.toContain(SECRET_EMAIL);
      expect((await dev(`/v1/admin/users/${randomUUID()}/technical`)).status).toBe(404);
      // the features tab of the dentist page is open to the developer too
      expect((await dev(`/v1/admin/users/${layla.id}/features`)).status).toBe(200);
    });

    it('the support inbox: read and reply, with the dentist shown by name only', async () => {
      const list = await dev('/v1/admin/support/threads');
      expect(list.status).toBe(200);
      const text = await list.text();
      expect(text).not.toContain(SECRET_PHONE);
      expect(text).not.toContain(SECRET_EMAIL);
      const threads = JSON.parse(text);
      expect(threads.items).toHaveLength(1);
      expect(threads.items[0].user).toMatchObject({ name: 'Dr Layla Hassan', phone: '', planCode: '', planName: { en: '', ar: '' } });
      const id = threads.items[0].id;
      const one = await dev(`/v1/admin/support/threads/${id}`);
      expect(one.status).toBe(200);
      const oneText = await one.text();
      expect(oneText).not.toContain(SECRET_PHONE);
      expect(oneText).not.toContain(SECRET_EMAIL);
      expect(JSON.parse(oneText).messages.some((m: any) => m.body === 'My photos do not load')).toBe(true);
      // searching the inbox by e-mail finds nothing for the developer
      expect((await json(await dev(`/v1/admin/support/threads?q=${encodeURIComponent('private-mail')}`))).items).toEqual([]);
      expect((await json(await own(`/v1/admin/support/threads?q=${encodeURIComponent('private-mail')}`))).items).toHaveLength(1);
      // reply and resolve
      const reply = await dev(`/v1/admin/support/threads/${id}/messages`, { body: { body: 'Please update the app, it is fixed in the newest build.', clientId: randomUUID() } });
      expect(reply.status).toBe(200);
      expect((await dev(`/v1/admin/support/threads/${id}/status`, { body: { status: 'resolved' } })).status).toBe(200);
      const back = await json(await api(ctx, layla.token, '/v1/support'));
      expect(JSON.stringify(back)).toContain('fixed in the newest build');
    });

    it('Usage & hosting: every figure can be read, the price list too, but only the owner changes it', async () => {
      for (const path of ['/v1/admin/usage/summary', '/v1/admin/usage/dentists', '/v1/admin/usage/sorter', '/v1/admin/usage/prices']) expect((await dev(path)).status, path).toBe(200);
      expect((await dev(`/v1/admin/usage/dentist/${layla.id}`)).status).toBe(200);
      const prices = await json(await dev('/v1/admin/usage/prices'));
      expect((await dev('/v1/admin/usage/prices', { method: 'PUT', body: prices })).status).toBe(403);
      expect((await own('/v1/admin/usage/prices', { method: 'PUT', body: prices })).status).toBe(200);
    });

    it('Issues: read everything, change a group (status, fixed build, note), export; the change is audited under the developer', async () => {
      const list = await json(await dev('/v1/admin/issues'));
      expect(list.groups.length).toBeGreaterThan(0);
      for (const path of ['/v1/admin/issues/overview', '/v1/admin/issues/sync.slow.send', '/v1/admin/issues/drill?dim=provider&value=36935']) expect((await dev(path)).status, path).toBe(200);
      const patched = await dev('/v1/admin/issues/sync.slow.send', { method: 'PATCH', body: { status: 'watching', ownerNote: 'Looking at the retry loop' } });
      expect(patched.status).toBe(200);
      expect((await json(patched)).group).toMatchObject({ signature: 'sync.slow.send', status: 'watching' });
      const csv = await dev('/v1/admin/issues/export');
      expect(csv.status).toBe(200);
      expect(await csv.text()).not.toContain(SECRET_EMAIL);
      const audit = await json(await own('/v1/admin/audit?action=issue.update'));
      expect(audit.items.some((r: any) => r.actor?.id === developer.id)).toBe(true);
    });

    it('the audit log can be read, with e-mail addresses masked and no phone numbers or connection addresses; the CSV too', async () => {
      const res = await dev('/v1/admin/audit?limit=100');
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(SECRET_EMAIL);
      expect(text).not.toContain('layla.fixed@private-mail.example');
      expect(text).not.toContain(SECRET_PHONE);
      const page = JSON.parse(text);
      expect(page.items.length).toBeGreaterThan(0);
      const correction = page.items.find((r: any) => r.action === 'user.email_corrected');
      expect(correction, 'the e-mail correction is in the log, masked').toBeTruthy();
      expect(correction.before.email).toMatch(/^l\*\*\*@/);
      expect(correction.after.email).toMatch(/^l\*\*\*@/);
      for (const r of page.items) {
        expect(r.ip).toBeNull();
        if (r.actor) expect(r.actor.email).toMatch(/\*\*\*/);
      }
      const csv = await (await dev('/v1/admin/audit?format=csv')).text();
      expect(csv).not.toContain(SECRET_EMAIL);
      expect(csv).not.toContain('layla.fixed@private-mail.example');
      // the owner reads the real values
      expect(JSON.stringify(await json(await own('/v1/admin/audit?limit=100')))).toContain('layla.fixed@private-mail.example');
    });

    it('Settings: the feature switches only, read-only; the other groups never leave the server', async () => {
      const res = await dev('/v1/admin/settings');
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body).toEqual({ restricted: true, features: expect.objectContaining({ journey: expect.any(Boolean), teams: expect.any(Boolean) }) });
      expect(Object.keys(body).sort()).toEqual(['features', 'restricted']);
      const full = await json(await own('/v1/admin/settings'));
      expect(body.features).toEqual(full.features);
      expect(full.restricted).toBeUndefined();
      expect(Object.keys(full)).toEqual(expect.arrayContaining(['payments', 'support', 'legal', 'maintenance']));
    });
  });

  describe('what the developer may not open', () => {
    it('answers 403 forbidden on every money, account, team, messaging and settings route (and nothing changed)', async () => {
      const before = (await ctx.db.select().from(users)).length;
      for (const ep of DENIED) {
        const res = await dev(ep.path, { method: ep.method, body: ep.body });
        expect([ep.name, res.status], `${ep.name} must be refused`).toEqual([ep.name, 403]);
        expect((await json(res)).error.code, ep.name).toBe('forbidden');
      }
      expect((await ctx.db.select().from(users)).length).toBe(before);
      // the dentist still has her plan, her e-mail and her phone: nothing the developer tried reached the data
      const full = await json(await own(`/v1/admin/users/${layla.id}`));
      expect(full.profile).toMatchObject({ phone: SECRET_PHONE, status: 'active' });
      expect(full.subscriptions.current).toBeTruthy();
    });

    it('is refused without a token (401) too, on every route above', async () => {
      for (const ep of DENIED.slice(0, 12)) expect((await api(ctx, null, ep.path, { method: ep.method, body: ep.body })).status, ep.name).toBe(401);
    });
  });

  describe('two-step login stays required', () => {
    it('until the developer has set it up, every console route answers 403 mfa_setup_required', async () => {
      const strict = await createTestContext({ skipStaffMfa: false });
      const staffDev = await makeUser(strict, 'developer');
      for (const path of ['/v1/admin/me', '/v1/admin/usage/summary', '/v1/admin/issues', '/v1/admin/support/threads', '/v1/admin/audit', '/v1/admin/settings', '/v1/admin/users']) {
        const res = await api(strict, staffDev.token, path);
        expect([path, res.status, (await json(res)).error.code]).toEqual([path, 403, 'mfa_setup_required']);
      }
      await strict.close();
    });
  });

  describe('the roles editor', () => {
    it('lists the developer with its defaults, takes the owner changes at once, refuses owner-only permissions, and never narrows the owner', async () => {
      const roles = await json(await own('/v1/admin/roles'));
      expect(roles.roles.developer.sort()).toEqual([...DEFAULT_ROLE_PERMISSIONS.developer].sort());
      expect(roles.defaults.developer.sort()).toEqual([...DEFAULT_ROLE_PERMISSIONS.developer].sort());
      expect(roles.permissions).toEqual(expect.arrayContaining(['usage.view', 'issues.view', 'issues.manage', 'users.contact', 'users.billing', 'settings.features']));

      const bad = await own('/v1/admin/roles', { method: 'PUT', body: { roles: { developer: ['users.view', 'team.manage'] } } });
      expect(bad.status).toBe(422);

      // take the audit log away: the very next request is refused; put it back
      const narrowed = [...DEFAULT_ROLE_PERMISSIONS.developer].filter((p) => p !== 'audit.view');
      expect((await own('/v1/admin/roles', { method: 'PUT', body: { roles: { developer: narrowed } } })).status).toBe(200);
      expect((await dev('/v1/admin/audit')).status).toBe(403);
      expect((await own('/v1/admin/roles', { method: 'PUT', body: { roles: { developer: [...DEFAULT_ROLE_PERMISSIONS.developer] } } })).status).toBe(200);
      expect((await dev('/v1/admin/audit')).status).toBe(200);

      // giving the developer phone numbers is the owner's choice
      await setRolePermissions(ctx.db, 'developer', [...DEFAULT_ROLE_PERMISSIONS.developer, 'users.contact'], ctx.now());
      const row = (await json(await dev('/v1/admin/users?role=user'))).items.find((u: any) => u.id === layla.id);
      expect(row.phone).toBe(SECRET_PHONE);
      await setRolePermissions(ctx.db, 'developer', [...DEFAULT_ROLE_PERMISSIONS.developer], ctx.now());
    });
  });

  describe('notices follow the real role', () => {
    it('a developer whom the owner allows to decide payments is told about new payment requests like any other role (and not before)', async () => {
      const local = await createTestContext();
      const boss = await makeUser(local, 'owner');
      const dev2 = await makeUser(local, 'developer');
      const dentist = await makeUser(local, 'user');
      const notices = async () => (await json(await api(local, dev2.token, '/v1/notifications'))).notifications.filter((n: any) => n.type === 'payment_request_submitted').length;
      await submitPlanRequest(local, dentist.token);
      expect(await notices()).toBe(0);
      expect((await api(local, boss.token, '/v1/admin/roles', { method: 'PUT', body: { roles: { developer: [...DEFAULT_ROLE_PERMISSIONS.developer, 'requests.view', 'requests.decide'] } } })).status).toBe(200);
      await submitPlanRequest(local, dentist.token, 'pro');
      expect(await notices()).toBe(1);
      await local.close();
    }, 30_000);
  });

  describe('the other roles keep what they had', () => {
    it('support and viewer still see phone, e-mail and plan of a dentist; the viewer cannot change a thing', async () => {
      const support = await makeUser(ctx, 'support');
      for (const who of [support, viewer]) {
        const detail = await json(await api(ctx, who.token, `/v1/admin/users/${layla.id}`));
        expect(detail.profile).toMatchObject({ phone: SECRET_PHONE });
        expect(detail.subscriptions.current).toBeTruthy();
        const list = (await json(await api(ctx, who.token, '/v1/admin/users?role=user'))).items.find((u: any) => u.id === layla.id);
        expect(list).toMatchObject({ phone: SECRET_PHONE, planCode: 'basic' });
      }
      // Usage & hosting and Issues stay closed to the viewer
      expect((await api(ctx, viewer.token, '/v1/admin/usage/summary')).status).toBe(403);
      expect((await api(ctx, viewer.token, '/v1/admin/issues')).status).toBe(403);
      expect((await api(ctx, viewer.token, `/v1/admin/users/${layla.id}/notes`, { body: { text: 'x' } })).status).toBe(403);
    });

    it('every permission exists in the editor list and the developer holds none of the owner-only ones', () => {
      for (const p of DEFAULT_ROLE_PERMISSIONS.developer) expect(PERMISSIONS).toContain(p);
      expect(DEFAULT_ROLE_PERMISSIONS.developer).not.toContain('team.manage');
      expect(DEFAULT_ROLE_PERMISSIONS.developer).not.toContain('users.delete');
    });
  });
});
