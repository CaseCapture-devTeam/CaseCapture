import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CreditsSettings, EngagementSettings, SyncEvent, SyncRequest } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { caseFingerprints, usageEvents } from '../db/schema.js';
import { optimistic, RETRY, runAtomic, runAtomicProbe, type BatchItem } from '../db/atomic.js';
import { getAppSettings, type AppSettings } from './settings.js';
import { getEntitlementDetail, type Entitlement } from './entitlement.js';
import { entitlementStillHolds } from './entitlementGuard.js';
import { getCreditsSettings, getEngagementSettings } from './consoleSettings.js';
import { DAY_MS } from '../lib/billingMath.js';
import { retryClock, type Clock, type RetryClock } from '../lib/clock.js';
import { canStartQueuedRenewal, chargeCaseStmts, queuedStartDeferSql, windowExpiryChargeStmts, type ChargeContext } from './quota.js';
import { noticePushStmt, runAtomicPush } from './pushNotify.js';
import { emitPush } from './pushOutbox.js';
import { startQueuedNow } from './queuedStart.js';
import { rewardGiftStmts } from './rewards.js';
import { emitNudge } from './live.js';

/** The statement that folds one event into the anonymous per-case fingerprint (null for events that do not touch it). */
function fingerprintStmt(db: Db, userId: string, event: SyncEvent, at: Date, now: Date): BatchItem<'sqlite'> | null {
  const target = [caseFingerprints.userId, caseFingerprints.caseUuid];
  switch (event.type) {
    case 'case_created': {
      const { caseId, specialty, caseTypeIndex } = event.data;
      return db
        .insert(caseFingerprints)
        .values({ userId, caseUuid: caseId, specialty, caseTypeIndex, createdAt: at, updatedAt: now })
        .onConflictDoUpdate({
          target,
          set: {
            specialty: sql`coalesce(${caseFingerprints.specialty}, excluded.specialty)`,
            caseTypeIndex: sql`coalesce(${caseFingerprints.caseTypeIndex}, excluded.case_type_index)`,
            createdAt: sql`min(${caseFingerprints.createdAt}, excluded.created_at)`,
            updatedAt: now,
          },
        });
    }
    case 'case_exported': {
      const d = event.data;
      return db
        .insert(caseFingerprints)
        .values({
          userId,
          caseUuid: d.caseId,
          specialty: d.specialty,
          caseTypeIndex: d.caseTypeIndex,
          createdAt: at,
          firstExportedAt: at,
          lastExportedAt: at,
          exportCount: 1,
          formats: [...new Set(d.formats)].sort(),
          photoCount: d.photoCount,
          slideCount: d.slideCount,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target,
          set: {
            specialty: sql`coalesce(${caseFingerprints.specialty}, excluded.specialty)`,
            caseTypeIndex: sql`coalesce(${caseFingerprints.caseTypeIndex}, excluded.case_type_index)`,
            firstExportedAt: sql`min(coalesce(${caseFingerprints.firstExportedAt}, excluded.first_exported_at), excluded.first_exported_at)`,
            exportCount: sql`${caseFingerprints.exportCount} + 1`,
            // Union of all formats ever exported.
            formats: sql`(select json_group_array(value) from (select value from json_each(${caseFingerprints.formats}) union select value from json_each(excluded.formats) order by value))`,
            // Photo/slide counts follow the most recent export.
            photoCount: sql`case when ${caseFingerprints.lastExportedAt} is null or excluded.last_exported_at >= ${caseFingerprints.lastExportedAt} then excluded.photo_count else ${caseFingerprints.photoCount} end`,
            slideCount: sql`case when ${caseFingerprints.lastExportedAt} is null or excluded.last_exported_at >= ${caseFingerprints.lastExportedAt} then excluded.slide_count else ${caseFingerprints.slideCount} end`,
            lastExportedAt: sql`max(coalesce(${caseFingerprints.lastExportedAt}, excluded.last_exported_at), excluded.last_exported_at)`,
            updatedAt: now,
          },
        });
    }
    case 'case_deleted': {
      return db
        .insert(caseFingerprints)
        .values({ userId, caseUuid: event.data.caseId, createdAt: at, deletedAt: at, updatedAt: now })
        .onConflictDoUpdate({
          target,
          set: { deletedAt: sql`coalesce(${caseFingerprints.deletedAt}, excluded.deleted_at)`, updatedAt: now },
        });
    }
    case 'case_status_changed': {
      return db
        .insert(caseFingerprints)
        .values({ userId, caseUuid: event.data.caseId, status: event.data.status, createdAt: at, updatedAt: now })
        .onConflictDoUpdate({ target, set: { status: event.data.status, updatedAt: now } });
    }
    default:
      return null;
  }
}

