import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { driveBeatResponseSchema, pulseResponseSchema, type PulseResponse } from '@casecapture/shared';
import { userPrefs } from '../db/schema.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { fakeLine } from '../test/fakeLine.js';

/** The pulse is limited to 10 a minute: every look moves the fake clock past the window first. */
async function pulse(ctx: TestContext, u: TestUser): Promise<PulseResponse> {
  ctx.advance(61_000);
  const res = await api(ctx, u.token, '/v1/me/pulse');
  expect(res.status).toBe(200);
  const body = await json(res);
  expect(pulseResponseSchema.safeParse(body).success).toBe(true);
  return body as PulseResponse;
}

const beat = (ctx: TestContext, u: TestUser | null) => api(ctx, u?.token ?? null, '/v1/me/drive-beat', { method: 'POST' });

describe('POST /v1/me/drive-beat ("my Google Drive changed")', () => {
  it('needs a login', async () => {
    const ctx = await createTestContext();
    expect((await beat(ctx, null)).status).toBe(401);
    await ctx.close();
  });

  it('answers the server clock, never cached, and keeps a time and nothing else', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const at0 = ctx.now();
    const res = await beat(ctx, u);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(Object.keys(body)).toEqual(['at', 'prev']);
    expect(body.prev).toBe(0); // nothing was stored before
    expect(driveBeatResponseSchema.safeParse(body).success).toBe(true);
    expect(body.at).toBe(at0);

    // The stored row: a key, a placeholder value and the time. No id of a case, no count, no text.
    const rows = await ctx.db.select().from(userPrefs).where(eq(userPrefs.userId, u.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'drive_beat', value: '0' });
    expect(rows[0]!.updatedAt.getTime()).toBe(at0);
    await ctx.close();
  });

  it('never reads what is sent: a body full of patient-looking text and a query string leave the same stored row and the same answer', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const res = await ctx.app.request('/v1/me/drive-beat?case=abc123&name=Ahmed', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'abc123', patient: 'Ahmed Ali', note: 'root canal 36' }),
    });
    expect(res.status).toBe(200);
    expect(Object.keys(await json(res))).toEqual(['at', 'prev']);
    const rows = await ctx.db.select().from(userPrefs).where(eq(userPrefs.userId, u.id));
    expect(JSON.stringify(rows)).not.toMatch(/abc123|Ahmed|canal/);
    expect(rows[0]!.value).toBe('0');
    await ctx.close();
  });

  it('is limited to 30 a minute per account, and another account is not affected', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    for (let i = 0; i < 30; i++) expect((await beat(ctx, u)).status).toBe(200);
    expect((await beat(ctx, u)).status).toBe(429);
    expect((await beat(ctx, other)).status).toBe(200);
    ctx.advance(61_000);
    expect((await beat(ctx, u)).status).toBe(200);
    await ctx.close();
  });
});

describe('the Drive beat in the pulse and in the preferences', () => {
  it("the pulse says '0' before any beat, then the beat's time; and it moves again on the next beat", async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    expect((await pulse(ctx, u)).drive).toBe('0');
    const { at } = (await json(await beat(ctx, u))) as { at: number };
    expect((await pulse(ctx, u)).drive).toBe(String(at));
    const { at: later, prev } = (await json(await beat(ctx, u))) as { at: number; prev: number };
    expect(later).toBeGreaterThan(at);
    // The answer also says the time that was stored before: a sender that never saw that time knows another device sent something in between.
    expect(prev).toBe(at);
    expect((await pulse(ctx, u)).drive).toBe(String(later));
    await ctx.close();
  });

  it('a beat moves `drive` and NOTHING else: the prefs fingerprint stays the same (so no device pulls its preferences again)', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'doctor', value: 'Dr A' }] } });
    const before = await pulse(ctx, u);
    expect((await beat(ctx, u)).status).toBe(200);
    const after = await pulse(ctx, u);
    expect(after.prefs).toBe(before.prefs);
    expect(after.drive).not.toBe(before.drive);
    expect({ ...after, drive: '' }).toEqual({ ...before, drive: '' });
    await ctx.close();
  });

  it('the beat is not in the synced preferences (not as a preference, not as the logo or the library)', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'doctor', value: 'Dr A' }] } });
    expect((await beat(ctx, u)).status).toBe(200);
    const got = await json(await api(ctx, u.token, '/v1/me/prefs'));
    expect(Object.keys(got.prefs)).toEqual(['doctor']);
    expect(got.logo).toBeNull();
    expect(got.library).toBeNull();
    expect(JSON.stringify(got)).not.toContain('drive_beat');
    // The answer of a write holds only the keys it touched.
    const put = await json(await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'clinic', value: 'C' }] } }));
    expect(JSON.stringify(put)).not.toContain('drive_beat');
    await ctx.close();
  });

  it("one account's beat never shows in another account's pulse", async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    expect((await beat(ctx, a)).status).toBe(200);
    expect((await pulse(ctx, b)).drive).toBe('0');
    await ctx.close();
  });
});

/**
 * The notice may name the cases that changed (their anonymous codes and times), whether the library changed, and the sending device. The server keeps the time only; the
 * rest travels to the account's open lines and nowhere else.
 */
