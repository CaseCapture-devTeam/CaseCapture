// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OPPORTUNITY_IDS, type AdminInsightsResponse, type OpportunityId } from '@casecapture/shared';
import { MAX_CONCLUSIONS, conclude, type Conclusion } from './conclusions';
import { emptyInsights, makeInsights } from './fixture';

const ids = (data: AdminInsightsResponse) => conclude(data).map((c) => c.id);
const find = (data: AdminInsightsResponse, id: string): Conclusion | undefined => conclude(data).find((c) => c.id === id);
const withOpp = (data: AdminInsightsResponse, id: OpportunityId, count: number): AdminInsightsResponse => ({ ...data, opportunities: data.opportunities.map((o) => (o.id === id ? { ...o, count } : o)) });
const withSteps = (counts: [number, number, number, number]): Partial<AdminInsightsResponse> => ({
  funnel: { steps: (['registered', 'created_case', 'exported', 'paid'] as const).map((id, i) => ({ id, count: counts[i]!, prevCount: 0, ofPrevious: null, ofRegistered: null })) },
});
const month = (plan: number, topup = 0, pack = 0) => ({ month: '2026-10', plan, topup, pack, total: plan + topup + pack });
const withMoney = (last: number, now: number): Partial<AdminInsightsResponse> => ({ revenue: { months: [{ ...month(last), month: '2026-09' }, month(now)], totals: { plan: last + now, topup: 0, pack: 0, total: last + now } } });
/** One cohort of `size` dentists, `active` of them there in week 4. */
const withWeek4 = (active: number, size: number): Partial<AdminInsightsResponse> => ({ retention: { weeks: 12, cohorts: [{ weekStart: '2026-08-03', size, active: [size, size, size, size, active, null] }] } });

describe('nothing to say', () => {
  it('stays silent on an empty answer', () => expect(conclude(emptyInsights())).toEqual([]));
});

describe('rule 1: the biggest leak', () => {
  it('fires per step: first case, export, paying', () => {
    expect(find(emptyInsights(withSteps([10, 4, 4, 4])), 'leak_case')?.params).toEqual({ lost: 6, from: 10, kept: 4, percent: 40 });
    expect(find(emptyInsights(withSteps([10, 9, 4, 4])), 'leak_export')?.params).toEqual({ lost: 5, from: 9, kept: 4, percent: 44 });
    expect(find(emptyInsights(withSteps([10, 9, 8, 2])), 'leak_pay')?.params).toEqual({ lost: 6, from: 8, kept: 2, percent: 25 });
  });
  it('needs at least two dentists lost; one lost is noise', () => {
    expect(ids(emptyInsights(withSteps([10, 9, 9, 9])))).toEqual([]);
    expect(ids(emptyInsights(withSteps([10, 8, 8, 8])))).toEqual(['leak_case']);
  });
  it('has the matching action: never made a case, and the trial group only when someone is in it', () => {
    expect(find(emptyInsights(withSteps([10, 4, 4, 4])), 'leak_case')?.action).toEqual({ kind: 'opportunity', id: 'never_created_case' });
    expect(find(emptyInsights(withSteps([10, 9, 8, 2])), 'leak_export')).toBeUndefined();
    const pay = withOpp(emptyInsights(withSteps([10, 9, 8, 2])), 'trial_used_up_unpaid', 3);
    expect(find(pay, 'leak_pay')?.action).toEqual({ kind: 'opportunity', id: 'trial_used_up_unpaid' });
    expect(find(withOpp(pay, 'trial_used_up_unpaid', 0), 'leak_pay')?.action).toBeUndefined();
    expect(find(emptyInsights(withSteps([10, 9, 4, 4])), 'leak_export')?.action).toBeUndefined();
  });
});

