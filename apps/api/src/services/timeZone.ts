import { sql, type SQLWrapper } from 'drizzle-orm';
import { DEFAULT_TIME_ZONE, isValidTimeZone } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { sqlValues } from '../db/atomic.js';

/**
 * The dentist's time zone, kept as one server-internal row of `user_prefs` (no migration, no column): the app tells it on start. It is NOT a synced preference
 * (not on the allow-list of packages/shared/src/prefs.ts) and it does not move the `prefs` fingerprint of the pulse. Whenever the server writes a date for a
 * dentist (an e-mail, a notice, a weekly summary) it asks here; no row, or a zone this server does not know, means Africa/Cairo (with its summer time).
 */
export const TIME_ZONE_KEY = 'time_zone';

/** Remember the zone (the newest call wins). One statement. */
export async function saveTimeZone(db: Db, userId: string, timeZone: string, now: number): Promise<void> {
  await db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${userId}, ${TIME_ZONE_KEY}, ${JSON.stringify(timeZone)}, ${now})
    on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at where user_prefs.value <> excluded.value`);
}

function parseZone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const zone = JSON.parse(value) as unknown;
    return isValidTimeZone(zone) ? zone : null;
  } catch {
    return null;
  }
}

/** The zone of one dentist; Africa/Cairo when unknown. */
export async function timeZoneOf(db: Db, userId: string): Promise<string> {
  const rows = (await db.all(sql`select value from user_prefs where user_id = ${userId} and key = ${TIME_ZONE_KEY}`)) as unknown as { value: unknown }[];
  return parseZone(rows[0]?.value) ?? DEFAULT_TIME_ZONE;
}

/** The zones of several dentists in one call (a user without a row is simply missing from the map: use {@link DEFAULT_TIME_ZONE}). */
export async function timeZonesOf(db: Db, userIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (userIds.length === 0) return out;
  const rows = (await db.all(sql`select user_id, value from user_prefs where key = ${TIME_ZONE_KEY} and user_id in (${sqlValues([...userIds])})`)) as unknown as { user_id: string; value: unknown }[];
  for (const r of rows) {
    const zone = parseZone(r.value);
    if (zone) out.set(r.user_id, zone);
  }
  return out;
}

/** A stored `time_zone` value (JSON text, or null / missing) -> a zone this server knows; Africa/Cairo when there is none. */
export const zoneFromValue = (value: unknown): string => parseZone(value) ?? DEFAULT_TIME_ZONE;

/** SQL for "this dentist's stored zone text" (null when none) of the user id held by `userIdColumn`, for adding to a query without another database call. */
export const timeZoneValueSql = (userIdColumn: SQLWrapper) => sql`(select value from user_prefs where user_id = ${userIdColumn} and key = ${TIME_ZONE_KEY})`;
