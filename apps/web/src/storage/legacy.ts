import Dexie from 'dexie';
import { CaseCaptureDB, LEGACY_DB_NAME } from './db';
import type { MetaStore } from './metaDb';

const CLAIM_KEY = 'legacyClaimedBy';
const TABLES = ['cases', 'photos', 'snapshots', 'learned', 'pairs', 'corrections', 'kv', 'syncQueue', 'templates'] as const;
/** Photos hold big binary blobs, so copy in small pages instead of loading the whole table at once. */
const PAGE = 40;

/**
 * Before accounts existed the app kept everything in one shared database called "casecapture". The first
 * dentist who signs in on a device takes that data over: it is copied (not moved) into their own private
 * database, and the claim is recorded so nobody else can take it. Returns true when data was copied.
 */
export async function claimLegacyData(userId: string, target: CaseCaptureDB, meta: MetaStore): Promise<boolean> {
  if (await meta.kvGet<string>(CLAIM_KEY)) return false;
  if (!(await Dexie.exists(LEGACY_DB_NAME))) return false;

  const source = new CaseCaptureDB(LEGACY_DB_NAME);
  try {
    await source.open();
    let hasData = false;
    for (const name of TABLES) {
      if ((await source.table(name).count()) > 0) {
        hasData = true;
        break;
      }
    }
    if (!hasData) return false;

    for (const name of TABLES) {
      const from = source.table(name);
      const to = target.table(name);
      const total = await from.count();
      for (let offset = 0; offset < total; offset += PAGE) {
        const rows = await from.offset(offset).limit(PAGE).toArray();
        await to.bulkPut(rows);
      }
    }
    // Recorded only after every table copied, so an interrupted copy simply runs again next time.
    await meta.kvSet(CLAIM_KEY, userId);
    return true;
  } finally {
    source.close();
  }
}
