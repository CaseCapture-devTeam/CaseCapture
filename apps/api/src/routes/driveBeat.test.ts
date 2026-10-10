import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { driveBeatResponseSchema, pulseResponseSchema, type PulseResponse } from '@casecapture/shared';
import { userPrefs } from '../db/schema.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';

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
      headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseId: 'abc123', patient: 'Ahmed Ali', note: 'root canal 36' }),
    });
    expect(res.status).toBe(200);
    expect(Object.keys(await json(res))).toEqual(['at', 'prev']);
    const rows = await ctx.db.select().from(userPrefs).where(eq(userPrefs.userId, u.id));
    expect(JSON.stringify(rows)).not.toMatch(/abc123|Ahmed|canal/);
    expect(rows[0]!.value).toBe('0');
    await ctx.close();
  });

  it('is limited to 12 a minute per account, and another account is not affected', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    for (let i = 0; i < 12; i++) expect((await beat(ctx, u)).status).toBe(200);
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
