import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STAFF_ROLES, type Role } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { PASSWORD, api, json, makeUser, submitPlanRequest, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, rolePermissions, staffInvites, users } from '../db/schema.js';
import { setRolePermissions } from '../services/permissions.js';

const rid = randomUUID();

interface Endpoint {
  name: string;
  method: string;
  path: string;
  body?: unknown;
}

const ENDPOINTS: Endpoint[] = [
  { name: 'overview', method: 'GET', path: '/v1/admin/overview' },
  { name: 'users.list', method: 'GET', path: '/v1/admin/users' },
  { name: 'users.note', method: 'POST', path: `/v1/admin/users/${rid}/notes`, body: { text: 'hello' } },
  { name: 'users.grant', method: 'POST', path: `/v1/admin/users/${rid}/grant-plan`, body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } },
  { name: 'wallet.view', method: 'GET', path: `/v1/admin/users/${rid}/wallet` },
  { name: 'wallet.adjust', method: 'POST', path: `/v1/admin/users/${rid}/wallet/adjust`, body: { amount: 100, reason: 'gift' } },
  { name: 'users.delete', method: 'DELETE', path: `/v1/admin/users/${rid}`, body: { confirmEmail: 'nobody@example.com' } },
  { name: 'requests.list', method: 'GET', path: '/v1/admin/payment-requests' },
  { name: 'requests.bulk', method: 'POST', path: '/v1/admin/payment-requests/bulk-approve', body: { ids: [rid] } },
  { name: 'subs.list', method: 'GET', path: '/v1/admin/subscriptions' },
  { name: 'plans.list', method: 'GET', path: '/v1/admin/plans' },
  { name: 'plans.remove', method: 'DELETE', path: '/v1/admin/plans/ghost' },
  { name: 'packs.remove', method: 'DELETE', path: '/v1/admin/packs/ghost' },
  { name: 'settings.get', method: 'GET', path: '/v1/admin/settings' },
  { name: 'settings.put', method: 'PUT', path: '/v1/admin/settings/registration', body: { open: true, emailVerificationRequired: false } },
  { name: 'audit', method: 'GET', path: '/v1/admin/audit' },
  { name: 'insights', method: 'GET', path: '/v1/admin/insights' },
  { name: 'segments.list', method: 'GET', path: '/v1/admin/segments' },
  { name: 'segments.preview', method: 'POST', path: '/v1/admin/segments/preview', body: { builtinId: 'quiet_14d' } },
  { name: 'campaigns.list', method: 'GET', path: '/v1/admin/campaigns' },
  { name: 'autopilot.list', method: 'GET', path: '/v1/admin/autopilot' },
  { name: 'autopilot.settings', method: 'PUT', path: '/v1/admin/autopilot/settings', body: { frequencyHours: 24, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 7 } },
  { name: 'whatsapp.list', method: 'GET', path: `/v1/admin/whatsapp/list?segmentId=${rid}` },
  { name: 'whatsapp.template', method: 'PUT', path: `/v1/admin/whatsapp/lists/${rid}/template`, body: { templateEn: 'Hi', templateAr: 'مرحبا', language: 'en' } },
  { name: 'whatsapp.contacted', method: 'POST', path: `/v1/admin/whatsapp/lists/${rid}/contacted`, body: { userId: rid } },
  { name: 'users.whatsapp_block', method: 'POST', path: `/v1/admin/users/${rid}/whatsapp-block`, body: { blocked: true } },
  { name: 'campaigns.create', method: 'POST', path: '/v1/admin/campaigns', body: { kind: 'announcement', name: 'Matrix', segmentId: null, content: { display: 'banner', titleEn: 'a', titleAr: 'b', bodyEn: 'c', bodyAr: 'd', dismissible: true } } },
  { name: 'email.status', method: 'GET', path: '/v1/admin/email/status' },
  { name: 'email.audience', method: 'POST', path: '/v1/admin/email/audience', body: { segmentId: null } },
  { name: 'email.stats', method: 'GET', path: `/v1/admin/campaigns/${rid}/email-stats` },
  { name: 'email.send', method: 'POST', path: `/v1/admin/campaigns/${rid}/send-batch`, body: {} },
  { name: 'email.test', method: 'POST', path: `/v1/admin/campaigns/${rid}/test-send`, body: {} },
  { name: 'team', method: 'GET', path: '/v1/admin/team' },
  { name: 'team.promote', method: 'POST', path: '/v1/admin/team/promote', body: { userId: rid, role: 'viewer' } },
  { name: 'roles', method: 'GET', path: '/v1/admin/roles' },
  { name: 'content.draft', method: 'GET', path: '/v1/admin/content/draft' },
  { name: 'content.versions', method: 'GET', path: '/v1/admin/content/versions' },
  { name: 'usage.summary', method: 'GET', path: '/v1/admin/usage/summary' },
  { name: 'usage.dentists', method: 'GET', path: '/v1/admin/usage/dentists' },
  { name: 'usage.prices', method: 'GET', path: '/v1/admin/usage/prices' },
  { name: 'usage.prices.put', method: 'PUT', path: '/v1/admin/usage/prices', body: {} },
  { name: 'issues.list', method: 'GET', path: '/v1/admin/issues' },
  { name: 'issues.patch', method: 'PATCH', path: '/v1/admin/issues/aaaaaaaaaaaa', body: { status: 'watching' } },
  { name: 'support.threads', method: 'GET', path: '/v1/admin/support/threads' },
  { name: 'users.technical', method: 'GET', path: `/v1/admin/users/${rid}/technical` },
  { name: 'users.features', method: 'GET', path: `/v1/admin/users/${rid}/features` },
  { name: 'referrals', method: 'GET', path: '/v1/admin/referrals' },
  { name: 'portfolios', method: 'GET', path: '/v1/admin/portfolios' },
  { name: 'finance', method: 'GET', path: '/v1/admin/finance/summary' },
  { name: 'marketing', method: 'GET', path: '/v1/admin/marketing' },
];
const ALL = ENDPOINTS.map((e) => e.name);