export interface IngestResult {
  /** Every event id received (new or already stored). */
  accepted: string[];
  /** Settings this step already loaded (the campaign delivery of the same sync reuses them instead of reading again). */
  context: { trialCases: number; pricePerCase: number; levelTiers: { id: string; minCases: number }[] | null; referralsEnabled: boolean };
  /**
   * The moment the licence card in the answer must be issued for: the request's clock, or - when this sync started a paid renewal that was waiting -
   * the start of that renewal (a hair later), so the card shows the allowance the dentist now has.
   */
  asOf: number;
}

/** Ids per `in (...)` query (D1 allows at most 100 bound values in one statement). */
const ID_CHUNK = 50;

async function existingEventIds(db: Db, userId: string, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const rows = await db
      .select({ eventId: usageEvents.eventId })
      .from(usageEvents)
      .where(and(eq(usageEvents.userId, userId), inArray(usageEvents.eventId, ids.slice(i, i + ID_CHUNK))));
    for (const r of rows) found.add(r.eventId);
  }
  return found;
}

/** One charge a sync makes, kept so it can be written again (it is idempotent: one row per case and cycle) once a paid renewal has started. */
type ChargeJob = (ctx: ChargeContext) => BatchItem<'sqlite'>[];

/** How many paid renewals one sync may start one after the other (a device that was offline for a long time can use up more than one month at once). */
const MAX_RENEWAL_STARTS_PER_SYNC = 6;

/** The phone notice of a level a charge in this batch reached (type only), read in the same batch. Put it last; only while the owner has levels on. */
const levelPush = (db: Db, userId: string, now: number) => noticePushStmt(db, { now, recipient: userId, types: ['level_reached'] });

/** The probe at the END of a batch: "the plan's cases are all used AND a paid renewal waits", as the batch left it. */
const exhaustedProbe = (db: Db, userId: string, ent: Entitlement, now: number) =>
  db.all(sql`select 1 as exhausted where ${queuedStartDeferSql(userId, ent, now)}`) as unknown as BatchItem<'sqlite'>;

/**
 * Store a batch of anonymous device events as ONE atomic batch: append to usage_events, update case fingerprints,
 * and write the quota and wallet ledgers. Only events that are new have side effects, so replaying a batch is a no-op.
 *
 * Race safety (two devices, or a retry, syncing at the same moment):
 *  - The event rows are plain INSERTs into a unique (user, event id) index. If another request stored one of the same
 *    events after we looked, the whole batch is rolled back and we start again, now skipping that event.
 *  - The quota ledger rows choose their allowance INSIDE the SQL (see `chargeCaseStmts`), counting the rows written
 *    before them in this batch, so a case can neither be charged twice (per cycle) nor push the total past the limit
 *    unnoticed. A wallet charge takes its money in the same batch and the cached balance is recomputed from the ledger.
 *  - The entitlement is read again on every attempt and the first statement of a batch that charges is a guard that it is still what is in force
 *    (`entitlementStillHolds`): a sync that was overtaken by a request that started the paid renewal, or replaced the plan, decides again from the new state.
 *
 * Reuse guard: a `case_counted` event carries the charge cycle and reason from the device. Every `case_exported` event is
 * also checked against the free window: when it comes more than `freeWindowDays` after the case's latest charge, the
 * server itself records the next cycle ('window_expired'), whatever cycle the device claimed.
 *
 * A PAID renewal waiting in the queue starts the moment the plan's own cases run out (see `startQueuedNow`), also when it is a sync that runs them out:
 * while the plan is used up and a renewal waits, a charge in the batch writes nothing (it must not be taken from a pack or the wallet, nor flagged as an
 * overage); when the batch left the plan used up with a renewal waiting, the renewal is started and the charges that were held back are written again
 * from it (they are idempotent, so the ones that were already written stay as they are). A sync of a dentist with nothing queued, or whose cases are not
 * all used, costs nothing extra: the decision is inside the one batch.
 *
 * `clock` = the request's clock (a function: read again on every attempt) or a fixed time.
 */
