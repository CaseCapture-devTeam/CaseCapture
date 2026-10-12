import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { PASSWORD, api, makeUser } from '../test/adminHelpers.js';
import { call } from '../test/teamHelpers.js';

/**
 * What the e-mail change routes cost in Cloudflare D1 calls (the free plan allows about 50 per request, a whole `batch` counts as ONE):
 *  - the request: 2 calls when it writes (one batch of reads, one guarded batch), 1 when it refuses or finds the address taken, 0 when validation or the rate limit refuses;
 *  - the confirmation: 3 calls (1 read, 1 guarded batch, then the claim of shared-case invitations, as after verifying an e-mail); a dead link costs the read only;
 *  - the console correction: 4 calls (the staff permission check, the account, the address check, one batch with the audit row).
 */
const meter: D1Meter = { calls: 0 };

async function counted(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

describe('what the e-mail change routes cost, in Cloudflare D1 calls', () => {
  it('the request is 2 calls when it writes, 1 when it refuses or the address is taken, 0 for validation', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const send = (token: string | null, body: unknown) => call(ctx, token, 'POST', '/v1/me/email-change', body);
    const a = await makeUser(ctx, 'user');
    await makeUser(ctx, 'user', { email: 'taken@example.com' });

    expect(await counted(() => send(a.token, { newEmail: 'one@example.com', password: PASSWORD }))).toEqual({ calls: 2, status: 200 });
    expect(await counted(() => send(a.token, { newEmail: 'two@example.com', password: PASSWORD }))).toEqual({ calls: 2, status: 200 }); // replaces the open one in the same batch
    expect(await counted(() => send(a.token, { newEmail: 'taken@example.com', password: PASSWORD }))).toEqual({ calls: 1, status: 200 });
    const b = await makeUser(ctx, 'user');
    expect(await counted(() => send(b.token, { newEmail: 'three@example.com', password: 'wrong-password-1' }))).toEqual({ calls: 1, status: 403 });
    expect(await counted(() => send(b.token, { newEmail: b.email, password: PASSWORD }))).toEqual({ calls: 1, status: 422 });
    expect(await counted(() => send(b.token, { newEmail: 'nope', password: PASSWORD }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => send(null, { newEmail: 'x@example.com', password: PASSWORD }))).toEqual({ calls: 0, status: 401 });
    // the 4th request of the hour is turned away before the database is touched
    expect(await counted(() => send(a.token, { newEmail: 'four@example.com', password: PASSWORD }))).toEqual({ calls: 0, status: 429 });
    await ctx.close();
  });

  it('the confirmation is a read plus one guarded batch plus the invitation claim; a dead or taken link costs the read only', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx, 'user');
    await call(ctx, u.token, 'POST', '/v1/me/email-change', { newEmail: 'new@example.com', password: PASSWORD });
    const token = new URL(ctx.mailer.lastTo('new@example.com')!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    const confirm = (t: string) => call(ctx, null, 'POST', '/v1/auth/confirm-email', { token: t });

    expect(await counted(() => confirm('unknown-token'))).toEqual({ calls: 1, status: 400 });
    expect(await counted(() => confirm(''))).toEqual({ calls: 0, status: 422 });
    const done = await counted(() => confirm(token));
    expect(done.status).toBe(200);
    // read + guarded batch + the claim of invitations (one call); pinned so a change here is a decision
    expect(done.calls).toBe(3);
    expect(await counted(() => confirm(token))).toEqual({ calls: 1, status: 400 });

    // the address taken meanwhile: the read tells, nothing else is spent
    const v = await makeUser(ctx, 'user');
    await call(ctx, v.token, 'POST', '/v1/me/email-change', { newEmail: 'later@example.com', password: PASSWORD });
    const laterToken = new URL(ctx.mailer.lastTo('later@example.com')!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    await makeUser(ctx, 'user', { email: 'later@example.com' });
    expect(await counted(() => confirm(laterToken))).toEqual({ calls: 1, status: 409 });
    await ctx.close();
  });

  it('the console correction is 4 calls (permission, account, address check, one batch with the audit row); a refusal stops before the batch', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user');
    await makeUser(ctx, 'user', { email: 'taken@example.com' });
    const correct = (id: string, email: unknown) => api(ctx, owner.token, `/v1/admin/users/${id}/email`, { body: { email } });
    const base = await counted(() => correct(d.id, 'taken@example.com'));
    expect(base.status).toBe(409);
    expect(await counted(() => correct(d.id, 'fixed@example.com'))).toMatchObject({ status: 200 });
    meter.calls = 0;
    expect((await correct(d.id, 'fixed-again@example.com')).status).toBe(200);
    expect(meter.calls).toBe(4);
    expect(base.calls).toBe(3); // permission + account + address check; the batch is never sent
    expect(await counted(() => correct(d.id, 'nope'))).toEqual({ calls: 1, status: 422 }); // the permission check only
    await ctx.close();
  });
});