describe('POST /v1/me/drive-beat with a body (the notice names the cases)', () => {
  const CODE_A = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
  const CODE_B = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
  const post = (ctx: TestContext, u: TestUser, body: unknown) =>
    ctx.app.request('/v1/me/drive-beat', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  async function setup() {
    const line = fakeLine();
    const ctx = await createTestContext({ line: line.namespace, defer: line.defer });
    const u = await makeUser(ctx);
    return { ctx, line, u };
  }
  const sent = (line: ReturnType<typeof fakeLine>) => line.nudges.map((n) => JSON.parse(n.body) as Record<string, unknown>);

  it('an old app (no body at all) sends the nudge it always did: a part and a time', async () => {
    const { ctx, line, u } = await setup();
    expect((await beat(ctx, u)).status).toBe(200);
    await line.settle();
    expect(sent(line)).toEqual([{ part: 'drive', at: ctx.now() }]);
    await ctx.close();
  });

  it('a body with cases, library and from: the same answer, the same stored row, and the nudge carries exactly those three things', async () => {
    const { ctx, line, u } = await setup();
    const res = await post(ctx, u, { cases: [{ code: CODE_A, at: 1_790_000_000_000 }, { code: CODE_B, at: 1_790_000_000_500 }], library: true, from: 'abcdef123456' });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(Object.keys(body)).toEqual(['at', 'prev']);
    expect(driveBeatResponseSchema.safeParse(body).success).toBe(true);
    await line.settle();
    expect(sent(line)).toEqual([{ part: 'drive', at: ctx.now(), cases: [{ code: CODE_A, at: 1_790_000_000_000 }, { code: CODE_B, at: 1_790_000_000_500 }], library: true, from: 'abcdef123456' }]);
    // The stored row is as it always was: a key, a placeholder and the time. No code, no device id, anywhere in the database.
    const rows = await ctx.db.select().from(userPrefs).where(eq(userPrefs.userId, u.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'drive_beat', value: '0' });
    expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${CODE_A}|${CODE_B}|abcdef123456`));
    // Nor in the pulse or the preferences.
    expect(JSON.stringify(await pulse(ctx, u))).not.toMatch(new RegExp(`${CODE_A}|abcdef123456`));
    expect(JSON.stringify(await json(await api(ctx, u.token, '/v1/me/prefs')))).not.toMatch(new RegExp(`${CODE_A}|abcdef123456`));
    await ctx.close();
  });

  it('only the device id, or only the library flag, is fine too (and an empty list names nothing)', async () => {
    const { ctx, line, u } = await setup();
    expect((await post(ctx, u, { from: 'abcdef123456' })).status).toBe(200);
    expect((await post(ctx, u, { library: true })).status).toBe(200);
    expect((await post(ctx, u, { cases: [], from: 'abcdef123456' })).status).toBe(200);
    await line.settle();
    expect(sent(line)).toEqual([
      { part: 'drive', at: ctx.now(), from: 'abcdef123456' },
      { part: 'drive', at: ctx.now(), library: true },
      { part: 'drive', at: ctx.now(), from: 'abcdef123456' },
    ]);
    await ctx.close();
  });

  it('tolerant: a body that is not exactly the allowed shape is ignored (the request still succeeds as a plain beat), so nothing else can ride along', async () => {
    const { ctx, line, u } = await setup();
    const bad: unknown[] = [
      { cases: [{ code: CODE_A, at: 1 }], patient: 'Ahmed Ali' }, // an extra field
      { cases: [{ code: CODE_A, at: 1, name: 'Ahmed' }] }, // an extra field inside a case
      { cases: [{ code: 'not-a-uuid', at: 1 }] }, // not an anonymous code
      { cases: [{ code: CODE_A, at: -5 }] },
      { cases: Array.from({ length: 21 }, () => ({ code: CODE_A, at: 1 })) }, // more than 20
      { from: 'has space' },
      { library: 'yes' },
      '{not json',
      '[]',
      'null',
      JSON.stringify({ cases: [{ code: CODE_A, at: 1 }], note: 'x'.repeat(5_000) }), // far too long
    ];
    for (const body of bad) {
      ctx.advance(2_000);
      const res = await post(ctx, u, body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(200);
      expect(Object.keys(await json(res))).toEqual(['at', 'prev']);
    }
    await line.settle();
    // Every one of them was the plain nudge.
    expect(sent(line)).toHaveLength(bad.length);
    for (const n of sent(line)) expect(Object.keys(n).sort()).toEqual(['at', 'part']);
    expect(JSON.stringify(line.nudges)).not.toMatch(/Ahmed|patient|not-a-uuid|xxxx/);
    await ctx.close();
  });

  it('exactly 20 cases are fine', async () => {
    const { ctx, line, u } = await setup();
    const cases = Array.from({ length: 20 }, (_, i) => ({ code: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, at: i }));
    expect((await post(ctx, u, { cases })).status).toBe(200);
    await line.settle();
    expect((sent(line)[0]!.cases as unknown[]).length).toBe(20);
    await ctx.close();
  });

  it('the stored row and everything the server sent holds only codes, times and the device id (privacy scan)', async () => {
    const { ctx, line, u } = await setup();
    await post(ctx, u, { cases: [{ code: CODE_A, at: 5 }], library: false, from: 'abcdef123456' });
    await line.settle();
    const allowed = new Set(['part', 'at', 'cases', 'library', 'from']);
    for (const n of sent(line)) for (const k of Object.keys(n)) expect(allowed.has(k), k).toBe(true);
    const rows = await ctx.db.select().from(userPrefs).where(eq(userPrefs.userId, u.id));
    expect(Object.keys(rows[0]!).sort()).toEqual(['key', 'updatedAt', 'userId', 'value']);
    expect(rows[0]!.value).toBe('0');
    await ctx.close();
  });
});
