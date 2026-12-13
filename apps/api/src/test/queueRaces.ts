import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS } from '@casecapture/shared';
import type { TestContext } from './helpers.js';
import { createTestContext } from './helpers.js';
import { api, makeUser, submitPlanRequest, type TestUser } from './adminHelpers.js';
import { appSettings, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { syncBalanceStmt } from '../services/quota.js';

/**
 * Helpers for the tests that pit two requests of the same dentist against each other (a charge, an approval, a console action, a sync) while a paid
 * renewal waits in the queue. Basic is given 3 cases a month and a yearly bonus of 1 here (a pool of 37), loyalty gifts are off, and the dentist
 * has NO free-trial case left and (unless a test funds it) an empty wallet, so a case that falls to the trial or the wallet instead of the plan is visible.
 */

export const LIMIT = 3;
export const POOL = LIMIT * 12 + 1;

export interface RaceSetup {
  ctx: TestContext;
  owner: TestUser;
  dentist: TestUser;
  /** The clock when the setup was made: `dump` shows times relative to it. */
  t0: number;
}

export async function setupRace(opts: { limit?: number | null; bonus?: number; trialLeft?: boolean } = {}): Promise<RaceSetup> {
  const ctx = await createTestContext();
  await ctx.db.update(plans).set({ casesPerMonth: opts.limit === undefined ? LIMIT : opts.limit, yearlyBonusCases: opts.bonus ?? 1 }).where(eq(plans.code, 'basic'));
  await ctx.db.insert(appSettings).values({ key: 'engagement', value: { ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { ...DEFAULT_ENGAGEMENT_SETTINGS.levels, enabled: false } } });
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
  if (!opts.trialLeft) {
    await ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'trial', countedAt: new Date(ctx.now() - 5000), cycle: 1, reason: 'first' });
  }
  return { ctx, owner, dentist, t0: ctx.now() };
}

export const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
export const chargeBody = (caseRef = randomUUID()) => ({ caseRef, cycle: 1, reason: 'first' }) as const;
export const chargeApi = (ctx: TestContext, token: string, caseRef = randomUUID()) => api(ctx, token, '/v1/charges', { body: chargeBody(caseRef) });

/** Pay and approve a plan (it starts now when the dentist has nothing, otherwise it queues behind what they have). */
export async function pay(ctx: TestContext, owner: TestUser, dentist: TestUser, billing = 'monthly', planCode = 'basic') {
  const req = await submitPlanRequest(ctx, dentist.token, planCode, billing);
  expect((await approve(ctx, owner.token, req.id)).status).toBe(200);
  return req;
}

/** `n` plan cases in the ledger just before now (what charges would have written). */
export async function fill(ctx: TestContext, userId: string, n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ userId, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(ctx.now() - 1000 + i), cycle: 1, reason: 'first' }));
  for (let i = 0; i < rows.length; i += 50) await ctx.db.insert(quotaLedger).values(rows.slice(i, i + 50));
}

export async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

export const subsOf = (ctx: TestContext, userId: string) => ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).orderBy(asc(subscriptions.startsAt));
export const walletOf = async (ctx: TestContext, userId: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;
export const ledgerOf = (ctx: TestContext, userId: string) => ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId)).orderBy(asc(quotaLedger.countedAt));

/** A dentist on Basic (monthly, 30 days from `start`) with `queued` paid renewals behind it, inserted straight into the database (no payment flow). */
export async function monthWithQueue(ctx: TestContext, userId: string, queued: number, opts: { start?: number; billing?: 'monthly' | 'yearly'; pool?: number | null } = {}) {
  const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
  const start = opts.start ?? ctx.now() - DAY_MS;
  const billing = opts.billing ?? 'monthly';
  const length = (billing === 'yearly' ? 365 : 30) * DAY_MS;
  const rows: (typeof subscriptions.$inferInsert)[] = [
    { userId, planId: basic!.id, billing, status: 'active', source: 'payment', startsAt: new Date(start), endsAt: new Date(start + length), pricePaid: 10_000, poolCases: opts.pool ?? null },
  ];
  for (let i = 1; i <= queued; i++) {
    rows.push({ userId, planId: basic!.id, billing: 'monthly', status: 'scheduled', source: 'payment', startsAt: new Date(start + length + (i - 1) * 30 * DAY_MS), endsAt: new Date(start + length + i * 30 * DAY_MS), pricePaid: 10_000 });
  }
  await ctx.db.insert(subscriptions).values(rows);
  return rows;
}

/**
 * What must hold whatever order two requests of the same dentist ran in: ONE subscription in force (once every start has arrived), never two
 * 'active' rows, the live ones follow each other without a gap or an overlap, a subscription that was ended to make room for the next hands over exactly
 * at the next one's start, and nothing is "active" that has not started or was ended on purpose (a refund brought back to life).
 */
