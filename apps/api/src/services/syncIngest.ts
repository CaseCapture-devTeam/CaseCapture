import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SyncEvent, SyncRequest } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { caseFingerprints, usageEvents } from '../db/schema.js';
import { optimistic, RETRY, runAtomic, type BatchItem } from '../db/atomic.js';
import { getAppSettings } from './settings.js';
import { getEntitlement, type Entitlement } from './entitlement.js';
import { getCreditsSettings, getEngagementSettings } from './consoleSettings.js';
import { DAY_MS } from '../lib/billingMath.js';
import { chargeCaseStmts, windowExpiryChargeStmts, type ChargeContext } from './quota.js';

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
 *
 * Reuse guard: a `case_counted` event carries the charge cycle and reason from the device. Every `case_exported` event is
 * also checked against the free window: when it comes more than `freeWindowDays` after the case's latest charge, the
 * server itself records the next cycle ('window_expired'), whatever cycle the device claimed.
 */
export async function ingestSyncBatch(db: Db, userId: string, req: SyncRequest, now: number): Promise<IngestResult> {
  const settings = await getAppSettings(db);
  const ent: Entitlement = await getEntitlement(db, userId, now, settings);
  const credits = await getCreditsSettings(db);
  const { levels, referrals } = await getEngagementSettings(db);
  const countOnCreate = settings.countRule === 'create';
  const touched = new Date();

  await optimistic<true>(async () => {
    const already = await existingEventIds(db, userId, [...new Set(req.events.map((e) => e.id))]);
    const items: BatchItem<'sqlite'>[] = [];
    for (const event of req.events) {
      if (already.has(event.id)) continue;
      already.add(event.id);
      // Never trust a device clock into the future.
      const at = new Date(Math.min(event.at, now));
      items.push(db.insert(usageEvents).values({ userId, eventId: event.id, type: event.type, occurredAt: at, deviceId: req.deviceId, data: event.data }));

      const fingerprint = fingerprintStmt(db, userId, event, at, touched);
      if (fingerprint) items.push(fingerprint);

      // Legacy path (old app versions): a charge is taken when an allowance exists, otherwise it is recorded as a flagged
      // overage. Never into a negative wallet. New app versions charge through POST /v1/charges and send no `case_counted`.
      const ctx: ChargeContext = { ent, credits, now, levels };
      if (event.type === 'case_created' && countOnCreate) {
        // New app versions already charged this case through POST /v1/charges (the insert is then a no-op). A case created
        // offline is not charged here without an allowance: its first export asks the server (and gets a 402 if nothing covers it).
        items.push(...chargeCaseStmts(db, userId, { caseUuid: event.data.caseId, eventId: event.id, cycle: 1, reason: 'first', at: at.getTime() }, { ...ctx, requireAllowance: true }));
      } else if (event.type === 'case_counted') {
        const cycle = event.data.cycle ?? 1;
        // With "count when created", cycle 1 was charged by case_created; a later cycle is always a new charge.
        if (cycle > 1 || !countOnCreate) {
          const reason = event.data.reason ?? (cycle === 1 ? 'first' : 'photos_replaced');
          items.push(...chargeCaseStmts(db, userId, { caseUuid: event.data.caseId, eventId: event.id, cycle, reason, at: at.getTime() }, ctx));
        }
      } else if (event.type === 'case_exported') {
        // Never trust a back-dated export beyond what the offline grace period allows.
        const checkAt = Math.max(at.getTime(), now - settings.offlineGraceDays * DAY_MS);
        items.push(...windowExpiryChargeStmts(db, userId, { caseUuid: event.data.caseId, eventId: event.id, checkAt }, ctx));
      }
    }
    const done = await runAtomic(db, items, { onUniqueViolation: 'usage_events' });
    return done ? true : RETRY;
  });

  return {
    accepted: req.events.map((e) => e.id),
    context: {
      trialCases: settings.trialCases,
      pricePerCase: credits.pricePerCase,
      levelTiers: levels.enabled ? levels.tiers.map((t) => ({ id: t.id, minCases: t.minCases })) : null,
      referralsEnabled: referrals.enabled,
    },
  };
}