export async function ingestSyncBatch(db: Db, userId: string, req: SyncRequest, clock: Clock): Promise<IngestResult> {
  const settings = await getAppSettings(db);
  const credits = await getCreditsSettings(db);
  const engagement = await getEngagementSettings(db);
  const { levels, referrals } = engagement;
  const countOnCreate = settings.countRule === 'create';
  const time = retryClock(clock);

  const stored = await optimistic<{ jobs: ChargeJob[]; exhausted: boolean; now: number }>(async () => {
    const now = time.next();
    const { ent, current, timeZone } = await getEntitlementDetail(db, userId, now, settings);
    const already = await existingEventIds(db, userId, [...new Set(req.events.map((e) => e.id))]);
    // A paid renewal could start when this plan's cases run out: charges then hold back while the plan is used up with a renewal waiting.
    const startQueued = !!current && canStartQueuedRenewal(ent);
    const touched = new Date(now);
    const items: BatchItem<'sqlite'>[] = [];
    const jobs: ChargeJob[] = [];
    for (const event of req.events) {
      if (already.has(event.id)) continue;
      already.add(event.id);
      // Never trust a device clock into the future.
      const at = new Date(Math.min(event.at, now));
      items.push(db.insert(usageEvents).values({ userId, eventId: event.id, type: event.type, occurredAt: at, deviceId: req.deviceId, data: event.data }));

      const fingerprint = fingerprintStmt(db, userId, event, at, touched);
      if (fingerprint) {
        items.push(fingerprint);
        // The anonymous case row may be new or deleted: the other devices' "N cases on your other devices" may have moved.
        emitNudge(userId, 'casesElsewhere');
      }

      // Legacy path (old app versions): a charge is taken when an allowance exists, otherwise it is recorded as a flagged
      // overage. Never into a negative wallet. New app versions charge through POST /v1/charges and send no `case_counted`.
      let job: ChargeJob | null = null;
      if (event.type === 'case_created' && countOnCreate) {
        // New app versions already charged this case through POST /v1/charges (the insert is then a no-op). A case created offline is not charged here
        // without an allowance: its first export asks the server (and gets a 402 if nothing covers it).
        const input = { caseUuid: event.data.caseId, eventId: event.id, cycle: 1, reason: 'first' as const, at: at.getTime() };
        job = (c) => chargeCaseStmts(db, userId, input, { ...c, requireAllowance: true });
      } else if (event.type === 'case_counted') {
        const cycle = event.data.cycle ?? 1;
        // With "count when created", cycle 1 was charged by case_created; a later cycle is always a new charge.
        if (cycle > 1 || !countOnCreate) {
          const reason = event.data.reason ?? (cycle === 1 ? 'first' : 'photos_replaced');
          const input = { caseUuid: event.data.caseId, eventId: event.id, cycle, reason, at: at.getTime() };
          job = (c) => chargeCaseStmts(db, userId, input, c);
        }
      } else if (event.type === 'case_exported') {
        // Never trust a back-dated export beyond what the offline grace period allows.
        const checkAt = Math.max(at.getTime(), now - settings.offlineGraceDays * DAY_MS);
        const input = { caseUuid: event.data.caseId, eventId: event.id, checkAt };
        job = (c) => windowExpiryChargeStmts(db, userId, input, c);
      }
      if (job) {
        jobs.push(job);
        items.push(...job({ ent, credits, now, levels, startQueuedRenewal: startQueued }));
      }
    }
    // The weekly-goal and streak gifts the charges above earned: ONCE per batch, as the final step (nothing at all while the owner keeps them at 0).
    if (jobs.length > 0) items.push(...rewardGiftStmts(db, userId, { now, credits, engagement, timeZone }));
    // A batch that charges starts with the guard that the entitlement it read is still what is in force, and (when a renewal could start) ends with the probe.
    if (jobs.length > 0) items.unshift(entitlementStillHolds(db, userId, current, now));
    let probeIndex: number | null = null;
    if (startQueued && jobs.length > 0) {
      probeIndex = items.length;
      items.push(exhaustedProbe(db, userId, ent, now));
    }
    let pushIndex: number | null = null;
    if (levels.enabled && jobs.length > 0) {
      pushIndex = items.length;
      items.push(levelPush(db, userId, now));
    }
    const written = await runAtomicProbe(db, items, probeIndex, { onUniqueViolation: 'usage_events', extraProbeIndex: pushIndex });
    if (written.ok) emitPush(written.extra);
    return written.ok ? { jobs, exhausted: written.probe.length > 0, now } : RETRY;
  });

  const asOf = stored.exhausted ? await chargeAfterQueuedStart(db, userId, stored.jobs, { settings, credits, levels, engagement }, time, stored.now) : stored.now;

  return {
    accepted: req.events.map((e) => e.id),
    context: {
      trialCases: settings.trialCases,
      pricePerCase: credits.pricePerCase,
      levelTiers: levels.enabled ? levels.tiers.map((t) => ({ id: t.id, minCases: t.minCases })) : null,
      referralsEnabled: referrals.enabled,
    },
    asOf,
  };
}

