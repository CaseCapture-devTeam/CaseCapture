import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HOSTING_PRICES,
  DAY_MS,
  type AnnouncementDto,
  type FinanceFactsResponse,
  type FinanceGoalDto,
  type FinanceProposalDto,
  type FinanceProposalsResponse,
  type FinanceScenarioDto,
  type FinanceSummaryResponse,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { NOW, seedFinanceFixture, type FinanceFixture } from '../test/financeFixture.js';
import { adminAuditLog, campaigns, financeProposals, plans } from '../db/schema.js';
import { DAILY_CRON, handleScheduled } from '../scheduled.js';
import { applyDueProposals, applyProposal } from '../services/financeProposals.js';
import { serverCostLine } from '../services/finance.js';
import { writeMeterServerCost } from '../services/meterCost.js';

const REASON = { en: 'Because the numbers say so.', ar: 'لأن الأرقام تقول ذلك.' };
const price = (after: number, extra: Record<string, unknown> = {}) => ({ kind: 'price_per_case', after: { pricePerCase: after }, reason: REASON, effect: { incomeMonthly: 72_000, profitMonthly: 69_000, note: 'same_cases' }, ...extra });
const NOTICE = { titleEn: 'The price of a case changes', titleAr: 'سعر الحالة يتغيّر', bodyEn: 'From 22 October 2026 a case costs 12 EGP instead of 10 EGP.', bodyAr: 'من ٢٢ أكتوبر ٢٠٢٦ تكلّف الحالة ١٢ جنيه بدلاً من ١٠ جنيه.' };

