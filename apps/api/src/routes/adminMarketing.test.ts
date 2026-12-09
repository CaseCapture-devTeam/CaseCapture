import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { MARKETING_CHANNELS, MARKETING_PLAN, type AdminMarketingResponse, type MarketingChannel } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { NOW, seedMarketingFixture, type MarketingFixture } from '../test/marketingFixture.js';

/** Every number below can be counted on paper from apps/api/src/test/marketingFixture.ts. */
describe('Owner Console Marketing', () => {
  let ctx: TestContext;
  let f: MarketingFixture;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    f = await seedMarketingFixture(ctx);
    ctx.setNow(NOW);
  });
  afterAll(() => ctx.close());

  const read = async (query = '') => {
    const res = await api(ctx, f.owner.token, `/v1/admin/marketing${query}`);
    expect(res.status).toBe(200);
    return json<AdminMarketingResponse>(res);
  };
  const channel = (body: AdminMarketingResponse, c: MarketingChannel) => body.channels.find((x) => x.channel === c)!;

  describe('who may open it', () => {
    it('is for the owner only: no token 401, a manager and a dentist 403, on every route', async () => {
      const calls: [string, string, unknown?][] = [
        ['GET', '/v1/admin/marketing'],
        ['PUT', '/v1/admin/marketing/tasks/journeys_tested', { done: true }],
        ['PUT', '/v1/admin/marketing/settings', { betaStart: null, weeklyExportTarget: null }],
      ];
      for (const [method, path, body] of calls) {
        expect((await api(ctx, null, path, { method, body })).status, `${method} ${path} without a token`).toBe(401);
        expect((await api(ctx, f.manager.token, path, { method, body })).status, `${method} ${path} as a manager`).toBe(403);
        expect((await api(ctx, f.dentist.token, path, { method, body })).status, `${method} ${path} as a dentist`).toBe(403);
      }
    });

    it('refuses a months value that is not one of the choices', async () => {
      expect((await api(ctx, f.owner.token, '/v1/admin/marketing?months=5')).status).toBe(422);
    });
  });

  describe('where dentists come from (3 months from 1 Aug)', () => {
    it('counts the dentists of the range once each, by the first rule that fits; staff and dentists before the range are left out', async () => {
      const body = await read();
      expect(body.since).toBe('2026-08-01');
      expect(body.totals).toEqual({ dentists: 12, newDentists: 9 });
      expect(body.channels.map((c) => [c.channel, c.signedUp])).toEqual([['share', 3], ['file', 1], ['invite', 2], ['team', 1], ['portfolio', 1], ['direct', 1]]);
      expect(MARKETING_CHANNELS.map((c) => c)).toEqual(body.channels.map((c) => c.channel));
    });

    it('gives each channel its steps: made a case, exported, paid, paid within 30 days, still active, money paid', async () => {
      const body = await read();
      expect(channel(body, 'share')).toMatchObject({ firstCase: 2, exported: 1, paid: 2, paid30: 2, active30: 1, money: 13_000 });
      expect(channel(body, 'file')).toMatchObject({ firstCase: 1, exported: 1, paid: 1, paid30: 1, active30: 1, money: 5000 });
      expect(channel(body, 'direct')).toMatchObject({ firstCase: 0, paid: 0, money: 0 });
    });

    it('splits the sign-ups by week (12 weeks, Mondays) and by month (6 months)', async () => {
      const body = await read();
      expect(body.weekly).toHaveLength(12);
      expect(body.weekly[body.weekly.length - 1]!.key).toBe('2026-10-12');
      const week = (key: string) => body.weekly.find((w) => w.key === key)!.counts;
      expect(week('2026-10-12').share).toBe(1); // a11 on 12 Oct
      expect(week('2026-10-05')).toMatchObject({ portfolio: 1, direct: 1, invite: 1 }); // a6 8 Oct, a7 9 Oct, a10 11 Oct
      expect(week('2026-09-28')).toMatchObject({ invite: 1, team: 1 }); // a4 1 Oct, a5 3 Oct
      expect(body.monthly.map((m) => m.key)).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
      const month = (key: string) => body.monthly.find((m) => m.key === key)!.counts;
      expect(month('2026-10')).toMatchObject({ share: 1, invite: 2, team: 1, portfolio: 1, direct: 1, file: 0 });
      expect(month('2026-09')).toMatchObject({ share: 1, file: 1 });
      expect(month('2026-07')).toMatchObject({ share: 1, direct: 1 }); // a9 and a8, before the range but inside the 6 months
    });

    it('the viral cycle: dentists a dentist brought (share medal, invite code, team case, stage invite), how many dentists brought them, and the base before the range', async () => {
      const { viral } = await read();
      expect(viral).toEqual({ newDentists: 9, brought: 4, sponsors: 1, baseDentists: 3 });
    });
  });

  describe('cost and return', () => {
    it('adds the money spent per channel over the months of the range, converts dollars at the month rate and leaves out a month without one', async () => {
      const { cost } = await read();
      const spend = Object.fromEntries(cost.channels.map((c) => [c.channel, c.spend]));
      expect(spend).toEqual({ share: 50_000, file: 50_000, invite: 0, team: 0, portfolio: 0, direct: 200_000 });
      expect(cost.untaggedSpend).toBe(30_000);
      expect(cost.skipped).toBe(1);
    });

    it('counts dentists whose FIRST payment fell in the range, by their channel, and the money they have paid so far', async () => {
      const { cost } = await read();
      expect(cost.channels.map((c) => [c.channel, c.newPaying, c.money])).toEqual([['share', 2, 13_000], ['file', 1, 5000], ['invite', 0, 0], ['team', 0, 0], ['portfolio', 0, 0], ['direct', 1, 8000]]);
      expect(cost.newPaying).toBe(4);
      expect(cost.money).toBe(26_000);
    });

    it('a shorter range changes both sides: 1 month = October only', async () => {
      const { cost, channels } = await read('?months=1');
      expect(cost.channels.find((c) => c.channel === 'direct')!.spend).toBe(100_000);
      expect(cost.channels.find((c) => c.channel === 'file')!.spend).toBe(0);
      expect(cost.skipped).toBe(0);
      expect(channels.reduce((s, c) => s + c.signedUp, 0)).toBe(6); // a4 a5 a6 a7 a10 a11
    });
  });

  describe('the plan', () => {
    it('counts paying dentists ever, and since the beta start the owner set; cases exported per week', async () => {
      const first = await read();
      expect(first.plan).toMatchObject({ betaStart: null, weeklyExportTarget: null, payingAllTime: 4, payingSinceBeta: null, tasks: [] });
      expect(first.plan.exportsWeekly.find((w) => w.key === '2026-10-05')!.count).toBe(3);
      expect(first.plan.exportsWeekly.find((w) => w.key === '2026-10-12')!.count).toBe(2);
      expect(first.plan.exportsWeekly).toHaveLength(12);

      const put = await api(ctx, f.owner.token, '/v1/admin/marketing/settings', { method: 'PUT', body: { betaStart: '2026-09-15', weeklyExportTarget: 40 } });
      expect(put.status).toBe(200);
      const after = await read();
      expect(after.plan).toMatchObject({ betaStart: '2026-09-15', weeklyExportTarget: 40, payingSinceBeta: 2 }); // a3 (1 Oct) and a11 (14 Oct)
    });

    it('refuses a made-up day, a zero target and an unknown task', async () => {
      expect((await api(ctx, f.owner.token, '/v1/admin/marketing/settings', { method: 'PUT', body: { betaStart: '2026-13-40', weeklyExportTarget: null } })).status).toBe(422);
      expect((await api(ctx, f.owner.token, '/v1/admin/marketing/settings', { method: 'PUT', body: { betaStart: null, weeklyExportTarget: 0 } })).status).toBe(422);
      expect((await api(ctx, f.owner.token, '/v1/admin/marketing/tasks/not_a_task', { method: 'PUT', body: { done: true } })).status).toBe(404);
      expect((await api(ctx, f.owner.token, '/v1/admin/marketing/tasks/journeys_tested', { method: 'PUT', body: { done: 'yes' } })).status).toBe(422);
    });

    it('ticks and un-ticks a task (the first tick time stays on a second tick), each real change with one audit line', async () => {
      const id = MARKETING_PLAN[0].tasks[0];
      const tick = async (done: boolean) => json<{ task: { id: string; doneAt: string | null } }>(await api(ctx, f.owner.token, `/v1/admin/marketing/tasks/${id}`, { method: 'PUT', body: { done } }));
      const first = await tick(true);
      expect(first.task).toEqual({ id, doneAt: new Date(NOW).toISOString() });
      ctx.setNow(NOW + 60_000);
      expect((await tick(true)).task.doneAt).toBe(new Date(NOW).toISOString());
      expect((await read()).plan.tasks).toEqual([{ id, doneAt: new Date(NOW).toISOString() }]);
      expect((await tick(false)).task).toEqual({ id, doneAt: null });
      expect((await tick(false)).task.doneAt).toBeNull();
      expect((await read()).plan.tasks).toEqual([]);
      const audit = await ctx.db.all<{ action: string }>(sql`select action from admin_audit_log where action like 'marketing.%' order by created_at, rowid`);
      expect(audit.map((r) => r.action)).toEqual(['marketing.settings.set', 'marketing.task.set', 'marketing.task.set']);
      ctx.setNow(NOW);
    });
  });

  describe('campaigns and content', () => {
    it('counts e-mail sent and failed, WhatsApp contacts, in-app messages seen and clicked, spreading features in the range, and published portfolios', async () => {
      const { content } = await read();
      expect(content.email).toEqual({ campaigns: 1, sent: 2, failed: 1 });
      expect(content.whatsapp).toEqual({ campaigns: 1, contacted: 1 });
      expect(content.inApp).toEqual({ campaigns: 1, delivered: 2, seen: 1, clicked: 1 });
      const features = Object.fromEntries(content.features.map((x) => [x.feature, [x.uses, x.dentists]]));
      expect(features.share_link).toEqual([2, 1]); // a8's use in May is before the range
      expect(features.case_video_made).toEqual([1, 1]);
      expect(features.portfolio_publish).toEqual([1, 1]);
      expect(features.team_share).toEqual([0, 0]);
      expect(content.features.find((x) => x.feature === 'ocr')).toBeUndefined();
      expect(content.portfolios).toEqual({ published: 1, newInRange: 1, opensSoFar: 7 });
      expect(content.share.linksCreated).toBe(2);
    });
  });

  describe('too little data', () => {
    it('an empty database answers with zeros and every channel, not an error', async () => {
      const empty = await createTestContext({ simpleCatalogue: true });
      const token = (await makeUser(empty, 'owner')).token;
      const res = await api(empty, token, '/v1/admin/marketing');
      expect(res.status).toBe(200);
      const body = await json<AdminMarketingResponse>(res);
      expect(body.channels).toHaveLength(6);
      expect(body.channels.every((c) => c.signedUp === 0 && c.money === 0)).toBe(true);
      expect(body.cost).toMatchObject({ untaggedSpend: 0, skipped: 0, newPaying: 0, money: 0 });
      expect(body.plan).toMatchObject({ payingAllTime: 0, payingSinceBeta: null });
      expect(body.weekly).toHaveLength(12);
      empty.close();
    });
  });

  describe('the channel of an expense', () => {
    it('is saved and shown by the existing expense routes, can be cleared, and an unknown channel is refused', async () => {
      const t = f.owner.token;
      const base = { title: 'Reels', category: 'marketing', kind: 'once', amount: 12_000, currency: 'EGP', startsOn: '2026-10-10', endsOn: null, note: null };
      const made = await api(ctx, t, '/v1/admin/finance/expenses', { body: { ...base, channel: 'portfolio' } });
      expect(made.status).toBe(201);
      const created = (await json<{ expense: { id: string; channel: string | null } }>(made)).expense;
      expect(created.channel).toBe('portfolio');
      expect((await read()).cost.channels.find((c) => c.channel === 'portfolio')!.spend).toBe(12_000);
      const edited = await api(ctx, t, `/v1/admin/finance/expenses/${created.id}`, { method: 'PUT', body: { ...base, channel: null } });
      expect((await json<{ expense: { channel: string | null } }>(edited)).expense.channel).toBeNull();
      expect((await read()).cost.channels.find((c) => c.channel === 'portfolio')!.spend).toBe(0);
      expect((await api(ctx, t, '/v1/admin/finance/expenses', { body: { ...base, channel: 'instagram' } })).status).toBe(422);
      const listed = await json<{ expenses: { id: string; channel: string | null }[] }>(await api(ctx, t, '/v1/admin/finance/expenses'));
      expect(listed.expenses.find((e) => e.id === 'e-share')!.channel).toBe('share');
    });
  });
});
