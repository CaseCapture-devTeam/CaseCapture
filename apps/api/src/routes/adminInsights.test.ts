import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminInsightsResponseSchema, FEATURES, STAFF_ROLES, type AdminInsightsResponse, type OpportunityId, type StaffRole } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { NOW, seedInsightsFixture, type FixtureIds } from '../test/insightsFixture.js';
import { users } from '../db/schema.js';
import { queryRows } from '../db/atomic.js';
import { opportunityMembersSql } from '../services/insightOpportunities.js';
import { signAccessToken } from '../lib/tokens.js';
import { INSIGHTS_CACHE_SECONDS } from './adminInsights.js';

/**
 * Every number below can be counted on paper from apps/api/src/test/insightsFixture.ts
 * (20 dentists, "now" = Friday 2 Oct 2026 12:00 UTC, Egypt on UTC+3).
 */
describe('GET /v1/admin/insights', () => {
  let ctx: TestContext;
  let ids: FixtureIds;
  const staff = {} as Record<StaffRole, string>;
  let dentistToken: string;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    // Tokens are checked against the real clock, so they are made BEFORE the fake clock jumps to the fixture's "now".
    for (const role of STAFF_ROLES) staff[role] = (await makeUser(ctx, role)).token;
    ids = await seedInsightsFixture(ctx.db);
    dentistToken = await signAccessToken(ctx.config, { sub: ids.A, role: 'user' }, ctx.now());
    ctx.setNow(NOW);
  });
  afterAll(() => ctx.close());

  const read = async (path: string) => json<AdminInsightsResponse>(await api(ctx, staff.owner, path));

  /** Always a fresh computation (`refresh=1`), so one test never sees another's cached copy. */
  const fresh = async (range = 30) => {
    const res = await api(ctx, staff.owner, `/v1/admin/insights?range=${range}&refresh=1`);
    expect(res.status).toBe(200);
    return json<AdminInsightsResponse>(res);
  };

  it('has the documented shape, the time it was computed and the number of dentists (staff are not dentists)', async () => {
    const body = await fresh();
    expect(adminInsightsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.range).toBe(30);
    expect(body.computedAt).toBe(new Date(NOW).toISOString());
    expect(body.fromCache).toBe(false);
    expect(body.totals.dentists).toBe(20);
  });

  describe('funnel', () => {
    it('range 30: 6 registered -> 3 created a case -> 2 exported -> 1 paid', async () => {
      const { funnel } = await fresh(30);
      expect(funnel.steps).toEqual([
        { id: 'registered', count: 6, prevCount: 0, ofPrevious: null, ofRegistered: 1 },
        { id: 'created_case', count: 3, prevCount: 0, ofPrevious: 0.5, ofRegistered: 0.5 },
        { id: 'exported', count: 2, prevCount: 0, ofPrevious: 0.6667, ofRegistered: 0.3333 },
        { id: 'paid', count: 1, prevCount: 0, ofPrevious: 0.5, ofRegistered: 0.1667 },
      ]);
    });

    it('range 365: everyone registered; a dentist who paid but never exported is not in the "paid" step', async () => {
      const { funnel } = await fresh(365);
      // registered 20; created (or exported) 17; exported A D F L M P Q R = 8; of those only A and P paid (G, G2 and J paid without exporting)
      expect(funnel.steps.map((s) => s.count)).toEqual([20, 17, 8, 2]);
      expect(funnel.steps.map((s) => s.ofPrevious)).toEqual([null, 0.85, 0.4706, 0.25]);
      expect(funnel.steps.map((s) => s.ofRegistered)).toEqual([1, 0.85, 0.4, 0.1]);
    });
  });

  describe('funnel of the previous period', () => {
    it('range 30 and 365: nobody registered in the period before (the oldest dentist signed up in May)', async () => {
      for (const range of [30, 365]) {
        const { funnel } = await fresh(range);
        expect(funnel.steps.map((s) => s.prevCount), String(range)).toEqual([0, 0, 0, 0]);
      }
    });

    it('range 90: the 14 dentists who registered 5 Apr - 4 Jul, as of now', async () => {
      const { funnel } = await fresh(90);
      // registered F G G2 G3 H H2 I J K L M P Q R = 14 (A..E and T are this period, staff S signed up before 5 Apr); all of them have a case
      // (L through its counted case); exported = F L M P Q R = 6; of those only P paid (G, G2 and J paid without exporting)
      expect(funnel.steps.map((s) => s.prevCount)).toEqual([14, 14, 6, 1]);
      expect(funnel.steps.map((s) => s.count)).toEqual([6, 3, 2, 1]); // the current period is unchanged
    });
  });

  describe('active dentists', () => {
    it('range 30: signed in or sent an event in the last 30 days; nobody in the 30 before', async () => {
      const { activity } = await fresh(30);
      // A B C D (the new ones, minus E and T) + H H2 J (events) + P Q R (signed in 28 Sep) = 10; F (1 Aug) and L (2 Jul) are older; staff S does not count
      expect(activity.activeDentists).toBe(10);
      expect(activity.prevActiveDentists).toBe(0); // F signed in 1 Aug, two days before the previous period starts
    });

    it('range 90: F (signed in 1 Aug) joins; L (2 Jul) and H2 (an export on 5 Jun) were active in the 90 before', async () => {
      const { activity } = await fresh(90);
      expect(activity.activeDentists).toBe(11);
      expect(activity.prevActiveDentists).toBe(2); // L by sign-in, H2 by an event only
    });

    it('range 365: L joins; F\'s events of March are in the period too; nobody in the year before', async () => {
      const { activity } = await fresh(365);
      expect(activity.activeDentists).toBe(12);
      expect(activity.prevActiveDentists).toBe(0);
    });
  });

  describe('cases exported', () => {
    it('counts export events of dentists (staff excluded) in the period and in the period before', async () => {
      // A 1 + H 11 + H2 10 + J 1 = 23 in the last 30 days; H2's 5 Jun export is the only one in the previous 90 days' window; F's March export only fits the year
      expect((await fresh(30)).exports).toEqual({ count: 23, prevCount: 0 });
      expect((await fresh(90)).exports).toEqual({ count: 23, prevCount: 1 });
      expect((await fresh(365)).exports).toEqual({ count: 25, prevCount: 0 }); // + F in March + H2 on 5 Jun
    });
  });

  describe('where new dentists came from', () => {
    it('range 30 and 90: A and C came from a shared link (C also has an inviter, but the link wins), B from a file, D from an invite, E and T on their own', async () => {
      for (const range of [30, 90]) {
        const { signupSources } = await fresh(range);
        expect(signupSources, String(range)).toMatchObject({ share: 2, file: 1, invite: 1, direct: 2 });
      }
    });

    it('range 90 looks back at the 14 who registered before: F share, G file, G2 and H invited, the other ten direct', async () => {
      expect((await fresh(90)).signupSources.prev).toEqual({ share: 1, file: 1, invite: 2, portfolio: 0, direct: 10 });
    });

    it('range 30 and 365 have nobody in the previous period', async () => {
      expect((await fresh(30)).signupSources.prev).toEqual({ share: 0, file: 0, invite: 0, portfolio: 0, direct: 0 });
      expect((await fresh(365)).signupSources.prev).toEqual({ share: 0, file: 0, invite: 0, portfolio: 0, direct: 0 });
    });

    it('range 365: all 20 dentists - share A C F, file B G, invite D G2 H, the other twelve direct (staff S is not counted)', async () => {
      const { signupSources } = await fresh(365);
      expect(signupSources).toMatchObject({ share: 3, file: 2, invite: 3, direct: 12 });
    });

    it('the four always add up to the number registered, in both periods, at every range', async () => {
      for (const range of [30, 90, 365]) {
        const { signupSources: s, funnel } = await fresh(range);
        const total = (c: { share: number; file: number; invite: number; direct: number }) => c.share + c.file + c.invite + c.direct;
        expect(total(s), `range ${range}`).toBe(funnel.steps[0]!.count);
        expect(total(s.prev), `range ${range} before`).toBe(funnel.steps[0]!.prevCount);
      }
    });
  });

  describe('weekly retention', () => {
    it('lists 12 signup weeks (Monday first, oldest first) with their size and the dentists active in each following week', async () => {
      const { retention } = await fresh();
      expect(retention.weeks).toBe(12);
      expect(retention.cohorts).toHaveLength(12);
      expect(retention.cohorts.map((c) => c.weekStart)).toEqual([
        '2026-07-13', '2026-07-20', '2026-07-27', '2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28',
      ]);
      expect(retention.cohorts.map((c) => c.size)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]);

      const row = (weekStart: string) => retention.cohorts.find((c) => c.weekStart === weekStart)!.active;
      // Week of 14 Sep: A signed up. Active in week 0 (case created), week 1 (export, sign-in) and week 2 (opened the app on 29 Sep).
      expect(row('2026-09-14')).toEqual([1, 1, 1, ...Array(9).fill(null)]);
      // Week of 21 Sep: B (a feature event on 22 Sep; an earlier "app opened" from before signup is ignored) and C (signed in 25 Sep). Nobody came back.
      expect(row('2026-09-21')).toEqual([2, 0, ...Array(10).fill(null)]);
      // Week of 28 Sep: only D signed in; E and T did nothing.
      expect(row('2026-09-28')).toEqual([1, ...Array(11).fill(null)]);
      // Empty cohorts are zeros up to this week and "not yet" after it
      expect(row('2026-07-13')).toEqual(Array(12).fill(0));
      expect(row('2026-09-07')).toEqual([0, 0, 0, 0, null, null, null, null, null, null, null, null]);
    });

    it('does not depend on the range', async () => {
      expect((await fresh(365)).retention).toEqual((await fresh(30)).retention);
    });
  });

  describe('revenue', () => {
    it('groups approved payments by UTC month and track for the last 12 months, in piasters', async () => {
      const { revenue } = await fresh();
      expect(revenue.months.map((m) => m.month)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
      const by = Object.fromEntries(revenue.months.map((m) => [m.month, m]));
      expect(by['2025-11']).toEqual({ month: '2025-11', plan: 10_000, topup: 0, pack: 0, total: 10_000 });
      expect(by['2026-09']).toEqual({ month: '2026-09', plan: 10_000, topup: 5000, pack: 3000, total: 18_000 });
      expect(by['2026-10']).toEqual({ month: '2026-10', plan: 10_000, topup: 0, pack: 0, total: 10_000 });
      expect(revenue.months.filter((m) => m.total > 0).map((m) => m.month)).toEqual(['2025-11', '2026-09', '2026-10']);
      // The October 2025 top-up is before the window and the pending request was never approved
      expect(revenue.totals).toEqual({ plan: 30_000, topup: 5000, pack: 3000, total: 38_000 });
    });
  });

  describe('specialties', () => {
    it('range 30: ranked by dentists; cases and exports are those first seen / first exported in the range (staff excluded)', async () => {
      const { specialties } = await fresh(30);
      expect(specialties.items).toEqual([
        { specialty: 'ortho', dentists: 3, cases: 2, exports: 1 },
        { specialty: 'endo', dentists: 2, cases: 0, exports: 0 },
        { specialty: 'perio', dentists: 1, cases: 0, exports: 0 },
      ]);
      expect(specialties.dentistsWithoutSpecialty).toBe(14);
    });

    it('longer ranges reach older cases', async () => {
      expect((await fresh(90)).specialties.items).toEqual([
        { specialty: 'ortho', dentists: 3, cases: 3, exports: 2 },
        { specialty: 'endo', dentists: 2, cases: 0, exports: 0 },
        { specialty: 'perio', dentists: 1, cases: 0, exports: 0 },
      ]);
      expect((await fresh(365)).specialties.items).toEqual([
        { specialty: 'ortho', dentists: 3, cases: 3, exports: 2 },
        { specialty: 'endo', dentists: 2, cases: 1, exports: 1 },
        { specialty: 'perio', dentists: 1, cases: 0, exports: 0 },
      ]);
    });
  });

  describe('formats and feature use', () => {
    it('range 30: counts every format of every export event', async () => {
      expect((await fresh(30)).formats).toEqual([
        { format: 'pptx', exports: 13 }, // A 1 + H 11 + J 1
        { format: 'pdf', exports: 11 }, // A 1 + H2 10
        { format: 'html', exports: 1 }, // J
      ]);
      expect((await fresh(365)).formats).toEqual([
        { format: 'pptx', exports: 13 },
        { format: 'pdf', exports: 13 }, // + F in March + H2 on 5 Jun
        { format: 'html', exports: 1 },
      ]);
    });

    it('range 30: feature uses and distinct dentists, most used first, every feature listed', async () => {
      const { features } = await fresh(30);
      expect(features.map((f) => f.feature).sort()).toEqual([...FEATURES].sort());
      expect(features.slice(0, 2)).toEqual([
        { feature: 'ocr', uses: 3, dentists: 2 },
        { feature: 'backup', uses: 1, dentists: 1 },
      ]);
      expect(features.slice(2).every((f) => f.uses === 0 && f.dentists === 0)).toBe(true); // the staff member's 'restore' is not counted
      expect((await fresh(365)).features[0]).toEqual({ feature: 'ocr', uses: 4, dentists: 3 });
    });
  });

  describe('busiest hours and weekdays (Africa/Cairo)', () => {
    const cell = (b: AdminInsightsResponse, weekday: number, hour: number) => b.activity.grid[weekday]![hour]!;

    it('range 30: a 7 x 24 grid on Egypt\'s summer-time clock (UTC+3)', async () => {
      const body = await fresh(30);
      expect(body.activity.timezone).toBe('Africa/Cairo');
      expect(body.activity.grid).toHaveLength(7);
      for (const row of body.activity.grid) expect(row).toHaveLength(24);
      expect(body.activity.total).toBe(24);
      expect(cell(body, 6, 13)).toBe(1); // Sunday 20 Sep 10:00 UTC -> 13:00
      expect(cell(body, 0, 13)).toBe(1); // Monday 21 Sep 10:30 UTC -> 13:30
      expect(cell(body, 5, 0)).toBe(11); // Friday 25 Sep 21:30 UTC -> Saturday 00:30 (eleven exports)
      expect(cell(body, 5, 12)).toBe(10); // Saturday 26 Sep 09:15 UTC -> 12:15 (ten exports)
      expect(cell(body, 3, 0)).toBe(1); // Wednesday 30 Sep 21:30 UTC -> Thursday 00:30
      expect(body.activity.grid.flat().filter((n) => n > 0)).toHaveLength(5);
    });

    it('range 365: March events use Egypt\'s winter clock (UTC+2), so 22:30 UTC Sunday is 00:30 Monday', async () => {
      const body = await fresh(365);
      expect(body.activity.total).toBe(27); // 26 + H2's export of Friday 5 Jun 10:00 UTC
      expect(cell(body, 4, 13)).toBe(1); // ...which is Friday 13:00 in Cairo
      expect(cell(body, 0, 0)).toBe(2);
      expect(cell(body, 6, 0)).toBe(0);
    });
  });

  describe('governorates and clinic types', () => {
    it('counts all dentists, with "did not say" kept apart', async () => {
      const { geography } = await fresh();
      expect(geography.governorates).toEqual([
        { code: 'cairo', dentists: 3 },
        { code: 'alexandria', dentists: 1 },
        { code: 'giza', dentists: 1 },
      ]);
      expect(geography.governoratesUnknown).toBe(15);
      expect(geography.clinicTypes).toEqual([
        { code: 'private', dentists: 3 },
        { code: 'center', dentists: 1 },
        { code: 'hospital', dentists: 1 },
      ]);
      expect(geography.clinicTypesUnknown).toBe(15);
    });
  });

  describe('device types', () => {
    it('range 30: distinct dentists per kind of device', async () => {
      const { devices } = await fresh(30);
      expect(devices.dentists).toBe(6);
      expect(devices.items).toEqual([
        { type: 'iphone', dentists: 2 }, // A and B
        { type: 'android_phone', dentists: 1 },
        { type: 'android_tablet', dentists: 1 },
        { type: 'windows', dentists: 1 }, // A's second device (the staff member's Windows laptop is not counted)
        { type: 'mac', dentists: 1 },
        { type: 'other', dentists: 1 }, // no browser signature
      ]);
    });

    it('range 90 also sees the older iPad', async () => {
      const { devices } = await fresh(90);
      expect(devices.dentists).toBe(7);
      expect(devices.items.find((d) => d.type === 'ipad')).toEqual({ type: 'ipad', dentists: 1 });
    });
  });

  describe('opportunities', () => {
    it('counts the six groups of active dentists, in the order of the page', async () => {
      const { opportunities } = await fresh();
      expect(opportunities).toEqual([
        { id: 'trial_used_up_unpaid', count: 2 }, // F (2 of 2 free cases) and R (1 of the 1 the owner allowed); not P (paid), Q (3 of 5), M (suspended)
        { id: 'plan_ends_7d', count: 1 }, // G; not G2 (a renewal is queued) or G3 (ends in 18 days)
        { id: 'credits_would_save_on_monthly', count: 1 }, // H: 11 cases x 10 EGP = 110 > 100; not H2 (exactly 100)
        { id: 'one_credit_left', count: 2 }, // I (1 case of credit) and K (none left); not J (2 cases) or P (5)
        { id: 'quiet_14d', count: 2 }, // F and L exported once and have been silent since the summer
        { id: 'never_created_case', count: 2 }, // C, and T who is exactly 3 days old; not E (1 day)
      ]);
    });

    it('does not depend on the range', async () => {
      expect((await fresh(365)).opportunities).toEqual((await fresh(30)).opportunities);
    });
  });

  describe('opportunity definitions can be reused as segments', () => {
    it('lists exactly the dentists behind each count', async () => {
      const settings = { now: NOW, trialCases: 2, pricePerCase: 1000 };
      const members = async (id: OpportunityId) => (await queryRows<{ id: string }>(ctx.db, opportunityMembersSql(id, settings))).map((r) => r.id).sort();
      const keys = (...who: (keyof FixtureIds)[]) => who.map((k) => ids[k]).sort();
      expect(await members('trial_used_up_unpaid')).toEqual(keys('F', 'R'));
      expect(await members('plan_ends_7d')).toEqual(keys('G'));
      expect(await members('credits_would_save_on_monthly')).toEqual(keys('H'));
      expect(await members('one_credit_left')).toEqual(keys('I', 'K'));
      expect(await members('quiet_14d')).toEqual(keys('F', 'L'));
      expect(await members('never_created_case')).toEqual(keys('C', 'T'));
    });
  });

  describe('who may open it', () => {
    const allowed: StaffRole[] = ['owner', 'manager', 'marketing', 'viewer'];
    const refused: StaffRole[] = ['payments', 'support', 'content'];

    for (const role of allowed) {
      it(`${role} can`, async () => {
        const res = await api(ctx, staff[role], '/v1/admin/insights');
        expect(res.status).toBe(200);
      });
    }
    for (const role of refused) {
      it(`${role} gets 403`, async () => {
        const res = await api(ctx, staff[role], '/v1/admin/insights');
        expect(res.status).toBe(403);
        expect((await json(res)).error.code).toBe('forbidden');
      });
    }
    it('a dentist gets 403 and a visitor 401', async () => {
      expect((await api(ctx, dentistToken, '/v1/admin/insights')).status).toBe(403);
      expect((await api(ctx, null, '/v1/admin/insights')).status).toBe(401);
    });
    it('is never stored by a browser or proxy', async () => {
      const res = await api(ctx, staff.owner, '/v1/admin/insights');
      expect(res.headers.get('cache-control')).toBe('no-store');
    });
  });

  describe('request checks', () => {
    it('refuses a range that is not 30, 90 or 365', async () => {
      for (const bad of ['7', '0', 'abc', '3650']) {
        const res = await api(ctx, staff.owner, `/v1/admin/insights?range=${bad}`);
        expect(res.status, bad).toBe(422);
      }
    });
    it('defaults to 30 days', async () => {
      const res = await api(ctx, staff.owner, '/v1/admin/insights?refresh=1');
      expect((await json<AdminInsightsResponse>(res)).range).toBe(30);
    });
  });

  describe('cache', () => {
    it('serves the same answer for 10 minutes, then computes again; ranges are cached separately', async () => {
      await ctx.cache.delete('insights:v3:30');
      await ctx.cache.delete('insights:v3:90');
      const first = await read('/v1/admin/insights?range=30');
      expect(first.fromCache).toBe(false);

      ctx.advance((INSIGHTS_CACHE_SECONDS - 1) * 1000);
      const second = await read('/v1/admin/insights?range=30');
      expect(second.fromCache).toBe(true);
      expect(second.computedAt).toBe(first.computedAt);
      expect({ ...second, fromCache: false }).toEqual(first);

      const other = await read('/v1/admin/insights?range=90');
      expect(other.fromCache).toBe(false);
      expect(other.range).toBe(90);

      ctx.advance(2000); // now 10 minutes + 1 second after the first answer
      const third = await read('/v1/admin/insights?range=30');
      expect(third.fromCache).toBe(false);
      expect(third.computedAt).not.toBe(first.computedAt);
      ctx.setNow(NOW);
    });

    it('?refresh=1 skips the cache and replaces what is stored', async () => {
      ctx.setNow(NOW);
      await ctx.cache.delete('insights:v3:30');
      const before = await read('/v1/admin/insights?range=30');
      expect(before.totals.dentists).toBe(20);

      // A new dentist signs up: the cached answer does not know yet
      await ctx.db.insert(users).values({ name: 'New', email: 'new-one@example.com', phone: '+201099999999', passwordHash: 'x', role: 'user' });
      const cached = await read('/v1/admin/insights?range=30');
      expect(cached.fromCache).toBe(true);
      expect(cached.totals.dentists).toBe(20);

      const refreshed = await read('/v1/admin/insights?range=30&refresh=1');
      expect(refreshed.fromCache).toBe(false);
      expect(refreshed.totals.dentists).toBe(21);

      const after = await read('/v1/admin/insights?range=30');
      expect(after.fromCache).toBe(true);
      expect(after.totals.dentists).toBe(21);
    });

    it('a damaged cached copy is simply recomputed', async () => {
      await ctx.cache.put('insights:v3:30', '{not json', 600);
      const res = await read('/v1/admin/insights?range=30');
      expect(res.fromCache).toBe(false);
      await ctx.cache.put('insights:v3:30', JSON.stringify({ range: 30 }), 600);
      expect((await read('/v1/admin/insights?range=30')).fromCache).toBe(false);
    });
  });
});
