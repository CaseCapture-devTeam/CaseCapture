import { describe, expect, it } from 'vitest';
import type { AdminMarketingResponse, MarketingChannel } from '@casecapture/shared';
import {
  ACTIVE_LOW,
  EXPORT_LOW,
  FIRST_CASE_LOW,
  MIN_SIGNUPS,
  betaProgress,
  costToWin,
  lastWeeks,
  nextThousand,
  planPace,
  planProgress,
  readGuide,
  returnPerSpent,
  viralNumbers,
} from './marketingLogic';
import { MARKETING_NOW, marketingData, thinData } from './marketing/fixture';

const ids = (data: AdminMarketingResponse, now = MARKETING_NOW) => readGuide(data, now).map((r) => r.id);
const withChannels = (data: AdminMarketingResponse, rows: Partial<Record<MarketingChannel, Partial<AdminMarketingResponse['channels'][number]>>>): AdminMarketingResponse => ({
  ...data,
  channels: data.channels.map((c) => ({ ...c, ...(rows[c.channel] ?? {}) })),
});

describe('rates', () => {
  it('cost to win one is spend over new paying dentists, and nothing while either is zero', () => {
    expect(costToWin({ spend: 30_000, newPaying: 5 })).toBe(6000);
    expect(costToWin({ spend: 0, newPaying: 5 })).toBeNull();
    expect(costToWin({ spend: 30_000, newPaying: 0 })).toBeNull();
  });

  it('money back for each pound spent, one decimal, nothing while nothing was spent', () => {
    expect(returnPerSpent({ spend: 30_000, money: 140_000 })).toBe(4.7);
    expect(returnPerSpent({ spend: 0, money: 140_000 })).toBeNull();
  });

  it('the viral cycle: the share brought by dentists and how many each bringer brought; "enough" from 10 new dentists', () => {
    expect(viralNumbers({ newDentists: 60, brought: 24, sponsors: 8, baseDentists: 4 })).toEqual({ share: 0.4, eachBrings: 3, enough: true });
    expect(viralNumbers({ newDentists: 0, brought: 0, sponsors: 0, baseDentists: 0 })).toEqual({ share: null, eachBrings: null, enough: false });
    expect(viralNumbers({ newDentists: MIN_SIGNUPS - 1, brought: 1, sponsors: 1, baseDentists: 0 }).enough).toBe(false);
  });
});

describe('where to put the next 1,000 EGP', () => {
  const row = (channel: MarketingChannel, spend: number, newPaying: number, money: number) => ({ channel, spend, newPaying, money });

  it('picks the channel that gave the most money back per pound, among channels spent on that won someone', () => {
    const r = nextThousand([row('share', 30_000, 5, 140_000), row('invite', 20_000, 2, 40_000), row('direct', 120_000, 1, 15_000), row('file', 0, 2, 56_000)]);
    expect(r).toEqual({ kind: 'pick', channel: 'share', ratio: 4.7, newPaying: 5, thin: false, compared: 3 });
  });

  it('is honest when the winner won fewer than 3 dentists: thin', () => {
    expect(nextThousand([row('invite', 20_000, 2, 40_000), row('direct', 120_000, 0, 0)])).toMatchObject({ kind: 'pick', channel: 'invite', thin: true, compared: 1 });
    expect(nextThousand([row('invite', 20_000, 3, 40_000)])).toMatchObject({ thin: false });
  });

  it('says so when nothing was spent, or when money was spent and nobody paid', () => {
    expect(nextThousand([row('share', 0, 2, 100)])).toEqual({ kind: 'no_spend' });
    expect(nextThousand([row('share', 500, 0, 0)])).toEqual({ kind: 'no_paying' });
  });
});

