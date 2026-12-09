import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { pulseResponseSchema, type PulseResponse } from '@casecapture/shared';
import { caseFingerprints, supportThreads, users } from '../db/schema.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, submitPlanRequest, submitTopupRequest, type TestUser } from '../test/adminHelpers.js';
import { createNotification } from '../services/notifications.js';
import { markEmailVerified } from '../services/users.js';

/** The pulse of one dentist. The limit is 10 a minute, so every call moves the fake clock past the window first (the pulse does not depend on the time). */
async function pulse(ctx: TestContext, u: TestUser): Promise<PulseResponse> {
  ctx.advance(61_000);
  const res = await api(ctx, u.token, '/v1/me/pulse');
  expect(res.status).toBe(200);
  const body = await json(res);
  expect(pulseResponseSchema.safeParse(body).success).toBe(true);
  return body as PulseResponse;
}

type Part = 'prefs' | 'profile' | 'licence' | 'bell';
const PARTS: Part[] = ['prefs', 'profile', 'licence', 'bell'];

/** Which of the four fingerprints differ between two pulses. */
const moved = (a: PulseResponse, b: PulseResponse): Part[] => PARTS.filter((p) => a[p] !== b[p]);

const putPrefs = (ctx: TestContext, u: TestUser, changes: unknown[]) => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes } });

function png(width = 64, height = 64): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[40] = Math.floor(Math.random() * 255);
  return bytes;
}
const putLogo = (ctx: TestContext, u: TestUser) => ctx.app.request('/v1/me/logo', { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'image/png' }, body: png() as unknown as ArrayBuffer });
const deleteLogo = (ctx: TestContext, u: TestUser) => ctx.app.request('/v1/me/logo', { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } });
const emptyLibrary = { v: 1, templates: [], learned: [], pairs: [], corrections: [] };
const putLibrary = (ctx: TestContext, u: TestUser, body: unknown) => api(ctx, u.token, '/v1/me/library', { method: 'PUT', body });
const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });

