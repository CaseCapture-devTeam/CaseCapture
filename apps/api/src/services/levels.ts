import { sql } from 'drizzle-orm';
import { levelFor, type LevelInfo } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { getEngagementSettings } from './consoleSettings.js';

/**
 * The dentist's loyalty level = how many cases were charged to them in total (every source, every cycle; the rows of the
 * quota ledger). Null when the owner switched levels off. The gift for reaching a level is written by `chargeCaseStmts`.
 */
export async function getLevelInfo(db: Db, userId: string): Promise<LevelInfo | null> {
  const { levels } = await getEngagementSettings(db);
  if (!levels.enabled) return null;
  const [row] = await queryRows<{ n: unknown }>(db, sql`select count(*) as n from quota_ledger where user_id = ${userId}`);
  const cases = num(row?.n);
  const { current, next } = levelFor(cases, levels.tiers);
  if (!current) return null;
  return {
    id: current.id,
    name: current.name,
    cases,
    next: next ? { id: next.id, name: next.name, minCases: next.minCases, giftCredits: next.giftCredits } : null,
  };
}
