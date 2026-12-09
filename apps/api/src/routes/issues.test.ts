import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { ISSUE_DEVICE_DAILY_MAX, ISSUE_USER_REPORTS_PER_DAY } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { EGYPT_VODAFONE, NEW_BUILD, OLD_BUILD, body, hist, postIssues, report } from '../test/issuesHelpers.js';
import { pruneIssues } from '../services/issues.js';
import { DAILY_CRON, handleScheduled } from '../scheduled.js';

const DAY = 86_400_000;

describe('POST /v1/issues: the app reports its own troubles', () => {
  let ctx: TestContext;
  let dentist: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    dentist = await makeUser(ctx);
  });
  afterEach(() => ctx.close());

  const rows = (query: string) => ctx.db.all<Record<string, unknown>>(sql.raw(query));

  describe('who may send, and what', () => {
    it('needs a signed-in account', async () => {
      expect((await postIssues(ctx, null, body())).status).toBe(401);
      expect((await postIssues(ctx, 'garbage', body())).status).toBe(401);
    });

    it('stores a report with its device words and answers how many were kept', async () => {
      const b = body();
      const res = await postIssues(ctx, dentist.token, b);
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ accepted: 1, dropped: 0 });
      const [row] = await rows('select * from issue_reports');
      expect(row).toMatchObject({ user_id: dentist.id, device_id: b.deviceId, kind: 'sync_slow', signature: 'sync.slow.send', build: NEW_BUILD, form_factor: 'tablet', os: 'Android 12', browser: 'Chrome 141', installed: 1, net_type: '4g' });
      expect(JSON.parse(String(row!.facts_json))).toEqual({ outcome: 'ok', totalMs: 25_000 });
    });

    it('adds issue ingestion metadata to the access log', async () => {
      const lines: string[] = [];
      const orig = console.log;
      console.log = (...a: unknown[]) => void lines.push(a.join(' '));
      try {
        const b = body({ reports: [report(), report({ signature: 'sync.slow.list' })] });
        const res = await postIssues(ctx, dentist.token, b);
        expect(res.status).toBe(200);
      } finally {
        console.log = orig;
      }
      const access = lines
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .find((entry) => entry && entry.path === '/v1/issues');
      expect(access).toMatchObject({ reportsCount: 2, accepted: 2, dropped: 0, operation: 'issues' });
    });

    it('refuses an unknown field, a bad kind, a missing device and an empty send (nothing is stored)', async () => {
      for (const bad of [
        { ...body(), extra: 1 },
        body({ reports: [report({ kind: 'nonsense' as never })] }),
        { ...body(), device: undefined },
        { deviceId: body().deviceId, build: null, device: body().device },
        body({ reports: [report({ signature: 'has spaces' })] }),
      ]) {
        expect((await postIssues(ctx, dentist.token, bad)).status, JSON.stringify(bad).slice(0, 60)).toBe(422);
      }
      expect(await rows('select 1 from issue_reports')).toHaveLength(0);
    });

    it('refuses a body larger than 200 KB', async () => {
      const big = body();
      (big.reports[0]!.facts as Record<string, unknown>).pad = 'x'.repeat(210 * 1024);
      expect([413, 422]).toContain((await postIssues(ctx, dentist.token, big)).status);
    });

    it('a repeated send (a lost answer) stores the report once and counts it once', async () => {
      const b = body();
      await postIssues(ctx, dentist.token, b);
      const again = await postIssues(ctx, dentist.token, b);
      expect(await json(again)).toEqual({ accepted: 1, dropped: 0 });
      expect(await rows('select 1 from issue_reports')).toHaveLength(1);
      expect((await rows('select count_reports from issues'))[0]!.count_reports).toBe(1);
    });

    it('a report id that belongs to another account is not taken over, and is not counted as accepted', async () => {
      const other = await makeUser(ctx);
      const b = body();
      await postIssues(ctx, other.token, b);
      const mine = await postIssues(ctx, dentist.token, { ...b, deviceId: body().deviceId });
      expect(await json(mine)).toEqual({ accepted: 0, dropped: 1 });
      expect((await rows('select user_id from issue_reports'))[0]!.user_id).toBe(other.id);
    });
  });

  describe('privacy: nothing that identifies a person or a case is kept', () => {
    it('scrubs e-mails, addresses, phone numbers and 12-character ids out of every string of the facts again on the server', async () => {
      const dirty = {
        message: 'failed for dr.ali@clinic.example.com at https://www.googleapis.com/drive/v3/files/1AbCdEfGhIjKlMnO?key=abc',
        nested: { list: ['patient 01012345678', 'case a1B2c3D4e5F6'], ok: 'fine words' },
        count: 7,
      };
      await postIssues(ctx, dentist.token, body({ reports: [report({ facts: dirty })] }));
      const stored = String((await rows('select facts_json from issue_reports'))[0]!.facts_json);
      for (const bad of ['dr.ali', 'clinic.example', 'googleapis', '01012345678', 'a1B2c3D4e5F6']) expect(stored).not.toContain(bad);
      expect(JSON.parse(stored)).toMatchObject({ count: 7, nested: { ok: 'fine words' } });
    });

    it('keeps the dentist\'s own note of a user_report (and only for that kind)', async () => {
      await postIssues(ctx, dentist.token, body({ reports: [report({ kind: 'user_report', signature: 'user.report', note: 'The photo did not upload' }), report({ note: 'ignored' })] }));
      const notes = await rows("select kind, note from issue_reports order by kind");
      expect(notes).toEqual([
        { kind: 'sync_slow', note: null },
        { kind: 'user_report', note: 'The photo did not upload' },
      ]);
    });

    it('stores Cloudflare\'s request facts (country, region, provider, data center, protocol) and NO address of any kind', async () => {
      const res = await postIssues(ctx, dentist.token, body(), EGYPT_VODAFONE);
      expect(res.status).toBe(200);
      const [row] = await rows('select * from issue_reports');
      expect(row).toMatchObject({ country: 'EG', region: 'Cairo', asn: 36935, as_org: 'Vodafone Egypt', colo: 'CAI', http: 'HTTP/2' });
      expect(Object.keys(row!).filter((k) => /ip|addr/i.test(k))).toEqual([]);
      expect(JSON.stringify(row)).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    });

    it('does not take the IP header into any row (even when the request carries one)', async () => {
      const req = new Request('http://localhost/v1/issues', {
        method: 'POST',
        headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', Authorization: `Bearer ${dentist.token}`, 'cf-connecting-ip': '203.0.113.77', 'x-forwarded-for': '198.51.100.9' },
        body: JSON.stringify(body()),
      });
      await ctx.app.fetch(req);
      const everything = JSON.stringify([...(await rows('select * from issue_reports')), ...(await rows('select * from issues')), ...(await rows('select * from issue_request_stats')), ...(await rows('select data, ip from admin_audit_log'))]);
      expect(everything).not.toContain('203.0.113.77');
      expect(everything).not.toContain('198.51.100.9');
    });

    it('refuses nonsense in the Cloudflare facts (only a 2-letter country, a short data center, a real ASN are kept)', async () => {
      await postIssues(ctx, dentist.token, body(), { country: 'Egypt!', asn: -4, colo: 'x'.repeat(30), region: 'R'.repeat(200) });
      const [row] = await rows('select country, asn, colo, length(region) as rl from issue_reports');
      expect(row).toEqual({ country: null, asn: null, colo: null, rl: 80 });
    });
  });

  describe('limits', () => {
    it(`keeps at most ${ISSUE_DEVICE_DAILY_MAX} reports per device per day and says how many were dropped`, async () => {
      const deviceId = body().deviceId;
      let accepted = 0;
      for (let i = 0; i < 3; i++) {
        const res = await postIssues(ctx, dentist.token, body({ deviceId, reports: Array.from({ length: 10 }, () => report()) }));
        const answer = await json<{ accepted: number; dropped: number }>(res);
        accepted += answer.accepted;
        if (i === 2) expect(answer.accepted).toBe(0);
      }
      expect(accepted).toBe(ISSUE_DEVICE_DAILY_MAX);
      expect(await rows('select 1 from issue_reports')).toHaveLength(ISSUE_DEVICE_DAILY_MAX);
      // another device of the same account still can
      expect((await json<{ accepted: number }>(await postIssues(ctx, dentist.token, body()))).accepted).toBe(1);
    });

    it(`a dentist's own reports are counted apart and limited to ${ISSUE_USER_REPORTS_PER_DAY} a day`, async () => {
      const deviceId = body().deviceId;
      for (let i = 0; i < ISSUE_USER_REPORTS_PER_DAY + 2; i++) {
        await postIssues(ctx, dentist.token, body({ deviceId, reports: [report({ kind: 'user_report', signature: 'user.report', note: `n${i}` })] }));
      }
      expect(await rows("select 1 from issue_reports where kind = 'user_report'")).toHaveLength(ISSUE_USER_REPORTS_PER_DAY);
    });

    it('a day later the device may send again', async () => {
      const deviceId = body().deviceId;
      for (let i = 0; i < 3; i++) await postIssues(ctx, dentist.token, body({ deviceId, reports: Array.from({ length: 10 }, () => report()) }));
      ctx.advance(DAY + 1000);
      expect((await json<{ accepted: number }>(await postIssues(ctx, dentist.token, body({ deviceId })))).accepted).toBe(1);
    });

    it('answers 429 after 30 sends in an hour from one account', async () => {
      let last = 200;
      for (let i = 0; i < 31; i++) last = (await postIssues(ctx, dentist.token, body({ reports: [], tallies: [{ day: new Date(ctx.now()).toISOString().slice(0, 10), kinds: { upload: { n: 1, failed: 0, slow: 0, hist: hist([0, 1]), codes: {} } } }] }))).status;
      expect(last).toBe(429);
    });
  });

  describe('the groups', () => {
    it('one group per signature with reports, dentists and devices counted from the reports', async () => {
      const other = await makeUser(ctx);
      await postIssues(ctx, dentist.token, body());
      await postIssues(ctx, dentist.token, body());
      await postIssues(ctx, other.token, body());
      await postIssues(ctx, other.token, body({ reports: [report({ kind: 'app_error', signature: 'app.error:TypeError:abc123' })] }));
      const groups = await rows('select * from issues order by signature');
      expect(groups.map((g) => [g.signature, g.kind, g.status, g.count_reports, g.count_users, g.count_devices])).toEqual([
        ['app.error:TypeError:abc123', 'app_error', 'new', 1, 1, 1],
        ['sync.slow.send', 'sync_slow', 'new', 3, 2, 3],
      ]);
      expect(groups[1]!.last_build).toBe(NEW_BUILD);
      expect(typeof groups[1]!.sample_report_id).toBe('string');
    });

    it('a fixed group that returns on a NEWER build is opened again by itself; on the same or an older build it stays fixed', async () => {
      await postIssues(ctx, dentist.token, body({ build: OLD_BUILD }));
      await ctx.db.run(sql`update issues set status = 'fixed', fixed_build = ${OLD_BUILD}, fixed_build_at = (select build_at from issue_reports limit 1)`);
      await postIssues(ctx, dentist.token, body({ build: OLD_BUILD }));
      expect((await rows('select status from issues'))[0]!.status).toBe('fixed');
      await postIssues(ctx, dentist.token, body({ build: null }));
      expect((await rows('select status from issues'))[0]!.status).toBe('fixed');
      await postIssues(ctx, dentist.token, body({ build: NEW_BUILD }));
      const [g] = await rows('select status, reopened_at, last_build from issues');
      expect(g).toMatchObject({ status: 'new', last_build: NEW_BUILD });
      expect(g!.reopened_at).not.toBeNull();
    });

    it('a group the owner put on watching is not changed by a new report', async () => {
      await postIssues(ctx, dentist.token, body());
      await ctx.db.run(sql`update issues set status = 'watching'`);
      await postIssues(ctx, dentist.token, body());
      expect((await rows('select status from issues'))[0]!.status).toBe('watching');
    });

    it('a report that was dropped by the limit creates no group', async () => {
      const deviceId = body().deviceId;
      for (let i = 0; i < 2; i++) await postIssues(ctx, dentist.token, body({ deviceId, reports: Array.from({ length: 10 }, () => report()) }));
      await postIssues(ctx, dentist.token, body({ deviceId, reports: [report({ signature: 'late.one' })] }));
      expect(await rows("select 1 from issues where signature = 'late.one'")).toHaveLength(0);
    });
  });

  describe('the daily request tallies', () => {
    const today = () => new Date(ctx.now()).toISOString().slice(0, 10);
    const tally = (n: number, failed = 0) => ({ day: today(), kinds: { upload: { n, failed, slow: 0, hist: hist([2, n]), codes: (failed ? { '503': failed } : {}) as Record<string, number> } } });

    it('stores a day per device and kind with the network facts, and a newer send of the same day REPLACES it (never adds)', async () => {
      const deviceId = body().deviceId;
      await postIssues(ctx, dentist.token, body({ deviceId, reports: [], tallies: [tally(10, 1)] }), EGYPT_VODAFONE);
      await postIssues(ctx, dentist.token, body({ deviceId, reports: [], tallies: [tally(25, 3)] }), EGYPT_VODAFONE);
      const stats = await rows('select * from issue_request_stats');
      expect(stats).toHaveLength(1);
      expect(stats[0]).toMatchObject({ device_id: deviceId, kind: 'upload', n: 25, failed: 3, asn: 36935, colo: 'CAI', country: 'EG' });
      expect(JSON.parse(String(stats[0]!.codes))).toEqual({ '503': 3 });
    });

    it('clamps failed and slow to the count, ignores a day far from today, and cannot overwrite another account\'s row', async () => {
      const deviceId = body().deviceId;
      const wild = { day: today(), kinds: { upload: { n: 5, failed: 99, slow: 99, hist: hist(), codes: {} } } };
      const old = { day: '2020-01-01', kinds: { upload: { n: 5, failed: 0, slow: 0, hist: hist(), codes: {} } } };
      await postIssues(ctx, dentist.token, body({ deviceId, reports: [], tallies: [wild, old] }));
      expect((await rows('select n, failed, slow from issue_request_stats'))).toEqual([{ n: 5, failed: 5, slow: 5 }]);
      const other = await makeUser(ctx);
      await postIssues(ctx, other.token, body({ deviceId, reports: [], tallies: [tally(500, 0)] }));
      expect((await rows('select n, user_id from issue_request_stats'))).toEqual([{ n: 5, user_id: dentist.id }]);
    });
  });

  describe('the account and the clean-up', () => {
    it('everything of an account goes with the account', async () => {
      await postIssues(ctx, dentist.token, body({ tallies: [{ day: new Date(ctx.now()).toISOString().slice(0, 10), kinds: { list: { n: 1, failed: 0, slow: 0, hist: hist(), codes: {} } } }] }));
      expect((await rows('select 1 from issue_reports')).length + (await rows('select 1 from issue_request_stats')).length).toBe(2);
      await ctx.db.run(sql`delete from users where id = ${dentist.id}`);
      expect(await rows('select 1 from issue_reports')).toHaveLength(0);
      expect(await rows('select 1 from issue_request_stats')).toHaveLength(0);
    });

    it('the daily job removes reports after 30 days (a dentist\'s own after 90) and tallies after 30, and works the counts out again', async () => {
      const t0 = ctx.now();
      await postIssues(ctx, dentist.token, body());
      await postIssues(ctx, dentist.token, body({ reports: [report({ kind: 'user_report', signature: 'user.report', note: 'hello' })] }));
      await ctx.db.run(sql`insert into issue_request_stats (device_id, day, kind, user_id, n, failed, slow, hist, codes, updated_at) values ('d', ${new Date(t0 - 31 * DAY).toISOString().slice(0, 10)}, 'list', ${dentist.id}, 1, 0, 0, '[]', '{}', 1)`);
      await pruneIssues(ctx.db, t0 + 31 * DAY);
      expect((await rows('select kind from issue_reports')).map((r) => r.kind)).toEqual(['user_report']);
      expect(await rows('select 1 from issue_request_stats')).toHaveLength(0);
      expect((await rows("select count_reports from issues where signature = 'sync.slow.send'"))[0]!.count_reports).toBe(0);
      await pruneIssues(ctx.db, t0 + 91 * DAY);
      expect(await rows('select 1 from issue_reports')).toHaveLength(0);
      // a new group with no report left and not seen for 90 days goes; running it twice is harmless
      expect(await rows("select 1 from issues where signature = 'sync.slow.send'")).toHaveLength(0);
      await pruneIssues(ctx.db, t0 + 91 * DAY);
    });

    it('the clean-up keeps fixed groups and the owner\'s notes', async () => {
      await postIssues(ctx, dentist.token, body());
      await ctx.db.run(sql`update issues set status = 'fixed', owner_note = 'done'`);
      await pruneIssues(ctx.db, ctx.now() + 120 * DAY);
      expect((await rows('select status, owner_note from issues'))).toEqual([{ status: 'fixed', owner_note: 'done' }]);
    });
  });

  it('the daily firing runs the clean-up in its own try/catch (a failure is only logged)', async () => {
    const t0 = ctx.now();
    await postIssues(ctx, dentist.token, body());
    const waiting: Promise<unknown>[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const run = () => handleScheduled(() => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config }), { waitUntil: (p) => void waiting.push(p) }, t0 + 40 * DAY, () => 1, DAILY_CRON);
    run();
    await Promise.all(waiting);
    expect(log).toHaveBeenCalledWith('[issues] pruned d1calls=1');
    expect(await rows('select 1 from issue_reports')).toHaveLength(0);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await ctx.db.run(sql`drop table issue_request_stats`);
    waiting.length = 0;
    run();
    await expect(Promise.all(waiting)).resolves.toBeDefined();
    expect(error).toHaveBeenCalledWith('[issues] the clean-up failed:', expect.any(String));
    vi.restoreAllMocks();
  });

  it('answers with no-store and is mounted next to /v1/me (its own login check)', async () => {
    const res = await postIssues(ctx, dentist.token, body());
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await api(ctx, dentist.token, '/v1/issues', { method: 'GET' })).status).toBe(404);
  });
});