describe('Finance decisions: proposals, scheduling, notices, undo (owner only)', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let dentist: TestUser;
  const waiting: Promise<unknown>[] = [];

  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    owner = await makeUser(ctx, 'owner');
    dentist = await makeUser(ctx, 'user');
    ctx.setNow(NOW);
    waiting.length = 0;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
  });

  const post = (path: string, body: unknown = {}, who = owner) => api(ctx, who.token, `/v1/admin/finance${path}`, { body });
  const get = (path: string, who = owner) => api(ctx, who.token, `/v1/admin/finance${path}`);
  const create = async (body: Record<string, unknown>): Promise<FinanceProposalDto> => {
    const res = await post('/proposals', body);
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    return (await json<{ proposal: FinanceProposalDto }>(res)).proposal;
  };
  const approve = (id: string, body: Record<string, unknown> = {}) => post(`/proposals/${id}/approve`, { startsAt: null, noticeOn: false, notice: null, ...body });
  const list = async (): Promise<FinanceProposalsResponse> => json(await get('/proposals'));
  const one = async (id: string) => (await list()).proposals.find((p) => p.id === id)!;
  const savedPrice = async () => (await json(await api(ctx, owner.token, '/v1/admin/settings'))).credits.pricePerCase as number;
  const auditOf = async (action: string) => ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action));
  const announcements = async (): Promise<AnnouncementDto[]> => (await json(await api(ctx, dentist.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } }))).announcements;
  const deps = () => ({ db: ctx.db, storage: ctx.storage, cache: ctx.cache });

  describe('who may open it', () => {
    it('every new route refuses a manager, support and a dentist with 403, and a visitor with 401', async () => {
      const manager = await makeUser(ctx, 'manager');
      const support = await makeUser(ctx, 'support');
      const calls: [string, string, unknown?][] = [
        ['GET', '/facts'],
        ['GET', '/proposals'],
        ['POST', '/proposals', price(1200)],
        ['POST', '/proposals/abc/approve', { startsAt: null, noticeOn: false, notice: null }],
        ['POST', '/proposals/abc/reject'],
        ['POST', '/proposals/abc/cancel'],
        ['PUT', '/proposals/abc/notice', { noticeOn: false, notice: null }],
        ['POST', '/proposals/abc/undo'],
        ['GET', '/scenarios'],
        ['POST', '/scenarios', { name: 'x', inputs: { pricePerCase: null, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: null } }],
        ['PUT', '/scenarios/abc', { name: 'x', inputs: { pricePerCase: null, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: null } }],
        ['DELETE', '/scenarios/abc'],
        ['GET', '/goals'],
        ['PUT', '/goals/paying_dentists', { target: 10, byDate: null, currency: null }],
        ['DELETE', '/goals/paying_dentists'],
      ];
      for (const who of [manager, support, dentist]) {
        for (const [method, path, body] of calls) {
          const res = await api(ctx, who.token, `/v1/admin/finance${path}`, { method, ...(body ? { body } : {}) });
          expect(res.status, `${who.email} ${method} ${path}`).toBe(403);
        }
      }
      for (const [method, path, body] of calls) expect((await api(ctx, null, `/v1/admin/finance${path}`, { method, ...(body ? { body } : {}) })).status).toBe(401);
      expect(await ctx.db.select().from(financeProposals)).toEqual([]);
      expect(await savedPrice()).toBe(1000);
    });

    it('answers the owner, and an unknown id or goal is a 404', async () => {
      expect((await get('/facts')).status).toBe(200);
      expect((await get('/proposals')).status).toBe(200);
      expect((await post('/proposals/not-a-real-one/reject')).status).toBe(404);
      expect((await post(`/proposals/${randomUUID()}/reject`)).status).toBe(404);
      expect((await api(ctx, owner.token, '/v1/admin/finance/goals/nonsense', { method: 'PUT', body: { target: 1, byDate: null, currency: null } })).status).toBe(404);
    });
  });

  describe('a proposal changes nothing', () => {
    it('is only a record: the saved price stays, the audit has its line, a duplicate or a no-change is refused', async () => {
      const p = await create(price(1200));
      expect(p).toMatchObject({ kind: 'price_per_case', status: 'proposed', direction: 'rise', before: { pricePerCase: 1000 }, after: { pricePerCase: 1200 }, startsAt: null, noticeOn: false, noticeShowing: false });
      expect(p.proposed.by).toBe(owner.id);
      expect(p.earliestStart).toBe(new Date(NOW + 7 * DAY_MS).toISOString());
      expect(await savedPrice()).toBe(1000);
      expect((await auditOf('finance.proposal.create')).map((r) => r.targetId)).toEqual([p.id]);
      expect(await auditOf('settings.update')).toHaveLength(0);

      const same = await post('/proposals', price(1000));
      expect(same.status).toBe(422);
      expect((await json(same)).error.fields).toEqual([{ path: 'after', code: 'no_change' }]);
      const again = await post('/proposals', price(1500));
      expect(again.status).toBe(409);
      expect((await json(again)).error.code).toBe('proposal_open');
      expect(await announcements()).toEqual([]);
    });

    it('rejecting closes it for good, writes its line, and frees the target for a new one', async () => {
      const p = await create(price(1200));
      const res = await post(`/proposals/${p.id}/reject`);
      expect(res.status).toBe(200);
      const rejected = (await json<{ proposal: FinanceProposalDto }>(res)).proposal;
      expect(rejected.status).toBe('rejected');
      expect(rejected.decided?.by).toBe(owner.id);
      expect((await post(`/proposals/${p.id}/reject`)).status).toBe(409);
      expect((await approve(p.id)).status).toBe(409);
      expect(await auditOf('finance.proposal.reject')).toHaveLength(1);
      expect(await savedPrice()).toBe(1000);
      await create(price(1300));
    });
  });

  describe('the seven-day rule', () => {
    it('a rise cannot start earlier than 7 days after the approval; the earliest moment is allowed; a later day is allowed', async () => {
      const p = await create(price(1200));
      const early = await approve(p.id, { startsAt: new Date(NOW + 7 * DAY_MS - 1000).toISOString() });
      expect(early.status).toBe(422);
      expect((await json(early)).error.fields).toEqual([{ path: 'startsAt', code: 'start_too_early' }]);
      const soon = await approve(p.id, { startsAt: new Date(NOW + 2 * DAY_MS).toISOString() });
      expect(soon.status).toBe(422);
      const far = await approve(p.id, { startsAt: new Date(NOW + 200 * DAY_MS).toISOString() });
      expect((await json(far)).error.fields).toEqual([{ path: 'startsAt', code: 'start_too_late' }]);
      expect((await one(p.id)).status).toBe('proposed');

      const ok = await approve(p.id, { startsAt: new Date(NOW + 7 * DAY_MS).toISOString() });
      expect(ok.status).toBe(200);
      expect((await json<{ proposal: FinanceProposalDto }>(ok)).proposal).toMatchObject({ status: 'scheduled', startsAt: new Date(NOW + 7 * DAY_MS).toISOString() });
      expect(await savedPrice()).toBe(1000);
    });

    it('"no date" means the earliest allowed moment', async () => {
      const p = await create(price(1200));
      const res = await approve(p.id);
      expect((await json<{ proposal: FinanceProposalDto }>(res)).proposal.startsAt).toBe(new Date(NOW + 7 * DAY_MS).toISOString());
    });

    it('a cut may start now, and is made at once through the same writer (the saved price changes, both audit lines exist, nothing is announced)', async () => {
      const p = await create(price(800, { effect: null }));
      expect(p.direction).toBe('cut');
      const res = await approve(p.id, { noticeOn: true, notice: NOTICE });
      expect(res.status).toBe(200);
      const done = (await json<{ proposal: FinanceProposalDto }>(res)).proposal;
      expect(done).toMatchObject({ status: 'applied', noticeOn: false, noticeShowing: false });
      expect(done.applied).toMatchObject({ by: owner.id, via: 'console' });
      expect(await savedPrice()).toBe(800);
      expect(await auditOf('finance.proposal.approve')).toHaveLength(1);
      expect(await auditOf('finance.proposal.apply')).toHaveLength(1);
      const settingsAudit = await auditOf('settings.update');
      expect(settingsAudit).toHaveLength(1);
      expect(settingsAudit[0]!.after).toMatchObject({ pricePerCase: 800 });
      expect(await ctx.db.select().from(campaigns).where(eq(campaigns.kind, 'announcement'))).toEqual([]);
    });

    it('a cut can be scheduled for a later day, and a day in the past is refused', async () => {
      const p = await create(price(800));
      expect((await approve(p.id, { startsAt: new Date(NOW - 3 * 60_000).toISOString() })).status).toBe(422);
      const later = await approve(p.id, { startsAt: new Date(NOW + 2 * DAY_MS).toISOString() });
      expect((await json<{ proposal: FinanceProposalDto }>(later)).proposal.status).toBe('scheduled');
      expect(await savedPrice()).toBe(1000);
    });

    it('the rule follows what is true NOW: a price the owner lowered by hand in the meantime turns the proposal into a cut', async () => {
      const p = await create(price(1200));
      await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: { ...(await json(await api(ctx, owner.token, '/v1/admin/settings'))).credits, pricePerCase: 1500 } });
      const res = await approve(p.id);
      const body = (await json<{ proposal: FinanceProposalDto }>(res)).proposal;
      expect(body.direction).toBe('cut');
      expect(body.status).toBe('applied'); // a cut starts at once
      expect(await savedPrice()).toBe(1200);
    });
  });

  describe('scheduled, applied, undone', () => {
    it('starts on its day through the real settings writer; applying twice changes nothing more; undo puts the old values back as its own audited step', async () => {
      const p = await create(price(1200));
      const start = NOW + 7 * DAY_MS;
      await approve(p.id);
      expect(await savedPrice()).toBe(1000);

      // before the day: opening the list does nothing
      ctx.setNow(start - 1000);
      let l = await list();
      expect(l.appliedNow).toBe(0);
      expect(await savedPrice()).toBe(1000);

      // the day comes: opening the list starts it (the owner opening Finance)
      ctx.setNow(start + 1000);
      l = await list();
      expect(l.appliedNow).toBe(1);
      const applied = l.proposals.find((x) => x.id === p.id)!;
      expect(applied.status).toBe('applied');
      expect(applied.applied).toMatchObject({ by: owner.id, via: 'console' });
      expect(await savedPrice()).toBe(1200);
      expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).credits).toMatchObject({ pricePerCase: 1200, enabled: true, minTopup: 5_000 });

      // idempotent: a second look, the job, and a direct second apply write nothing more
      expect((await list()).appliedNow).toBe(0);
      expect(await applyDueProposals(deps(), start + 2000)).toEqual({ due: 0, applied: 0 });
      expect(await applyProposal(deps(), { actorId: null, now: start + 2000, via: 'job' }, p.id)).toBe(false);
      expect(await auditOf('settings.update')).toHaveLength(1);
      expect(await auditOf('finance.proposal.apply')).toHaveLength(1);

      // undo
      const undone = await post(`/proposals/${p.id}/undo`);
      expect(undone.status).toBe(200);
      expect((await json<{ proposal: FinanceProposalDto }>(undone)).proposal).toMatchObject({ status: 'undone', undone: { by: owner.id } });
      expect(await savedPrice()).toBe(1000);
      expect(await auditOf('settings.update')).toHaveLength(2);
      expect(await auditOf('finance.proposal.undo')).toHaveLength(1);
      expect((await post(`/proposals/${p.id}/undo`)).status).toBe(409);
    });

    it('the daily job starts it too, with no signed-in person (applied by the job), once however many times it runs', async () => {
      const p = await create(price(1200));
      await approve(p.id);
      const start = NOW + 7 * DAY_MS;
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const run = async (at: number) => {
        handleScheduled(() => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config, storage: ctx.storage }), { waitUntil: (x) => void waiting.push(x) }, at, () => 1, DAILY_CRON);
        await Promise.all(waiting.splice(0));
      };
      await run(start - DAY_MS);
      expect(await savedPrice()).toBe(1000);
      await run(start + 3 * 3_600_000);
      expect(await savedPrice()).toBe(1200);
      await run(start + DAY_MS);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('[finance] scheduled changes due=1 started=1'));
      expect(await auditOf('finance.proposal.apply')).toHaveLength(1);
      const row = (await ctx.db.select().from(financeProposals).where(eq(financeProposals.id, p.id)))[0]!;
      expect(row.status).toBe('applied');
      expect(row.appliedBy).toBeNull();
      expect(row.appliedVia).toBe('job');
      expect((await auditOf('finance.proposal.apply'))[0]!.actorId).toBeNull();
    });

    it('opening the console (GET /admin/me as the owner) starts a change whose day has come; a manager opening it does not', async () => {
      const manager = await makeUser(ctx, 'manager');
      const p = await create(price(1200));
      await approve(p.id);
      ctx.setNow(NOW + 8 * DAY_MS);
      await api(ctx, manager.token, '/v1/admin/me');
      expect(await savedPrice()).toBe(1000);
      expect((await api(ctx, owner.token, '/v1/admin/me')).status).toBe(200);
      expect(await savedPrice()).toBe(1200);
    });

    it('a plan change goes through the plan writer (plan.update audit), keeps what was not proposed, and undo restores it', async () => {
      const [plan] = await ctx.db.select().from(plans).where(eq(plans.code, 'monthly'));
      const after = { code: 'monthly', priceMonthly: 12_000, priceYearly: null, casesPerMonth: 15 };
      const p = await create({ kind: 'plan', after: { ...after, priceYearly: plan!.priceYearly > 0 ? plan!.priceYearly : null }, reason: REASON, effect: null });
      expect(p).toMatchObject({ direction: 'rise', before: { code: 'monthly', priceMonthly: 10_000, casesPerMonth: 15 } });
      await approve(p.id);
      ctx.setNow(NOW + 8 * DAY_MS);
      expect((await list()).appliedNow).toBe(1);
      const [changed] = await ctx.db.select().from(plans).where(eq(plans.code, 'monthly'));
      expect(changed!.priceMonthly).toBe(12_000);
      expect(changed!.nameEn).toBe(plan!.nameEn);
      expect(await auditOf('plan.update')).toHaveLength(1);
      await post(`/proposals/${p.id}/undo`);
      expect((await ctx.db.select().from(plans).where(eq(plans.code, 'monthly')))[0]!.priceMonthly).toBe(10_000);
      expect(await auditOf('plan.update')).toHaveLength(2);
    });

    it('a plan that no longer exists cancels the proposal instead of failing for ever', async () => {
      const p = await create({ kind: 'plan', after: { code: 'monthly', priceMonthly: 12_000, priceYearly: null, casesPerMonth: 15 }, reason: REASON, effect: null });
      await approve(p.id);
      await ctx.db.update(plans).set({ removedAt: new Date(NOW) }).where(eq(plans.code, 'monthly'));
      ctx.setNow(NOW + 8 * DAY_MS);
      expect((await list()).proposals.find((x) => x.id === p.id)!.status).toBe('cancelled');
      expect(await auditOf('finance.proposal.cancel')).toHaveLength(1);
    });

    it('the free cases of a new dentist go through the trial settings (fewer is a rise)', async () => {
      const p = await create({ kind: 'trial_cases', after: { cases: 1 }, reason: REASON, effect: null });
      expect(p).toMatchObject({ direction: 'rise', before: { cases: 2 } });
      await approve(p.id);
      ctx.setNow(NOW + 8 * DAY_MS);
      await list();
      expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).trial.cases).toBe(1);
      expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).trial.features).toMatchObject({ formats: ['pptx', 'pdf', 'html'] });
    });

    it('can be cancelled before it starts (nothing changes, the notice ends), but not after', async () => {
      const p = await create(price(1200));
      await approve(p.id, { noticeOn: true, notice: NOTICE });
      expect(await announcements()).toHaveLength(1);
      const res = await post(`/proposals/${p.id}/cancel`);
      expect((await json<{ proposal: FinanceProposalDto }>(res)).proposal).toMatchObject({ status: 'cancelled', cancelled: { by: owner.id } });
      ctx.setNow(NOW + 9 * DAY_MS);
      await list();
      expect(await savedPrice()).toBe(1000);
      expect(await announcements()).toEqual([]);
      expect((await post(`/proposals/${p.id}/cancel`)).status).toBe(409);
      expect(await auditOf('finance.proposal.cancel')).toHaveLength(1);
    });
  });

  describe('the notice dentists read', () => {
    it('shows only while the change is scheduled and the notice is on, in both languages, from the approval until the start', async () => {
      const p = await create(price(1200));
      expect(await announcements()).toEqual([]); // proposed: nothing
      const res = await approve(p.id, { noticeOn: true, notice: NOTICE });
      const scheduled = (await json<{ proposal: FinanceProposalDto }>(res)).proposal;
      expect(scheduled).toMatchObject({ noticeOn: true, noticeShowing: true, notice: NOTICE });
      const seen = await announcements();
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ display: 'banner', title: { en: NOTICE.titleEn, ar: NOTICE.titleAr }, body: { en: NOTICE.bodyEn, ar: NOTICE.bodyAr }, cta: { kind: 'recharge' } });
      // the campaign runs exactly from the approval to the start
      const [campaign] = await ctx.db.select().from(campaigns).where(eq(campaigns.kind, 'announcement'));
      expect(campaign!.startsAt.getTime()).toBe(NOW);
      expect(campaign!.endsAt!.getTime()).toBe(NOW + 7 * DAY_MS);
      expect(campaign!.segmentId).toBeNull();

      // the day before: still there; the moment it starts: gone (and the price is the new one)
      ctx.setNow(NOW + 7 * DAY_MS - 1000);
      expect(await announcements()).toHaveLength(1);
      ctx.setNow(NOW + 7 * DAY_MS + 1000);
      await list();
      expect(await savedPrice()).toBe(1200);
      expect(await announcements()).toEqual([]);
      expect((await ctx.db.select().from(campaigns).where(eq(campaigns.id, campaign!.id)))[0]!.status).toBe('ended');
    });

    it('a notice that is switched off is never shown; the owner can switch it on or off and change the words while it waits', async () => {
      const p = await create(price(1200));
      await approve(p.id, { noticeOn: false, notice: NOTICE });
      expect(await announcements()).toEqual([]);
      expect((await one(p.id))).toMatchObject({ noticeOn: false, noticeShowing: false });

      let res = await api(ctx, owner.token, `/v1/admin/finance/proposals/${p.id}/notice`, { method: 'PUT', body: { noticeOn: true, notice: NOTICE } });
      expect(res.status).toBe(200);
      expect(await announcements()).toHaveLength(1);
      const words = { ...NOTICE, bodyEn: 'Different words from 22 October 2026 for 12 EGP.' };
      res = await api(ctx, owner.token, `/v1/admin/finance/proposals/${p.id}/notice`, { method: 'PUT', body: { noticeOn: true, notice: words } });
      expect((await json<{ proposal: FinanceProposalDto }>(res)).proposal.notice).toEqual(words);
      expect((await announcements())[0]!.body.en).toBe(words.bodyEn);
      res = await api(ctx, owner.token, `/v1/admin/finance/proposals/${p.id}/notice`, { method: 'PUT', body: { noticeOn: false, notice: words } });
      expect((await json<{ proposal: FinanceProposalDto }>(res)).proposal).toMatchObject({ noticeOn: false, noticeShowing: false });
      expect(await announcements()).toEqual([]);
      expect((await auditOf('finance.proposal.notice')).length).toBe(3);

      // a notice that is on needs words, and a change that is not waiting has no notice to edit
      expect((await api(ctx, owner.token, `/v1/admin/finance/proposals/${p.id}/notice`, { method: 'PUT', body: { noticeOn: true, notice: null } })).status).toBe(422);
      await post(`/proposals/${p.id}/cancel`);
      expect((await api(ctx, owner.token, `/v1/admin/finance/proposals/${p.id}/notice`, { method: 'PUT', body: { noticeOn: false, notice: null } })).status).toBe(409);
    });

    it('refuses a notice that is switched on without words, or with words over the limits', async () => {
      const p = await create(price(1200));
      expect((await approve(p.id, { noticeOn: true, notice: null })).status).toBe(422);
      expect((await approve(p.id, { noticeOn: true, notice: { ...NOTICE, bodyEn: 'x'.repeat(241) } })).status).toBe(422);
      expect((await one(p.id)).status).toBe('proposed');
    });
  });

  describe('the facts the decisions read', () => {
    it('are counts and money only, from one place: prices as saved, plans with their dentists, payers who stayed, trial accounts who paid', async () => {
      const f: FinanceFixture = await seedFinanceFixture(ctx);
      ctx.setNow(NOW);
      const facts = await json<FinanceFactsResponse>(await api(ctx, f.owner.token, '/v1/admin/finance/facts'));
      expect(facts.prices).toEqual({ pricePerCase: 1000, trialCases: 2, walletEnabled: true });
      expect(facts.plans.map((p) => p.code)).toContain('monthly');
      expect(facts.plans.find((p) => p.code === 'monthly')).toMatchObject({ priceMonthly: 10_000, casesPerMonth: 15, subscribers: 0 });
      // d1 paid in Aug and Sep, d2 in Sep, d3 in Oct, d4 in Jul: Aug's payer (d1) paid again in Sep; neither of Sep's payers (d1, d2) paid in Oct or Nov; Jul's payer (d4) never came back
      const aug = facts.retention.find((r) => r.month === '2026-08');
      const sep = facts.retention.find((r) => r.month === '2026-09');
      const jul = facts.retention.find((r) => r.month === '2026-07');
      expect(aug).toEqual({ month: '2026-08', payers: 1, stayed: 1 });
      expect(sep).toEqual({ month: '2026-09', payers: 2, stayed: 0 });
      expect(jul).toEqual({ month: '2026-07', payers: 1, stayed: 0 });
      expect(JSON.stringify(facts)).not.toMatch(/@example\.com|owner|manager/);
      expect(facts.newAccounts30d).toBeGreaterThanOrEqual(0);
    });

    it('count what plan dentists use, what wallet dentists pay, and the free cases of old enough trial accounts', async () => {
      const f = await seedFinanceFixture(ctx);
      ctx.setNow(NOW);
      const [plan] = await ctx.db.select().from(plans).where(eq(plans.code, 'monthly'));
      // d1 has the plan in force and took 3 cases from it; d2 paid 10 EGP twice from the wallet
      await ctx.db.run(sql`insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid) values (${randomUUID()}, ${f.d1}, ${plan!.id}, 'monthly', 'active', ${NOW - 5 * DAY_MS}, ${NOW + 25 * DAY_MS}, 10000)`);
      for (let i = 0; i < 3; i += 1) {
        await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind, cycle) values (${randomUUID()}, ${f.d1}, ${'c' + i}, ${'e' + i}, 'plan', ${NOW - DAY_MS}, 'export', 1)`);
      }
      for (let i = 0; i < 2; i += 1) {
        await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind, cycle, charged) values (${randomUUID()}, ${f.d2}, ${'w' + i}, ${'we' + i}, 'wallet', ${NOW - 2 * DAY_MS}, 'export', 1, 1000)`);
      }
      // a trial account signed up 60 days ago, used 2 free cases and paid within 30 days (d3 has a payment on 1 Oct, but signed up now: use a dedicated account)
      const trialUser = await makeUser(ctx, 'user', { createdAt: new Date(NOW - 60 * DAY_MS) });
      for (let i = 0; i < 2; i += 1) {
        await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind, cycle) values (${randomUUID()}, ${trialUser.id}, ${'t' + i}, ${'te' + i}, 'trial', ${NOW - 50 * DAY_MS}, 'export', 1)`);
      }
      const facts = await json<FinanceFactsResponse>(await api(ctx, f.owner.token, '/v1/admin/finance/facts'));
      expect(facts.plans.find((p) => p.code === 'monthly')).toMatchObject({ subscribers: 1, subscribersMonthly: 1, subscribersYearly: 0, casesUsed30d: 3 });
      expect(facts.wallet).toEqual({ cases90: 2, paid90: 2000, dentists90: 1 });
      expect(facts.casesByMonth.find((m) => m.month === '2026-10')).toMatchObject({ cases: 3 + 2 });
      expect(facts.trial.find((t) => t.used === 2)).toMatchObject({ accounts: 1, paid30: 0 });
    });
  });

  describe('the usage meter fills the server cost line (fault 1)', () => {
    const seedUsage = async (): Promise<void> => {
      await ctx.db.run(sql`insert into usage_daily (user_id, day, feature, requests, rows_read, rows_written, kv_reads, kv_writes) values ('-', '2026-10-01', 'live', 500000, 20000000, 200000, 100000, 50000)`);
      await ctx.db.run(sql`insert into usage_daily (user_id, day, feature, requests, rows_read, rows_written, kv_reads, kv_writes) values ('-', '2026-10-10', 'live', 500000, 20000000, 200000, 100000, 50000)`);
      await ctx.db.run(sql`insert into usage_daily (user_id, day, feature, requests, rows_written) values ('-', '2026-10-12', 'meter', 99999999, 99999999)`);
      await ctx.db.run(sql`insert into usage_storage (user_id, day, team_bytes) values ('d1', '2026-10-14', 2000000000)`);
    };

    it('writes this month\'s estimate (base + counted work scaled to the month + files), once a day, and the meter\'s own work is not counted', async () => {
      await seedUsage();
      const r = await writeMeterServerCost(ctx.db, NOW);
      // 15 days observed of 31: work x 31/15; requests 1M x 0.3 + kv reads 0.2M x 0.5 + kv writes 0.1M x 5 + rows read 40M x 0.001 + rows written 0.4M x 1
      const work = 0.3 + 0.1 + 0.5 + 0.04 + 0.4;
      const expected = 5 + work * (31 / 15) + 2 * 0.015;
      expect(r.month).toBe('2026-10');
      expect(r.usd).toBeCloseTo(expected, 6);
      expect(r.written).toBe(true);
      const line = await serverCostLine(ctx.db, '2026-10');
      expect(line).toMatchObject({ id: 'meter-2026-10', category: 'server', source: 'meter', currency: 'USD', startsOn: '2026-10-01' });
      expect(line!.amount).toBe(Math.round(expected * 100));
      // the same day again: nothing changes
      expect((await writeMeterServerCost(ctx.db, NOW)).written).toBe(false);
      expect(await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'finance.meter.upsert'))).toHaveLength(1);
    });

    it('writes nothing when the meter counted nothing, and uses the owner\'s price list when he saved one', async () => {
      expect(await writeMeterServerCost(ctx.db, NOW)).toEqual({ month: '2026-10', usd: null, written: false });
      expect(await serverCostLine(ctx.db, '2026-10')).toBeNull();
      await seedUsage();
      await api(ctx, owner.token, '/v1/admin/usage/prices', { method: 'PUT', body: { ...DEFAULT_HOSTING_PRICES, checkedAt: '2026-10-01', cloudflare: { ...DEFAULT_HOSTING_PRICES.cloudflare, baseUsd: 25 } } });
      const r = await writeMeterServerCost(ctx.db, NOW);
      expect(r.usd).toBeCloseTo(25 + (0.3 + 0.1 + 0.5 + 0.04 + 0.4) * (31 / 15) + 0.03, 6);
    });

    it('is part of the daily job, and a real invoice the owner types for the same month wins in the summary', async () => {
      await seedUsage();
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      handleScheduled(() => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config }), { waitUntil: (x) => void waiting.push(x) }, NOW, () => 1, DAILY_CRON);
      await Promise.all(waiting.splice(0));
      const line = await serverCostLine(ctx.db, '2026-10');
      expect(line).not.toBeNull();
      const summary = async () => json<FinanceSummaryResponse>(await api(ctx, owner.token, '/v1/admin/finance/summary?months=1&currency=USD'));
      await api(ctx, owner.token, '/v1/admin/finance/rates/2026-10', { method: 'PUT', body: { egpPerUsd: 5000 } });
      expect((await summary()).months[0]!.expensesTotal).toBe(line!.amount);
      const typed = await api(ctx, owner.token, '/v1/admin/finance/expenses', { body: { title: 'Cloudflare invoice', category: 'server', kind: 'once', amount: 777, currency: 'USD', startsOn: '2026-10-03', endsOn: null, note: null } });
      expect(typed.status).toBe(201);
      expect((await summary()).months[0]!.expensesTotal).toBe(777);
      // the next day's run still writes the meter line but the typed invoice keeps winning
      await writeMeterServerCost(ctx.db, NOW + DAY_MS);
      expect((await summary()).months[0]!.expensesTotal).toBe(777);
    });
  });

  describe('scenarios and goals (per owner)', () => {
    const inputs = { pricePerCase: 1200, planPrice: null, newPayingPerMonth: 30, extraMonthlyCosts: 1_100_000 };

    it('saves, renames, lists and deletes what-ifs for the signed-in owner only; at most six; every change has its audit line', async () => {
      const second = await makeUser(ctx, 'owner');
      const res = await post('/scenarios', { name: 'Price EGP 12', inputs });
      expect(res.status).toBe(201);
      const made = (await json<{ scenario: FinanceScenarioDto }>(res)).scenario;
      expect(made).toMatchObject({ name: 'Price EGP 12', inputs });
      expect((await json<{ scenarios: FinanceScenarioDto[] }>(await get('/scenarios'))).scenarios).toHaveLength(1);
      expect((await json<{ scenarios: FinanceScenarioDto[] }>(await get('/scenarios', second))).scenarios).toEqual([]);
      expect((await api(ctx, second.token, `/v1/admin/finance/scenarios/${made.id}`, { method: 'DELETE' })).status).toBe(404);
      expect((await api(ctx, second.token, `/v1/admin/finance/scenarios/${made.id}`, { method: 'PUT', body: { name: 'x', inputs } })).status).toBe(404);
      const renamed = await api(ctx, owner.token, `/v1/admin/finance/scenarios/${made.id}`, { method: 'PUT', body: { name: 'Higher price', inputs: { ...inputs, pricePerCase: 1300 } } });
      expect((await json<{ scenario: FinanceScenarioDto }>(renamed)).scenario).toMatchObject({ name: 'Higher price', inputs: { pricePerCase: 1300 } });
      for (let i = 0; i < 5; i += 1) expect((await post('/scenarios', { name: `S${i}`, inputs })).status).toBe(201);
      const seventh = await post('/scenarios', { name: 'Seventh', inputs });
      expect(seventh.status).toBe(409);
      expect((await json(seventh)).error.code).toBe('scenario_limit');
      expect((await api(ctx, owner.token, `/v1/admin/finance/scenarios/${made.id}`, { method: 'DELETE' })).status).toBe(200);
      expect((await auditOf('finance.scenario.save')).length).toBe(7);
      expect(await auditOf('finance.scenario.delete')).toHaveLength(1);
      expect((await post('/scenarios', { name: '', inputs })).status).toBe(422);
      expect((await post('/scenarios', { name: 'x', inputs: { ...inputs, pricePerCase: 0 } })).status).toBe(422);
    });

    it('keeps one goal per kind per owner, checks them by kind, and removes them', async () => {
      const put = (kind: string, body: unknown, who = owner) => api(ctx, who.token, `/v1/admin/finance/goals/${kind}`, { method: 'PUT', body });
      expect((await put('paying_dentists', { target: 250, byDate: '2026-12-31', currency: null })).status).toBe(200);
      expect((await put('paying_dentists', { target: 300, byDate: '2027-03-31', currency: null })).status).toBe(200);
      expect((await put('keep_per_100', { target: 40, byDate: '2027-03-31', currency: null })).status).toBe(200);
      expect((await put('keep_per_100', { target: 140, byDate: null, currency: null })).status).toBe(422);
      expect((await put('profit_month', { target: 50_000_000, byDate: null, currency: null })).status).toBe(422);
      expect((await put('profit_month', { target: 50_000_000, byDate: null, currency: 'EGP' })).status).toBe(200);
      expect((await put('paying_dentists', { target: 5, byDate: '2026-02-30', currency: null })).status).toBe(422);
      const goals = (await json<{ goals: FinanceGoalDto[] }>(await get('/goals'))).goals;
      expect(goals.map((g) => [g.kind, g.target, g.byDate, g.currency])).toEqual([
        ['keep_per_100', 40, '2027-03-31', null],
        ['paying_dentists', 300, '2027-03-31', null],
        ['profit_month', 50_000_000, null, 'EGP'],
      ]);
      const other = await makeUser(ctx, 'owner');
      expect((await json<{ goals: FinanceGoalDto[] }>(await get('/goals', other))).goals).toEqual([]);
      expect((await api(ctx, other.token, '/v1/admin/finance/goals/keep_per_100', { method: 'DELETE' })).status).toBe(404);
      expect((await api(ctx, owner.token, '/v1/admin/finance/goals/keep_per_100', { method: 'DELETE' })).status).toBe(200);
      expect((await json<{ goals: FinanceGoalDto[] }>(await get('/goals'))).goals).toHaveLength(2);
      expect((await auditOf('finance.goal.set')).length).toBe(4);
      expect(await auditOf('finance.goal.delete')).toHaveLength(1);
    });
  });
});
