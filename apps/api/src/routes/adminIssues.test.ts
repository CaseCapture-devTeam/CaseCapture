import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { IssueDetailResponse, IssuesDrillResponse, IssuesListResponse, IssuesOverviewResponse } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { EGYPT_VODAFONE, NEW_BUILD, OLD_BUILD, body, hist, postIssues, report } from '../test/issuesHelpers.js';

describe('Owner Console Issues', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let manager: TestUser;
  let dentists: TestUser[];
  const today = () => new Date(ctx.now()).toISOString().slice(0, 10);

  const stat = (u: TestUser, device: string, kind: string, n: number, failed: number, slow: number, codes: Record<string, number>, h: number[], net: { asn: number | null; org: string | null; colo: string; country: string; region: string; ff?: string; build?: string }) =>
    ctx.db.run(
      sql`insert into issue_request_stats (device_id, day, kind, user_id, n, failed, slow, hist, codes, build, build_at, form_factor, os, browser, country, region, asn, as_org, colo, updated_at)
        values (${device}, ${today()}, ${kind}, ${u.id}, ${n}, ${failed}, ${slow}, ${JSON.stringify(h)}, ${JSON.stringify(codes)}, ${net.build ?? NEW_BUILD}, ${Date.UTC(2026, 9, 18)}, ${net.ff ?? 'phone'}, 'Android 12', 'Chrome 141',
          ${net.country}, ${net.region}, ${net.asn}, ${net.org}, ${net.colo}, ${ctx.now()})`,
    );

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    owner = await makeUser(ctx, 'owner');
    manager = await makeUser(ctx, 'manager');
    dentists = [];
    for (let i = 0; i < 6; i++) dentists.push(await makeUser(ctx));
    // Three dentists on Vodafone Egypt (10 of 50 uploads fail), three on another provider (1 of 100 fails).
    for (let i = 0; i < 3; i++) {
      await stat(dentists[i]!, `vf-${i}`, 'upload', 50, 10, 4, { timed_out: 6, '503': 4 }, hist([3, 20], [6, 20], [8, 10]), { asn: 36935, org: 'Vodafone Egypt', colo: 'CAI', country: 'EG', region: 'Cairo' });
      await stat(dentists[i]!, `vf-${i}`, 'list', 50, 0, 0, {}, hist([1, 50]), { asn: 36935, org: 'Vodafone Egypt', colo: 'CAI', country: 'EG', region: 'Cairo' });
    }
    for (let i = 3; i < 6; i++) {
      await stat(dentists[i]!, `ot-${i}`, 'upload', 100, 1, 0, { '503': 1 }, hist([3, 99], [4, 1]), { asn: 8452, org: 'Telecom Egypt', colo: 'ALY', country: 'EG', region: 'Alexandria', ff: 'pc' });
      await stat(dentists[i]!, `ot-${i}`, 'list', 100, 0, 0, {}, hist([1, 100]), { asn: 8452, org: 'Telecom Egypt', colo: 'ALY', country: 'EG', region: 'Alexandria', ff: 'pc' });
    }
    // Reports through the real door: a sync problem from Vodafone, an app error and a user report from others.
    await postIssues(ctx, dentists[0]!.token, body({ build: OLD_BUILD, reports: [report({ facts: { outcome: 'timeout', totalMs: 41_000 } })] }), EGYPT_VODAFONE);
    await postIssues(ctx, dentists[1]!.token, body({ reports: [report()] }), EGYPT_VODAFONE);
    await postIssues(ctx, dentists[3]!.token, body({ device: { browser: 'Safari 17', os: 'iOS 17', formFactor: 'phone', installed: false, netType: null }, reports: [report({ kind: 'app_error', signature: 'app.error:TypeError:abc123', facts: { name: 'TypeError', message: 'x is undefined' } })] }));
    await postIssues(ctx, dentists[4]!.token, body({ reports: [report({ kind: 'user_report', signature: 'user.report', note: 'Photos do not upload' })] }));
  });
  afterAll(() => ctx.close());

  describe('who may open it', () => {
    it('is for the owner, managers and developers (issues.view to read, issues.manage to change); a viewer has neither unless the owner ticks it: no token 401, a dentist and staff without them 403, on every route', async () => {
      const support = await makeUser(ctx, 'support');
      const viewer = await makeUser(ctx, 'viewer');
      const developer = await makeUser(ctx, 'developer');
      const calls: [string, string, unknown?][] = [
        ['GET', '/v1/admin/issues'],
        ['GET', '/v1/admin/issues/overview'],
        ['GET', '/v1/admin/issues/drill?dim=provider&value=36935'],
        ['GET', '/v1/admin/issues/export'],
        ['GET', '/v1/admin/issues/sync.slow.send'],
        ['PATCH', '/v1/admin/issues/sync.slow.send', { status: 'watching' }],
      ];
      for (const [method, path, b] of calls) {
        expect((await api(ctx, null, path, { method, body: b })).status, `${method} ${path} without a token`).toBe(401);
        expect((await api(ctx, dentists[0]!.token, path, { method, body: b })).status, `${method} ${path} as a dentist`).toBe(403);
        expect((await api(ctx, support.token, path, { method, body: b })).status, `${method} ${path} as support`).toBe(403);
      }
      // The viewer has neither by default; the developer has both (the change itself is tested below).
      expect((await api(ctx, viewer.token, '/v1/admin/issues')).status).toBe(403);
      expect((await api(ctx, viewer.token, '/v1/admin/issues/sync.slow.send', { method: 'PATCH', body: { status: 'watching' } })).status).toBe(403);
      expect((await api(ctx, developer.token, '/v1/admin/issues')).status).toBe(200);
      expect((await api(ctx, manager.token, '/v1/admin/issues')).status).toBe(200);
      expect((await api(ctx, owner.token, '/v1/admin/issues')).status).toBe(200);
    });
  });

  describe('the grouped list', () => {
    const list = async (query = '') => json<IssuesListResponse>(await api(ctx, owner.token, `/v1/admin/issues${query}`));

    it('lists each signature once with its counts, newest first, with the tiles', async () => {
      const r = await list();
      expect(r.groups.map((g) => g.signature).sort()).toEqual(['app.error:TypeError:abc123', 'sync.slow.send', 'user.report']);
      const sync = r.groups.find((g) => g.signature === 'sync.slow.send')!;
      expect(sync).toMatchObject({ kind: 'sync_slow', status: 'new', reports: 2, dentists: 2, devices: 2, lastBuild: NEW_BUILD, fixedBuild: null });
      expect(r.tiles).toMatchObject({ newGroups7d: 3, dentistsAffected: 4, reportsToday: 4 });
      expect(r.tiles.topFormFactor).toBe('tablet');
    });

    it('filters by kind, status, build, device type and a search; refuses a wrong value', async () => {
      expect((await list('?kind=app_error')).groups.map((g) => g.signature)).toEqual(['app.error:TypeError:abc123']);
      expect((await list('?status=fixed')).groups).toHaveLength(0);
      expect((await list(`?build=${OLD_BUILD}`)).groups.map((g) => g.signature)).toEqual(['sync.slow.send']);
      expect((await list('?formFactor=phone')).groups.map((g) => g.signature)).toEqual(['app.error:TypeError:abc123']);
      expect((await list('?q=typeerror')).groups).toHaveLength(1);
      expect((await api(ctx, owner.token, '/v1/admin/issues?kind=nope')).status).toBe(422);
      expect((await api(ctx, owner.token, '/v1/admin/issues?days=500')).status).toBe(422);
    });
  });

  describe('a group\'s drawer', () => {
    it('gives the group, an example report with its facts and device words, and the newest reports with the dentist and the network', async () => {
      const r = await json<IssueDetailResponse>(await api(ctx, owner.token, '/v1/admin/issues/sync.slow.send'));
      expect(r.group.signature).toBe('sync.slow.send');
      expect(r.sample).toMatchObject({ kind: 'sync_slow', formFactor: 'tablet', asn: 36935, asOrg: 'Vodafone Egypt', colo: 'CAI', country: 'EG' });
      expect(r.sample!.facts).toMatchObject({ outcome: expect.any(String) });
      expect(r.reports).toHaveLength(2);
      expect(r.reports[0]!.dentist).toMatchObject({ id: expect.any(String) });
    });

    it('a signature that does not exist or is not shaped like one is 404', async () => {
      expect((await api(ctx, owner.token, '/v1/admin/issues/nothing.here')).status).toBe(404);
      expect((await api(ctx, owner.token, '/v1/admin/issues/Has%20Spaces')).status).toBe(404);
    });

    it('handles a signature with a colon (app.error:TypeError:abc123)', async () => {
      const r = await json<IssueDetailResponse>(await api(ctx, owner.token, '/v1/admin/issues/app.error:TypeError:abc123'));
      expect(r.group.kind).toBe('app_error');
      expect(r.sample!.facts).toMatchObject({ name: 'TypeError' });
    });

    it('the dentist\'s own report keeps the note the dentist wrote', async () => {
      const r = await json<IssueDetailResponse>(await api(ctx, owner.token, '/v1/admin/issues/user.report'));
      expect(r.reports[0]!.note).toBe('Photos do not upload');
    });
  });

  describe('status and note', () => {
    it('marks a group fixed in a build (default: the running build), writes an audit line, and a returning report on a newer build opens it again', async () => {
      const res = await api(ctx, owner.token, '/v1/admin/issues/user.report', { method: 'PATCH', body: { status: 'fixed' } });
      expect(res.status).toBe(200);
      expect((await json<{ group: { status: string; fixedBuild: string } }>(res)).group).toMatchObject({ status: 'fixed', fixedBuild: 'test-build' });
      const audit = await ctx.db.all<Record<string, unknown>>(sql`select action, target_id from admin_audit_log where action = 'issue.update'`);
      expect(audit).toEqual([{ action: 'issue.update', target_id: 'user.report' }]);

      await api(ctx, manager.token, '/v1/admin/issues/sync.slow.send', { method: 'PATCH', body: { status: 'fixed', fixedBuild: OLD_BUILD, ownerNote: 'Staggered the first pass' } });
      await postIssues(ctx, dentists[2]!.token, body({ build: OLD_BUILD }));
      expect((await json<IssueDetailResponse>(await api(ctx, owner.token, '/v1/admin/issues/sync.slow.send'))).group.status).toBe('fixed');
      await postIssues(ctx, dentists[2]!.token, body({ build: NEW_BUILD }));
      const after = (await json<IssueDetailResponse>(await api(ctx, owner.token, '/v1/admin/issues/sync.slow.send'))).group;
      expect(after).toMatchObject({ status: 'new', ownerNote: 'Staggered the first pass' });
      expect(after.reopenedAt).not.toBeNull();
    });

    it('watching clears the fixed build; a note can be cleared; an empty change or a wrong status is 422', async () => {
      const res = await api(ctx, owner.token, '/v1/admin/issues/sync.slow.send', { method: 'PATCH', body: { status: 'watching', ownerNote: null } });
      expect((await json<{ group: { status: string; fixedBuild: string | null; ownerNote: string | null } }>(res)).group).toMatchObject({ status: 'watching', fixedBuild: null, ownerNote: null });
      expect((await api(ctx, owner.token, '/v1/admin/issues/sync.slow.send', { method: 'PATCH', body: {} })).status).toBe(422);
      expect((await api(ctx, owner.token, '/v1/admin/issues/sync.slow.send', { method: 'PATCH', body: { status: 'solved' } })).status).toBe(422);
      expect((await api(ctx, owner.token, '/v1/admin/issues/missing.group', { method: 'PATCH', body: { status: 'watching' } })).status).toBe(404);
    });
  });

  describe('the overview analysis', () => {
    const overview = async (query = '') => json<IssuesOverviewResponse>(await api(ctx, owner.token, `/v1/admin/issues/overview${query}`));

    it('counts requests, failures and slow ones, with the devices and the reports', async () => {
      const r = await overview();
      expect(r.days).toBe(7);
      expect(r.totals).toMatchObject({ requests: 900, failed: 33, slow: 12, devices: 6 });
      expect(r.totals.reports).toBeGreaterThanOrEqual(4);
      expect(r.totals.previous).toEqual({ requests: 0, failed: 0, slow: 0 });
    });

    it('gives each request kind its p50 and p95 from the histogram', async () => {
      const r = await overview();
      const upload = r.byKind.find((k) => k.kind === 'upload')!;
      expect(upload).toMatchObject({ requests: 450, failed: 33 });
      expect(upload.p50Ms).toBe(600);
      expect(upload.p95Ms).toBe(20_000);
      expect(r.byKind.find((k) => k.kind === 'list')).toMatchObject({ requests: 450, failed: 0, p50Ms: 150 });
    });

    it('breaks the numbers down by provider, region, data center, device, system, browser and status', async () => {
      const b = (await overview()).breakdowns;
      expect(b.provider[0]).toMatchObject({ value: '36935', label: 'Vodafone Egypt (AS36935)', requests: 300, failed: 30, devices: 3 });
      expect(b.provider[1]).toMatchObject({ value: '8452', requests: 600, failed: 3 });
      expect(b.region.map((c) => c.value)).toEqual(['EG|Cairo', 'EG|Alexandria']);
      expect(b.colo.map((c) => c.value)).toEqual(['CAI', 'ALY']);
      expect(b.formFactor.map((c) => c.value)).toEqual(['phone', 'pc']);
      expect(b.os[0]!.value).toBe('Android 12');
      expect(b.browser[0]!.value).toBe('Chrome 141');
      expect(b.status.map((c) => [c.value, c.failed])).toEqual([['timed_out', 18], ['503', 15]]);
    });

    it('says where it is worst: Vodafone Egypt, 20 times the rest, mostly uploads that time out', async () => {
      const w = (await overview()).worst!;
      expect(w).toMatchObject({ dim: 'provider', value: '36935', label: 'Vodafone Egypt (AS36935)', topKind: 'upload', topReason: 'timed_out', failed: 30, sinceBuild: NEW_BUILD });
      expect(w.rate).toBeCloseTo(0.1, 5);
      expect(w.elsewhereRate).toBeCloseTo(0.005, 5);
      expect(w.times).toBeCloseTo(20, 3);
    });

    it('says nothing when no place stands out or the numbers are too small', async () => {
      const calm = await createTestContext({ simpleCatalogue: true });
      const boss = await makeUser(calm, 'owner');
      const d = await makeUser(calm);
      await calm.db.run(sql`insert into issue_request_stats (device_id, day, kind, user_id, n, failed, slow, hist, codes, asn, as_org, updated_at) values ('x', ${new Date(calm.now()).toISOString().slice(0, 10)}, 'upload', ${d.id}, 8, 4, 0, '[]', '{}', 1, 'Tiny', 1)`);
      const r = await json<IssuesOverviewResponse>(await api(calm, boss.token, '/v1/admin/issues/overview'));
      expect(r.worst).toBeNull();
      expect(r.totals.requests).toBe(8);
      await calm.close();
    });

    it('compares with the period before and refuses a period that is not 7 or 30', async () => {
      const old = new Date(ctx.now() - 10 * 86_400_000).toISOString().slice(0, 10);
      await ctx.db.run(sql`insert into issue_request_stats (device_id, day, kind, user_id, n, failed, slow, hist, codes, updated_at) values ('prev', ${old}, 'list', ${dentists[0]!.id}, 40, 2, 1, '[]', '{}', 1)`);
      expect((await overview()).totals.previous).toEqual({ requests: 40, failed: 2, slow: 1 });
      expect((await overview('?days=30')).totals.requests).toBe(940);
      expect((await api(ctx, owner.token, '/v1/admin/issues/overview?days=14')).status).toBe(422);
    });
  });

  describe('opening a cell (drill-down)', () => {
    const drill = async (dim: string, value: string) => json<IssuesDrillResponse>(await api(ctx, owner.token, `/v1/admin/issues/drill?dim=${dim}&value=${encodeURIComponent(value)}`));

    it('a provider gives its reports and the dentists with their failed requests', async () => {
      const r = await drill('provider', '36935');
      expect(r.reports.length).toBeGreaterThanOrEqual(2);
      expect(r.reports.every((x) => x.asn === 36935)).toBe(true);
      expect(r.dentists.slice(0, 3).map((d) => d.failedRequests)).toEqual([10, 10, 10]);
    });

    it('a region, a data center, a request kind and a status answer too; nonsense is 422', async () => {
      expect((await drill('region', 'EG|Cairo')).dentists.length).toBeGreaterThanOrEqual(3);
      expect((await drill('colo', 'CAI')).dentists.length).toBeGreaterThanOrEqual(3);
      expect((await drill('status', 'timed_out')).dentists).toHaveLength(3);
      expect((await drill('kind', 'upload')).dentists.length).toBe(6);
      expect((await api(ctx, owner.token, '/v1/admin/issues/drill?dim=kind&value=made_up')).status).toBe(422);
      expect((await api(ctx, owner.token, '/v1/admin/issues/drill?dim=nope&value=x')).status).toBe(422);
    });
  });

  describe('the CSV', () => {
    it('lists the reports with the network and device columns, no facts and no address, and is audited', async () => {
      const res = await api(ctx, owner.token, '/v1/admin/issues/export?days=30');
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/csv');
      const text = await res.text();
      const [head, ...rows] = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim().split('\r\n');
      expect(head).toBe('id,createdAt,kind,signature,build,dentistId,dentist,formFactor,os,browser,installed,country,region,asn,provider,colo,http,netType,note');
      expect(rows.length).toBeGreaterThanOrEqual(4);
      expect(text).toContain('Vodafone Egypt');
      expect(text).not.toMatch(/totalMs|outcome/);
      const audit = await ctx.db.all<Record<string, unknown>>(sql`select action from admin_audit_log where action = 'export.issues'`);
      expect(audit).toHaveLength(1);
    });
  });
});
