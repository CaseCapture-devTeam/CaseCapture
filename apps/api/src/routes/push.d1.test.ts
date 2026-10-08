import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { addMember, call, ct, entryId, startCase } from '../test/teamHelpers.js';
import { fakePushService, makePhone } from '../test/pushHelpers.js';

/**
 * What the phone-notification routes cost in Cloudflare D1 calls (the free plan allows about 50 per request, a whole `batch` counts as ONE).
 *  - the three push routes: 1 call each (the key route: 1 once per isolate, 3 the very first time ever, 0 afterwards);
 *  - every team route that writes a notice STILL costs what it did: the subscriptions are read by one trailing select INSIDE the batch that already existed;
 *  - the sends run after the answer and cost, at most, the housekeeping batch (and one read of the key on a cold isolate), never on a quiet case.
 */
const meter: D1Meter = { calls: 0 };

async function counted(run: () => Response | Promise<Response>): Promise<{ calls: number; status: number }> {
  meter.calls = 0;
  const res = await run();
  return { calls: meter.calls, status: res.status };
}

async function setup(answer?: (url: string) => number) {
  const tasks: Promise<unknown>[] = [];
  const service = fakePushService(answer);
  const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter, fetch: service.fetch, defer: (t) => tasks.push(t) });
  return { ctx, service, settle: async () => void (await Promise.all(tasks.splice(0))) };
}

