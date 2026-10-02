import { randomUUID } from 'node:crypto';
import { and, eq, gte } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { nextChargeSource, canCountCase, verifyLicence } from '@casecapture/shared';
import { api, json, licenceOf, submitPlanRequest, syncEvents, countedEvent } from '../test/adminHelpers.js';
import {
  chargeApi,
  chargeBody,
  credit,
  dump,
  expectOneInForceAndChained,
  fill,
  interleaver,
  ledgerOf,
  LIMIT,
  monthWithQueue,
  pay,
  approve,
  setupRace,
  subsOf,
  walletOf,
  type RaceSetup,
} from '../test/queueRaces.js';
import { adminAuditLog, appSettings, notifications, plans, quotaLedger, subscriptions } from '../db/schema.js';
import { DAY_MS, extraDaysFor } from '../lib/billingMath.js';
import { extendSubscription, grantPlan } from '../services/adminUserActions.js';
import { approveRequest } from '../services/billing.js';
import { chargeOnline } from '../services/onlineCharge.js';
import { ingestSyncBatch } from '../services/syncIngest.js';

/**
 * Two requests of the same dentist at the same moment while a paid renewal waits in the queue and the plan's cases run out. The tests here do not
 * pick one unlucky moment: they run the flow once per database call and let a competing request (another charge, an approval, a console action)
 * land right before that call, so every gap between two steps of the flow is tried. Whatever the order: one subscription in force, no hole, nothing
 * brought back to life, no paid case lost or doubled, and no case of the plan taken from the trial, a pack or the wallet.
 * Basic is given 3 cases a month (a pool of 37). The dentist has no free-trial case left, so a case that falls to the trial is visible too.
 */

const FUNDED = 50_000;
const SWEEP_TIMEOUT = 240_000;

interface Scenario<R> {
  race: RaceSetup;
  /** The flow under test. */
  main: () => Promise<R>;
  /** What lands in the middle of it. */
  competitor: () => Promise<unknown>;
  verify: (result: R) => Promise<void>;
}

/** Run the scenario once without interference (to count the flow's database calls), then once per call with the competitor landing right before it. */
async function sweep<R>(label: string, make: () => Promise<Scenario<R>>) {
  const first = await make();
  const counter = interleaver(first.race.ctx);
  counter.reset();
  await first.main();
  const total = counter.calls();
  counter.restore();
  await first.race.ctx.close();
  expect(total).toBeGreaterThan(5);

  for (let k = 1; k <= total + 2; k++) {
    const s = await make();
    const il = interleaver(s.race.ctx);
    il.armBefore(k, s.competitor);
    let result: R;
    try {
      result = await s.main();
      il.disarm();
      if (!il.fired()) await s.competitor();
      il.restore();
      await s.verify(result);
    } catch (err) {
      il.restore();
      const e = err instanceof Error ? err : new Error(String(err));
      e.message = `[${label}] competitor before database call ${k} of ${total}${il.fired() ? '' : ' (never reached: it ran after the flow)'}: ${e.message}${await dump(s.race).catch(() => '')}`;
      throw e;
    } finally {
      await s.race.ctx.close();
    }
  }
}

/** Plan cases of the dentist that count in the window of the subscription in force at the end of the scenario. */
async function usedInForce(race: RaceSetup) {
  const { ctx, dentist } = race;
  const at = ctx.now() + 60_000;
  const inForce = (await subsOf(ctx, dentist.id)).find((s) => (s.status === 'active' || s.status === 'scheduled') && s.startsAt.getTime() <= at && s.endsAt.getTime() > at);
  if (!inForce) return null;
  const rows = await ctx.db.select().from(quotaLedger).where(and(eq(quotaLedger.userId, dentist.id), eq(quotaLedger.source, 'plan'), gte(quotaLedger.countedAt, inForce.startsAt)));
  return rows.length;
}

const nothingFromElsewhere = async (race: RaceSetup) => {
  const rows = await ledgerOf(race.ctx, race.dentist.id);
  // The one trial row of the setup is all there may be besides plan rows: nothing from a pack, the wallet or a second trial case.
  expect(rows.filter((r) => r.source !== 'plan' && r.source !== 'trial')).toEqual([]);
  expect(rows.filter((r) => r.source === 'trial')).toHaveLength(1);
};

const request = (race: RaceSetup, caseRef = randomUUID()) => chargeOnline(race.ctx.db, race.dentist.id, chargeBody(caseRef), race.ctx.now());

