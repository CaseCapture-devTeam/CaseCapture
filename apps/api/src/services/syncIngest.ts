import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SyncEvent, SyncRequest } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { caseFingerprints, usageEvents } from '../db/schema.js';
import { optimistic, RETRY, runAtomic, type BatchItem } from '../db/atomic.js';
import { getAppSettings } from './settings.js';
import { getEntitlement, type Entitlement } from './entitlement.js';
import { countCaseStmt } from './quota.js';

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
 * and write the quota ledger. Only events that are new have side effects, so replaying a batch is a no-op.
 *
 * Race safety (two devices, or a retry, syncing at the same moment):
 *  - The event rows are plain INSERTs into a unique (user, event id) index. If another request stored one of the same
 *    events after we looked, the whole batch is rolled back and we start again, now skipping that event.
 *  - The quota ledger rows choose their allowance INSIDE the SQL (see `countCaseStmt`), counting the rows written
 *    before them in this batch, so a case can neither be counted twice nor push the total past the limit unnoticed.
 */
export async function ingestSyncBatch(db: Db, userId: string, req: SyncRequest, now: number): Promise<IngestResult> {
  const settings = await getAppSettings(db);
  const ent: Entitlement = await getEntitlement(db, userId, now, settings);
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

      if ((event.type === 'case_counted' && !countOnCreate) || (event.type === 'case_created' && countOnCreate)) {
        items.push(countCaseStmt(db, userId, { caseUuid: event.data.caseId, eventId: event.id }, ent, now));
      }
    }
    const done = await runAtomic(db, items, { onUniqueViolation: 'usage_events' });
    return done ? true : RETRY;
  });

  return { accepted: req.events.map((e) => e.id) };
}
