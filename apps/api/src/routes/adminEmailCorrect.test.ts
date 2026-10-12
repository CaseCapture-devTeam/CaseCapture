import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { PASSWORD, api, json, makeUser } from '../test/adminHelpers.js';
import { adminAuditLog, emailChanges, passwordResets, users } from '../db/schema.js';

/** `POST /v1/admin/users/:id/email`: staff corrects a typo in a dentist's e-mail. Audited, no mail, the new address is not verified. */

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
});
afterEach(async () => {
  await ctx.close();
});

const correct = (token: string | null, id: string, email: unknown) => api(ctx, token, `/v1/admin/users/${id}/email`, { body: { email } });
const rowOf = async (id: string) => (await ctx.db.select().from(users).where(eq(users.id, id)))[0]!;
const audits = async () => (await ctx.db.select().from(adminAuditLog)).filter((r) => r.action === 'user.email_corrected');

describe('POST /v1/admin/users/:id/email', () => {
  it('fixes the address, leaves it unverified, writes one audit row with before and after, and sends no mail', async () => {
    const support = await makeUser(ctx, 'support');
    const d = await makeUser(ctx, 'user', { email: 'dr.ali@gmial.com' });
    const res = await correct(support.token, d.id, '  Dr.Ali@Gmail.com ');
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ email: 'dr.ali@gmail.com', emailVerified: false });
    expect(await rowOf(d.id)).toMatchObject({ email: 'dr.ali@gmail.com', emailVerifiedAt: null });
    const [row] = await audits();
    expect(row).toMatchObject({ actorId: support.id, targetType: 'user', targetId: d.id, before: { email: 'dr.ali@gmial.com', verified: true }, after: { email: 'dr.ali@gmail.com', verified: false } });
    expect(ctx.mailer.sent).toEqual([]);
    // the dentist signs in with the corrected address, not the typo
    const ok = await api(ctx, null, '/v1/auth/login', { body: { identifier: 'dr.ali@gmail.com', password: PASSWORD } });
    expect(ok.status).toBe(200);
    expect((await json(ok)).user.emailVerified).toBe(false);
    expect((await api(ctx, null, '/v1/auth/login', { body: { identifier: 'dr.ali@gmial.com', password: PASSWORD } })).status).toBe(401);
    // the audit row shows on the dentist's page timeline
    const detail = await json(await api(ctx, support.token, `/v1/admin/users/${d.id}`));
    expect(JSON.stringify(detail.timeline)).toContain('audit:user.email_corrected');
  });

  it('every link that went to the old (typo) address stops working: a pending change request and a reset link', async () => {
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user', { email: 'typo@gmial.com' });
    expect((await api(ctx, null, '/v1/auth/forgot', { body: { email: 'typo@gmial.com' } })).status).toBe(200);
    const resetToken = new URL(ctx.mailer.lastTo('typo@gmial.com')!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    expect((await api(ctx, d.token, '/v1/me/email-change', { body: { newEmail: 'other@example.com', password: PASSWORD } })).status).toBe(200);
    expect((await correct(owner.token, d.id, 'typo@gmail.com')).status).toBe(200);
    expect((await ctx.db.select().from(passwordResets).where(eq(passwordResets.userId, d.id))).every((r) => r.usedAt !== null)).toBe(true);
    expect((await ctx.db.select().from(emailChanges).where(eq(emailChanges.userId, d.id))).every((r) => r.usedAt !== null)).toBe(true);
    expect((await api(ctx, null, '/v1/auth/reset', { body: { token: resetToken, password: 'Brand-new-pass-9' } })).status).toBe(400);
  });

  it('409 email_taken (any letter case) and 409 email_unchanged; nothing is written, no audit row', async () => {
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user', { email: 'me@example.com' });
    await makeUser(ctx, 'user', { email: 'Other@Example.com' });
    const taken = await correct(owner.token, d.id, 'other@example.com');
    expect([taken.status, (await json(taken)).error.code]).toEqual([409, 'email_taken']);
    const same = await correct(owner.token, d.id, 'ME@example.com');
    expect([same.status, (await json(same)).error.code]).toEqual([409, 'email_unchanged']);
    expect((await rowOf(d.id)).email).toBe('me@example.com');
    expect(await audits()).toEqual([]);
  });

  it('422 for a bad address, an unknown key or no body; 404 for an unknown or malformed dentist', async () => {
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user');
    const bad = await correct(owner.token, d.id, 'not-an-email');
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.fields).toEqual([{ path: 'email', code: 'email_invalid' }]);
    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}/email`, { body: { email: 'a@b.com', extra: 1 } })).status).toBe(422);
    expect((await api(ctx, owner.token, `/v1/admin/users/${d.id}/email`, { body: {} })).status).toBe(422);
    expect((await correct(owner.token, '6f1f8a52-5d2c-4d0e-9e0a-0123456789ab', 'a@b.com')).status).toBe(404);
    expect((await correct(owner.token, 'not-a-uuid', 'a@b.com')).status).toBeGreaterThanOrEqual(400);
  });

  it('needs the right to edit dentists: a viewer is refused (403), no login is a 401', async () => {
    const viewer = await makeUser(ctx, 'viewer');
    const d = await makeUser(ctx, 'user', { email: 'keep@example.com' });
    expect((await correct(viewer.token, d.id, 'new@example.com')).status).toBe(403);
    expect((await correct(null, d.id, 'new@example.com')).status).toBe(401);
    expect((await correct((await makeUser(ctx, 'user')).token, d.id, 'new@example.com')).status).toBe(403);
    expect((await rowOf(d.id)).email).toBe('keep@example.com');
  });

  it('a staff account needs an owner, and nobody does it to their own account', async () => {
    const owner = await makeUser(ctx, 'owner');
    const support = await makeUser(ctx, 'support');
    const other = await makeUser(ctx, 'support');
    const refused = await correct(support.token, other.id, 'x@example.com');
    expect([refused.status, (await json(refused)).error.code]).toEqual([403, 'owner_required']);
    const self = await correct(owner.token, owner.id, 'x@example.com');
    expect([self.status, (await json(self)).error.code]).toEqual([409, 'cannot_modify_self']);
    expect((await correct(owner.token, other.id, 'x@example.com')).status).toBe(200);
    expect((await rowOf(other.id)).email).toBe('x@example.com');
  });
});