describe('a charge and a second request, tried at every moment of the charge', () => {
  for (const used of [LIMIT, LIMIT - 1]) {
    it(
      `a second charge whose request clock is 50 ms LATER but lands first (${used} of ${LIMIT} used): both are charged from the plan, none from the trial or the wallet, no paid case lost`,
      async () => {
        await sweep(`charge vs later-clock charge, ${used}/${LIMIT} used`, async () => {
          const race = await setupRace();
          const { ctx, dentist } = race;
          await credit(ctx, dentist.id, FUNDED);
          await monthWithQueue(ctx, dentist.id, 1);
          await fill(ctx, dentist.id, used);
          ctx.advance(1000);
          return {
            race,
            // The first request read its clock when it arrived; the second one arrived 50 ms later, but its work is done first.
            main: () => chargeOnline(ctx.db, dentist.id, chargeBody(), () => ctx.now()),
            competitor: async () => {
              ctx.advance(50);
              const other = await chargeOnline(ctx.db, dentist.id, chargeBody(), ctx.now());
              expect(other).toMatchObject({ ok: true, source: 'plan' });
            },
            verify: async (result) => {
              expect(result).toMatchObject({ ok: true, source: 'plan', charged: 0 });
              ctx.advance(1000);
              await expectOneInForceAndChained(ctx, dentist.id);
              await nothingFromElsewhere(race);
              expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
              // 3 of 3 used: both new cases are in the renewal (2 used). 2 of 3 used: one finished the old month, the other is the renewal's first (1 used).
              expect(await usedInForce(race)).toBe(used === LIMIT ? 2 : 1);
              const subs = await subsOf(ctx, dentist.id);
              expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active']);
            },
          } satisfies Scenario<Awaited<ReturnType<typeof chargeOnline>>>;
        });
      },
      SWEEP_TIMEOUT,
    );
  }

  for (const [used, queued] of [
    [LIMIT, 1],
    [LIMIT, 2],
    [LIMIT - 1, 1],
    [LIMIT - 1, 2],
  ] as const) {
    it(
      `another charge at the same clock value (${used} of ${LIMIT} used, ${queued} renewal${queued > 1 ? 's' : ''} queued): the case is never taken from the wallet while the plan has a renewal behind it`,
      async () => {
        await sweep(`charge vs same-clock charge, ${used}/${LIMIT} used, ${queued} queued`, async () => {
          const race = await setupRace();
          const { ctx, dentist } = race;
          await credit(ctx, dentist.id, FUNDED);
          await monthWithQueue(ctx, dentist.id, queued);
          await fill(ctx, dentist.id, used);
          ctx.advance(1000);
          return {
            race,
            main: () => request(race),
            competitor: async () => {
              expect(await request(race)).toMatchObject({ ok: true, source: 'plan' });
            },
            verify: async (result) => {
              expect(result).toMatchObject({ ok: true, source: 'plan', charged: 0 });
              ctx.advance(1000);
              await expectOneInForceAndChained(ctx, dentist.id);
              await nothingFromElsewhere(race);
              expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
              expect(await usedInForce(race)).toBe(used === LIMIT ? 2 : 1);
            },
          } satisfies Scenario<Awaited<ReturnType<typeof chargeOnline>>>;
        });
      },
      SWEEP_TIMEOUT,
    );
  }

  for (const used of [LIMIT, LIMIT - 1]) {
    it(
      `the owner approves another renewal at that moment (${used} of ${LIMIT} used): one subscription in force, all paid renewals kept, the case charged once from the plan`,
      async () => {
        await sweep(`charge vs approval, ${used}/${LIMIT} used`, async () => {
          const race = await setupRace();
          const { ctx, owner, dentist } = race;
          await credit(ctx, dentist.id, FUNDED);
          await monthWithQueue(ctx, dentist.id, 1);
          await fill(ctx, dentist.id, used);
          ctx.advance(1000);
          const pending = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
          return {
            race,
            main: () => request(race),
            competitor: async () => {
              expect((await approve(ctx, owner.token, pending.id)).status).toBe(200);
            },
            verify: async (result) => {
              expect(result).toMatchObject({ ok: true, source: 'plan', charged: 0 });
              ctx.advance(1000);
              const subs = await expectOneInForceAndChained(ctx, dentist.id);
              // The old subscription, the paid renewal that was waiting and the one just approved: none lost, none twice.
              expect(subs).toHaveLength(3);
              expect(subs.filter((s) => s.sourceRequestId === pending.id)).toHaveLength(1);
              expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
              await nothingFromElsewhere(race);
              expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
              // 3 of 3 used: the case is the first of the renewal that took over. 2 of 3 used: the case finished the old month, the renewal that took over has none used yet.
              expect(await usedInForce(race)).toBe(used === LIMIT ? 1 : 0);
            },
          } satisfies Scenario<Awaited<ReturnType<typeof chargeOnline>>>;
        });
      },
      SWEEP_TIMEOUT,
    );
  }

  for (const action of ['cancel the renewal', 'queue another renewal', 'extend', 'give a plan now'] as const) {
    it(
      `the owner uses the console at that moment: "${action}"`,
      async () => {
        await sweep(`charge vs console "${action}"`, async () => {
          const race = await setupRace();
          const { ctx, owner, dentist } = race;
          await credit(ctx, dentist.id, FUNDED);
          const rows = await monthWithQueue(ctx, dentist.id, 1);
          await fill(ctx, dentist.id, LIMIT);
          ctx.advance(1000);
          const queued = (await subsOf(ctx, dentist.id))[1]!;
          const console = () =>
            action === 'cancel the renewal'
              ? api(ctx, owner.token, `/v1/admin/subscriptions/${queued.id}/cancel`, { body: { reason: 'refund' } })
              : action === 'queue another renewal'
                ? api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift', queue: true } })
                : action === 'extend'
                  ? api(ctx, owner.token, `/v1/admin/users/${dentist.id}/extend`, { body: { days: 5, reason: 'goodwill' } })
                  : api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift' } });
          expect(rows).toHaveLength(2);
          return {
            race,
            main: () => request(race),
            competitor: async () => {
              expect([200, 201, 409]).toContain((await console()).status);
            },
            verify: async (result) => {
              expect(result.ok).toBe(true);
              ctx.advance(1000);
              const subs = await expectOneInForceAndChained(ctx, dentist.id);
              // A refunded renewal stays refunded: never "active" again.
              if (action === 'cancel the renewal') expect(subs.filter((s) => s.id === queued.id).every((s) => s.status === 'cancelled')).toBe(true);
              // The renewal started by the charge and the one the owner queued afterwards follow each other with no hole.
              if (action === 'queue another renewal') expect(subs.filter((s) => s.status === 'active' || s.status === 'scheduled').length).toBeGreaterThanOrEqual(2);
              if (result.ok && result.source !== 'plan') expect(result.source).toBe('wallet'); // only when nothing was left to renew from
              // Unless the owner took the renewal back, there is a subscription in force at the end.
              if (action !== 'cancel the renewal') expect(await usedInForce(race)).not.toBeNull();
            },
          } satisfies Scenario<Awaited<ReturnType<typeof chargeOnline>>>;
        });
      },
      SWEEP_TIMEOUT,
    );
  }
});