describe('what the phone notification routes cost, in Cloudflare D1 calls', () => {
  it('the key route is 3 calls the first time ever, then none while the isolate remembers it; PUT and DELETE are 1 call, validation 0', async () => {
    const { ctx } = await setup();
    const u = await makeUser(ctx, 'user');
    const phone = await makePhone();
    expect(await counted(() => call(ctx, u.token, 'GET', '/v1/push/key'))).toEqual({ calls: 3, status: 200 });
    expect(await counted(() => call(ctx, u.token, 'GET', '/v1/push/key'))).toEqual({ calls: 0, status: 200 });
    expect(await counted(() => call(ctx, u.token, 'PUT', '/v1/me/push', phone.body))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, u.token, 'PUT', '/v1/me/push', phone.body))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, u.token, 'PUT', '/v1/me/push', { ...phone.body, endpoint: 'http://push.example.net/x' }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => call(ctx, u.token, 'PUT', '/v1/me/push', { ...phone.body, endpoint: 'https://127.0.0.1/x' }))).toEqual({ calls: 0, status: 422 });
    expect(await counted(() => call(ctx, null, 'PUT', '/v1/me/push', phone.body))).toEqual({ calls: 0, status: 401 });
    expect(await counted(() => call(ctx, u.token, 'DELETE', '/v1/me/push', { endpoint: phone.endpoint }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, u.token, 'DELETE', '/v1/me/push', { endpoint: phone.endpoint }))).toEqual({ calls: 1, status: 200 });
    expect(await counted(() => call(ctx, u.token, 'DELETE', '/v1/me/push', {}))).toEqual({ calls: 0, status: 422 });
    await ctx.close();
  });

  it('with phones registered, every route that writes a notice is still 1 call (the pushes are read inside its batch), and the sends cost nothing on the request', async () => {
    const { ctx, service, settle } = await setup();
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const b = await addMember(ctx, c);
    const target = await makeUser(ctx, 'user');
    const late = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    for (const u of [c.lead, a, b, target, late]) {
      expect((await call(ctx, u.token, 'PUT', '/v1/me/push', (await makePhone()).body)).status).toBe(200);
    }
    await call(ctx, a.token, 'GET', '/v1/push/key'); // the isolate has the key: a push then needs no read of it
    await settle();
    service.clear();
    ctx.advance(50);

    const step = () => ctx.advance(10);
    const post = (u: { token: string }, path: string, body?: object) => call(ctx, u.token, 'POST', `/v1/team-cases/${c.id}${path}`, body);
    const entry = (u: { token: string }, kind: string, extra: object = {}) => post(u, '/entries', { id: entryId(), kind, data: ct(), ...extra });

    expect(await counted(() => entry(a, 'comment'))).toEqual({ calls: 1, status: 201 });
    step();
    expect(await counted(() => entry(a, 'comment', { mentions: [b.id, c.lead.id], stageId: 'p:1' }))).toEqual({ calls: 1, status: 201 });
    step();
    expect(await counted(() => entry(a, 'step'))).toEqual({ calls: 1, status: 201 });
    step();
    expect(await counted(() => entry(c.lead, 'decision'))).toEqual({ calls: 1, status: 201 });
    step();
    expect(await counted(() => post(a, '/turn', { userIds: [c.lead.id, b.id] }))).toEqual({ calls: 1, status: 200 });
    step();
    expect(await counted(() => post(a, '/suggestions', { userId: target.id }))).toEqual({ calls: 1, status: 201 });
    step();
    expect(await counted(() => post(c.lead, '/members', { userId: target.id, role: 'viewer', boxes: [] }))).toEqual({ calls: 1, status: 201 });
    step();
    expect(await counted(() => post(c.lead, '/email-invites', { email: late.email, role: 'viewer' }))).toEqual({ calls: 1, status: 200 });
    step();
    expect(await counted(() => post(c.lead, '/invites', { role: 'contributor', forUserId: late.id }))).toEqual({ calls: 1, status: 201 });
    step();
    await ctx.db.run(sql`update users set email_verified_at = ${ctx.now()} where id = ${late.id}`);
    expect(await counted(() => call(ctx, late.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 }); // claims the invitation
    step();
    expect(await counted(() => call(ctx, a.token, 'GET', '/v1/team-cases'))).toEqual({ calls: 1, status: 200 });
    step();
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}/members/${b.id}`))).toEqual({ calls: 1, status: 200 });
    step();
    expect(await counted(() => call(ctx, c.lead.token, 'DELETE', `/v1/team-cases/${c.id}`))).toEqual({ calls: 1, status: 200 });
    // the invite-link accept, on a fresh case
    const d = await startCase(ctx);
    const link = (await (await call(ctx, d.lead.token, 'POST', `/v1/team-cases/${d.id}/invites`, { role: 'viewer' })).json()) as { invite: { id: string } };
    await call(ctx, d.lead.token, 'PUT', '/v1/me/push', (await makePhone()).body);
    step();
    expect(await counted(() => call(ctx, target.token, 'POST', `/v1/team-invites/${link.invite.id}/accept`))).toEqual({ calls: 1, status: 200 });
    await settle();
    expect(service.sent.length).toBeGreaterThan(10);
  });

  it('the sends after the answer: nothing on a quiet case; at most one housekeeping batch when a phone is gone', async () => {
    const dead = new Set<string>();
    const { ctx, service, settle } = await setup((url) => (dead.has(url) ? 410 : 201));
    const c = await startCase(ctx);
    const a = await addMember(ctx, c);
    const phone = await makePhone();
    await call(ctx, c.lead.token, 'PUT', '/v1/me/push', phone.body);
    await call(ctx, a.token, 'GET', '/v1/push/key');
    ctx.advance(50);
    const comment = () => call(ctx, a.token, 'POST', `/v1/team-cases/${c.id}/entries`, { id: entryId(), kind: 'comment', data: ct() });
    // the answer, then what the background work added
    meter.calls = 0;
    expect((await comment()).status).toBe(201);
    const onRequest = meter.calls;
    await settle();
    expect(onRequest).toBe(1);
    expect(meter.calls - onRequest).toBe(0);
    expect(service.sent).toHaveLength(1);
    dead.add(phone.endpoint);
    ctx.advance(50);
    meter.calls = 0;
    expect((await comment()).status).toBe(201);
    await settle();
    expect(meter.calls).toBe(2); // the comment, then one batch that deletes the dead subscription
    expect(await ctx.db.all(sql`select id from push_subscriptions`)).toHaveLength(0);
    await ctx.close();
  });
});
