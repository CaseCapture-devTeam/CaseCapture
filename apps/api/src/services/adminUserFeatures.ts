import { sql } from 'drizzle-orm';
import { FEATURES, type AdminUserFeaturesResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { userFeaturesSql, userShareStatsSql } from './shareFunnel.js';

const KNOWN = new Set<string>(FEATURES);

/**
 * The features one dentist used (all time, most used first, with the last time) and how their share links did.
 * ONE database call: the existence check, the feature counts and the share numbers go out as a single batch. Null = no such dentist.
 */
export async function getUserFeatures(db: Db, userId: string): Promise<AdminUserFeaturesResponse | null> {
  const [exists, features, stats] = await selectBatch(db, [sql`select 1 as ok from users where id = ${userId}`, userFeaturesSql(userId), userShareStatsSql(userId)]);
  if (!exists || exists.length === 0) return null;
  const s = stats?.[0] ?? {};
  return {
    items: (features ?? [])
      .filter((r) => KNOWN.has(String(r.feature)))
      .map((r) => ({ feature: String(r.feature) as AdminUserFeaturesResponse['items'][number]['feature'], uses: num(r.uses), lastAt: num(r.last_at) }))
      .sort((a, b) => b.uses - a.uses || b.lastAt - a.lastAt || a.feature.localeCompare(b.feature)),
    shareStats: { links: Math.max(num(s.links_rows), num(s.links_events)), opens: num(s.opens), visits: num(s.visits), signups: num(s.signups) },
  };
}