describe('an approval, tried at every moment of the approval', () => {
  for (const used of [LIMIT, LIMIT - 1]) {
    it(
      `a charge starts the waiting renewal at that moment (${used} of ${LIMIT} used): the approval never re-chains a subscription that is already running`,
      async () => {
        await sweep(`approval vs charge, ${used}/${LIMIT} used`, async () => {
          const race = await setupRace();
          const { ctx, owner, dentist } = race;
          await credit(ctx, dentist.id, FUNDED);
          await monthWithQueue(ctx, dentist.id, 1);
          await fill(ctx, dentist.id, used);
          ctx.advance(1000);
          const pending = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
          const deps = { db: ctx.db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, storage: ctx.storage };
          return {
            race,
            main: () => approveRequest(deps, { actorId: owner.id, now: ctx.now() }, pending.id),
            competitor: async () => {
              expect(await request(race)).toMatchObject({ ok: true, source: 'plan' });
            },
            verify: async () => {
              ctx.advance(1000);
              const subs = await expectOneInForceAndChained(ctx, dentist.id);
              expect(subs).toHaveLength(3);
              expect(subs.filter((s) => s.sourceRequestId === pending.id)).toHaveLength(1);
              // Never two rows that claim to be running, and the queued one is still counted by the queue (status 'scheduled').
              expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
              await nothingFromElsewhere(race);
              expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
              expect(await usedInForce(race)).toBe(used === LIMIT ? 1 : 0);
            },
          } satisfies Scenario<unknown>;
        });
      },
      SWEEP_TIMEOUT,
    );
  }

  for (const action of ['extend', 'give a plan (queued behind)', 'give a plan now'] as const) {
    it(
      `the owner's "${action}" itself, with a charge that takes the last case and starts the waiting renewal landing at any moment of it`,
      async () => {
        await sweep(`console "${action}" vs charge`, async () => {
          const race = await setupRace();
          const { ctx, owner, dentist } = race;
          await credit(ctx, dentist.id, FUNDED);
          await monthWithQueue(ctx, dentist.id, 1);
          await fill(ctx, dentist.id, LIMIT - 1);
          ctx.advance(1000);
          const audit = () => ({ actorId: owner.id, now: ctx.now() });
          return {
            race,
            main: () =>
              action === 'extend'
                ? extendSubscription(ctx.db, audit(), dentist.id, 5, 'goodwill')
                : grantPlan(ctx.db, audit(), dentist.id, { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift', queue: action !== 'give a plan now' }),
            competitor: async () => {
              expect(await request(race)).toMatchObject({ ok: true, source: 'plan' });
            },
            verify: async () => {
              ctx.advance(1000);
              const subs = await expectOneInForceAndChained(ctx, dentist.id);
              // Nothing the owner gave or the dentist paid for is lost: the old subscription, the paid renewal and (for a grant) the gift.
              expect(subs).toHaveLength(action === 'extend' ? 2 : 3);
              await nothingFromElsewhere(race);
              expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
            },
          } satisfies Scenario<unknown>;
        });
      },
      SWEEP_TIMEOUT,
    );
  }

  it('a console grant (queued behind) lands at that moment: the grant and the paid renewals still follow each other with no hole', async () => {
    await sweep('approval vs queued grant', async () => {
      const race = await setupRace();
      const { ctx, owner, dentist } = race;
      await monthWithQueue(ctx, dentist.id, 1);
      await fill(ctx, dentist.id, 1);
      ctx.advance(1000);
      const pending = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
      const deps = { db: ctx.db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, storage: ctx.storage };
      return {
        race,
        main: () => approveRequest(deps, { actorId: owner.id, now: ctx.now() }, pending.id),
        competitor: async () => {
          expect((await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift', queue: true } })).status).toBe(201);
        },
        verify: async () => {
          const subs = await expectOneInForceAndChained(ctx, dentist.id);
          expect(subs).toHaveLength(4);
          expect(subs.map((s) => s.status)).toEqual(['active', 'scheduled', 'scheduled', 'scheduled']);
        },
      } satisfies Scenario<unknown>;
    });
  }, SWEEP_TIMEOUT);
});

describe('the charge that takes the last plan case starts the paid renewal in the same request', () => {
  it('the answer already carries the new allowance, so the device gates open without a wallet, a pack or a second try', async () => {
    const race = await setupRace();
    const { ctx, owner, dentist } = race;
    await pay(ctx, owner, dentist, 'monthly'); // days 0-30
    await pay(ctx, owner, dentist, 'monthly'); // queued 30-60
    ctx.advance(DAY_MS);
    // No wallet credit, no pack: a licence card that says "0 left" would make the app refuse the next export without asking the server.
    for (let i = 0; i < LIMIT - 1; i++) expect((await chargeApi(ctx, dentist.token)).status).toBe(200);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);

    ctx.advance(1000);
    const last = await chargeApi(ctx, dentist.token);
    expect(last.status).toBe(200);
    const body = await json(last);
    expect(body).toMatchObject({ source: 'plan', charged: 0 });
    expect((await subsOf(ctx, dentist.id)).map((s) => [s.status, s.endedReason])).toEqual([
      ['cancelled', 'renewed_early'],
      ['active', null],
    ]);

    // The licence card in the answer is the NEW period: a full month, nothing used, and the device decides from it.
    const licence = await verifyLicence(body.licence, ctx.config.LICENCE_PUBLIC_JWK!);
    const asOf = ctx.now() + 5;
    expect(licence.quota).toMatchObject({ monthlyLimit: LIMIT, usedThisPeriod: 0, bonusRemaining: 0, isTrial: false });
    expect(nextChargeSource(licence, 0, asOf)).toMatchObject({ source: 'plan' });
    expect(canCountCase(licence, 0, asOf)).toMatchObject({ allowed: true, remaining: LIMIT });

    // And the next export goes through (from the renewal), whatever the app does.
    ctx.advance(1000);
    expect(await json(await chargeApi(ctx, dentist.token))).toMatchObject({ source: 'plan' });
    expect(await walletOf(ctx, dentist.id)).toBe(0);
    await nothingFromElsewhere(race);
    await ctx.close();
  });

  it('a start that trips a guard right after the last case (the owner extends the plan at that very moment) is tried again from the new state: the renewal never stays queued with no case left', async () => {
    const race = await setupRace();
    const { ctx, owner, dentist } = race;
    await monthWithQueue(ctx, dentist.id, 1);
    await fill(ctx, dentist.id, LIMIT - 1);
    ctx.advance(1000);
    const il = interleaver(ctx);
    // The first write batch is the charge, the second would start the renewal: the owner extends the plan right before it.
    il.armBefore(
      2,
      async () => {
        await extendSubscription(ctx.db, { actorId: owner.id, now: ctx.now() }, dentist.id, 5, 'goodwill');
      },
      'batch',
    );
    const result = await chargeOnline(ctx.db, dentist.id, chargeBody(), () => ctx.now());
    il.restore();
    expect(il.fired()).toBe(true);
    expect(result).toMatchObject({ ok: true, source: 'plan' });
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'active']);
    ctx.advance(1000);
    await expectOneInForceAndChained(ctx, dentist.id);
    await nothingFromElsewhere(race);
    // The card the device now holds shows the renewal's fresh allowance.
    expect(result.ok && result.asOf).toBeGreaterThan(ctx.now() - 1000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ usedThisPeriod: 0, monthlyLimit: LIMIT });
    await ctx.close();
  });

  it('a yearly pool: the last pool case starts the paid renewal, which brings its own fresh pool', async () => {
    const { ctx, owner, dentist } = await setupRace();
    await pay(ctx, owner, dentist, 'yearly'); // the year, pool 37
    await pay(ctx, owner, dentist, 'yearly'); // queued behind it
    ctx.advance(40 * DAY_MS);
    await fill(ctx, dentist.id, 37 - 1);
    ctx.advance(1000);
    const last = await json(await chargeApi(ctx, dentist.token));
    expect(last).toMatchObject({ source: 'plan' });
    const licence = await verifyLicence(last.licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(licence.quota).toMatchObject({ monthlyLimit: 37, usedThisPeriod: 0, period: 'year' });
    expect(nextChargeSource(licence, 0, ctx.now() + 5)).toMatchObject({ source: 'plan' });
    expect((await subsOf(ctx, dentist.id)).map((s) => [s.status, s.poolCases])).toEqual([
      ['cancelled', 37],
      ['active', 37],
    ]);
    await ctx.close();
  });

  it('cases still left, or a long tail of extra days still to come: nothing starts early', async () => {
    const { ctx, owner, dentist } = await setupRace();
    await pay(ctx, owner, dentist, 'monthly');
    await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, 1);
    expect((await chargeApi(ctx, dentist.token)).status).toBe(200); // 2 of 3
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    await ctx.close();

    const tail = await setupRace();
    const [basic] = await tail.ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    const start = tail.ctx.now();
    // 40 days with 10 of them extra: another allowance month still comes after the first, so the renewal must wait for it.
    await tail.ctx.db.insert(subscriptions).values({ userId: tail.dentist.id, planId: basic!.id, billing: 'monthly', status: 'active', startsAt: new Date(start), endsAt: new Date(start + 40 * DAY_MS), pricePaid: 30_000, extraDays: 10 });
    await pay(tail.ctx, tail.owner, tail.dentist, 'monthly');
    tail.ctx.advance(DAY_MS);
    await fill(tail.ctx, tail.dentist.id, LIMIT - 1);
    tail.ctx.advance(1000);
    expect((await chargeApi(tail.ctx, tail.dentist.token)).status).toBe(200);
    expect((await subsOf(tail.ctx, tail.dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    await tail.ctx.close();
  });
});

describe('POST /v1/sync with a paid renewal waiting', () => {
  /** The owner counts a case when it is created (the app then also sends `case_created`). */
  const countOnCreate = (race: RaceSetup) => race.ctx.db.update(appSettings).set({ value: 'create' }).where(eq(appSettings.key, 'count_rule'));
  const exportedAt = (ctx: RaceSetup['ctx'], caseId: string) => ({
    type: 'case_exported',
    at: ctx.now() - 1000,
    data: { caseId, specialty: 'ortho', caseTypeIndex: 1, formats: ['pptx'], slideCount: 5, photoCount: 10 },
  });

  it('a case created offline and synced when the plan is used up: the renewal starts and the case comes from it, not from the wallet', async () => {
    const race = await setupRace();
    const { ctx, dentist } = race;
    await credit(ctx, dentist.id, FUNDED);
    await monthWithQueue(ctx, dentist.id, 2);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    await countOnCreate(race);
    const res = await syncEvents(ctx, dentist.token, [{ type: 'case_created', data: { caseId: randomUUID(), specialty: 'ortho', caseTypeIndex: 1 } }]);
    expect(res.status).toBe(200);
    expect((await ledgerOf(ctx, dentist.id)).map((r) => r.source)).toEqual(['trial', 'plan', 'plan', 'plan', 'plan']);
    expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    await expectOneInForceAndChained(ctx, dentist.id, ctx.now() + 5);
    // The licence in the sync answer is already the new period.
    const licence = await verifyLicence((await json(res)).licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(licence.quota).toMatchObject({ usedThisPeriod: 1, monthlyLimit: LIMIT });
    expect(nextChargeSource(licence, 0, ctx.now() + 5)).toMatchObject({ source: 'plan' });
    await ctx.close();
  });

  it('an old app version counting a case (case_counted) when the plan is used up: the renewal starts and pays', async () => {
    const race = await setupRace();
    const { ctx, dentist } = race;
    await credit(ctx, dentist.id, FUNDED);
    await monthWithQueue(ctx, dentist.id, 1);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    expect((await syncEvents(ctx, dentist.token, [countedEvent()])).status).toBe(200);
    expect((await ledgerOf(ctx, dentist.id)).map((r) => r.source)).toEqual(['trial', 'plan', 'plan', 'plan', 'plan']);
    expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'active']);
    await ctx.close();
  });

  it('the sync that takes the plan\'s LAST case starts the renewal, and its answer carries the fresh allowance (no wallet, no pack)', async () => {
    const race = await setupRace();
    const { ctx, dentist } = race;
    await monthWithQueue(ctx, dentist.id, 1);
    await fill(ctx, dentist.id, LIMIT - 1);
    ctx.advance(1000);
    const res = await syncEvents(ctx, dentist.token, [countedEvent()]);
    expect(res.status).toBe(200);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'active']);
    const licence = await verifyLicence((await json(res)).licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(licence.quota).toMatchObject({ usedThisPeriod: 0, monthlyLimit: LIMIT, bonusRemaining: 0 });
    expect(nextChargeSource(licence, 0, ctx.now() + 5)).toMatchObject({ source: 'plan' });
    await ctx.close();
  });

  it('a device syncs several cases in one go and the plan runs out in the middle (and so does the renewal): every case is charged to a plan, the wallet is untouched', async () => {
    const race = await setupRace();
    const { ctx, dentist } = race;
    await credit(ctx, dentist.id, FUNDED);
    await monthWithQueue(ctx, dentist.id, 2);
    await fill(ctx, dentist.id, LIMIT - 1); // one case left in the old month
    ctx.advance(1000);
    const res = await syncEvents(ctx, dentist.token, [countedEvent(), countedEvent(), countedEvent(), countedEvent()]);
    expect(res.status).toBe(200);
    const rows = await ledgerOf(ctx, dentist.id);
    // The 4 new cases: 1 finishes the old month, the next 3 are the whole first renewal, whose last case starts the second renewal.
    expect(rows.map((r) => r.source)).toEqual(['trial', ...Array(LIMIT - 1 + 4).fill('plan')]);
    expect(rows.every((r) => r.charged === 0)).toBe(true);
    expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'cancelled', 'active']);
    ctx.advance(1000);
    await expectOneInForceAndChained(ctx, dentist.id);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ usedThisPeriod: 0, monthlyLimit: LIMIT });
    expect(await usedInForce(race)).toBe(0);
    await ctx.close();
  });

  it('a case exported after its free window is over (a new charge, "window_expired") is taken from the renewal when the plan is used up', async () => {
    const race = await setupRace();
    const { ctx, dentist } = race;
    await credit(ctx, dentist.id, FUNDED);
    await monthWithQueue(ctx, dentist.id, 1);
    const caseId = randomUUID();
    // The case was charged 40 days ago (its free window of 30 days is over); today the plan's cases run out.
    await ctx.db.insert(quotaLedger).values({ userId: dentist.id, caseUuid: caseId, eventId: randomUUID(), source: 'plan', countedAt: new Date(ctx.now() - 40 * DAY_MS), eventAt: new Date(ctx.now() - 40 * DAY_MS), cycle: 1, reason: 'first' });
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    const res = await syncEvents(ctx, dentist.token, [exportedAt(ctx, caseId)]);
    expect(res.status).toBe(200);
    const rows = (await ledgerOf(ctx, dentist.id)).filter((r) => r.caseUuid === caseId);
    expect(rows.map((r) => [r.cycle, r.source, r.reason])).toEqual([
      [1, 'plan', 'first'],
      [2, 'plan', 'window_expired'],
    ]);
    expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'active']);
    await ctx.close();
  });

  it('the same events synced twice charge once and start the renewal once', async () => {
    const race = await setupRace();
    const { ctx, dentist } = race;
    await monthWithQueue(ctx, dentist.id, 1);
    await fill(ctx, dentist.id, LIMIT - 1);
    ctx.advance(1000);
    const body = { deviceId: randomUUID(), events: [{ id: randomUUID(), type: 'case_counted', at: ctx.now() - 1000, data: { caseId: randomUUID(), specialty: 'ortho' } }] } as never;
    await ingestSyncBatch(ctx.db, dentist.id, body, ctx.now());
    ctx.advance(1000);
    await ingestSyncBatch(ctx.db, dentist.id, body, ctx.now());
    expect((await ledgerOf(ctx, dentist.id)).filter((r) => r.source === 'plan')).toHaveLength(LIMIT);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['cancelled', 'active']);
    expect(await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'subscription.queued_started'))).toHaveLength(1);
    await ctx.close();
  });

  it('events that charge nothing (a created case when the owner counts at export) change nothing about the renewal', async () => {
    const race = await setupRace();
    const { ctx, dentist } = race;
    await monthWithQueue(ctx, dentist.id, 1);
    await fill(ctx, dentist.id, LIMIT);
    ctx.advance(1000);
    // Count rule 'export' (the default): a created case is not charged by sync.
    const res = await syncEvents(ctx, dentist.token, [{ type: 'case_created', data: { caseId: randomUUID(), specialty: 'ortho', caseTypeIndex: 1 } }]);
    expect(res.status).toBe(200);
    expect((await subsOf(ctx, dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    expect((await ledgerOf(ctx, dentist.id)).filter((r) => r.source === 'plan')).toHaveLength(LIMIT);
    await ctx.close();
  });

  it(
    'a sync (several cases, the plan runs out in the middle) and a charge at the same moment, tried at every moment of the sync: every case is charged to a plan, none to the wallet, one subscription in force',
    async () => {
      await sweep('sync vs charge', async () => {
        const race = await setupRace();
        const { ctx, dentist } = race;
        await credit(ctx, dentist.id, FUNDED);
        await monthWithQueue(ctx, dentist.id, 2);
        await fill(ctx, dentist.id, LIMIT - 1);
        ctx.advance(1000);
        const syncBody = () => ({ deviceId: randomUUID(), events: [1, 2].map(() => ({ id: randomUUID(), type: 'case_counted', at: ctx.now() - 1000, data: { caseId: randomUUID(), specialty: 'ortho' } })) }) as never;
        return {
          race,
          main: () => ingestSyncBatch(ctx.db, dentist.id, syncBody(), () => ctx.now()),
          competitor: async () => {
            ctx.advance(30);
            expect(await chargeOnline(ctx.db, dentist.id, chargeBody(), ctx.now())).toMatchObject({ ok: true, source: 'plan' });
          },
          verify: async () => {
            ctx.advance(1000);
            await expectOneInForceAndChained(ctx, dentist.id);
            const rows = await ledgerOf(ctx, dentist.id);
            // 2 filled + 2 synced + 1 charged, all from a plan: the trial row of the setup is the only other one.
            expect(rows.map((r) => r.source)).toEqual(['trial', ...Array(LIMIT - 1 + 3).fill('plan')]);
            expect(await walletOf(ctx, dentist.id)).toBe(FUNDED);
            // 1 of the 3 new cases finished the old month, the other 2 are the renewal's first two.
            expect(await usedInForce(race)).toBe(2);
          },
        } satisfies Scenario<unknown>;
      });
    },
    SWEEP_TIMEOUT,
  );
});

describe('an approval that starts a subscription right after a case was counted', () => {
  it('starts it a millisecond after the case: the case belongs to the plan before and does not count again in the new one', async () => {
    const { ctx, owner, dentist } = await setupRace();
    await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(DAY_MS);
    // Three cases counted in the very same millisecond as the approval that finds them all used up (a frozen clock): an early renewal.
    for (let i = 0; i < LIMIT; i++) expect((await chargeApi(ctx, dentist.token)).status).toBe(200);
    const lastCaseAt = ctx.now();
    const request = await submitPlanRequest(ctx, dentist.token, 'basic', 'monthly');
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const subs = await subsOf(ctx, dentist.id);
    expect(subs.map((s) => [s.status, s.endedReason])).toEqual([
      ['cancelled', 'renewed_early'],
      ['active', null],
    ]);
    expect(subs[1]!.startsAt.getTime()).toBe(lastCaseAt + 1);
    expect(subs[0]!.endsAt.getTime()).toBe(lastCaseAt + 1);
    ctx.advance(1000);
    expect((await licenceOf(ctx, dentist.token)).quota).toMatchObject({ usedThisPeriod: 0, monthlyLimit: LIMIT, periodStart: lastCaseAt + 1 });
    await ctx.close();
  });

  it('an owner action right after a renewal started, with a clock a little behind it, decides as of the renewal and never starts a second subscription on top of it', async () => {
    const race = await setupRace();
    const { ctx, owner, dentist } = race;
    await monthWithQueue(ctx, dentist.id, 1);
    await fill(ctx, dentist.id, LIMIT - 1);
    ctx.advance(1000);
    const behind = ctx.now();
    expect(await request(race)).toMatchObject({ ok: true, source: 'plan' }); // the last case: the renewal starts a millisecond later
    // The owner's request carries the clock it was received with: BEHIND the renewal's start.
    const res = await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/grant-plan`, { body: { planCode: 'basic', billing: 'monthly', days: 30, reason: 'gift', queue: true } });
    expect(res.status).toBe(201);
    expect(ctx.now()).toBe(behind);
    const subs = await expectOneInForceAndChained(ctx, dentist.id, ctx.now() + 5);
    expect(subs.map((s) => s.status)).toEqual(['cancelled', 'active', 'scheduled']);
    await ctx.close();
  });
});

describe('upgrading out of a yearly pool while a case is charged', () => {
  it('a case charged between the read and the write of the approval: the batch starts again and the credit is for the cases that are really left', async () => {
    const race = await setupRace({ limit: 3, bonus: 0 }); // a pool of 36
    const { ctx, owner, dentist } = race;
    await pay(ctx, owner, dentist, 'yearly');
    ctx.advance(10 * DAY_MS);
    await fill(ctx, dentist.id, 29); // 7 left: far fewer than the 355 days left would suggest, so the cases decide the credit
    ctx.advance(1000);
    const pending = await submitPlanRequest(ctx, dentist.token, 'pro', 'monthly');
    const il = interleaver(ctx);
    // The dentist's device charges one more case right before the approval's first write.
    il.armBefore(
      1,
      async () => {
        expect(await request(race)).toMatchObject({ ok: true, source: 'plan' });
      },
      'batch',
    );
    const deps = { db: ctx.db, mailer: ctx.mailer, config: ctx.config, now: ctx.now, storage: ctx.storage };
    await approveRequest(deps, { actorId: owner.id, now: ctx.now() }, pending.id);
    il.restore();
    expect(il.fired()).toBe(true);

    const subs = await subsOf(ctx, dentist.id);
    const old = subs.find((s) => s.endedReason === 'upgraded')!;
    const upgraded = subs.find((s) => s.status === 'active')!;
    const [pro] = await ctx.db.select().from(plans).where(eq(plans.code, 'pro'));
    const credit = (left: number) => extraDaysFor({ pricePaid: old.pricePaid, startsAt: old.startsAt.getTime(), endsAt: old.startsAt.getTime() + 365 * DAY_MS, pool: { cases: 36, left } }, pro!.priceMonthly, 'monthly', upgraded.startsAt.getTime());
    expect(old.poolCases).toBe(36);
    expect(upgraded.extraDays).toBe(credit(36 - 30)); // 6 cases left now (29 + the one just charged = 30 used), not the 7 that were left when the approval read
    expect(credit(6)).not.toBe(credit(7));
    await ctx.close();
  });
});

describe('what the email promises about the start', () => {
  it('"or as soon as the cases are used up" is said only when the server would really start it then (not for a plan with a long tail of extra days)', async () => {
    const { ctx, owner, dentist } = await setupRace();
    // A normal monthly plan with cases left: the promise holds.
    await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(DAY_MS);
    await pay(ctx, owner, dentist, 'monthly');
    expect(ctx.mailer.lastTo(dentist.email)!.text).toContain('or as soon as the cases of your current plan are used up');
    await ctx.close();

    // 40 days with 10 of them extra: another allowance month still comes after the first, so a renewal waits for it (it is NOT started when the cases run out).
    const tail = await setupRace();
    const [basic] = await tail.ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    const start = tail.ctx.now();
    await tail.ctx.db.insert(subscriptions).values({ userId: tail.dentist.id, planId: basic!.id, billing: 'monthly', status: 'active', startsAt: new Date(start), endsAt: new Date(start + 40 * DAY_MS), pricePaid: 30_000, extraDays: 10 });
    tail.ctx.advance(DAY_MS);
    await fill(tail.ctx, tail.dentist.id, LIMIT);
    tail.ctx.advance(1000);
    const req = await submitPlanRequest(tail.ctx, tail.dentist.token, 'basic', 'monthly');
    expect((await approve(tail.ctx, tail.owner.token, req.id)).status).toBe(200);
    expect((await subsOf(tail.ctx, tail.dentist.id)).map((s) => s.status)).toEqual(['active', 'scheduled']);
    const mail = tail.ctx.mailer.lastTo(tail.dentist.email)!.text;
    expect(mail).not.toContain('as soon as the cases');
    expect(mail).toContain('when your current plan ends');
    await tail.ctx.close();
  });
});

describe('what the owner and the dentist are told', () => {
  it('a renewal that starts because the cases ran out writes an audit row and a notice (and none when it simply waits)', async () => {
    const { ctx, owner, dentist } = await setupRace();
    await pay(ctx, owner, dentist, 'monthly');
    await pay(ctx, owner, dentist, 'monthly');
    ctx.advance(DAY_MS);
    await fill(ctx, dentist.id, LIMIT - 1);
    expect((await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'subscription.queued_started')))).toHaveLength(0);
    ctx.advance(1000);
    expect((await chargeApi(ctx, dentist.token)).status).toBe(200);
    expect((await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'subscription.queued_started')))).toHaveLength(1);
    const notes = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => (n.data as { startedFromQueue?: boolean }).startedFromQueue === true);
    expect(notes).toHaveLength(1);
    await ctx.close();
  });
});
