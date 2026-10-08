import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { addMember, appendEntry, asDevice, call, ct, entryId, registerDevice, startCase } from '../test/teamHelpers.js';

/**
 * The round 7 routes, pinned like the rest of the team cases (see teamCases.d1.test.ts): Cloudflare's free plan allows about 50 D1 calls per request and a whole
 * `batch` counts as ONE. Every new route is ONE call, refusals included; the routes that send an e-mail do it AFTER the batch and the mailer is not D1; the
 * case list (which now also claims invitations by e-mail) and the open answer (which now also carries suggestions) stay at one call.
 */
const meter: D1Meter = { calls: 0 };

async function counted(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}
const ctxD1 = () => createTestContext({ simpleCatalogue: true, d1Meter: meter });

describe('what the round 7 team endpoints cost, in Cloudflare D1 calls', () => {
  it('turn is 1 call: notified, deduped, mailed, refused (stranger, validation costs 0)', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const b = await addMember(ctx, c);
    const turn = (u: { token: string }, ids: string[], id = c.id) => call(ctx, u.token, 'POST', `/v1/team-cases/${id}/turn`, { userIds: ids });
    expect(await counted(() => turn(a, [b.id, c.lead.id]))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => turn(a, [b.id, c.lead.id]))).toEqual({ calls: 1, status: 200 }); // deduped
    expect(await counted(() => turn(a, [randomUUID()]))).toEqual({ calls: 1, status: 200 }); // nobody to tell
    expect(await counted(async () => turn(await makeUser(ctx, 'user'), [b.id]))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => turn(a, [], c.id))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => turn(a, [b.id], 'short'))).toEqual({ calls: 0, status: 404 });
    expect(ctx.mailer.sent).toHaveLength(2);
  });

  it('an entry with mentions is still 1 call (and so is a refused one)', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const b = await addMember(ctx, c);
    const viewer = await addMember(ctx, c, 'viewer');
    const withMentions = (u: { token: string }, extra: object = {}, kind = 'comment') =>
      call(ctx, u.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: entryId(), kind, data: ct(), mentions: [b.id, c.lead.id], stageId: 'p:1', ...extra });
    expect(await counted(() => withMentions(a))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => withMentions(a, {}, 'step'))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => withMentions(viewer))).toEqual({ calls: 1, status: 403 });
    expect(await counted(async () => withMentions(await makeUser(ctx, 'user')))).toEqual({ calls: 1, status: 404 });
    const eid = entryId();
    const same = () => call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: eid, kind: 'comment', data: ct(), mentions: [b.id] });
    expect(await counted(same)).toEqual({ calls: 1, status: 201 });
    expect(await counted(same)).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => appendEntry(ctx, c.lead, c.id, 'decision'))).toEqual({ calls: 1, status: 201 });
  });

  it('suggest, decline and the approvals are 1 call each, every refusal too', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const stranger = await makeUser(ctx, 'user');
    const target = await makeUser(ctx, 'user');
    const staff = await makeUser(ctx, 'owner');
    const suggest = (u: { token: string }, body: unknown) => call(ctx, u.token, 'POST', `/v1/team-cases/${c.id}/suggestions`, body);
    expect(await counted(() => suggest(a, { userId: target.id }))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => suggest(a, { userId: target.id }))).toEqual({ calls: 1, status: 409 });
    expect(await counted(() => suggest(a, { userId: staff.id }))).toEqual({ calls: 1, status: 422 });
    expect(await counted(() => suggest(a, { email: 'far@example.com' }))).toEqual({ calls: 1, status: 201 });
    expect(await counted(() => suggest(c.lead, { userId: stranger.id }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => suggest(stranger, { userId: target.id }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => suggest(a, { userId: 'bad' }))).toEqual({ calls: 0, status: 422 });
    for (let i = 0; i < 8; i++) await suggest(a, { email: `f${i}@example.com` });
    expect(await counted(() => suggest(a, { email: 'late@example.com' }))).toEqual({ calls: 1, status: 429 });
    const open = (await (await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`)).json()) as { suggestions: { id: string }[] };
    const one = open.suggestions[0]!.id;
    const decline = (u: { token: string }, id: string) => call(ctx, u.token, 'POST', `/v1/team-cases/${c.id}/suggestions/${id}/decline`);
    expect(await counted(() => decline(c.lead, one))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => decline(c.lead, one))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => decline(a, one))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => decline(c.lead, 'bad'))).toEqual({ calls: 0, status: 200 });
    // approvals ride in the add routes' batches
    const pending = open.suggestions.find((s) => s.id !== one)!.id;
    expect(await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/email-invites`, { email: 'far@example.com', role: 'viewer', suggestionId: pending }))).toEqual({ calls: 1, status: 200 });
  });

  it('adding a colleague by name with a suggestionId is 1 call', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const target = await makeUser(ctx, 'user');
    const { id } = (await (await call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/suggestions`, { userId: target.id })).json()) as { id: string };
    expect(
      await counted(() => call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/members`, { userId: target.id, role: 'viewer', boxes: [], suggestionId: id })),
    ).toEqual({ calls: 1, status: 201 });
  });

  it('e-mail invitations: unknown address, known account, repeat, caps and every refusal are 1 call; the revoke is 1 call', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const known = await makeUser(ctx, 'user');
    const send = (u: { token: string }, body: object) => call(ctx, u.token, 'POST', `/v1/team-cases/${c.id}/email-invites`, { role: 'viewer', ...body });
    expect(await counted(() => send(c.lead, { email: 'unknown@example.com' }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => send(c.lead, { email: 'unknown@example.com' }))).toEqual({ calls: 1, status: 200 }); // repeat
    expect(await counted(() => send(c.lead, { email: known.email, stageGrant: ct(60) }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => send(c.lead, { email: known.email }))).toEqual({ calls: 1, status: 200 }); // already a member
    expect(await counted(() => send(c.lead, { email: a.email }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => send(a, { email: 'x@example.com' }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(async () => send(await makeUser(ctx, 'user'), { email: 'x@example.com' }))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => send(c.lead, { email: 'bad' }))).toEqual({ calls: 0, status: 422 });
    for (let i = 0; i < 8; i++) await send(c.lead, { email: `n${i}@example.com` });
    expect(await counted(() => send(c.lead, { email: 'tenth@example.com' }))).toEqual({ calls: 1, status: 429 });
    const open = (await (await call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`)).json()) as { emailInvites: { id: string }[] };
    const del = (u: { token: string }, id: string) => call(ctx, u.token, 'DELETE', `/v1/team-cases/${c.id}/email-invites/${id}`);
    expect(await counted(() => del(c.lead, open.emailInvites[0]!.id))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => del(c.lead, open.emailInvites[0]!.id))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => del(a, open.emailInvites[0]!.id))).toEqual({ calls: 1, status: 404 });
    expect(await counted(() => del(c.lead, 'bad'))).toEqual({ calls: 0, status: 200 });
  });

  it('the case list (also when it claims an invitation) and the open answer (with the new lists) are still 1 call', async () => {
    const ctx = await ctxD1();
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const late = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    await call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/suggestions`, { email: 'x@example.com' });
    await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/email-invites`, { email: late.email, role: 'viewer' });
    const leadDev = await registerDevice(ctx, c.lead);
    expect(await counted(() => call(ctx, c.lead.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, a.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, late.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 }); // unverified: nothing to claim
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, a.token, 'GET', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, c.lead.token, 'GET', `/v1/team-cases/${c.id}`, undefined, asDevice(leadDev)))).toEqual({ calls: 1, status: 200 });
    // the address is verified later: the list that claims it is still 1 call, and the case is in its answer
    await ctx.db.run(sql`update users set email_verified_at = ${ctx.now()} where id = ${late.id}`);
    meter.calls = 0;
    const res = await call(ctx, late.token, 'GET', '/v1/team-cases');
    expect(meter.calls).toBe(1);
    expect(((await res.json()) as { joined: unknown[] }).joined).toHaveLength(1);
  });
});