describe('rules 2-4: groups worth a message', () => {
  it('quiet: one dentist is enough', () => {
    expect(ids(withOpp(emptyInsights(), 'quiet_14d', 0))).toEqual([]);
    expect(find(withOpp(emptyInsights(), 'quiet_14d', 1), 'quiet')).toEqual({ id: 'quiet', tone: 'fix', params: { n: 1 }, action: { kind: 'opportunity', id: 'quiet_14d' } });
  });
  it('trial used up: fires on its own, and is left out when the leak sentence already carries that button', () => {
    expect(find(withOpp(emptyInsights(), 'trial_used_up_unpaid', 1), 'trialEnded')?.action).toEqual({ kind: 'opportunity', id: 'trial_used_up_unpaid' });
    const leaking = withOpp(emptyInsights(withSteps([10, 9, 8, 2])), 'trial_used_up_unpaid', 3);
    expect(ids(leaking)).toEqual(['leak_pay']);
    // the leak is elsewhere: the group still gets its own sentence
    const elsewhere = withOpp(emptyInsights(withSteps([10, 4, 4, 4])), 'trial_used_up_unpaid', 3);
    expect(ids(elsewhere)).toEqual(['leak_case', 'trialEnded']);
  });
  it('plan ends: one dentist is enough', () => {
    expect(ids(withOpp(emptyInsights(), 'plan_ends_7d', 0))).toEqual([]);
    expect(find(withOpp(emptyInsights(), 'plan_ends_7d', 2), 'planEnds')?.action).toEqual({ kind: 'opportunity', id: 'plan_ends_7d' });
  });
});

describe('rules 5 and 8: money', () => {
  it('falls: at 10 % below last month, not just above it', () => {
    expect(find(emptyInsights(withMoney(1000, 900)), 'moneyDown')?.params).toEqual({ percent: 10, thisMonth: 900, lastMonth: 1000 });
    expect(find(emptyInsights(withMoney(1000, 901)), 'moneyDown')).toBeUndefined();
    expect(find(emptyInsights(withMoney(0, 0)), 'moneyDown')).toBeUndefined(); // nothing to fall from
  });
  it('grows: at 5 % above last month, not just below it, and names the biggest kind of payment', () => {
    const up = find(emptyInsights({ revenue: { months: [{ ...month(100), month: '2026-09' }, month(60, 40, 5)], totals: { plan: 0, topup: 0, pack: 0, total: 0 } } }), 'moneyUp');
    expect(up?.params).toEqual({ percent: 5, thisMonth: 105, lastMonth: 100, topTrack: 'plan', topShare: 57 });
    expect(find(emptyInsights(withMoney(1000, 1049)), 'moneyUp')).toBeUndefined();
    expect(find(emptyInsights(withMoney(1000, 1050)), 'moneyUp')).toBeDefined();
  });
  it('the first money after a month of nothing is its own sentence', () => {
    const first = find(emptyInsights(withMoney(0, 500)), 'moneyFirst');
    expect(first?.tone).toBe('keep');
    expect(first?.params).toEqual({ thisMonth: 500, topTrack: 'plan', topShare: 100 });
    expect(find(emptyInsights(withMoney(0, 500)), 'moneyUp')).toBeUndefined();
    expect(find(emptyInsights(withMoney(0, 0)), 'moneyFirst')).toBeUndefined();
  });
});

describe('rules 6 and 9: who stays', () => {
  it('low below 25 %, not at 25 %', () => {
    expect(find(emptyInsights(withWeek4(2, 10)), 'week4Low')?.params).toEqual({ percent: 20, active: 2, size: 10 });
    expect(find(emptyInsights(withWeek4(25, 100)), 'week4Low')).toBeUndefined();
    expect(find(emptyInsights(withWeek4(24, 100)), 'week4Low')).toBeDefined();
  });
  it('good from 40 %, not below', () => {
    expect(find(emptyInsights(withWeek4(40, 100)), 'week4Good')?.tone).toBe('keep');
    expect(find(emptyInsights(withWeek4(39, 100)), 'week4Good')).toBeUndefined();
  });
  it('says nothing when no signup week is old enough', () => {
    expect(ids(emptyInsights({ retention: { weeks: 12, cohorts: [{ weekStart: '2026-10-01', size: 4, active: [4, null, null, null, null] }] } }))).toEqual([]);
  });
});

