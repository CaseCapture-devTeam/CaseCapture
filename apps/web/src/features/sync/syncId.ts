import type { CaseRecord } from '@/domain/types';
import { db } from '@/storage/db';

/**
 * The random UUID that stands for a case in anonymous usage events. Cases keep their short local `id` as primary
 * key (it is not a UUID); this second, stable id is what the server sees. The database upgrade gives every existing
 * case one — this helper covers anything that still has none (e.g. a case restored from an old backup).
 *
 * It always prefers the id already saved in the database, so it stays stable even when the caller holds an older
 * in-memory copy of the case.
 */
export async function ensureSyncId(c: Pick<CaseRecord, 'id' | 'syncId'>): Promise<string> {
  if (c.syncId) return c.syncId;
  return db.transaction('rw', db.cases, async () => {
    const row = await db.cases.get(c.id);
    if (row?.syncId) return row.syncId;
    const fresh = crypto.randomUUID();
    if (row) await db.cases.update(c.id, { syncId: fresh });
    return fresh;
  });
}