/** The truth table written out by hand (NOT derived from the defaults), so a wrong default fails this test. */
const ALLOWED: Record<Role, string[]> = {
  owner: ALL,
  manager: ALL.filter((n) => !['users.delete', 'team', 'team.promote', 'roles', 'usage.summary', 'usage.dentists', 'usage.prices', 'usage.prices.put', 'users.technical', 'finance', 'marketing'].includes(n)),
  payments: ['overview', 'users.list', 'users.grant', 'wallet.view', 'wallet.adjust', 'requests.list', 'requests.bulk', 'subs.list', 'users.features', 'referrals', 'portfolios'],
  support: ['overview', 'users.list', 'users.note', 'wallet.view', 'requests.list', 'support.threads', 'users.whatsapp_block', 'users.features', 'referrals', 'portfolios'],
  content: ['overview', 'content.draft', 'content.versions'],
  marketing: ['overview', 'users.list', 'users.features', 'referrals', 'portfolios', 'wallet.view', 'insights', 'segments.list', 'segments.preview', 'campaigns.list', 'campaigns.create', 'autopilot.list', 'autopilot.settings', 'whatsapp.list', 'whatsapp.template', 'whatsapp.contacted', 'email.status', 'email.audience', 'email.stats', 'email.send', 'email.test'],
  // The viewer does not get Usage & hosting or Issues (owner, manager for Issues, developer); the owner can tick them in the roles editor.
  viewer: ['overview', 'users.list', 'users.features', 'referrals', 'portfolios', 'wallet.view', 'requests.list', 'subs.list', 'settings.get', 'audit', 'insights'],
  // The developer fixes problems: support inbox, usage (view), issues (view and manage), audit, the feature switches (read-only, see settings.get), a technical view of a dentist. No money, no accounts.
  developer: ['users.list', 'support.threads', 'usage.summary', 'usage.dentists', 'usage.prices', 'issues.list', 'issues.patch', 'audit', 'settings.get', 'users.technical', 'users.features'],
  user: [],
};

