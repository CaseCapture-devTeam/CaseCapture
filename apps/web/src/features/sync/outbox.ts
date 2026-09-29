import type { SyncStore } from '@casecapture/shared';
import type { CaseCaptureDB, OutboxRow } from '@/storage/db';

/**
 * Plugs the dentist's Dexie outbox table into the shared sync engine. It is bound to ONE database instance, so an
 * engine that outlives a sign-out can never touch the next dentist's outbox.
 */
export function createOutboxStore(database: CaseCaptureDB): SyncStore<OutboxRow> {
  return {
    peek: (limit) => database.outbox.orderBy('at').limit(limit).toArray(),
    async remove(ids) {
      await database.outbox.bulkDelete(ids);
    },
    async markAttempt(ids, error) {
      await database.outbox
        .where('id')
        .anyOf(ids)
        .modify((row) => {
          row.attempts += 1;
          row.lastError = error.slice(0, 200);
        });
    },
    count: () => database.outbox.count(),
  };
}
