import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { PASSWORD, api, json, makeUser } from '../test/adminHelpers.js';
import { adminAuditLog, notifications, staffRecoveryCodes, staffTotp, users } from '../db/schema.js';
import { signAccessToken } from '../lib/tokens.js';
import { totp } from '../lib/totp.js';
import { setRolePermissions } from '../services/permissions.js';
import { beginTotpSetup, confirmTotpSetup } from '../services/staffMfa.js';

const rid = randomUUID();
const promote = (ctx: TestContext, token: string | null, body: unknown) => api(ctx, token, '/v1/admin/team/promote', { body });

async function enableTotp(ctx: TestContext, user: { id: string; email: string }) {
  const { secret } = await beginTotpSetup(ctx.db, ctx.config, user, ctx.now());
  await confirmTotpSetup(ctx.db, ctx.config, user.id, totp(secret, ctx.now()), ctx.now());
}

const loginAs = (ctx: TestContext, identifier: string) =>
  ctx.app.request('/v1/auth/login', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' }, body: JSON.stringify({ identifier, password: PASSWORD }) });

describe('POST /admin/team/promote', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());

  it('gives an existing dentist the role at once: role, audit row, in-app notice and e-mail; returns the member', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user', { name: 'Dr Dina', email: 'dina@example.com' });
    const res = await promote(ctx, owner.token, { userId: dentist.id, role: 'support' });
    expect(res.status).toBe(200);
    const { member } = await json(res);
    expect(member).toMatchObject({ id: dentist.id, name: 'Dr Dina', email: 'dina@example.com', role: 'support', status: 'active', mfaEnabled: false });

    const [row] = await ctx.db.select().from(users).where(eq(users.id, dentist.id));
    expect(row!.role).toBe('support');

    const [audit] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'team.promoted'));
    expect(audit).toMatchObject({ actorId: owner.id, targetType: 'user', targetId: dentist.id, before: { role: 'user' }, after: { role: 'support' } });

    const notes = await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'team_promoted', data: { role: 'support' }, readAt: null });

    const mail = ctx.mailer.lastTo('dina@example.com')!;
    expect(mail.subject).toContain('You were added to the CaseCapture console');
    expect(mail.text).toContain('as Support');
    expect(mail.text).toContain('بدور الدعم');
    expect(mail.text).toContain(`${ctx.config.APP_URL}/admin`);

    // They now show in the team list, and the new role works on the very next request.
    const team = await json(await api(ctx, owner.token, '/v1/admin/team'));
    expect(team.members.map((m: { id: string }) => m.id)).toContain(dentist.id);
    expect((await api(ctx, dentist.token, '/v1/admin/users')).status).toBe(200);
  });

  it('the in-app notice shows up in the person\'s notice list', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    await promote(ctx, owner.token, { userId: dentist.id, role: 'viewer' });
    const list = await json(await api(ctx, dentist.token, '/v1/notifications'));
    expect(list.notifications.map((n: { type: string }) => n.type)).toContain('team_promoted');
  });

  it('a failing e-mail never undoes the promotion', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user', { email: 'nomail@example.com' });
    ctx.mailer.failWhen = (m) => m.to === 'nomail@example.com';
    const res = await promote(ctx, owner.token, { userId: dentist.id, role: 'viewer' });
    ctx.mailer.failWhen = null;
    expect(res.status).toBe(200);
    expect((await ctx.db.select().from(users).where(eq(users.id, dentist.id)))[0]!.role).toBe('viewer');
  });

  it('only an owner can give the owner role (403 owner_required), nothing is written', async () => {
    const manager = await makeUser(ctx, 'manager');
    await setRolePermissions(ctx.db, 'manager', ['team.manage'], ctx.now());
    const dentist = await makeUser(ctx, 'user');
    const res = await promote(ctx, manager.token, { userId: dentist.id, role: 'owner' });
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('owner_required');
    expect((await ctx.db.select().from(users).where(eq(users.id, dentist.id)))[0]!.role).toBe('user');
    expect(await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).toHaveLength(0);
    // The same person may give a lower role.
    expect((await promote(ctx, manager.token, { userId: dentist.id, role: 'viewer' })).status).toBe(200);
    await setRolePermissions(ctx.db, 'manager', ['overview.view', 'users.view'], ctx.now());
  });

  it('an owner can give the owner role', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const res = await promote(ctx, owner.token, { userId: dentist.id, role: 'owner' });
    expect(res.status).toBe(200);
    expect((await json(res)).member.role).toBe('owner');
  });

  it('refuses promoting yourself', async () => {
    const owner = await makeUser(ctx, 'owner');
    const res = await promote(ctx, owner.token, { userId: owner.id, role: 'viewer' });
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('cannot_modify_self');
  });

  it('404 for an unknown account and for a suspended one; 409 already_staff for staff (also suspended staff)', async () => {
    const owner = await makeUser(ctx, 'owner');
    const unknown = await promote(ctx, owner.token, { userId: rid, role: 'viewer' });
    expect([unknown.status, (await json(unknown)).error.code]).toEqual([404, 'not_found']);

    const suspended = await makeUser(ctx, 'user', { status: 'suspended' });
    const s = await promote(ctx, owner.token, { userId: suspended.id, role: 'viewer' });
    expect([s.status, (await json(s)).error.code]).toEqual([404, 'not_found']);
    expect((await ctx.db.select().from(users).where(eq(users.id, suspended.id)))[0]!.role).toBe('user');

    const staff = await makeUser(ctx, 'support');
    const dup = await promote(ctx, owner.token, { userId: staff.id, role: 'viewer' });
    expect([dup.status, (await json(dup)).error.code]).toEqual([409, 'already_staff']);
    const staffOff = await makeUser(ctx, 'viewer', { status: 'suspended' });
    expect((await json(await promote(ctx, owner.token, { userId: staffOff.id, role: 'support' }))).error.code).toBe('already_staff');
    expect((await ctx.db.select().from(users).where(eq(users.id, staff.id)))[0]!.role).toBe('support');
  });

  it('validates the body (bad id, unknown role, missing role, extra field)', async () => {
    const owner = await makeUser(ctx, 'owner');
    for (const body of [{ userId: 'nope', role: 'viewer' }, { userId: rid, role: 'admin' }, { userId: rid }, { userId: rid, role: 'viewer', extra: 1 }]) {
      expect((await promote(ctx, owner.token, body)).status).toBe(422);
    }
  });

  it('is refused for a role that cannot manage the team, for dentists, and when signed out', async () => {
    const dentist = await makeUser(ctx, 'user');
    for (const role of ['manager', 'payments', 'support', 'content', 'marketing', 'viewer'] as const) {
      const staff = await makeUser(ctx, role);
      const res = await promote(ctx, staff.token, { userId: dentist.id, role: 'viewer' });
      expect([role, res.status]).toEqual([role, 403]);
    }
    const plain = await makeUser(ctx, 'user');
    expect((await promote(ctx, plain.token, { userId: dentist.id, role: 'viewer' })).status).toBe(403);
    expect((await promote(ctx, null, { userId: dentist.id, role: 'viewer' })).status).toBe(401);
    expect((await ctx.db.select().from(users).where(eq(users.id, dentist.id)))[0]!.role).toBe('user');
  });

  it('two owners promoting the same dentist at the same moment: one wins, the other gets already_staff, one audit row, one notice', async () => {
    const a = await makeUser(ctx, 'owner');
    const b = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const results = await Promise.all([promote(ctx, a.token, { userId: dentist.id, role: 'viewer' }), promote(ctx, b.token, { userId: dentist.id, role: 'support' })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const audits = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, dentist.id))).filter((r) => r.action === 'team.promoted');
    expect(audits).toHaveLength(1);
    expect(await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).toHaveLength(1);
  });

  it('removing a promoted member (the existing remove) turns them back into a plain dentist who can be promoted again', async () => {
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    await promote(ctx, owner.token, { userId: dentist.id, role: 'viewer' });
    expect((await api(ctx, owner.token, `/v1/admin/team/${dentist.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await ctx.db.select().from(users).where(eq(users.id, dentist.id)))[0]!.role).toBe('user');
    expect((await promote(ctx, owner.token, { userId: dentist.id, role: 'support' })).status).toBe(200);
  });
});

describe('two-step login for a promoted dentist', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ skipStaffMfa: false });
  });
  afterAll(() => ctx.close());

  it('must set it up at the next console sign-in; their old dentist token is refused for the console until they do', async () => {
    const owner = await makeUser(ctx, 'owner');
    await enableTotp(ctx, owner);
    const dentist = await makeUser(ctx, 'user', { email: 'newstaff@example.com' });
    const oldToken = dentist.token; // signed in as a dentist before the promotion

    const res = await promote(ctx, owner.token, { userId: dentist.id, role: 'manager' });
    expect(res.status).toBe(200);
    expect((await json(res)).member.mfaEnabled).toBe(false);

    // The old session cannot open the console (403 mfa_setup_required), but still works as a dentist.
    const denied = await api(ctx, oldToken, '/v1/admin/overview');
    expect([denied.status, (await json(denied)).error.code]).toEqual([403, 'mfa_setup_required']);
    expect((await api(ctx, oldToken, '/v1/me')).status).toBe(200);

    // A fresh sign-in is told to set it up (no code challenge yet) and gets a limited token.
    const login = await json(await loginAs(ctx, 'newstaff@example.com'));
    expect(login.mfaRequired).toBeUndefined();
    expect(login.mfaSetupRequired).toBe(true);
    expect((await api(ctx, login.accessToken, '/v1/admin/overview')).status).toBe(403);

    // Setting it up opens the console.
    const setup = await json(await api(ctx, login.accessToken, '/v1/auth/mfa/setup', { body: {} }));
    expect((await api(ctx, login.accessToken, '/v1/auth/mfa/enable', { body: { code: totp(setup.secret, ctx.now()) } })).status).toBe(200);
    expect((await api(ctx, login.accessToken, '/v1/admin/overview')).status).toBe(200);

    // From then on a sign-in asks for the code.
    const again = await json(await loginAs(ctx, 'newstaff@example.com'));
    expect(again.mfaRequired).toBe(true);
  }, 30_000);

  it('a leftover two-step login from an earlier time on the team is wiped, so setup is always asked again', async () => {
    const owner = await makeUser(ctx, 'owner');
    await enableTotp(ctx, owner);
    const dentist = await makeUser(ctx, 'user');
    await enableTotp(ctx, dentist); // a stale row (should not exist, but promotion must not trust it)
    expect(await ctx.db.select().from(staffTotp).where(eq(staffTotp.userId, dentist.id))).toHaveLength(1);

    expect((await promote(ctx, owner.token, { userId: dentist.id, role: 'viewer' })).status).toBe(200);
    expect(await ctx.db.select().from(staffTotp).where(eq(staffTotp.userId, dentist.id))).toHaveLength(0);
    expect(await ctx.db.select().from(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, dentist.id))).toHaveLength(0);
    const token = await signAccessToken(ctx.config, { sub: dentist.id, role: 'viewer' }, ctx.now());
    expect((await json(await api(ctx, token, '/v1/admin/overview'))).error.code).toBe('mfa_setup_required');
  }, 30_000);
});