describe('permission matrix', () => {
  let ctx: TestContext;
  const people = {} as Record<Role, TestUser>;

  beforeAll(async () => {
    ctx = await createTestContext();
    for (const role of ['user', ...STAFF_ROLES] as Role[]) people[role] = await makeUser(ctx, role);
  });
  afterAll(() => ctx.close());

  for (const role of ['owner', 'manager', 'payments', 'support', 'content', 'marketing', 'developer', 'viewer', 'user'] as Role[]) {
    it(`${role}: allowed exactly ${ALLOWED[role].length} of ${ALL.length} console endpoints`, async () => {
      for (const ep of ENDPOINTS) {
        const res = await api(ctx, people[role].token, ep.path, { method: ep.method, body: ep.body });
        const allowed = ALLOWED[role].includes(ep.name);
        if (allowed) expect([res.status, ep.name], `${role} should reach ${ep.name}`).not.toEqual([403, ep.name]);
        else {
          expect([res.status, ep.name], `${role} must be refused on ${ep.name}`).toEqual([403, ep.name]);
          expect((await json(res)).error.code).toBe('forbidden');
        }
      }
    });
  }

  it('anonymous requests get 401 everywhere', async () => {
    for (const ep of ENDPOINTS) {
      const res = await api(ctx, null, ep.path, { method: ep.method, body: ep.body });
      expect([res.status, ep.name]).toEqual([401, ep.name]);
    }
  });

  it('a garbage or non-access token gets 401', async () => {
    expect((await api(ctx, 'not-a-token', '/v1/admin/overview')).status).toBe(401);
  });

  it('GET /admin/me works for any staff role and returns the live permissions; not for dentists', async () => {
    const res = await api(ctx, people.support.token, '/v1/admin/me');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.role).toBe('support');
    expect(body.permissions).toEqual(['overview.view', 'users.view', 'users.edit', 'requests.view', 'support.reply', 'users.contact', 'users.billing']);
    expect(body.mfa).toEqual({ enabled: false });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await api(ctx, people.user.token, '/v1/admin/me')).status).toBe(403);
  });

  it('a suspended staff member is refused, and a demoted one loses access on the very next request', async () => {
    const staff = await makeUser(ctx, 'payments');
    expect((await api(ctx, staff.token, '/v1/admin/payment-requests')).status).toBe(200);

    await ctx.db.update(users).set({ role: 'user' }).where(eq(users.id, staff.id));
    expect((await api(ctx, staff.token, '/v1/admin/payment-requests')).status).toBe(403);

    await ctx.db.update(users).set({ role: 'payments', status: 'suspended' }).where(eq(users.id, staff.id));
    expect((await api(ctx, staff.token, '/v1/admin/payment-requests')).status).toBe(403);
  });
});

describe('editable roles', () => {
  it('the owner can change what a role may do; it takes effect at once and is audited', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    expect((await api(ctx, payments.token, '/v1/admin/payment-requests/bulk-approve', { body: { ids: [rid] } })).status).toBe(200);

    const put = await api(ctx, owner.token, '/v1/admin/roles', { method: 'PUT', body: { roles: { payments: ['overview.view', 'requests.view'] } } });
    expect(put.status).toBe(200);
    const roles = await json(put);
    expect(roles.roles.payments).toEqual(['overview.view', 'requests.view']);
    expect(roles.roles.owner).toHaveLength(roles.permissions.length);
    expect(roles.defaults.payments).toContain('requests.decide');

    expect((await api(ctx, payments.token, '/v1/admin/payment-requests/bulk-approve', { body: { ids: [rid] } })).status).toBe(403);
    expect((await api(ctx, payments.token, '/v1/admin/payment-requests')).status).toBe(200);

    const [row] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'roles.update'));
    expect(row!.actorId).toBe(owner.id);
    expect((row!.before as any).payments).toContain('requests.decide');
    expect((row!.after as any).payments).toEqual(['overview.view', 'requests.view']);
    await ctx.close();
  });

  it('refuses to give team or delete permissions to other roles, and refuses to edit the owner role', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const bad = await api(ctx, owner.token, '/v1/admin/roles', { method: 'PUT', body: { roles: { support: ['users.view', 'team.manage'] } } });
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.fields).toContainEqual({ path: 'roles.support', code: 'permission_owner_only' });
    expect((await api(ctx, owner.token, '/v1/admin/roles', { method: 'PUT', body: { roles: { owner: [] } } })).status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/roles', { method: 'PUT', body: { roles: { viewer: ['not.a.permission'] } } })).status).toBe(422);
    expect((await api(ctx, owner.token, '/v1/admin/roles', { method: 'PUT', body: { roles: {} } })).status).toBe(422);
    await ctx.close();
  });

  it('only an owner may edit roles, even if the owner gave someone team.manage', async () => {
    const ctx = await createTestContext();
    await makeUser(ctx, 'owner');
    const manager = await makeUser(ctx, 'manager');
    await setRolePermissions(ctx.db, 'manager', ['team.manage', 'overview.view'], ctx.now());
    expect((await api(ctx, manager.token, '/v1/admin/team')).status).toBe(200);
    const res = await api(ctx, manager.token, '/v1/admin/roles', { method: 'PUT', body: { roles: { viewer: ['overview.view'] } } });
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('owner_required');
    await ctx.close();
  });

  it('new payment requests notify exactly the staff whose role may decide them (following the owner edits)', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    const support = await makeUser(ctx, 'support');
    const viewer = await makeUser(ctx, 'viewer');
    const dentist = await makeUser(ctx, 'user');
    const unread = async (t: TestUser) => (await json(await api(ctx, t.token, '/v1/notifications'))).notifications.filter((n: any) => n.type === 'payment_request_submitted').length;

    await submitPlanRequest(ctx, dentist.token);
    expect([await unread(owner), await unread(payments), await unread(support), await unread(viewer)]).toEqual([1, 1, 0, 0]);

    await api(ctx, owner.token, '/v1/admin/roles', { method: 'PUT', body: { roles: { payments: ['overview.view', 'requests.view'], support: ['requests.view', 'requests.decide'] } } });
    await submitPlanRequest(ctx, dentist.token, 'pro');
    expect([await unread(owner), await unread(payments), await unread(support), await unread(viewer)]).toEqual([2, 1, 1, 0]);
    await ctx.close();
  }, 30_000);

  it('the owner role always has every permission, whatever is stored', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    await ctx.db.update(rolePermissions).set({ permissions: [] }).where(eq(rolePermissions.role, 'owner'));
    expect((await api(ctx, owner.token, '/v1/admin/team')).status).toBe(200);
    await ctx.close();
  });
});