describe('rule 7: sharing works', () => {
  const shared = (over: Partial<AdminInsightsResponse['shareFunnel']>, registered = 0): AdminInsightsResponse => {
    const base = emptyInsights(withSteps([registered, 0, 0, 0]));
    return { ...base, shareFunnel: { ...base.shareFunnel, ...over }, signupSources: { ...base.signupSources, share: Math.min(registered, over.signedUp ?? 0) } };
  };
  it('needs one dentist who signed up from a link', () => {
    expect(find(shared({ signedUp: 0, visits: 3, uniqueVisitors: 3, linksOpened: 1, linksCreated: 1 }), 'sharingWorks')).toBeUndefined();
    expect(find(shared({ signedUp: 1, visits: 3, uniqueVisitors: 3, linksOpened: 1, linksCreated: 1 }), 'sharingWorks')).toBeDefined();
  });
  it('carries people per link (1 decimal), 1-in-N and the share of new dentists', () => {
    expect(find(shared({ signedUp: 6, visits: 61, uniqueVisitors: 54, linksOpened: 17, linksCreated: 22 }, 48), 'sharingWorks')?.params).toEqual({ n: 6, percentOfNew: 13, perLink: 3.2, oneIn: 9 });
  });
  it('leaves out what it cannot work out (nobody registered, no link opened)', () => {
    const p = find(shared({ signedUp: 2, visits: 0, uniqueVisitors: 0, linksOpened: 0, linksCreated: 1 }, 0), 'sharingWorks')?.params;
    expect(p).toEqual({ n: 2 });
  });
});

describe('rule 10: word of mouth', () => {
  const sources = (share: number, file: number, invite: number, direct: number): Partial<AdminInsightsResponse> => ({
    ...withSteps([share + file + invite + direct, 0, 0, 0]),
    signupSources: { share, file, invite, direct, prev: { share: 0, file: 0, invite: 0, direct: 0 } },
  });
  it('fires at half, not below it', () => {
    expect(find(emptyInsights(sources(1, 2, 2, 5)), 'wordOfMouth')?.params).toEqual({ percent: 50 });
    expect(find(emptyInsights(sources(1, 2, 1, 6)), 'wordOfMouth')).toBeUndefined();
  });
  it('needs at least five new dentists', () => {
    expect(find(emptyInsights(sources(2, 2, 0, 0)), 'wordOfMouth')).toBeUndefined();
    expect(find(emptyInsights(sources(2, 2, 1, 0)), 'wordOfMouth')).toBeDefined();
  });
});

describe('rule 11: share links nobody uses', () => {
  const links = (linksCreated: number, visits: number, dentists: number): AdminInsightsResponse => {
    const base = emptyInsights({ totals: { dentists } });
    return { ...base, shareFunnel: { ...base.shareFunnel, linksCreated, visits } };
  };
  it('links made but never opened', () => {
    expect(find(links(1, 0, 3), 'sharingUnopened')?.params).toEqual({ links: 1 });
    expect(find(links(1, 1, 3), 'sharingUnopened')).toBeUndefined();
    expect(find(links(0, 0, 3), 'sharingUnopened')).toBeUndefined();
  });
  it('no links at all, but only once there are five dentists', () => {
    expect(find(links(0, 0, 5), 'sharingNone')?.tone).toBe('grow');
    expect(find(links(0, 0, 4), 'sharingNone')).toBeUndefined();
    expect(find(links(1, 0, 9), 'sharingNone')).toBeUndefined();
  });
});

describe('rule 12: the best specialty', () => {
  const sp = (items: Array<[string, number, number]>): AdminInsightsResponse => emptyInsights({ specialties: { items: items.map(([specialty, dentists, exports]) => ({ specialty, dentists, cases: 0, exports })), dentistsWithoutSpecialty: 0 } });
  it('picks the most exports per dentist among specialties with three dentists or more', () => {
    const c = find(sp([['ortho', 6, 6], ['endo', 4, 8], ['perio', 2, 50]]), 'bestSpecialty');
    expect(c?.params).toEqual({ specialty: 'endo', dentists: 4, exports: 8, shareOfDentists: 33, shareOfExports: 13 });
    expect(c?.tone).toBe('grow');
  });
  it('needs two specialties with at least three dentists', () => {
    expect(find(sp([['ortho', 6, 6], ['endo', 2, 8]]), 'bestSpecialty')).toBeUndefined();
    expect(find(sp([['ortho', 3, 6], ['endo', 3, 8]]), 'bestSpecialty')).toBeDefined();
  });
  it('needs the winner to have exported something', () => {
    expect(find(sp([['ortho', 6, 0], ['endo', 4, 0]]), 'bestSpecialty')).toBeUndefined();
    expect(find(sp([['ortho', 6, 0], ['endo', 4, 1]]), 'bestSpecialty')?.params.specialty).toBe('endo');
  });
});

