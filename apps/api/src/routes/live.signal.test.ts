import { describe, expect, it } from 'vitest';
import { caseSignalResponseSchema, liveCaseSignalSchema } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { json, makeUser } from '../test/adminHelpers.js';
import { fakeLine } from '../test/fakeLine.js';

const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';

const signal = (ctx: TestContext, token: string | null, body: unknown, headers: Record<string, string> = {}) =>
  ctx.app.request('/v1/me/case-signal', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('POST /v1/me/case-signal (the removal signal)', () => {
  it('needs a login', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    expect((await signal(ctx, null, { code: CODE, action: 'trashed', at: 5 })).status).toBe(401);
    expect((await signal(ctx, 'not-a-token', { code: CODE, action: 'trashed', at: 5 })).status).toBe(401);
    expect(line.signals).toHaveLength(0);
    await ctx.close();
  });

  it('is 422 for a bad code, a bad action, a bad time, an extra field or a body that is not JSON (and tells the object nothing)', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    const u = await makeUser(ctx);
    const bad: unknown[] = [
      { code: 'case-1', action: 'trashed', at: 5 },
      { code: CODE, action: 'archived', at: 5 },
      { code: CODE, action: 'trashed', at: -1 },
      { code: CODE, action: 'trashed', at: 1.5 },
      { code: CODE, action: 'trashed' },
      { code: CODE, action: 'trashed', at: 5, patient: 'Mona Ali' },
      '{not json',
    ];
    for (const body of bad) {
      const res = await signal(ctx, u.token, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      // The answer never repeats what was sent.
      expect(JSON.stringify(await json(res))).not.toContain('Mona');
    }
    expect(line.signals).toHaveLength(0);
    await ctx.close();
  });

  it('forwards exactly { code, action, at, from } to the object of the caller, with the sender device from X-Team-Device', async () => {
    const line = fakeLine({ delivered: 2 });
    const ctx = await createTestContext({ line: line.namespace });
    const u = await makeUser(ctx);
    const res = await signal(ctx, u.token, { code: CODE, action: 'trashed', at: 1234 }, { 'X-Team-Device': 'dev1234abcd' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(caseSignalResponseSchema.parse(await json(res))).toEqual({ ok: true, delivered: 2 });
    expect(line.signals).toHaveLength(1);
    expect(line.signals[0]!.userId).toBe(u.id);
    expect(JSON.parse(line.signals[0]!.body)).toEqual({ code: CODE, action: 'trashed', at: 1234, from: 'dev1234abcd' });
    expect(liveCaseSignalSchema.safeParse(JSON.parse(line.signals[0]!.body)).success).toBe(true);
    await ctx.close();
  });

  it('passes from: null when the header is missing or is not a device id', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    const u = await makeUser(ctx);
    for (const headers of [{} as Record<string, string>, { 'X-Team-Device': 'has space' }, { 'X-Team-Device': 'x'.repeat(65) }]) {
      expect((await signal(ctx, u.token, { code: CODE, action: 'restored', at: 9 }, headers)).status).toBe(200);
    }
    expect(line.signals.map((s) => JSON.parse(s.body))).toEqual(Array(3).fill({ code: CODE, action: 'restored', at: 9, from: null }));
    await ctx.close();
  });

  it('privacy: the text that reaches the object holds only code, action, at and from', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    const u = await makeUser(ctx);
    await signal(ctx, u.token, { code: CODE, action: 'deleted', at: 77 }, { 'X-Team-Device': 'dev1234abcd', Cookie: 'secret=1', 'X-Forwarded-For': '1.2.3.4' });
    const sent = JSON.parse(line.signals[0]!.body);
    expect(Object.keys(sent).sort()).toEqual(['action', 'at', 'code', 'from']);
    expect(line.signals[0]!.body).not.toContain(u.email);
    expect(line.signals[0]!.body).not.toContain(u.id);
    expect(line.signals[0]!.body).not.toContain('secret');
    await ctx.close();
  });

  it('answers delivered 0 without a line binding, or when the object is down (the removal still travels through Drive)', async () => {
    const none = await createTestContext();
    const u1 = await makeUser(none);
    const r1 = await signal(none, u1.token, { code: CODE, action: 'trashed', at: 5 });
    expect(r1.status).toBe(200);
    expect(await json(r1)).toEqual({ ok: true, delivered: 0 });
    await none.close();

    const line = fakeLine({ failSignals: true });
    const down = await createTestContext({ line: line.namespace });
    const u2 = await makeUser(down);
    const r2 = await signal(down, u2.token, { code: CODE, action: 'trashed', at: 5 });
    expect(r2.status).toBe(200);
    expect(await json(r2)).toEqual({ ok: true, delivered: 0 });
    await down.close();
  });

  it('is limited to 60 a minute per account, and the limit is per account', async () => {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace });
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    for (let i = 0; i < 60; i++) expect((await signal(ctx, u.token, { code: CODE, action: 'trashed', at: i })).status).toBe(200);
    expect((await signal(ctx, u.token, { code: CODE, action: 'trashed', at: 61 })).status).toBe(429);
    expect((await signal(ctx, other.token, { code: CODE, action: 'trashed', at: 1 })).status).toBe(200);
    ctx.advance(61_000);
    expect((await signal(ctx, u.token, { code: CODE, action: 'trashed', at: 62 })).status).toBe(200);
    await ctx.close();
  });

  it('costs no database call at all and stores nothing in the cache', async () => {
    const meter: D1Meter = { calls: 0 };
    const line = fakeLine();
    const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter, line: line.namespace });
    const u = await makeUser(ctx);
    let puts = 0;
    const put = ctx.cache.put.bind(ctx.cache);
    ctx.cache.put = (...a: Parameters<typeof put>) => (puts++, put(...a));
    meter.calls = 0;
    expect((await signal(ctx, u.token, { code: CODE, action: 'trashed', at: 5 })).status).toBe(200);
    expect({ d1: meter.calls, puts }).toEqual({ d1: 0, puts: 0 });
    await ctx.close();
  });
});
