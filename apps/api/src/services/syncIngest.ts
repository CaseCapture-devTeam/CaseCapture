import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { SyncEvent, SyncRequest } from '@casecapture/shared';
import type { Db, DbExecutor } from '../db/client.js';
import type * as schema from '../db/schema.js';
import { caseFingerprints, usageEvents } from '../db/schema.js';
import { getAppSettings } from './settings.js';
import { getEntitlement, type Entitlement } from './entitlement.js';
import { recordCountedCase } from './quota.js';

type Tx = DbExecutor;

async function touchFingerprint(tx: Tx, userId: string, event: SyncEvent, at: Date): Promise<void> {
  const target = [caseFingerprints.userId, caseFingerprints.caseUuid];
  const now = new Date();
  switch (event.type) {
    case 'case_created': {
      const { caseId, specialty, caseTypeIndex } = event.data;
      await tx
        .insert(caseFingerprints)
        .values({ userId, caseUuid: caseId, specialty, caseTypeIndex, createdAt: at, updatedAt: now })
        .onConflictDoUpdate({
          target,
          set: {
            specialty: sql`coalesce(${caseFingerprints.specialty}, excluded.specialty)`,
            caseTypeIndex: sql`coalesce(${caseFingerprints.caseTypeIndex}, excluded.case_type_index)`,
            createdAt: sql`least(${caseFingerprints.createdAt}, excluded.created_at)`,
            updatedAt: now,
          },
        });
      return;
    }
    case 'case_exported': {
      const d = event.data;
      await tx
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
            firstExportedAt: sql`least(coalesce(${caseFingerprints.firstExportedAt}, excluded.first_exported_at), excluded.first_exported_at)`,
            exportCount: sql`${caseFingerprints.exportCount} + 1`,
            // Union of all formats ever exported.
            formats: sql`(select coalesce(array_agg(distinct f order by f), array[]::text[]) from unnest(${caseFingerprints.formats} || excluded.formats) as f)`,
            // Photo/slide counts follow the most recent export.
            photoCount: sql`case when ${caseFingerprints.lastExportedAt} is null or excluded.last_exported_at >= ${caseFingerprints.lastExportedAt} then excluded.photo_count else ${caseFingerprints.photoCount} end`,
            slideCount: sql`case when ${caseFingerprints.lastExportedAt} is null or excluded.last_exported_at >= ${caseFingerprints.lastExportedAt} then excluded.slide_count else ${caseFingerprints.slideCount} end`,
            lastExportedAt: sql`greatest(coalesce(${caseFingerprints.lastExportedAt}, excluded.last_exported_at), excluded.last_exported_at)`,
            updatedAt: now,
          },
        });
      return;
    }
    case 'case_deleted': {
      await tx
        .insert(caseFingerprints)
        .values({ userId, caseUuid: event.data.caseId, createdAt: at, deletedAt: at, updatedAt: now })
        .onConflictDoUpdate({
          target,
          set: { deletedAt: sql`coalesce(${caseFingerprints.deletedAt}, excluded.deleted_at)`, updatedAt: now },
        });
      return;
    }
    case 'case_status_changed': {
      await tx
        .insert(caseFingerprints)
        .values({ userId, caseUuid: event.data.caseId, status: event.data.status, createdAt: at, updatedAt: now })
        .onConflictDoUpdate({ target, set: { status: event.data.status, updatedAt: now } });
      return;
    }
    default:
      return;
  }
}

export interface IngestResult {
  /** Every event id received (new or already stored). */
  accepted: string[];
}

/**
 * Store a batch of anonymous device events in ONE transaction: append to usage_events
 * (idempotent on (user, event id)), update case fingerprints, and write the quota ledger.
 * Only events that were newly inserted have side effects, so replaying a batch is a no-op.
 */
export async function ingestSyncBatch(db: Db, userId: string, req: SyncRequest, now: number): Promise<IngestResult> {
  const settings = await getAppSettings(db);
  const ent: Entitlement = await getEntitlement(db, userId, now, settings);
  const countOnCreate = settings.countRule === 'create';

  await (db as NodePgDatabase<typeof schema>).transaction(async (tx) => {
    // Serialise batches per dentist so two simultaneous syncs can't both read the same remaining
    // allowance and pick the same quota source (released automatically when the transaction ends).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    for (const event of req.events) {
      // Never trust a device clock into the future.
      const at = new Date(Math.min(event.at, now));
      const inserted = await tx
        .insert(usageEvents)
        .values({ userId, eventId: event.id, type: event.type, occurredAt: at, deviceId: req.deviceId, data: event.data })
        .onConflictDoNothing({ target: [usageEvents.userId, usageEvents.eventId] })
        .returning({ id: usageEvents.id });
      if (inserted.length === 0) continue;

      await touchFingerprint(tx, userId, event, at);

      if (event.type === 'case_counted' && !countOnCreate) {
        await recordCountedCase(tx, userId, { caseUuid: event.data.caseId, eventId: event.id }, ent, now);
      } else if (event.type === 'case_created' && countOnCreate) {
        await recordCountedCase(tx, userId, { caseUuid: event.data.caseId, eventId: event.id }, ent, now);
      }
    }
  });

  return { accepted: req.events.map((e) => e.id) };
}