describe('the 90 days', () => {
  const plan = (betaStart: string | null, since: number | null, all = 0) => ({ betaStart, payingSinceBeta: since, payingAllTime: all });
  const at = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

  it('without a start day it shows everyone who ever paid and asks for the day', () => {
    expect(betaProgress(plan(null, null, 7), MARKETING_NOW)).toMatchObject({ status: 'no_start', current: 7, percent: 7, day: null });
  });

  it('before the start day it waits', () => {
    expect(betaProgress(plan('2026-11-01', 0), MARKETING_NOW)).toMatchObject({ status: 'not_started', day: null });
  });

  it('day 30 of 90: the pace line is 30; 33 or more is ahead, 24 to 32 on track, fewer behind (with what a week would still need)', () => {
    const now = at('2026-10-20'); // beta from 22 Sep: day 29 -> expected 32.2 ... use 21 Sep for an exact day 30
    const start = '2026-09-21';
    expect(betaProgress(plan(start, 0), now)).toMatchObject({ day: 30, daysLeft: 60, expected: 33.3 });
    expect(betaProgress(plan(start, 37), now).status).toBe('ahead'); // 37 >= 33.3 * 1.1
    expect(betaProgress(plan(start, 30), now).status).toBe('on_track');
    expect(betaProgress(plan(start, 27), now).status).toBe('on_track'); // 27 >= 33.3 * 0.8 = 26.6
    expect(betaProgress(plan(start, 26), now).status).toBe('behind');
  });

  it('behind when below 80% of the line, and the weekly need is the rest over the weeks left', () => {
    const p = betaProgress(plan('2026-09-21', 10), at('2026-10-20'));
    expect(p.status).toBe('behind');
    expect(p.neededPerWeek).toBe(Math.ceil(90 / (60 / 7)));
    expect(p.percent).toBe(10);
  });

  it('done at 100, and ended after day 90 without reaching it', () => {
    expect(betaProgress(plan('2026-09-21', 100), at('2026-10-20')).status).toBe('done');
    expect(betaProgress(plan('2026-01-01', 80), at('2026-10-20'))).toMatchObject({ status: 'ended', day: 90, daysLeft: 0 });
  });
});

describe('the plan ticks', () => {
  it('counts ticked tasks per phase and overall', () => {
    const { phases, done, total } = planProgress(marketingData().plan.tasks);
    expect(done).toBe(4);
    expect(total).toBe(19);
    expect(phases[0]).toMatchObject({ phase: 'readiness', done: 3 });
    expect(phases[1]).toMatchObject({ phase: 'network', done: 1 });
  });

  it('the pace counts the tasks of the phases that have started: week 1 = 4 tasks, week 3 = 9', () => {
    const tasks = marketingData().plan.tasks;
    expect(planPace(tasks, null)).toBeNull();
    expect(planPace(tasks, 3)).toEqual({ due: 4, done: 3 });
    expect(planPace(tasks, 15)).toEqual({ due: 9, done: 4 });
  });
});

describe('weeks', () => {
  it('the newest week is still running: the last complete week and the one before', () => {
    expect(lastWeeks([{ key: 'a', count: 1 }, { key: 'b', count: 5 }, { key: 'c', count: 9 }])).toEqual({ last: 5, before: 1 });
    expect(lastWeeks([{ key: 'c', count: 9 }])).toEqual({ last: null, before: null });
  });
});