describe('team, invitations and the last owner', () => {
  it('invite -> email -> accept creates staff with that role; the link works once', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');

    const res = await api(ctx, owner.token, '/v1/admin/team/invite', { body: { email: 'Pay@Example.com', role: 'payments', name: 'Pat Payments' } });
    expect(res.status).toBe(201);
    const invite = (await json(res)).invite;
    expect(invite).toMatchObject({ email: 'pay@example.com', role: 'payments', expired: false });
    expect(invite.invitedBy).toMatchObject({ id: owner.id, name: owner.name });

    const mail = ctx.mailer.lastTo('pay@example.com')!;
    const token = /staff-invite\?token=([\w-]+)/.exec(mail.text)![1]!;

    const team = await json(await api(ctx, owner.token, '/v1/admin/team'));
    expect(team.invites).toHaveLength(1);
    expect(team.invites[0].invitedBy).toMatchObject({ id: owner.id, name: owner.name });
    expect(team.members.map((m: any) => m.role)).toEqual(['owner']);

    const wrong = await api(ctx, null, '/v1/auth/accept-invite', { body: { token: 'nope', name: 'Pat Payments', phone: '01012345678', password: PASSWORD } });
    expect(wrong.status).toBe(400);
    const weak = await api(ctx, null, '/v1/auth/accept-invite', { body: { token, name: 'Pat Payments', phone: '01012345678', password: '123' } });
    expect(weak.status).toBe(422);

    const accepted = await api(ctx, null, '/v1/auth/accept-invite', { body: { token, name: 'Pat Payments', phone: '01012345678', password: PASSWORD } });
    expect(accepted.status).toBe(200);
    expect((await json(accepted)).user).toMatchObject({ email: 'pay@example.com', role: 'payments', name: 'Pat Payments' });

    const again = await api(ctx, null, '/v1/auth/accept-invite', { body: { token, name: 'Pat Payments', phone: '01012345679', password: PASSWORD } });
    expect(again.status).toBe(400);

    // The new account can log in and reaches only what a Payments person may.
    const login = await api(ctx, null, '/v1/auth/login', { body: { identifier: 'pay@example.com', password: PASSWORD } });
    const { accessToken, user } = await json(login);
    expect(user.role).toBe('payments');
    expect((await api(ctx, accessToken, '/v1/admin/payment-requests')).status).toBe(200);
    expect((await api(ctx, accessToken, '/v1/admin/plans')).status).toBe(403);

    const rows = await ctx.db.select().from(adminAuditLog);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['team.invite', 'team.invite_accepted']));
    await ctx.close();
  }, 30_000);

  it('an existing dentist accepting an invite is upgraded, after the password is checked', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user', { email: 'dentist@example.com' });
    await api(ctx, owner.token, '/v1/admin/team/invite', { body: { email: 'dentist@example.com', role: 'support', name: 'Dr Support' } });
    const token = /token=([\w-]+)/.exec(ctx.mailer.lastTo('dentist@example.com')!.text)![1]!;

    const bad = await api(ctx, null, '/v1/auth/accept-invite', { body: { token, name: 'x y', phone: '01012345678', password: 'Wrong-password-1' } });
    expect(bad.status).toBe(401);
    const ok = await api(ctx, null, '/v1/auth/accept-invite', { body: { token, name: 'x y', phone: '01012345678', password: PASSWORD } });
    expect(ok.status).toBe(200);
    const [row] = await ctx.db.select().from(users).where(eq(users.id, dentist.id));
    expect(row!.role).toBe('support');
    await ctx.close();
  }, 30_000);

  it('an expired invitation is refused, a new invitation replaces the old one, and an invitation can be revoked', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    await api(ctx, owner.token, '/v1/admin/team/invite', { body: { email: 'late@example.com', role: 'viewer', name: 'Late Person' } });
    const first = /token=([\w-]+)/.exec(ctx.mailer.lastTo('late@example.com')!.text)![1]!;
    await api(ctx, owner.token, '/v1/admin/team/invite', { body: { email: 'late@example.com', role: 'viewer', name: 'Late Person' } });
    expect((await json(await api(ctx, owner.token, '/v1/admin/team'))).invites).toHaveLength(1);
    const stale = await api(ctx, null, '/v1/auth/accept-invite', { body: { token: first, name: 'Late Person', phone: '01012345678', password: PASSWORD } });
    expect(stale.status).toBe(400);

    const second = /token=([\w-]+)/.exec(ctx.mailer.lastTo('late@example.com')!.text)![1]!;
    await ctx.db.update(staffInvites).set({ expiresAt: new Date(ctx.now() - 1000) });
    const expired = await api(ctx, null, '/v1/auth/accept-invite', { body: { token: second, name: 'Late Person', phone: '01012345678', password: PASSWORD } });
    expect(expired.status).toBe(400);
    const team = await json(await api(ctx, owner.token, '/v1/admin/team'));
    expect(team.invites[0].expired).toBe(true);

    const del = await api(ctx, owner.token, `/v1/admin/team/invites/${team.invites[0].id}`, { method: 'DELETE' });
    expect(del.status).toBe(204);
    expect((await json(await api(ctx, owner.token, '/v1/admin/team'))).invites).toHaveLength(0);
    expect((await api(ctx, owner.token, `/v1/admin/team/invites/${rid}`, { method: 'DELETE' })).status).toBe(404);
    await ctx.close();
  }, 30_000);

  it('only an owner can invite an owner; an existing staff member cannot be invited again', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const manager = await makeUser(ctx, 'manager');
    await setRolePermissions(ctx.db, 'manager', ['team.manage'], ctx.now());
    const res = await api(ctx, manager.token, '/v1/admin/team/invite', { body: { email: 'boss@example.com', role: 'owner', name: 'Wannabe Boss' } });
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('owner_required');
    expect((await api(ctx, manager.token, '/v1/admin/team/invite', { body: { email: 'ok@example.com', role: 'viewer', name: 'Okay Person' } })).status).toBe(201);
    const dup = await api(ctx, owner.token, '/v1/admin/team/invite', { body: { email: manager.email, role: 'viewer', name: 'Dup Person' } });
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.code).toBe('already_staff');
    await ctx.close();
  });

  it('role changes: not your own, not the last owner, only owners touch owners; removing demotes to a plain account', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const viewer = await makeUser(ctx, 'viewer');
    const dentist = await makeUser(ctx, 'user');

    const self = await api(ctx, owner.token, `/v1/admin/team/${owner.id}`, { method: 'PATCH', body: { role: 'viewer' } });
    expect(self.status).toBe(409);
    expect((await json(self)).error.code).toBe('cannot_modify_self');
    expect((await api(ctx, owner.token, `/v1/admin/team/${owner.id}`, { method: 'DELETE' })).status).toBe(409);

    // A manager who was given team.manage still cannot touch the (only) owner.
    const manager = await makeUser(ctx, 'manager');
    await setRolePermissions(ctx.db, 'manager', ['team.manage'], ctx.now());
    const last = await api(ctx, manager.token, `/v1/admin/team/${owner.id}`, { method: 'PATCH', body: { role: 'viewer' } });
    expect(last.status).toBe(409);
    expect((await json(last)).error.code).toBe('last_owner');
    expect((await api(ctx, manager.token, `/v1/admin/team/${owner.id}`, { method: 'DELETE' })).status).toBe(409);

    // With a second owner, the manager is still not allowed to change owners (only owners can).
    const owner2 = await makeUser(ctx, 'owner');
    const notOwner = await api(ctx, manager.token, `/v1/admin/team/${owner2.id}`, { method: 'PATCH', body: { role: 'viewer' } });
    expect(notOwner.status).toBe(403);
    expect((await json(notOwner)).error.code).toBe('owner_required');
    expect((await api(ctx, manager.token, `/v1/admin/team/${viewer.id}`, { method: 'PATCH', body: { role: 'owner' } })).status).toBe(403);

    // An owner can demote another owner (one is left), and the demoted one can then no longer act as owner.
    const demote = await api(ctx, owner.token, `/v1/admin/team/${owner2.id}`, { method: 'PATCH', body: { role: 'support' } });
    expect(demote.status).toBe(200);
    expect((await api(ctx, owner2.token, '/v1/admin/team')).status).toBe(403);
    // ...and now the original owner really is the last one.
    const [meRow] = await ctx.db.select().from(users).where(eq(users.id, owner.id));
    expect(meRow!.role).toBe('owner');

    // Promote, and remove: a removed member becomes a plain account.
    expect((await api(ctx, owner.token, `/v1/admin/team/${viewer.id}`, { method: 'PATCH', body: { role: 'marketing' } })).status).toBe(200);
    expect((await api(ctx, owner.token, `/v1/admin/team/${viewer.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await ctx.db.select().from(users).where(eq(users.id, viewer.id)))[0]!.role).toBe('user');
    expect((await api(ctx, viewer.token, '/v1/admin/overview')).status).toBe(403);

    // Not staff / unknown.
    expect((await api(ctx, owner.token, `/v1/admin/team/${dentist.id}`, { method: 'PATCH', body: { role: 'viewer' } })).status).toBe(409);
    expect((await api(ctx, owner.token, `/v1/admin/team/${rid}`, { method: 'PATCH', body: { role: 'viewer' } })).status).toBe(404);
    expect((await api(ctx, owner.token, `/v1/admin/team/${viewer.id}`, { method: 'PATCH', body: { role: 'admin' } })).status).toBe(422);

    const actions = (await ctx.db.select().from(adminAuditLog)).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['team.change_role', 'team.remove']));
    await ctx.close();
  });

  it('two owners demoting each other at the same moment never leave the team without an owner', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx, 'owner');
    const b = await makeUser(ctx, 'owner');
    const [ra, rb] = await Promise.all([
      api(ctx, a.token, `/v1/admin/team/${b.id}`, { method: 'PATCH', body: { role: 'viewer' } }),
      api(ctx, b.token, `/v1/admin/team/${a.id}`, { method: 'PATCH', body: { role: 'viewer' } }),
    ]);
    const statuses = [ra.status, rb.status].sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const owners = (await ctx.db.select().from(users)).filter((u) => u.role === 'owner');
    expect(owners).toHaveLength(1);
    await ctx.close();
  });

  it('an owner can reset a colleague\'s two-step login; a manager cannot reset an owner\'s', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const viewer = await makeUser(ctx, 'viewer');
    expect((await api(ctx, owner.token, `/v1/admin/team/${viewer.id}/reset-mfa`, { body: {} })).status).toBe(200);
    const manager = await makeUser(ctx, 'manager');
    await setRolePermissions(ctx.db, 'manager', ['team.manage'], ctx.now());
    expect((await api(ctx, manager.token, `/v1/admin/team/${owner.id}/reset-mfa`, { body: {} })).status).toBe(403);
    expect((await ctx.db.select().from(adminAuditLog)).map((r) => r.action)).toContain('team.reset_mfa');
    await ctx.close();
  });
});