export async function expectOneInForceAndChained(ctx: TestContext, userId: string, at = ctx.now() + 60_000) {
  const subs = await subsOf(ctx, userId);
  const live = subs.filter((s) => s.status === 'active' || s.status === 'scheduled');
  expect(subs.filter((s) => s.status === 'active').length).toBeLessThanOrEqual(1);
  expect(live.filter((s) => s.startsAt.getTime() <= at && s.endsAt.getTime() > at).length).toBeLessThanOrEqual(1);
  for (let i = 1; i < live.length; i++) expect(live[i]!.startsAt.getTime(), `live[${i}] follows live[${i - 1}]`).toBe(live[i - 1]!.endsAt.getTime());
  for (const s of subs) {
    if (s.status === 'active') expect(s.endedReason, 'an ended subscription must not be active again').toBeNull();
    if (s.status === 'active') expect(s.startsAt.getTime()).toBeLessThanOrEqual(at);
  }
  // A subscription ended early hands over exactly when its successor starts (no hole where the dentist falls back to the trial). The successor may itself
  // have been replaced or refunded since, but then it is still the row that starts at that moment.
  for (const e of subs.filter((x) => x.endedReason === 'renewed_early')) {
    expect(subs.some((x) => x.id !== e.id && x.startsAt.getTime() === e.endsAt.getTime()), 'something starts exactly when the early-ended subscription ended').toBe(true);
  }
  return subs;
}

/** What the subscriptions and the plan cases of a dentist look like, in ms from the start of the setup (for the message of a failed check). */
export async function dump(race: Pick<RaceSetup, 'ctx' | 't0'> & { dentist: { id: string } }): Promise<string> {
  const rel = (d: Date | null) => (d ? d.getTime() - race.t0 : null);
  const subs = (await subsOf(race.ctx, race.dentist.id)).map((s) => `${s.status}[${rel(s.startsAt)}..${rel(s.endsAt)}]${s.endedReason ? '/' + s.endedReason : ''}`);
  const rows = (await ledgerOf(race.ctx, race.dentist.id)).map((r) => `${r.source}@${rel(r.countedAt)}`);
  return `
  subscriptions: ${subs.join(' ')}
  ledger: ${rows.join(' ')}
  now: ${race.ctx.now() - race.t0}`;
}

type Client = { execute: (...a: unknown[]) => Promise<unknown>; batch: (...a: unknown[]) => Promise<unknown> };

export interface Interleaver {
  /**
   * Run `competitor` right before the `n`-th database call (1-based) made from now on by anything except the competitor itself, counting from the
   * moment this is called. `kind: 'batch'` counts only write batches. Whatever the competitor does goes through the same database, so its writes land
   * exactly between two steps of the flow under test, like a second request would.
   */
  armBefore(n: number, competitor: () => Promise<unknown>, kind?: 'any' | 'batch'): void;
  /** Did the competitor run? */
  fired(): boolean;
  /** The flow under test is over: a competitor that did not run yet must not run any more (the checks that follow use the database too). */
  disarm(): void;
  /** Database calls of the flow under test since the last `armBefore`/`reset` (the competitor's own calls are not counted). */
  calls(): number;
  reset(): void;
  restore(): void;
}

/** Hook the database client of a test context so a competing request can be injected before any single database call of the flow under test. */
export function interleaver(ctx: TestContext): Interleaver {
  const client = (ctx.db as unknown as { $client: Client }).$client;
  const execute = client.execute.bind(client);
  const batch = client.batch.bind(client);
  let count = 0;
  let batches = 0;
  let armed: { at: number; kind: 'any' | 'batch'; run: () => Promise<unknown> } | null = null;
  let didFire = false;
  let busy = false;

  const before = async (isBatch: boolean) => {
    if (busy) return;
    count += 1;
    if (isBatch) batches += 1;
    if (!armed) return;
    const reached = armed.kind === 'batch' ? isBatch && batches === armed.at : count === armed.at;
    if (!reached) return;
    const run = armed.run;
    armed = null;
    didFire = true;
    busy = true;
    try {
      await run();
    } finally {
      busy = false;
    }
  };
  client.execute = async (...args: unknown[]) => {
    await before(false);
    return execute(...args);
  };
  client.batch = async (...args: unknown[]) => {
    await before(true);
    return batch(...args);
  };
  return {
    armBefore(n, competitor, kind = 'any') {
      count = 0;
      batches = 0;
      didFire = false;
      armed = { at: n, kind, run: competitor };
    },
    fired: () => didFire,
    disarm() {
      armed = null;
    },
    calls: () => count,
    reset() {
      count = 0;
      batches = 0;
      armed = null;
      didFire = false;
    },
    restore() {
      client.execute = execute;
      client.batch = batch;
    },
  };
}
