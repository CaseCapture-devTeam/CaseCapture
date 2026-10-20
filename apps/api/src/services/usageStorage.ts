import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { aliveSql } from './share.js';
import { utcDay } from './meter.js';

/** Dentists handled by one batch (one statement per window of this many accounts). */
export const STORAGE_DENTISTS_PER_BATCH = 200;

/**
 * THE DAILY STORAGE SNAPSHOT (the daily firing): how many bytes each dentist HOLDS on our side today, written to `usage_storage`.
 *   - team: the encrypted photos of the cases they lead (`team_blobs.size`) plus those cases' encrypted bodies (`team_cases.body_size`)
 *   - pages: their patient pages that still hold bytes (not stopped, not purged)
 *   - share: their share links that are alive now (a dead link's bytes are already gone)
 *   - logo / library: the sizes the preference rows of the clinic logo and the synced library record
 * Only sizes - never a key, a name or content. A dentist who holds nothing gets NO row (read: zero), so the table does not grow by every account every day.
 *
 * It works in windows of 200 accounts: one `delete` of the window's rows for today (a second run on the same day replaces the first) and one `insert ... select`, in ONE batch.
 * The windows come from the account ids in order, so no window needs a long list of bound values (D1 allows few). Idempotent: running it twice gives the same table.
 * Returns how many rows it wrote.
 */
export async function writeUsageStorage(db: Db, now: number): Promise<{ dentists: number; written: number }> {
  const day = utcDay(now);
  const edges = await db.all<{ id: string }>(
    sql`select id from (select id, row_number() over (order by id) as n from users where role = 'user') where n % ${STORAGE_DENTISTS_PER_BATCH} = 0 order by id`,
  );
  const [total] = await db.all<{ n: number }>(sql`select count(*) as n from users where role = 'user'`);
  // windows: (-infinity, e1], (e1, e2], ... (ek, +infinity)
  const upper = edges.map((e) => e.id);
  let written = 0;
  let previous: string | null = null;
  for (let i = 0; i <= upper.length; i += 1) {
    const hi: string | null = upper[i] ?? null;
    const lowerBound = previous === null ? sql`1 = 1` : sql`u.id > ${previous}`;
    const upperBound = hi === null ? sql`1 = 1` : sql`u.id <= ${hi}`;
    const delLower = previous === null ? sql`1 = 1` : sql`user_id > ${previous}`;
    const delUpper = hi === null ? sql`1 = 1` : sql`user_id <= ${hi}`;
    const results = (await db.batch([
      db.run(sql`delete from usage_storage where day = ${day} and ${delLower} and ${delUpper}`),
      db.run(sql`insert into usage_storage (user_id, day, team_bytes, pages_bytes, share_bytes, logo_bytes, library_bytes)
        select user_id, ${day}, team_bytes, pages_bytes, share_bytes, logo_bytes, library_bytes from (
          select u.id as user_id,
            coalesce((select sum(b.size) from team_cases c join team_blobs b on b.team_case_id = c.id where c.lead_id = u.id), 0)
              + coalesce((select sum(c.body_size) from team_cases c where c.lead_id = u.id), 0) as team_bytes,
            coalesce((select sum(p.size) from patient_pages p where p.user_id = u.id and p.revoked_at is null and p.storage_key not like 'gone:%'), 0) as pages_bytes,
            coalesce((select sum(size + coalesce(pdf_size, 0)) from share_links where user_id = u.id and ${aliveSql(now)}), 0) as share_bytes,
            coalesce((select cast(json_extract(f.value, '$.size') as integer) from user_prefs f where f.user_id = u.id and f.key = 'logo'), 0) as logo_bytes,
            coalesce((select cast(json_extract(f.value, '$.size') as integer) from user_prefs f where f.user_id = u.id and f.key = 'library'), 0) as library_bytes
          from users u where u.role = 'user' and ${lowerBound} and ${upperBound}
        ) where team_bytes + pages_bytes + share_bytes + logo_bytes + library_bytes > 0`),
    ] as unknown as [ReturnType<Db['run']>, ...ReturnType<Db['run']>[]])) as unknown as { rowsAffected?: number; meta?: { changes?: number; rows_written?: number } }[];
    const inserted = results[1];
    written += inserted?.rowsAffected ?? inserted?.meta?.changes ?? 0;
    previous = hi;
  }
  return { dentists: Number(total?.n ?? 0), written };
}
