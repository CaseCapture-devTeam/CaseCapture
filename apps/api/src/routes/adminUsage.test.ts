import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { DEFAULT_HOSTING_PRICES, USAGE_FEATURES, hostingPricesSchema, usageDentistDetailSchema, usageDentistsSchema, usageSummarySchema } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';

const DAY = 86_400_000;

describe('Usage & hosting (owner console)', () => {
  let ctx: TestContext;
  let d1: D1Meter;
  let owner: TestUser;
  let dayOf: (daysAgo: number) => string;

  beforeEach(async () => {
    d1 = { calls: 0 };
    ctx = await createTestContext({ simpleCatalogue: true, d1Meter: d1 });
    owner = await makeUser(ctx, 'owner');
    dayOf = (daysAgo) => new Date(ctx.now() - daysAgo * DAY).toISOString().slice(0, 10);
  });
  afterEach(async () => {
    await ctx.close();
  });

  const usage = (userId: string, daysAgo: number, feature: string, n: Partial<Record<string, number>> = {}) =>
    ctx.db.run(
      sql`insert into usage_daily (user_id, day, feature, requests, d1_reads, d1_writes, rows_read, rows_written, kv_reads, kv_writes, kv_deletes, kv_bytes, bytes_in, bytes_out)
        values (${userId}, ${dayOf(daysAgo)}, ${feature}, ${n.requests ?? 0}, ${n.d1_reads ?? 0}, ${n.d1_writes ?? 0}, ${n.rows_read ?? 0}, ${n.rows_written ?? 0}, ${n.kv_reads ?? 0},
          ${n.kv_writes ?? 0}, ${n.kv_deletes ?? 0}, ${n.kv_bytes ?? 0}, ${n.bytes_in ?? 0}, ${n.bytes_out ?? 0})`,
    );
  const held = (userId: string, daysAgo: number, n: Partial<Record<string, number>>) =>
    ctx.db.run(
      sql`insert into usage_storage (user_id, day, team_bytes, pages_bytes, share_bytes, logo_bytes, library_bytes)
        values (${userId}, ${dayOf(daysAgo)}, ${n.team ?? 0}, ${n.pages ?? 0}, ${n.share ?? 0}, ${n.logo ?? 0}, ${n.library ?? 0})`,
    );

  describe('who may read it', () => {
    const routes = ['/v1/admin/usage/summary', '/v1/admin/usage/dentists', '/v1/admin/usage/dentist/00000000-0000-4000-8000-000000000001', '/v1/admin/usage/prices'];

    it('refuses nobody-signed-in (401), a dentist, a manager and the roles without usage.view (403); the owner, the developer and the viewer may read; only the owner changes prices', async () => {
      const dentist = await makeUser(ctx);
      const staff = await Promise.all((['manager', 'payments', 'support', 'content', 'marketing'] as const).map((role) => makeUser(ctx, role)));
      const readers = await Promise.all((['developer', 'viewer'] as const).map((role) => makeUser(ctx, role)));
      for (const path of routes) {
        expect((await api(ctx, null, path)).status).toBe(401);
        expect((await api(ctx, dentist.token, path)).status).toBe(403);
        for (const s of staff) expect((await api(ctx, s.token, path)).status, `${path} for a staff member`).toBe(403);
      }
      for (const r of readers) for (const path of routes) expect((await api(ctx, r.token, path)).status, `${path} for a reader`).not.toBe(403);
      for (const s of [...staff, ...readers]) expect((await api(ctx, s.token, '/v1/admin/usage/prices', { method: 'PUT', body: DEFAULT_HOSTING_PRICES })).status).toBe(403);
      expect((await api(ctx, owner.token, '/v1/admin/usage/summary')).status).toBe(200);
    });

    it('never lets a browser or proxy keep a copy', async () => {
      const res = await api(ctx, owner.token, '/v1/admin/usage/summary');
      expect(res.headers.get('cache-control')).toBe('no-store');
    });
  });

  describe('GET /v1/admin/usage/summary', () => {
    it('is empty and well formed before the meter has counted anything', async () => {
      const body = await json(await api(ctx, owner.token, '/v1/admin/usage/summary'));
      const parsed = usageSummarySchema.parse(body);
      expect(parsed.days).toBe(30);
      expect(parsed.totals.requests).toBe(0);
      expect(parsed.features.map((f) => f.feature)).toEqual([...USAGE_FEATURES]);
      expect(parsed.perDay).toEqual([]);
      expect(parsed.activeDentists).toBe(0);
      expect(parsed.storage).toEqual({ day: null, totals: { teamBytes: 0, pagesBytes: 0, shareBytes: 0, logoBytes: 0, libraryBytes: 0 }, dentistsHolding: 0 });
      expect(parsed.meterCost).toEqual({ flushes: 0, d1Writes: 0, rowsWritten: 0, rowsStored: 0, firstDay: null });
    });

    it('adds one line for the AI that reads payment screenshots: this month\'s reads and their estimated cost, from numbers only', async () => {
      const dentist = await makeUser(ctx);
      const monthStart = Date.UTC(new Date(ctx.now()).getUTCFullYear(), new Date(ctx.now()).getUTCMonth(), 1);
      const row = (id: string, createdAt: number, cost: number | null) =>
        ctx.db.run(sql`insert into receipt_reads (id, user_id, source, provider, ok, ms, cost_micro_usd, created_at) values (${id}, ${dentist.id}, 'submit', 'workers_ai', 1, 5000, ${cost}, ${createdAt})`);
      expect(usageSummarySchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/summary'))).aiReader).toEqual({ reads: 0, costMicroUsd: 0 });
      await row('a', monthStart + 1000, 3425);
      await row('b', monthStart + 2000, 3425);
      await row('c', monthStart + 3000, null);
      await row('old', monthStart - 1000, 9999); // last month: not counted
      const before = d1.calls;
      const body = usageSummarySchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/summary')));
      expect(body.aiReader).toEqual({ reads: 3, costMicroUsd: 6850 });
      // still ONE batch for the whole summary (the AI line is one more select inside it, not a new call)
      expect(d1.calls - before).toBe(2);
    });

    it('adds up the period and the one before it, per feature and per day, and counts active dentists', async () => {
      const a = await makeUser(ctx);
      const b = await makeUser(ctx);
      await usage(a.id, 0, 'live', { requests: 10, d1_reads: 10, rows_read: 20, bytes_out: 1000 });
      await usage(a.id, 0, 'library', { requests: 2, kv_writes: 1, kv_bytes: 500, d1_writes: 2, rows_written: 4 });
      await usage(a.id, 3, 'live', { requests: 5, bytes_out: 300 });
      await usage(b.id, 3, 'live', { requests: 7 });
      await usage('-', 3, 'public', { requests: 4 });
      // the previous period (days 30..59 ago for the default 30 days)
      await usage(a.id, 35, 'live', { requests: 6 });
      await usage(b.id, 40, 'live', { requests: 1 });
      await usage(b.id, 41, 'payments', { requests: 2 });
      // older than both: ignored
      await usage(a.id, 90, 'live', { requests: 999 });
      // the meter's own work is reported apart, never in the totals
      await usage('-', 0, 'meter', { requests: 3, d1_writes: 40, rows_written: 90 });
      await usage('-', 1, 'meter', { requests: 2, d1_writes: 10, rows_written: 15 });
      await held(a.id, 0, { team: 100, library: 5 });
      await held(b.id, 0, { pages: 50 });
      await held(a.id, 5, { team: 7 });

      const body = usageSummarySchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/summary')));
      expect(body.period).toEqual({ from: dayOf(29), to: dayOf(0) });
      expect(body.previousPeriod).toEqual({ from: dayOf(59), to: dayOf(30) });
      expect(body.totals).toMatchObject({ requests: 28, d1Reads: 10, d1Writes: 2, rowsRead: 20, rowsWritten: 4, kvWrites: 1, kvBytes: 500, bytesOut: 1300 });
      expect(body.previousTotals.requests).toBe(9);
      const byFeature = Object.fromEntries(body.features.map((f) => [f.feature, f]));
      expect(byFeature.live!.current.requests).toBe(22);
      expect(byFeature.live!.previous.requests).toBe(7);
      expect(byFeature.library!.current.kvWrites).toBe(1);
      expect(byFeature.public!.current.requests).toBe(4);
      expect(byFeature.payments!.previous.requests).toBe(2);
      expect(byFeature.support!.current.requests).toBe(0);
      expect(body.perDay).toEqual([
        { day: dayOf(3), counters: expect.objectContaining({ requests: 16, bytesOut: 300 }) },
        { day: dayOf(0), counters: expect.objectContaining({ requests: 12, bytesOut: 1000 }) },
      ]);
      // '-' is nobody; the meter's own rows are not a dentist
      expect(body.activeDentists).toBe(2);
      expect(body.previousActiveDentists).toBe(2);
      // the NEWEST snapshot only
      expect(body.storage).toEqual({ day: dayOf(0), totals: { teamBytes: 100, pagesBytes: 50, shareBytes: 0, logoBytes: 0, libraryBytes: 5 }, dentistsHolding: 2 });
      expect(body.meterCost).toEqual({ flushes: 5, d1Writes: 50, rowsWritten: 105, rowsStored: 14, firstDay: dayOf(90) });
    });

    it('takes the length of the period from ?days= and refuses nonsense', async () => {
      const a = await makeUser(ctx);
      await usage(a.id, 0, 'live', { requests: 1 });
      await usage(a.id, 5, 'live', { requests: 2 });
      await usage(a.id, 10, 'live', { requests: 4 });
      const seven = usageSummarySchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/summary?days=7')));
      expect(seven.totals.requests).toBe(3);
      expect(seven.previousTotals.requests).toBe(4);
      expect(seven.period).toEqual({ from: dayOf(6), to: dayOf(0) });
      for (const bad of ['0', '366', 'x', '-3']) expect((await api(ctx, owner.token, `/v1/admin/usage/summary?days=${bad}`)).status).toBe(422);
    });

    it('costs exactly one database call for the whole answer (plus the one login check)', async () => {
      const a = await makeUser(ctx);
      await usage(a.id, 0, 'live', { requests: 1 });
      d1.calls = 0;
      expect((await api(ctx, owner.token, '/v1/admin/usage/summary')).status).toBe(200);
      const withData = d1.calls;
      d1.calls = 0;
      expect((await api(ctx, owner.token, '/v1/admin/usage/summary?days=365')).status).toBe(200);
      expect(d1.calls).toBe(withData);
      expect(withData).toBe(2);
    });
  });

  describe('storage runway (how long the included storage lasts)', () => {
    const GB = 1_000_000_000;
    const runway = async () => usageSummarySchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/summary'))).storageRunway;

    it('says "few days" before 7 days of history exist', async () => {
      const a = await makeUser(ctx);
      expect(await runway()).toEqual({ months: null, reason: 'few_days' });
      for (let i = 0; i < 6; i++) await held(a.id, i, { team: GB + i * 1000 });
      expect(await runway()).toEqual({ months: null, reason: 'few_days' });
    });

    it('projects the total of ALL dentists day by day: 0.1 GB a day, 2 GB held, 10 GB included = about 3 months', async () => {
      const a = await makeUser(ctx);
      const b = await makeUser(ctx);
      for (let i = 0; i < 10; i++) {
        const total = 2 * GB - i * 0.1 * GB; // i days ago
        await held(a.id, i, { team: total / 2, library: 1 });
        await held(b.id, i, { pages: total / 2 - 1 });
      }
      const r = await runway();
      expect(r.months).toBe(3);
      expect(r.bytesPerDay).toBeGreaterThan(0.09 * GB);
    });

    it('says "not growing" for flat or falling files, and does not depend on ?days=', async () => {
      const a = await makeUser(ctx);
      for (let i = 0; i < 9; i++) await held(a.id, i, { team: 3 * GB + i * 1000 }); // older days hold MORE
      expect(await runway()).toEqual({ months: null, reason: 'not_growing' });
      const seven = usageSummarySchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/summary?days=7')));
      expect(seven.storageRunway).toEqual({ months: null, reason: 'not_growing' });
    });

    it('gives a very long number for slow growth and 0 when the included storage is used up', async () => {
      const a = await makeUser(ctx);
      for (let i = 0; i < 10; i++) await held(a.id, i, { team: GB - i * 100_000 });
      expect((await runway()).months).toBeGreaterThan(120);
      await ctx.db.run(sql`delete from usage_storage`);
      for (let i = 0; i < 10; i++) await held(a.id, i, { team: 11 * GB - i * 0.1 * GB });
      expect((await runway()).months).toBe(0);
    });
  });

  describe('GET /v1/admin/usage/dentists', () => {
    it('lists dentists with their sums, last day, profile and what they hold; the newest snapshot only; never "-"', async () => {
      const a = await makeUser(ctx, 'user', { name: 'Dr Ahmed', mainSpecialty: 'ortho', governorate: 'cairo' });
      const b = await makeUser(ctx, 'user', { name: 'Dr Bahaa' });
      await usage(a.id, 0, 'live', { requests: 10, bytes_out: 100 });
      await usage(a.id, 2, 'library', { requests: 5, kv_writes: 3, rows_written: 9 });
      await usage(b.id, 4, 'live', { requests: 50, bytes_out: 5 });
      await usage('-', 0, 'public', { requests: 9999 });
      await usage(a.id, 90, 'live', { requests: 1000 }); // outside the period, but it is not the last day
      await held(a.id, 0, { team: 100, library: 5 });
      await held(a.id, 6, { team: 1 });
      await held(b.id, 6, { pages: 1_000_000 }); // an old snapshot only: not "held" now

      const body = usageDentistsSchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/dentists')));
      expect(body.total).toBe(2);
      expect(body.storageDay).toBe(dayOf(0));
      expect(body.dentists.map((d) => d.id)).toEqual([b.id, a.id]);
      const first = body.dentists[1]!;
      expect(first).toMatchObject({ id: a.id, name: 'Dr Ahmed', specialty: 'ortho', governorate: 'cairo', lastDay: dayOf(0) });
      expect(first.counters).toMatchObject({ requests: 15, kvWrites: 3, rowsWritten: 9, bytesOut: 100 });
      expect(first.storage).toEqual({ teamBytes: 100, pagesBytes: 0, shareBytes: 0, logoBytes: 0, libraryBytes: 5 });
      expect(body.dentists[0]!.storage).toEqual({ teamBytes: 0, pagesBytes: 0, shareBytes: 0, logoBytes: 0, libraryBytes: 0 });
      expect(body.dentists[0]!.lastDay).toBe(dayOf(4));
    });

    it('sorts by the word asked for, cuts at the limit, and keeps a deleted dentist as a nameless row', async () => {
      const a = await makeUser(ctx);
      const b = await makeUser(ctx);
      const ghost = '00000000-0000-4000-8000-0000000000aa';
      await usage(a.id, 0, 'live', { requests: 1, rows_written: 50, kv_writes: 1, bytes_out: 10 });
      await usage(b.id, 1, 'live', { requests: 9, rows_written: 5, kv_writes: 8, bytes_in: 1000 });
      await usage(ghost, 2, 'live', { requests: 3, rows_written: 70 });
      await held(a.id, 0, { logo: 9000 });
      const ids = async (query: string) => usageDentistsSchema.parse(await json(await api(ctx, owner.token, `/v1/admin/usage/dentists?${query}`))).dentists.map((d) => d.id);
      expect(await ids('sort=requests')).toEqual([b.id, ghost, a.id]);
      expect(await ids('sort=rowsWritten')).toEqual([ghost, a.id, b.id]);
      expect(await ids('sort=kvWrites')).toEqual([b.id, a.id, ghost]);
      expect(await ids('sort=bytes')).toEqual([b.id, a.id, ghost]);
      expect((await ids('sort=storage'))[0]).toBe(a.id);
      expect((await ids('sort=lastDay'))[0]).toBe(a.id);
      expect(await ids('sort=requests&limit=2')).toEqual([b.id, ghost]);
      const all = usageDentistsSchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/dentists?limit=1')));
      expect(all.total).toBe(3);
      expect(all.dentists).toHaveLength(1);
      const row = usageDentistsSchema.parse(await json(await api(ctx, owner.token, '/v1/admin/usage/dentists'))).dentists.find((d) => d.id === ghost)!;
      expect(row.name).toBeNull();
      expect(row.specialty).toBeNull();
      for (const bad of ['sort=name', 'limit=0', 'limit=500', 'days=0']) expect((await api(ctx, owner.token, `/v1/admin/usage/dentists?${bad}`)).status, bad).toBe(422);
    });

    it('cannot be tricked into running other SQL through the sort word', async () => {
      expect((await api(ctx, owner.token, '/v1/admin/usage/dentists?sort=requests;drop table usage_daily')).status).toBe(422);
      expect((await ctx.db.all(sql`select name from sqlite_master where name = 'usage_daily'`)).length).toBe(1);
    });

    it('costs one database call, however many dentists there are', async () => {
      for (let i = 0; i < 5; i += 1) await usage((await makeUser(ctx)).id, i, 'live', { requests: i + 1 });
      d1.calls = 0;
      expect((await api(ctx, owner.token, '/v1/admin/usage/dentists')).status).toBe(200);
      expect(d1.calls).toBe(2);
    });
  });

  describe('GET /v1/admin/usage/dentist/:id', () => {
    it('gives the day-by-feature rows and the storage history of one dentist (and only theirs)', async () => {
      const a = await makeUser(ctx, 'user', { name: 'Dr Ahmed', mainSpecialty: 'perio' });
      const b = await makeUser(ctx);
      await usage(a.id, 0, 'live', { requests: 4 });
      await usage(a.id, 0, 'library', { requests: 1, kv_writes: 1 });
      await usage(a.id, 2, 'live', { requests: 3 });
      await usage(a.id, 50, 'live', { requests: 77 });
      await usage(a.id, 0, 'meter', { requests: 5 });
      await usage(b.id, 0, 'live', { requests: 100 });
      await held(a.id, 0, { team: 10 });
      await held(a.id, 3, { team: 8, pages: 2 });
      await held(b.id, 0, { team: 999 });

      const body = usageDentistDetailSchema.parse(await json(await api(ctx, owner.token, `/v1/admin/usage/dentist/${a.id}`)));
      expect(body).toMatchObject({ id: a.id, name: 'Dr Ahmed', specialty: 'perio', governorate: null, days: 30 });
      expect(body.rows.map((r) => [r.day, r.feature, r.counters.requests])).toEqual([
        [dayOf(2), 'live', 3],
        [dayOf(0), 'library', 1],
        [dayOf(0), 'live', 4],
      ]);
      expect(body.storageHistory).toEqual([
        { day: dayOf(3), storage: { teamBytes: 8, pagesBytes: 2, shareBytes: 0, logoBytes: 0, libraryBytes: 0 } },
        { day: dayOf(0), storage: { teamBytes: 10, pagesBytes: 0, shareBytes: 0, logoBytes: 0, libraryBytes: 0 } },
      ]);
      const wide = usageDentistDetailSchema.parse(await json(await api(ctx, owner.token, `/v1/admin/usage/dentist/${a.id}?days=90`)));
      expect(wide.rows).toHaveLength(4);
    });

    it('is 404 for an id that is not a UUID or has neither an account nor any usage, and works for a deleted dentist who has usage', async () => {
      expect((await api(ctx, owner.token, '/v1/admin/usage/dentist/not-a-uuid')).status).toBe(404);
      expect((await api(ctx, owner.token, '/v1/admin/usage/dentist/00000000-0000-4000-8000-000000000001')).status).toBe(404);
      const ghost = '00000000-0000-4000-8000-0000000000aa';
      await usage(ghost, 1, 'live', { requests: 3 });
      const body = usageDentistDetailSchema.parse(await json(await api(ctx, owner.token, `/v1/admin/usage/dentist/${ghost}`)));
      expect(body.name).toBeNull();
      expect(body.rows).toHaveLength(1);
      // a real account with no usage yet is fine (empty)
      const quiet = await makeUser(ctx);
      const empty = usageDentistDetailSchema.parse(await json(await api(ctx, owner.token, `/v1/admin/usage/dentist/${quiet.id}`)));
      expect(empty.rows).toEqual([]);
    });

    it('costs one database call', async () => {
      const a = await makeUser(ctx);
      await usage(a.id, 0, 'live', { requests: 1 });
      d1.calls = 0;
      expect((await api(ctx, owner.token, `/v1/admin/usage/dentist/${a.id}`)).status).toBe(200);
      expect(d1.calls).toBe(2);
    });
  });

  describe('privacy of everything these routes answer', () => {
    it('answers with numbers, days, feature words and dentist ids only: no path, no case or page id, no e-mail or phone', async () => {
      const a = await makeUser(ctx, 'user', { name: 'Dr Ahmed' });
      await usage(a.id, 0, 'shared_cases', { requests: 2 });
      await held(a.id, 0, { team: 1 });
      const texts = [
        JSON.stringify(await json(await api(ctx, owner.token, '/v1/admin/usage/summary'))),
        JSON.stringify(await json(await api(ctx, owner.token, '/v1/admin/usage/dentists'))),
        JSON.stringify(await json(await api(ctx, owner.token, `/v1/admin/usage/dentist/${a.id}`))),
      ];
      for (const text of texts) {
        expect(text).not.toContain('/v1');
        expect(text).not.toContain(a.email);
        expect(text).not.toContain(a.phone);
      }
    });
  });

  describe('the hosting price list', () => {
    it('starts as the built-in prices, marked never checked', async () => {
      const res = await api(ctx, owner.token, '/v1/admin/usage/prices');
      expect(res.status).toBe(200);
      const body = hostingPricesSchema.parse(await json(res));
      expect(body).toEqual(DEFAULT_HOSTING_PRICES);
      expect(body.checkedAt).toBeNull();
      expect(body.cloudflare.baseUsd).toBe(5);
    });

    it('saves the whole list, answers with it, remembers it, and writes the change to the audit log', async () => {
      const next = { ...DEFAULT_HOSTING_PRICES, checkedAt: dayOf(0), server: { monthlyEur: 6.5, includedTb: 20 } };
      const put = await api(ctx, owner.token, '/v1/admin/usage/prices', { method: 'PUT', body: next });
      expect(put.status).toBe(200);
      expect(await json(put)).toEqual(next);
      expect(await json(await api(ctx, owner.token, '/v1/admin/usage/prices'))).toEqual(next);
      const audit = await ctx.db.all<{ action: string; target_id: string; before: string; after: string }>(sql`select action, target_id, before, after from admin_audit_log where target_id = 'hosting_prices'`);
      expect(audit).toHaveLength(1);
      expect(audit[0]!.action).toBe('settings.update');
      expect(JSON.parse(audit[0]!.before).checkedAt).toBeNull();
      expect(JSON.parse(audit[0]!.after).server).toEqual({ monthlyEur: 6.5, includedTb: 20 });
    });

    it('refuses a negative price, an unknown key and a half list', async () => {
      const put = (body: unknown) => api(ctx, owner.token, '/v1/admin/usage/prices', { method: 'PUT', body });
      expect((await put({ ...DEFAULT_HOSTING_PRICES, managed: { monthlyUsd: -1 } })).status).toBe(422);
      expect((await put({ ...DEFAULT_HOSTING_PRICES, extra: 1 })).status).toBe(422);
      expect((await put({ checkedAt: null })).status).toBe(422);
      expect((await put({ ...DEFAULT_HOSTING_PRICES, checkedAt: 'last week' })).status).toBe(422);
      expect(await json(await api(ctx, owner.token, '/v1/admin/usage/prices'))).toEqual(DEFAULT_HOSTING_PRICES);
    });

    it('falls back to the defaults for a damaged stored value', async () => {
      await ctx.db.run(sql`insert into app_settings (key, value) values ('hosting_prices', '{"cloudflare":{"baseUsd":"lots"}}')`);
      expect(await json(await api(ctx, owner.token, '/v1/admin/usage/prices'))).toEqual(DEFAULT_HOSTING_PRICES);
    });
  });
});