describe('rule 13: places', () => {
  const geo = (...d: number[]): AdminInsightsResponse => emptyInsights({ geography: { governorates: d.map((dentists, i) => ({ code: ['cairo', 'giza', 'aswan', 'minya'][i]!, dentists })), governoratesUnknown: 50, clinicTypes: [], clinicTypesUnknown: 0 } });
  it('fires when the top two hold 60 % of those who said where they work', () => {
    expect(find(geo(4, 2, 2, 2), 'geography')?.params).toEqual({ first: 'cairo', second: 'giza', percent: 60 });
    expect(find(geo(3, 3, 2, 2), 'geography')?.params.percent).toBe(60);
    expect(find(geo(3, 2, 3, 2), 'geography')?.params.first).toBe('cairo'); // ranked, not in list order
    expect(find(geo(3, 2, 2, 3), 'geography')?.params.second).toBe('minya');
  });
  it('stays silent below 60 %, below ten dentists, or with one governorate', () => {
    expect(find(geo(2, 2, 2, 2, 2), 'geography')).toBeUndefined();
    expect(find(geo(5, 4), 'geography')).toBeUndefined(); // only nine
    expect(find(geo(12), 'geography')).toBeUndefined();
  });
});

describe('rule 14: the best time', () => {
  const act = (total: number, weekday: number, hour: number): AdminInsightsResponse => {
    const base = emptyInsights();
    const grid = base.activity.grid.map((row) => [...row]);
    grid[weekday]![hour] = total;
    return { ...base, activity: { ...base.activity, total, grid } };
  };
  it('names the busiest weekday and hour once there are ten events', () => {
    expect(find(act(10, 6, 21), 'bestTime')?.params).toEqual({ weekday: 6, hour: 21 });
    expect(find(act(9, 6, 21), 'bestTime')).toBeUndefined();
    expect(find(act(0, 0, 0), 'bestTime')).toBeUndefined();
  });
});

describe('the whole list', () => {
  it('is ordered fix, keep, grow, each in rule order', () => {
    const order = { fix: 0, keep: 1, grow: 2 };
    for (const data of [makeInsights(), makeInsights({ shareFunnel: { ...makeInsights().shareFunnel, visits: 0 } })]) {
      const tones = conclude(data).map((c) => order[c.tone]);
      expect(tones).toEqual([...tones].sort((a, b) => a - b));
    }
  });
  it('shows at most seven, and every kind keeps its places: three to fix, two to keep, two ideas', () => {
    const all = conclude(makeInsights());
    expect(all).toHaveLength(MAX_CONCLUSIONS);
    expect(all.map((c) => c.tone)).toEqual(['fix', 'fix', 'fix', 'keep', 'keep', 'grow', 'grow']);
    expect(all.map((c) => c.id).slice(0, 5)).toEqual(['leak_pay', 'quiet', 'planEnds', 'sharingWorks', 'moneyUp']);
  });
  it('gives the places a kind does not need to the others (fix first)', () => {
    // nothing to fix: the four good-news sentences and three ideas fill the seven places
    const noFix = { ...makeInsights(), opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: 0 })), ...withSteps([48, 48, 48, 48]) };
    const tones = conclude(noFix).map((c) => c.tone);
    expect(tones.filter((t) => t === 'fix')).toHaveLength(0);
    expect(tones.length).toBeLessThanOrEqual(MAX_CONCLUSIONS);
    expect(tones.filter((t) => t === 'grow').length).toBeGreaterThanOrEqual(2);
  });
  it('shows the ideas when there is room for them', () => {
    const calm = emptyInsights({ ...makeInsights(), opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: 0 })), signupSources: { share: 0, file: 0, invite: 0, direct: 48, prev: { share: 0, file: 0, invite: 0, direct: 0 } }, shareFunnel: { ...makeInsights().shareFunnel, signedUp: 0 } });
    const got = conclude({ ...calm, ...withSteps([48, 48, 48, 48]), ...withWeek4(15, 50), ...withMoney(100, 100) });
    expect(got.map((c) => c.id)).toEqual(['bestSpecialty', 'geography', 'bestTime']);
  });
  it('gives every sentence an action that points at a real group', () => {
    for (const c of conclude(makeInsights())) if (c.action?.kind === 'opportunity') expect(OPPORTUNITY_IDS).toContain(c.action.id);
  });
});