describe('GET /v1/me/pulse', () => {
  it('needs a login', async () => {
    const ctx = await createTestContext();
    expect((await api(ctx, null, '/v1/me/pulse')).status).toBe(401);
    expect((await api(ctx, 'not-a-token', '/v1/me/pulse')).status).toBe(401);
    await ctx.close();
  });

  it('answers the agreed shape for a brand-new account, never cached, with the build id from the config', async () => {
    const ctx = await createTestContext({ config: { BUILD_ID: 'abc1234-lq3x9' } });
    const u = await makeUser(ctx);
    const res = await api(ctx, u.token, '/v1/me/pulse');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(Object.keys(body).sort()).toEqual(['bell', 'build', 'casesElsewhere', 'drive', 'licence', 'prefs', 'profile', 'support', 'team']);
    expect(body).toMatchObject({ build: 'abc1234-lq3x9', support: { unread: 0, enabled: true, whatsapp: null }, casesElsewhere: 0, prefs: '0:0:0', drive: '0', bell: '0:0:0', team: '0:0:0' });
    expect(pulseResponseSchema.safeParse(body).success).toBe(true);
    await ctx.close();
  });

  it('every fingerprint stays identical when nothing changed, however often it is asked, and ignores other accounts', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    await putPrefs(ctx, a, [{ key: 'doctor', value: 'Dr A' }]);
    const first = await pulse(ctx, a);
    expect(await pulse(ctx, a)).toEqual(first);
    // someone else's activity of every kind
    await putPrefs(ctx, b, [{ key: 'doctor', value: 'Dr B' }]);
    await putLogo(ctx, b);
    await putLibrary(ctx, b, emptyLibrary);
    await createNotification(ctx.db, b.id, 'payment_rejected', { x: 1 }, ctx.now());
    await ctx.db.insert(caseFingerprints).values({ userId: b.id, caseUuid: randomUUID() });
    ctx.advance(1000);
    await api(ctx, b.token, '/v1/me/profile', { method: 'PATCH', body: { city: 'Giza' } });
    expect(await pulse(ctx, a)).toEqual(first);
    await ctx.close();
  });

  describe('prefs', () => {
    it('moves on a preference write, and not on a write that lost (an older edit than the stored one)', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const p0 = await pulse(ctx, u);
      await putPrefs(ctx, u, [{ key: 'doctor', value: 'Dr Mona' }]);
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['prefs']);
      // an edit that is older than what is stored loses and changes nothing
      await putPrefs(ctx, u, [{ key: 'doctor', value: 'Older', agoMs: 20 * 60_000 }]);
      expect(await pulse(ctx, u)).toEqual(p1);
      ctx.advance(1000);
      await putPrefs(ctx, u, [{ key: 'doctor', value: 'Dr Mona 2' }]);
      expect(moved(p1, await pulse(ctx, u))).toEqual(['prefs']);
      await ctx.close();
    });

    it('moves on a BACKDATED write: a new key stamped before the newest row (count moves), and a rewrite stamped between old and newest (only the sum moves)', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      await putPrefs(ctx, u, [{ key: 'doctor', value: 'Dr A' }]);
      ctx.advance(10 * 60_000);
      await putPrefs(ctx, u, [{ key: 'clinic', value: 'Newest' }]); // newest row: the maximum
      const before = await pulse(ctx, u);
      const [count, max] = before.prefs.split(':');

      // a new key written "an hour ago": the maximum does not move, the count does
      await putPrefs(ctx, u, [{ key: 'lang', value: 'ar', agoMs: 60 * 60_000 }]);
      const withNewKey = await pulse(ctx, u);
      expect(withNewKey.prefs.split(':')[1]).toBe(max);
      expect(withNewKey.prefs.split(':')[0]).toBe(String(Number(count) + 1));
      expect(withNewKey.prefs).not.toBe(before.prefs);

      // a rewrite of 'doctor' that is newer than its old value but still older than the newest row: count and maximum are the same, the sum is not
      await putPrefs(ctx, u, [{ key: 'doctor', value: 'Dr A, edited', agoMs: 5 * 60_000 }]);
      const rewritten = await pulse(ctx, u);
      const [c2, m2] = rewritten.prefs.split(':');
      expect([c2, m2]).toEqual([withNewKey.prefs.split(':')[0], max]);
      expect(rewritten.prefs).not.toBe(withNewKey.prefs);
      expect(moved(withNewKey, rewritten)).toEqual(['prefs']);
      await ctx.close();
    });

    it('moves when the clinic logo is put and when it is deleted (the logo row is part of it)', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const p0 = await pulse(ctx, u);
      expect((await putLogo(ctx, u)).status).toBe(200);
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['prefs']);
      ctx.advance(1000);
      expect((await putLogo(ctx, u)).status).toBe(200); // a replacement
      const p2 = await pulse(ctx, u);
      expect(moved(p1, p2)).toEqual(['prefs']);
      expect((await deleteLogo(ctx, u)).status).toBe(200);
      const p3 = await pulse(ctx, u);
      expect(moved(p2, p3)).toEqual(['prefs']);
      expect(p3.prefs).toBe(p0.prefs); // back to nothing: the same fingerprint as an account that never had a logo
      await ctx.close();
    });

    it('moves when the library is put', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const p0 = await pulse(ctx, u);
      expect((await putLibrary(ctx, u, emptyLibrary)).status).toBe(200);
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['prefs']);
      ctx.advance(1000);
      expect((await putLibrary(ctx, u, { ...emptyLibrary, corrections: [{ specialty: 'ortho', features: [0.5], nameHint: '', from: 'a', to: 'b', at: 1 }] })).status).toBe(200);
      expect(moved(p1, await pulse(ctx, u))).toEqual(['prefs']);
      await ctx.close();
    });
  });

  describe('profile', () => {
    it('moves on a profile patch, a Google Drive hint (set and cleared) and e-mail verification, and nothing else moves', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx, 'user', { emailVerifiedAt: null });
      const p0 = await pulse(ctx, u);

      ctx.advance(1000);
      expect((await api(ctx, u.token, '/v1/me/profile', { method: 'PATCH', body: { city: 'Cairo' } })).status).toBe(200);
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['profile']);

      ctx.advance(1000);
      expect((await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'dr@gmail.com' } })).status).toBe(200);
      const p2 = await pulse(ctx, u);
      expect(moved(p1, p2)).toEqual(['profile']);

      ctx.advance(1000);
      expect((await api(ctx, u.token, '/v1/me/drive', { method: 'DELETE' })).status).toBe(200);
      const p3 = await pulse(ctx, u);
      expect(moved(p2, p3)).toEqual(['profile']);

      ctx.advance(1000);
      await markEmailVerified(ctx.db, u.id, new Date(ctx.now()));
      expect(moved(p3, await pulse(ctx, u))).toEqual(['profile']);
      await ctx.close();
    });

    it('moves when e-mail verification is stamped without touching updated_at', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx, 'user', { emailVerifiedAt: null });
      const p0 = await pulse(ctx, u);
      await ctx.db.update(users).set({ emailVerifiedAt: new Date(ctx.now()) }).where(eq(users.id, u.id));
      expect(moved(p0, await pulse(ctx, u))).toEqual(['profile']);
      await ctx.close();
    });
  });

  describe('licence', () => {
    it('moves on a payment that is approved (a new subscription), and the bell moves with the notice that comes with it', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const payments = await makeUser(ctx, 'payments');
      const p0 = await pulse(ctx, u);
      const request = await submitPlanRequest(ctx, u.token);
      // a pending request is not part of the licence yet
      const pending = await pulse(ctx, u);
      expect(pending.licence).toBe(p0.licence);
      ctx.advance(1000);
      expect((await approve(ctx, payments.token, request.id)).status).toBe(200);
      const p1 = await pulse(ctx, u);
      expect(p1.licence).not.toBe(p0.licence);
      expect(p1.bell).not.toBe(pending.bell);
      expect(p1.prefs).toBe(p0.prefs);
      expect(p1.profile).toBe(p0.profile);
      await ctx.close();
    });

    it('moves on a wallet top-up', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const payments = await makeUser(ctx, 'payments');
      const p0 = await pulse(ctx, u);
      const request = await submitTopupRequest(ctx, u.token, 10_000);
      ctx.advance(1000);
      expect((await approve(ctx, payments.token, request.id)).status).toBe(200);
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['licence', 'bell']);
      await ctx.close();
    });

    it('moves on a case charge (quota ledger), and a repeat of the same charge changes nothing', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const p0 = await pulse(ctx, u);
      const caseRef = randomUUID();
      const charge = () => api(ctx, u.token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });
      expect((await charge()).status).toBe(200);
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['licence']);
      expect((await charge()).status).toBe(200);
      expect(await pulse(ctx, u)).toEqual(p1);
      await ctx.close();
    });

    it('moves when the owner changes this dentist\'s free-trial limit, even though that does not touch updated_at', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const p0 = await pulse(ctx, u);
      await ctx.db.update(users).set({ trialLimitOverride: 9 }).where(eq(users.id, u.id));
      expect(moved(p0, await pulse(ctx, u))).toEqual(['licence']);
      await ctx.close();
    });

    it('does not move on a preference change', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const p0 = await pulse(ctx, u);
      await putPrefs(ctx, u, [{ key: 'lang', value: 'ar' }]);
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['prefs']);
      await ctx.close();
    });
  });

  describe('bell', () => {
    it('moves when a notification arrives and when it is read, not when a read repeats', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const p0 = await pulse(ctx, u);
      await createNotification(ctx.db, u.id, 'level_reached', { level: 'silver' }, ctx.now());
      const p1 = await pulse(ctx, u);
      expect(moved(p0, p1)).toEqual(['bell']);

      const list = await json(await api(ctx, u.token, '/v1/notifications'));
      expect(list.unreadCount).toBe(1);
      const read = await api(ctx, u.token, '/v1/notifications/read', { body: { ids: [list.notifications[0].id] } });
      expect((await json(read)).marked).toBe(1);
      const p2 = await pulse(ctx, u);
      expect(moved(p1, p2)).toEqual(['bell']);

      await api(ctx, u.token, '/v1/notifications/read', { body: { ids: [list.notifications[0].id] } });
      expect(await pulse(ctx, u)).toEqual(p2);
      await ctx.close();
    });
  });

  describe('support', () => {
    it('carries what GET /v1/support/summary says (unread, enabled, whatsapp), before and after staff reply and after the owner changes the settings', async () => {
      const ctx = await createTestContext();
      const dentist = await makeUser(ctx, 'user', { name: 'Mona Hassan' });
      const owner = await makeUser(ctx, 'owner');
      const staff = await makeUser(ctx, 'support', { name: 'Sara Support' });
      const summary = async () => json(await api(ctx, dentist.token, '/v1/support/summary'));

      expect((await pulse(ctx, dentist)).support).toEqual(await summary());
      await api(ctx, dentist.token, '/v1/support/messages', { body: { body: 'Help please', clientId: randomUUID() } });
      const [thread] = await ctx.db.select().from(supportThreads);
      for (const text of ['One', 'Two']) await api(ctx, staff.token, `/v1/admin/support/threads/${thread!.id}/messages`, { body: { body: text, clientId: randomUUID() } });
      const withUnread = await pulse(ctx, dentist);
      expect(withUnread.support.unread).toBe(2);
      expect(withUnread.support).toEqual(await summary());

      await api(ctx, dentist.token, '/v1/support?markRead=1');
      const read = await pulse(ctx, dentist);
      expect(read.support.unread).toBe(0);
      expect(read.support).toEqual(await summary());

      const settings = { whatsapp: '01099887766', email: 'help@casecapture.app', helpEn: '', helpAr: '', chat: { enabled: false, hours: { days: [0, 1], from: '10:00', to: '20:00' }, tz: 'Africa/Cairo', replyMinutes: 15 } };
      expect((await api(ctx, owner.token, '/v1/admin/settings/support', { method: 'PUT', body: settings })).status).toBe(200);
      const off = await pulse(ctx, dentist);
      expect(off.support).toEqual({ unread: 0, enabled: false, whatsapp: '+201099887766' });
      expect(off.support).toEqual(await summary());
      await ctx.close();
    });
  });

  describe('casesElsewhere', () => {
    it('counts only the live (not deleted) case fingerprints of this account', async () => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const other = await makeUser(ctx);
      const row = (userId: string, deletedAt: Date | null = null) => ctx.db.insert(caseFingerprints).values({ userId, caseUuid: randomUUID(), deletedAt });
      await row(u.id);
      await row(u.id);
      await row(u.id, new Date(ctx.now()));
      await row(other.id);
      await row(other.id);
      await row(other.id);
      expect((await pulse(ctx, u)).casesElsewhere).toBe(2);
      await row(u.id);
      expect((await pulse(ctx, u)).casesElsewhere).toBe(3);
      await ctx.db.update(caseFingerprints).set({ deletedAt: new Date(ctx.now()) }).where(eq(caseFingerprints.userId, u.id));
      expect((await pulse(ctx, u)).casesElsewhere).toBe(0);
      expect((await pulse(ctx, other)).casesElsewhere).toBe(3);
      await ctx.close();
    });
  });

  it('is limited to 10 a minute per dentist', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    for (let i = 0; i < 10; i++) expect((await api(ctx, u.token, '/v1/me/pulse')).status).toBe(200);
    const limited = await api(ctx, u.token, '/v1/me/pulse');
    expect(limited.status).toBe(429);
    expect((await json(limited)).error.code).toBe('rate_limited');
    expect((await api(ctx, other.token, '/v1/me/pulse')).status).toBe(200);
    ctx.advance(61_000);
    expect((await api(ctx, u.token, '/v1/me/pulse')).status).toBe(200);
    await ctx.close();
  });
});
