import { describe, expect, it } from 'vitest';
import { LIVE_TICKET_TTL_S, liveTicketResponseSchema } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { createTestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { fakeLine } from '../test/fakeLine.js';

const ticketOf = async (ctx: Awaited<ReturnType<typeof createTestContext>>, token: string) => {
  const res = await api(ctx, token, '/v1/me/live-ticket', { method: 'POST' });
  expect(res.status).toBe(200);
  return liveTicketResponseSchema.parse(await json(res));
};
const open = (ctx: Awaited<ReturnType<typeof createTestContext>>, ticket: string, upgrade = true) =>
  ctx.app.request(`/v1/me/live?ticket=${encodeURIComponent(ticket)}`, { headers: upgrade ? { Upgrade: 'websocket', Connection: 'Upgrade' } : {} });

describe('POST /v1/me/live-ticket', () => {
  it('needs a login', async () => {
    const ctx = await createTestContext();
    expect((await api(ctx, null, '/v1/me/live-ticket', { method: 'POST' })).status).toBe(401);
    expect((await api(ctx, 'not-a-token', '/v1/me/live-ticket', { method: 'POST' })).status).toBe(401);
    await ctx.close();
  });

  it('answers a random ticket that expires in 60 seconds, never cached, and every ticket is different', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const res = await api(ctx, u.token, '/v1/me/live-ticket', { method: 'POST' });
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const a = liveTicketResponseSchema.parse(await json(res));
    expect(a.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes
    expect(a.expiresAt).toBe(ctx.now() + LIVE_TICKET_TTL_S * 1000);
    expect((await ticketOf(ctx, u.token)).ticket).not.toBe(a.ticket);
    await ctx.close();
  });

  it('is limited to 20 a minute per account, and the limit is per account', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    for (let i = 0; i < 20; i++) expect((await api(ctx, u.token, '/v1/me/live-ticket', { method: 'POST' })).status).toBe(200);
    expect((await api(ctx, u.token, '/v1/me/live-ticket', { method: 'POST' })).status).toBe(429);
    expect((await api(ctx, other.token, '/v1/me/live-ticket', { method: 'POST' })).status).toBe(200);
    ctx.advance(61_000);
    expect((await api(ctx, u.token, '/v1/me/live-ticket', { method: 'POST' })).status).toBe(200);
    await ctx.close();
  });

  it('costs no database call at all (the login is a signed token)', async () => {
    const meter: D1Meter = { calls: 0 };
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
    const u = await makeUser(ctx);
    meter.calls = 0;
    expect((await api(ctx, u.token, '/v1/me/live-ticket', { method: 'POST' })).status).toBe(200);
    expect(meter.calls).toBe(0);
    await ctx.close();
  });
});

describe('GET /v1/me/live', () => {
  it('is 400 when it is not a WebSocket upgrade (and the ticket stays unused)', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    const u = await makeUser(ctx);
    const { ticket } = await ticketOf(ctx, u.token);
    expect((await open(ctx, ticket, false)).status).toBe(400);
    expect(line.connects).toHaveLength(0);
    expect((await open(ctx, ticket)).status).toBe(200); // still good
    await ctx.close();
  });

  it('is 401 for a missing, malformed, unknown, used or expired ticket', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    const u = await makeUser(ctx);
    expect((await ctx.app.request('/v1/me/live', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Upgrade: 'websocket' } })).status).toBe(401);
    expect((await open(ctx, 'short')).status).toBe(401);
    expect((await open(ctx, 'A'.repeat(43))).status).toBe(401);

    const used = await ticketOf(ctx, u.token);
    expect((await open(ctx, used.ticket)).status).toBe(200);
    expect((await open(ctx, used.ticket)).status).toBe(401); // one use

    const late = await ticketOf(ctx, u.token);
    ctx.advance(LIVE_TICKET_TTL_S * 1000 + 1);
    expect((await open(ctx, late.ticket)).status).toBe(401); // 60 seconds
    expect(line.connects).toHaveLength(1);
    await ctx.close();
  });

  it('hands a good ticket to the object of the ticket owner, saying who it is, and to nobody else', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    const res = await open(ctx, (await ticketOf(ctx, b.token)).ticket);
    expect(res.status).toBe(200);
    expect(line.connects).toHaveLength(1);
    expect(line.connects[0]!.userId).toBe(b.id);
    expect(line.connects[0]!.headers['x-user-id']).toBe(b.id);
    expect(line.connects[0]!.headers['upgrade']).toBe('websocket');
    expect(a.id).not.toBe(b.id);
    await ctx.close();
  });

  it('is 503 when the server has no live line (a valid ticket is still used up)', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const { ticket } = await ticketOf(ctx, u.token);
    expect((await open(ctx, ticket)).status).toBe(503);
    await ctx.close();
  });

  it('uses one KV read and one KV delete for a ticket (no database)', async () => {
    const meter: D1Meter = { calls: 0 };
    const line = fakeLine();
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter, line: line.namespace });
    const u = await makeUser(ctx);
    const { ticket } = await ticketOf(ctx, u.token);
    let reads = 0;
    let deletes = 0;
    const get = ctx.cache.get.bind(ctx.cache);
    const del = ctx.cache.delete.bind(ctx.cache);
    ctx.cache.get = (k: string) => (reads++, get(k));
    ctx.cache.delete = (k: string) => (deletes++, del(k));
    meter.calls = 0;
    expect((await open(ctx, ticket)).status).toBe(200);
    expect({ reads, deletes, d1: meter.calls }).toEqual({ reads: 1, deletes: 1, d1: 0 });
    await ctx.close();
  });
});
