import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { wallToUtc } from '@casecapture/shared';
import { createTestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { timeZoneOf, timeZonesOf } from '../services/timeZone.js';
import { userApprovedEmail } from '../services/billingEmails.js';

/** The account remembers the dentist's time zone (a place name), so the dates the server writes are the days the phone shows. */
describe('PUT /v1/me/time-zone', () => {
  it('needs a login', async () => {
    const ctx = await createTestContext();
    expect((await api(ctx, null, '/v1/me/time-zone', { method: 'PUT', body: { timeZone: 'Asia/Riyadh' } })).status).toBe(401);
    await ctx.close();
  });

  it('remembers the zone, answers ok, and it is Africa/Cairo until it is told', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    expect(await timeZoneOf(ctx.db, u.id)).toBe('Africa/Cairo');
    const res = await api(ctx, u.token, '/v1/me/time-zone', { method: 'PUT', body: { timeZone: 'Asia/Riyadh' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ ok: true });
    expect(await timeZoneOf(ctx.db, u.id)).toBe('Asia/Riyadh');
    // the newest one wins
    await api(ctx, u.token, '/v1/me/time-zone', { method: 'PUT', body: { timeZone: 'Europe/London' } });
    expect(await timeZoneOf(ctx.db, u.id)).toBe('Europe/London');
    expect((await timeZonesOf(ctx.db, [u.id])).get(u.id)).toBe('Europe/London');
    await ctx.close();
  });

  it('refuses a zone that does not exist, a missing one, and anything else in the body', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    for (const body of [{ timeZone: 'Mars/Olympus' }, { timeZone: '' }, {}, { timeZone: 5 }, { timeZone: 'Asia/Riyadh', extra: 1 }]) {
      expect((await api(ctx, u.token, '/v1/me/time-zone', { method: 'PUT', body })).status, JSON.stringify(body)).toBe(422);
    }
    expect(await timeZoneOf(ctx.db, u.id)).toBe('Africa/Cairo');
    await ctx.close();
  });

  it('is not a synced preference: the preferences answer never shows it, and it does not move the pulse fingerprint of the preferences', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const before = await json(await api(ctx, u.token, '/v1/me/pulse'));
    await api(ctx, u.token, '/v1/me/time-zone', { method: 'PUT', body: { timeZone: 'Asia/Riyadh' } });
    ctx.advance(61_000);
    const after = await json(await api(ctx, u.token, '/v1/me/pulse'));
    expect(after.prefs).toBe(before.prefs);
    const prefs = await json(await api(ctx, u.token, '/v1/me/prefs'));
    expect(JSON.stringify(prefs)).not.toContain('Riyadh');
    expect(Object.keys(prefs.prefs)).not.toContain('time_zone');
    await ctx.close();
  });

  it('a stored value that is not a zone any more reads as Cairo, never an error', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await ctx.db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${u.id}, 'time_zone', ${'"Mars/Olympus"'}, 1)`);
    expect(await timeZoneOf(ctx.db, u.id)).toBe('Africa/Cairo');
    await ctx.close();
  });
});

describe('the dates in the e-mail are the dentist\'s days', () => {
  // A plan that ends at 22:30 UTC on 18 Nov 2026: 00:30 on 19 Nov in Cairo (UTC+2), still the 18th in New York.
  const info = { referenceCode: 'CC-1', amount: 10_000, kind: 'plan' as const, nameEn: 'Basic', nameAr: 'الأساسية', billing: 'monthly' as const, startsAt: '2026-10-19T22:30:00.000Z', endsAt: '2026-11-18T22:30:00.000Z', extraDays: 0, scheduled: false, cases: 10 };

  it('Cairo, New York, and no zone (Cairo)', () => {
    expect(userApprovedEmail({ ...info, timeZone: 'Africa/Cairo' }).text).toContain('runs until 2026-11-19');
    expect(userApprovedEmail({ ...info, timeZone: 'America/New_York' }).text).toContain('runs until 2026-11-18');
    expect(userApprovedEmail({ ...info }).text).toContain('runs until 2026-11-19');
  });
  it('a missing or broken end date prints a dash, never 1970', () => {
    for (const endsAt of [null, '1970-01-01T00:00:00.000Z', 'garbage']) {
      const text = userApprovedEmail({ ...info, endsAt }).text;
      expect(text).not.toContain('1970');
      expect(text).not.toContain('NaN');
      expect(text).toContain('runs until -');
    }
  });
  it('the day is the local one for the moment of the bug too (00:35 Cairo on 20 Oct is the 19th in UTC)', () => {
    const at = new Date(wallToUtc(2026, 10, 20, 0, 35, 0, 0, 'Africa/Cairo')).toISOString();
    expect(userApprovedEmail({ ...info, endsAt: at, timeZone: 'Africa/Cairo' }).text).toContain('runs until 2026-10-20');
    expect(at.slice(0, 10)).toBe('2026-10-19');
  });
});