/**
 * The batch just stored left the plan's cases all used with a paid renewal waiting. Start that renewal, then write the charges of the sync again: the ones
 * that were held back (or found the plan already gone) are now charged from the renewal, the ones already written stay (one row per case and cycle). It
 * goes on while the renewals' own cases run out too (a device that was offline for a long time), up to `MAX_RENEWAL_STARTS_PER_SYNC`; if renewals still
 * cannot be started then (somebody keeps changing the subscriptions), the charges are written as for a dentist with nothing queued, so none is ever lost.
 * Returns the moment the licence card must be issued for.
 */
async function chargeAfterQueuedStart(
  db: Db,
  userId: string,
  jobs: ChargeJob[],
  parts: { settings: AppSettings; credits: CreditsSettings; levels: ChargeContext['levels']; engagement: EngagementSettings },
  time: RetryClock,
  stored: number,
): Promise<number> {
  const { settings, credits, levels, engagement } = parts;
  let asOf = stored;
  for (let round = 0; round < MAX_RENEWAL_STARTS_PER_SYNC; round++) {
    const now = time.next();
    const { ent, current, timeZone } = await getEntitlementDetail(db, userId, now, settings);
    asOf = Math.max(asOf, now);
    const startQueued = !!current && canStartQueuedRenewal(ent);
    const items: BatchItem<'sqlite'>[] = [entitlementStillHolds(db, userId, current, now), ...jobs.flatMap((job) => job({ ent, credits, now, levels, startQueuedRenewal: startQueued })), ...rewardGiftStmts(db, userId, { now, credits, engagement, timeZone })];
    let probeIndex: number | null = null;
    if (startQueued) {
      probeIndex = items.length;
      items.push(exhaustedProbe(db, userId, ent, now));
    }
    let pushIndex: number | null = null;
    if (levels?.enabled) {
      pushIndex = items.length;
      items.push(levelPush(db, userId, now));
    }
    const written = await runAtomicProbe(db, items, probeIndex, { extraProbeIndex: pushIndex });
    if (!written.ok) continue; // the subscriptions changed under us: read them again
    emitPush(written.extra);
    if (!startQueued || written.probe.length === 0) return asOf; // everything is charged and no renewal waits for cases to run out
    const started = await startQueuedNow(db, userId, now, current!, settings, ent.trialLimit);
    if (started) {
      asOf = Math.max(asOf, started.at);
      time.atLeast(started.at);
    }
  }
  // No more starts: charge whatever is still held back the way a dentist with nothing queued would be charged.
  return optimistic(async () => {
    const now = time.next();
    const { ent, current, timeZone } = await getEntitlementDetail(db, userId, now, settings);
    const items = [entitlementStillHolds(db, userId, current, now), ...jobs.flatMap((job) => job({ ent, credits, now, levels })), ...rewardGiftStmts(db, userId, { now, credits, engagement, timeZone })];
    const done = levels?.enabled ? await runAtomicPush(db, items, levelPush(db, userId, now)) : await runAtomic(db, items);
    return done ? Math.max(asOf, now) : RETRY;
  });
}