describe('the reading guide', () => {
  it('too few new dentists: it says so and reads no channel', () => {
    const got = readGuide(thinData(), MARKETING_NOW);
    expect(got[0]).toMatchObject({ id: 'too_few', params: { signups: 3, needed: MIN_SIGNUPS } });
    expect(got.map((r) => r.id)).not.toContain('top_direct');
    expect(got.map((r) => r.id)).toEqual(expect.arrayContaining(['beta_no_start', 'target_none']));
  });

  it('the biggest channel is named from 40% of the new dentists, with the advice for it', () => {
    const data = marketingData(); // share 22 of 60 = 37%: not yet
    expect(ids(data).some((i) => i.startsWith('top_'))).toBe(false);
    const more = withChannels(data, { share: { signedUp: 25 } }); // 25 of 63 = 39.7%
    expect(ids(more).some((i) => i.startsWith('top_'))).toBe(false);
    const much = withChannels(data, { share: { signedUp: 30 } }); // 30 of 68 = 44%
    const top = readGuide(much, MARKETING_NOW).find((r) => r.id === 'top_share')!;
    expect(top).toMatchObject({ tone: 'grow', params: { sharePct: 44, count: 30, total: 68 } });
    expect(readGuide(withChannels(data, { direct: { signedUp: 60 } }), MARKETING_NOW).find((r) => r.id === 'top_direct')!.tone).toBe('fix');
  });

  it('the viral cycle: a fix below 20%, healthy from 40%, silent between', () => {
    const v = (brought: number): AdminMarketingResponse => marketingData({ viral: { newDentists: 60, brought, sponsors: 8, baseDentists: 4 } });
    expect(ids(v(11))).toContain('viral_low'); // 18%
    expect(ids(v(12))).not.toContain('viral_low'); // 20%
    expect(ids(v(23))).not.toContain('viral_good'); // 38%
    expect(ids(v(24))).toContain('viral_good'); // 40%
  });

  it('the leaks: first case below half of the new dentists, then export below half of those who made a case', () => {
    const data = marketingData();
    const low = withChannels(data, { share: { firstCase: 0 }, file: { firstCase: 0 }, invite: { firstCase: 0 }, team: { firstCase: 0 }, portfolio: { firstCase: 0 }, direct: { firstCase: 0 } });
    expect(ids(low)).toContain('leak_first_case');
    const total = 60;
    const firstCase = data.channels.reduce((s, c) => s + c.firstCase, 0);
    expect(firstCase / total).toBeGreaterThan(FIRST_CASE_LOW);
    expect(ids(data)).not.toContain('leak_first_case');
    const exportsLow = withChannels(data, { share: { exported: 1 }, file: { exported: 0 }, invite: { exported: 0 }, team: { exported: 0 }, portfolio: { exported: 0 }, direct: { exported: 0 } });
    expect(ids(exportsLow)).toContain('leak_export');
    expect(EXPORT_LOW).toBe(0.5);
  });

  it('paying: a fix below 10% and a keep from 25%, only from 20 new dentists; still-active below 40% is a fix', () => {
    const data = marketingData();
    const paid = (n: number) => withChannels(data, { share: { paid: n }, file: { paid: 0 }, invite: { paid: 0 }, team: { paid: 0 }, direct: { paid: 0 } });
    expect(ids(paid(5))).toContain('paid_low'); // 5 of 60 = 8%
    expect(ids(paid(6))).not.toContain('paid_low'); // 10%
    expect(ids(paid(15))).toContain('paid_good'); // 25%
    expect(ids(paid(14))).not.toContain('paid_good');
    const few = { ...paid(0), channels: paid(0).channels.map((c) => ({ ...c, signedUp: Math.min(c.signedUp, 3) })) };
    expect(ids(few)).not.toContain('paid_low'); // under 20 sign-ups: too few to judge
    const sleepy = withChannels(data, { share: { active30: 0 }, file: { active30: 0 }, invite: { active30: 0 }, team: { active30: 0 }, portfolio: { active30: 0 }, direct: { active30: 0 } });
    expect(ids(sleepy)).toContain('active_low');
    expect(ACTIVE_LOW).toBe(0.4);
  });

  it('a channel whose dentists pay twice as often as everyone is worth more effort (from 5 sign-ups)', () => {
    const data = marketingData(); // overall 11/60 = 18%; share 5/22 = 23%: not twice
    expect(ids(data)).not.toContain('channel_pays');
    const rich = withChannels(data, { team: { signedUp: 5, paid: 4 }, share: { paid: 1 } });
    expect(readGuide(rich, MARKETING_NOW).find((r) => r.id === 'channel_pays')).toMatchObject({ tone: 'grow', params: { channel: 'team', paid: 4, count: 5 } });
  });

  it('the 90 days: no start asks for the day; behind is a fix; on track is a keep; done is a keep', () => {
    const data = marketingData();
    expect(ids({ ...data, plan: { ...data.plan, betaStart: null, payingSinceBeta: null } })).toContain('beta_no_start');
    expect(ids(data)).toContain('beta_behind'); // day 24 of the beta: the line is at 26.7 and 11 is under 80% of it
    const fine = { ...data, plan: { ...data.plan, payingSinceBeta: 25 } };
    expect(ids(fine)).toContain('beta_on_track');
    expect(ids({ ...data, plan: { ...data.plan, payingSinceBeta: 100 } })).toContain('beta_done');
  });

  it('the weekly number: far below the target is a fix, on target a keep, a fall of 20% a fix, no target asks for one', () => {
    const weeks = (counts: number[]): AdminMarketingResponse['plan']['exportsWeekly'] => counts.map((count, i) => ({ key: `w${i}`, count }));
    const data = marketingData();
    const plan = (exportsWeekly: AdminMarketingResponse['plan']['exportsWeekly'], target: number | null) => ({ ...data, plan: { ...data.plan, exportsWeekly, weeklyExportTarget: target } });
    expect(ids(plan(weeks([30, 10, 5]), 40))).toContain('exports_far'); // 10 <= 50% of 40
    expect(ids(plan(weeks([30, 25, 5]), 40))).not.toContain('exports_far');
    expect(ids(plan(weeks([30, 40, 5]), 40))).toContain('exports_met');
    expect(ids(plan(weeks([30, 40, 5]), null))).toContain('target_none');
    expect(ids(plan(weeks([10, 8, 1]), 40))).toContain('exports_fall'); // 8 <= 10 * 0.8
    expect(ids(plan(weeks([10, 9, 1]), 40))).not.toContain('exports_fall');
  });

  it('money: marketing money with no channel over half of all is a fix; nobody paid after spending is a fix; the next-1,000 line follows nextThousand', () => {
    const data = marketingData();
    expect(ids(data)).not.toContain('spend_untagged'); // 25 000 of 205 000
    expect(ids({ ...data, cost: { ...data.cost, untaggedSpend: 400_000 } })).toContain('spend_untagged');
    expect(readGuide(data, MARKETING_NOW).find((r) => r.id === 'next_pick')).toMatchObject({ tone: 'grow', params: { channel: 'share' } });
    const thin = { ...data, cost: { ...data.cost, channels: data.cost.channels.map((c) => ({ ...c, spend: c.channel === 'invite' ? c.spend : 0 })) } };
    expect(ids(thin)).toContain('next_thin');
    const none = { ...data, cost: { ...data.cost, channels: data.cost.channels.map((c) => ({ ...c, newPaying: 0 })) } };
    expect(ids(none)).toContain('next_no_paying');
  });

  it('e-mail: once some were sent it says the opens are not recorded; the plan: behind when under half the started tasks are ticked', () => {
    const data = marketingData();
    expect(ids(data)).toContain('email_blind');
    expect(ids(thinData())).not.toContain('email_blind');
    const empty = { ...data, plan: { ...data.plan, tasks: [] } };
    expect(ids(empty)).toContain('plan_lagging');
    // day 24 = week 4: 9 tasks have started and 4 are ticked: lagging; with 5 ticked it is not (5 of 9 is over half)
    expect(ids(data)).toContain('plan_lagging');
    const better = { ...data, plan: { ...data.plan, tasks: [...data.plan.tasks, { id: 'invites_sent', doneAt: '2026-10-01T00:00:00.000Z' }] } };
    expect(ids(better)).not.toContain('plan_lagging');
  });

  it('the order is fix, then grow, then keep', () => {
    const tones = readGuide(marketingData(), MARKETING_NOW).map((r) => r.tone);
    const rank = { fix: 0, grow: 1, keep: 2 } as const;
    expect(tones.map((t) => rank[t])).toEqual([...tones.map((t) => rank[t])].sort());
  });
});
