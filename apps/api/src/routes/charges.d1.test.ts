import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { appSettings, plans, quotaLedger, subscriptions, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { syncBalanceStmt } from '../services/quota.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, makeUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request, and a whole `batch` counts as ONE call. A charge (`POST /v1/charges`) is the busiest
 * write a dentist makes, so what it costs is pinned here through a fake D1 that counts calls. The yearly pool and the "a paid renewal starts when the
 * cases run out" rule decide INSIDE the one charge batch: they must add NOTHING for a dentist whose cases are not used up or who has nothing queued.
 *
 * What the ordinary cases cost (trial, plan with cases left, wallet, refused) is pinned below: the pool and the queue check add no database call to
 * them (they are pure TypeScript and SQL inside the one batch), and a pooled dentist costs exactly what a monthly dentist costs. The same goes for
 * `POST /v1/sync`, whose cost of 29 calls is pinned in `syncCampaigns.d1.test.ts` and checked here for a pooled dentist.
 */

const meter: D1Meter = { calls: 0 };

async function setup() {
  const ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
  const [plan] = await ctx.db.select().from(plans).where(eq(plans.code, 'monthly'));
  await ctx.db.update(plans).set({ priceYearly: 100_000 }).where(eq(plans.id, plan!.id));
  return { ctx, planId: plan!.id };
}

/** D1 calls one charge costs, and its answer. */
async function chargeCalls(ctx: TestContext, token: string): Promise<{ calls: number; status: number; source?: string }> {
  meter.calls = 0;
  const res = await api(ctx, token, '/v1/charges', { body: { caseRef: randomUUID(), cycle: 1, reason: 'first' } });
  const calls = meter.calls;
  return { calls, status: res.status, source: res.status === 200 ? ((await res.json()) as { source: string }).source : undefined };
}

async function givePlan(ctx: TestContext, userId: string, planId: string, over: Partial<typeof subscriptions.$inferInsert> = {}) {
  await ctx.db.insert(subscriptions).values({
    userId,
    planId,
    billing: 'monthly',
    status: 'active',
    startsAt: new Date(ctx.now() - DAY_MS),
    endsAt: new Date(ctx.now() + 29 * DAY_MS),
    pricePaid: 10_000,
    ...over,
  });
}

async function useUp(ctx: TestContext, userId: string, n: number) {
  for (let i = 0; i < n; i++) {
    await ctx.db.insert(quotaLedger).values({ userId, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(ctx.now() - 2 * 60 * 60 * 1000 + i), cycle: 1, reason: 'first' });
  }
}

async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

describe('what POST /v1/charges costs, in Cloudflare D1 calls', () => {
  it('the ordinary charges cost what they always did: trial, plan with cases left, wallet, refused', async () => {
    const { ctx, planId } = await setup();
    // A free-trial dentist.
    const trial = await makeUser(ctx, 'user');
    const t = await chargeCalls(ctx, trial.token);
    expect(t).toMatchObject({ status: 200, source: 'trial' });
    expect(t.calls).toBe(31);

    // A dentist on a plan with cases left (nothing used up, nothing queued).
    const planned = await makeUser(ctx, 'user');
    await givePlan(ctx, planned.id, planId);
    const m = await chargeCalls(ctx, planned.token);
    expect(m).toMatchObject({ status: 200, source: 'plan' });
    expect(m.calls).toBe(32);

    // All 15 plan cases used, nothing queued, credits in the wallet: the wallet pays. No extra read to look for a queue.
    const wallet = await makeUser(ctx, 'user');
    await givePlan(ctx, wallet.id, planId);
    await useUp(ctx, wallet.id, 15);
    await credit(ctx, wallet.id, 5_000);
    const w = await chargeCalls(ctx, wallet.token);
    expect(w).toMatchObject({ status: 200, source: 'wallet' });
    expect(w.calls).toBe(32);

    // All used, nothing queued, nothing else covers it: 402 (no licence card is issued for a refused charge), again no extra read.
    const broke = await makeUser(ctx, 'user');
    await givePlan(ctx, broke.id, planId);
    await useUp(ctx, broke.id, 15);
    const z = await chargeCalls(ctx, broke.token);
    expect(z.status).toBe(402);
    expect(z.calls).toBe(15);
    await ctx.close();
  });

  it('a dentist with a yearly pool costs exactly what a monthly dentist costs, for a charge and for a sync', async () => {
    const { ctx, planId } = await setup();
    const monthly = await makeUser(ctx, 'user');
    await givePlan(ctx, monthly.id, planId);
    const pooled = await makeUser(ctx, 'user');
    await givePlan(ctx, pooled.id, planId, { billing: 'yearly', endsAt: new Date(ctx.now() + 364 * DAY_MS), poolCases: 180 });
    // A pool far into its year with most cases spent but some left: the same single charge batch.
    await useUp(ctx, pooled.id, 100);

    const a = await chargeCalls(ctx, monthly.token);
    const b = await chargeCalls(ctx, pooled.token);
    expect(a).toMatchObject({ status: 200, source: 'plan' });
    expect(b).toMatchObject({ status: 200, source: 'plan' });
    expect(b.calls).toBe(a.calls);

    const syncCalls = async (token: string) => {
      meter.calls = 0;
      const res = await api(ctx, token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } });
      expect(res.status).toBe(200);
      return meter.calls;
    };
    await syncCalls(monthly.token); // warm-up
    const monthlySync = await syncCalls(monthly.token);
    const pooledSync = await syncCalls(pooled.token);
    expect(pooledSync).toBe(monthlySync);
    await ctx.close();
  });

  it('when the cases are used up and a paid renewal waits, the charge starts it: a few more calls, only on that one charge, and the next charge is ordinary again', async () => {
    const { ctx, planId } = await setup();
    const dentist = await makeUser(ctx, 'user');
    await givePlan(ctx, dentist.id, planId);
    await givePlan(ctx, dentist.id, planId, { status: 'scheduled', startsAt: new Date(ctx.now() + 29 * DAY_MS), endsAt: new Date(ctx.now() + 59 * DAY_MS) });
    await useUp(ctx, dentist.id, 15);
    const first = await chargeCalls(ctx, dentist.token);
    expect(first).toMatchObject({ status: 200, source: 'plan' }); // from the NEW subscription, not the wallet or a 402
    expect(first.calls).toBe(38); // 32 + the queue read, the fingerprint read, the start batch, and the second charge batch with its read-back
    expect(first.calls).toBeLessThan(45); // far below the 50-call limit
    const next = await chargeCalls(ctx, dentist.token);
    expect(next).toMatchObject({ status: 200, source: 'plan' });
    expect(next.calls).toBe(32);
    await ctx.close();
  });

  it('the charge that takes the LAST plan case with a paid renewal waiting starts it in the same request: a few more calls, only on that one charge', async () => {
    const { ctx, planId } = await setup();
    const dentist = await makeUser(ctx, 'user');
    await givePlan(ctx, dentist.id, planId);
    await givePlan(ctx, dentist.id, planId, { status: 'scheduled', startsAt: new Date(ctx.now() + 29 * DAY_MS), endsAt: new Date(ctx.now() + 59 * DAY_MS) });
    await useUp(ctx, dentist.id, 14);
    // A dentist with one case left but NOTHING queued costs what any plan charge costs (the queue is looked for inside the one batch).
    const plain = await makeUser(ctx, 'user');
    await givePlan(ctx, plain.id, planId);
    await useUp(ctx, plain.id, 14);
    expect(await chargeCalls(ctx, plain.token)).toMatchObject({ status: 200, source: 'plan', calls: 32 });

    const last = await chargeCalls(ctx, dentist.token);
    expect(last).toMatchObject({ status: 200, source: 'plan' });
    // 32 + the fingerprint and newest-case read (one call), the queue read and the start batch.
    expect(last.calls).toBe(35);
    expect(last.calls).toBeLessThan(45); // far below the 50-call limit
    ctx.advance(1000); // the renewal started a millisecond after the last case: the next request comes later, as it does in real life
    const next = await chargeCalls(ctx, dentist.token);
    expect(next).toMatchObject({ status: 200, source: 'plan' });
    expect(next.calls).toBe(32);
    await ctx.close();
  });

  it('a sync with several cases costs the same for a dentist with a renewal waiting as for one without, as long as the plan is not used up', async () => {
    const { ctx, planId } = await setup();
    const plain = await makeUser(ctx, 'user');
    await givePlan(ctx, plain.id, planId);
    const queued = await makeUser(ctx, 'user');
    await givePlan(ctx, queued.id, planId);
    await givePlan(ctx, queued.id, planId, { status: 'scheduled', startsAt: new Date(ctx.now() + 29 * DAY_MS), endsAt: new Date(ctx.now() + 59 * DAY_MS) });
    const syncCalls = async (token: string) => {
      meter.calls = 0;
      const events = [1, 2, 3].map(() => ({ id: randomUUID(), type: 'case_counted', at: ctx.now() - 1000, data: { caseId: randomUUID(), specialty: 'ortho' } }));
      const res = await api(ctx, token, '/v1/sync', { body: { deviceId: randomUUID(), events } });
      expect(res.status).toBe(200);
      return meter.calls;
    };
    await syncCalls(plain.token); // warm-up (caches)
    const without = await syncCalls(plain.token);
    const withQueue = await syncCalls(queued.token);
    expect(withQueue).toBe(without);
    await ctx.close();
  });

  it('a patient page charge costs about what an export does (31 to 33 calls), a repeat costs less, and the page create itself stays ONE call', async () => {
    const { ctx, planId } = await setup();
    const pageCalls = async (token: string, caseRef: string, extra: Record<string, unknown> = {}) => {
      meter.calls = 0;
      const res = await api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'patient_page', ...extra } });
      const body = res.status === 200 ? ((await res.json()) as { source: string; alreadyCharged: boolean; freePagesLeft: number }) : null;
      return { calls: meter.calls, status: res.status, source: body?.source, again: body?.alreadyCharged, left: body?.freePagesLeft };
    };
    // A free first page (a trial dentist): one call more than the trial export (31), for the setting.
    const trial = await makeUser(ctx, 'user');
    const free = await pageCalls(trial.token, randomUUID());
    expect(free).toMatchObject({ status: 200, source: 'free_page', left: 1 });
    expect(free.calls).toBe(32);
    // A repeat for the same case: nothing is written; it still has to answer with the licence card.
    const caseRef = randomUUID();
    await pageCalls(trial.token, caseRef);
    const repeat = await pageCalls(trial.token, caseRef);
    expect(repeat).toMatchObject({ status: 200, again: true, left: 0 });
    expect(repeat.calls).toBeLessThan(free.calls);

    // The free pages are used: a plan page, a wallet page and a refused page cost about what their export does (one call more, for the free-page setting; no invite-reward read).
    await ctx.db.insert(appSettings).values({ key: 'patient_page_free', value: 0 }).onConflictDoUpdate({ target: appSettings.key, set: { value: 0 } });
    const planned = await makeUser(ctx, 'user');
    await givePlan(ctx, planned.id, planId);
    const p = await pageCalls(planned.token, randomUUID());
    expect(p).toMatchObject({ status: 200, source: 'plan' });
    expect(p.calls).toBe(33);
    const wallet = await makeUser(ctx, 'user');
    await givePlan(ctx, wallet.id, planId);
    await useUp(ctx, wallet.id, 15);
    await credit(ctx, wallet.id, 5_000);
    const w = await pageCalls(wallet.token, randomUUID());
    expect(w).toMatchObject({ status: 200, source: 'wallet' });
    expect(w.calls).toBe(33);
    const broke = await makeUser(ctx, 'user');
    await givePlan(ctx, broke.id, planId);
    await useUp(ctx, broke.id, 15);
    const z = await pageCalls(broke.token, randomUUID());
    expect(z.status).toBe(402);
    expect(z.calls).toBe(15);
    expect(z.calls).toBeLessThan(45);

    // The page create (the proof is part of the one insert): ONE call, and the refused ones too.
    const post = async (token: string, proof: string) => {
      meter.calls = 0;
      const res = await ctx.app.request('/v1/patient-pages', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Charge-For': proof }, body: new Uint8Array(16).fill(1) });
      return { calls: meter.calls, status: res.status };
    };
    const paidCase = randomUUID();
    await pageCalls(planned.token, paidCase);
    expect(await post(planned.token, paidCase)).toEqual({ calls: 1, status: 201 });
    expect(await post(planned.token, randomUUID())).toEqual({ calls: 1, status: 402 });
    await ctx.close();
  });

  it('a team case charge costs what a patient page charge does (32 to 33 calls), a repeat costs less; the unchanged export pins stay as above', async () => {
    const { ctx, planId } = await setup();
    const teamCalls = async (token: string, caseRef: string) => {
      meter.calls = 0;
      const res = await api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'team_case' } });
      const body = res.status === 200 ? ((await res.json()) as { source: string; alreadyCharged: boolean; freeTeamCasesLeft: number }) : null;
      return { calls: meter.calls, status: res.status, source: body?.source, again: body?.alreadyCharged, left: body?.freeTeamCasesLeft };
    };
    // A free first team case (a trial dentist): one call more than the trial export (31), for the setting.
    const trial = await makeUser(ctx, 'user');
    const free = await teamCalls(trial.token, randomUUID());
    expect(free).toMatchObject({ status: 200, source: 'free_team', left: 1 });
    expect(free.calls).toBe(32);
    // A repeat for the same case: nothing is written; it still has to answer with the licence card.
    const caseRef = randomUUID();
    await teamCalls(trial.token, caseRef);
    const repeat = await teamCalls(trial.token, caseRef);
    expect(repeat).toMatchObject({ status: 200, again: true, left: 0 });
    expect(repeat.calls).toBeLessThan(free.calls);

    // The free ones are used up: a plan case, a wallet case and a refused one cost what the page's do (one call more than the export, for the setting).
    await ctx.db.insert(appSettings).values({ key: 'team_case_free', value: 0 }).onConflictDoUpdate({ target: appSettings.key, set: { value: 0 } });
    const planned = await makeUser(ctx, 'user');
    await givePlan(ctx, planned.id, planId);
    const p = await teamCalls(planned.token, randomUUID());
    expect(p).toMatchObject({ status: 200, source: 'plan' });
    expect(p.calls).toBe(33);
    const wallet = await makeUser(ctx, 'user');
    await givePlan(ctx, wallet.id, planId);
    await useUp(ctx, wallet.id, 15);
    await credit(ctx, wallet.id, 5_000);
    const w = await teamCalls(wallet.token, randomUUID());
    expect(w).toMatchObject({ status: 200, source: 'wallet' });
    expect(w.calls).toBe(33);
    const broke = await makeUser(ctx, 'user');
    await givePlan(ctx, broke.id, planId);
    await useUp(ctx, broke.id, 15);
    const z = await teamCalls(broke.token, randomUUID());
    expect(z.status).toBe(402);
    expect(z.calls).toBe(15);
    expect(z.calls).toBeLessThan(45);
    await ctx.close();
  });

  it('a case video charge costs what a team case charge does (32 to 33 calls), a repeat costs less, and the licence card still comes in the same single batch', async () => {
    const { ctx, planId } = await setup();
    const videoCalls = async (token: string, caseRef: string) => {
      meter.calls = 0;
      const res = await api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'video' } });
      const body = res.status === 200 ? ((await res.json()) as { source: string; alreadyCharged: boolean; freeVideosLeft: number }) : null;
      return { calls: meter.calls, status: res.status, source: body?.source, again: body?.alreadyCharged, left: body?.freeVideosLeft };
    };
    // The free first video (a trial dentist): one call more than the trial export (31), for the setting.
    const trial = await makeUser(ctx, 'user');
    const caseRef = randomUUID();
    const free = await videoCalls(trial.token, caseRef);
    expect(free).toMatchObject({ status: 200, source: 'free_video', left: 0 });
    expect(free.calls).toBe(32);
    // Making the video of the same case again: nothing is written; it still has to answer with the licence card.
    const repeat = await videoCalls(trial.token, caseRef);
    expect(repeat).toMatchObject({ status: 200, again: true, left: 0 });
    expect(repeat.calls).toBeLessThan(free.calls);

    // The free video is used up: a plan case, a wallet case and a refused one cost what the team case's do.
    await ctx.db.insert(appSettings).values({ key: 'video_free', value: 0 }).onConflictDoUpdate({ target: appSettings.key, set: { value: 0 } });
    const planned = await makeUser(ctx, 'user');
    await givePlan(ctx, planned.id, planId);
    const p = await videoCalls(planned.token, randomUUID());
    expect(p).toMatchObject({ status: 200, source: 'plan' });
    expect(p.calls).toBe(33);
    const wallet = await makeUser(ctx, 'user');
    await givePlan(ctx, wallet.id, planId);
    await useUp(ctx, wallet.id, 15);
    await credit(ctx, wallet.id, 5_000);
    const w = await videoCalls(wallet.token, randomUUID());
    expect(w).toMatchObject({ status: 200, source: 'wallet' });
    expect(w.calls).toBe(33);
    const broke = await makeUser(ctx, 'user');
    await givePlan(ctx, broke.id, planId);
    await useUp(ctx, broke.id, 15);
    const z = await videoCalls(broke.token, randomUUID());
    expect(z.status).toBe(402);
    expect(z.calls).toBe(15);
    expect(z.calls).toBeLessThan(45);
    await ctx.close();
  });
  it('a clean video charge (no free first one) costs two calls LESS than a case video (30 trial, 31 plan or wallet, 14 refused: no free-video setting to read or count), a repeat costs less, and the licence card still comes in the same single batch', async () => {
    const { ctx, planId } = await setup();
    const cleanCalls = async (token: string, caseRef: string) => {
      meter.calls = 0;
      const res = await api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'video_clean' } });
      const body = res.status === 200 ? ((await res.json()) as { source: string; alreadyCharged: boolean }) : null;
      return { calls: meter.calls, status: res.status, source: body?.source, again: body?.alreadyCharged };
    };
    // A trial dentist: the free first video does not apply, so the trial pays and the owner setting is not even read (the case video's 32, 33 and 15 become 30, 31 and 14).
    const trial = await makeUser(ctx, 'user');
    const caseRef = randomUUID();
    const first = await cleanCalls(trial.token, caseRef);
    expect(first).toMatchObject({ status: 200, source: 'trial' });
    expect(first.calls).toBe(30);
    const repeat = await cleanCalls(trial.token, caseRef);
    expect(repeat).toMatchObject({ status: 200, again: true });
    expect(repeat.calls).toBeLessThan(first.calls);

    const planned = await makeUser(ctx, 'user');
    await givePlan(ctx, planned.id, planId);
    const p = await cleanCalls(planned.token, randomUUID());
    expect(p).toMatchObject({ status: 200, source: 'plan' });
    expect(p.calls).toBe(31);
    const wallet = await makeUser(ctx, 'user');
    await givePlan(ctx, wallet.id, planId);
    await useUp(ctx, wallet.id, 15);
    await credit(ctx, wallet.id, 5_000);
    const w = await cleanCalls(wallet.token, randomUUID());
    expect(w).toMatchObject({ status: 200, source: 'wallet' });
    expect(w.calls).toBe(31);
    const broke = await makeUser(ctx, 'user');
    await givePlan(ctx, broke.id, planId);
    await useUp(ctx, broke.id, 15);
    const z = await cleanCalls(broke.token, randomUUID());
    expect(z.status).toBe(402);
    expect(z.calls).toBe(14);
    expect(z.calls).toBeLessThan(45);
    await ctx.close();
  });
});
