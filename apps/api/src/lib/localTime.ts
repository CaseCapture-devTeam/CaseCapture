import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { DEFAULT_TIME_ZONE, localDay, localMonth, wallToUtc, zoneChanges, zonedParts } from '@casecapture/shared';

/**
 * Days and months as the OWNER reads them. The console, the finance books and the daily/monthly numbers follow Egypt's calendar (Africa/Cairo, summer time
 * included), never the UTC calendar: a payment approved at 00:30 on 1 November in Cairo belongs to November. Dates written FOR a dentist (e-mails, notices) use
 * that dentist's own zone (see `services/timeZone.ts`).
 *
 * The database has no time zones, so a day or month is grouped inside SQL by adding the zone's offset to the stored UTC milliseconds. The offset changes twice a
 * year, so it is written as a short `case` listing the clock changes inside the window the query looks at (a few branches, written as plain numbers).
 */
export const REPORT_TIME_ZONE = DEFAULT_TIME_ZONE;

const YEAR_MS = 365 * 86_400_000;

/** The window of time a report looks at: three years back to a year and a bit ahead. Rows outside it are read with the offset at the edge. */
function window(now: number): { from: number; to: number } {
  return { from: now - 3 * YEAR_MS, to: now + 400 * 86_400_000 };
}

const lit = (n: number): SQL => sql.raw(String(Math.trunc(n)));

/** SQL for "the zone's offset in ms at the instant held by `column`" (a whole number, no bound parameters). */
export function offsetSql(column: SQLWrapper, now: number, tz: string = REPORT_TIME_ZONE): SQL {
  const { from, to } = window(now);
  const { start, changes } = zoneChanges(tz, from, to);
  if (changes.length === 0) return lit(start);
  let expr: SQL = lit(start);
  // oldest change first: each later one wraps the earlier ones, so the newest applicable branch wins
  for (const c of changes) expr = sql`case when ${column} >= ${lit(c.at)} then ${lit(c.offset)} else ${expr} end`;
  return expr;
}

/** `YYYY-MM-DD` of an integer-milliseconds column, on the owner's calendar. */
export function localDaySql(column: SQLWrapper, now: number, tz: string = REPORT_TIME_ZONE): SQL {
  return sql`strftime('%Y-%m-%d', (${column} + ${offsetSql(column, now, tz)}) / 1000, 'unixepoch')`;
}

/** `YYYY-MM` of an integer-milliseconds column, on the owner's calendar. */
export function localMonthSql(column: SQLWrapper, now: number, tz: string = REPORT_TIME_ZONE): SQL {
  return sql`strftime('%Y-%m', (${column} + ${offsetSql(column, now, tz)}) / 1000, 'unixepoch')`;
}

/** The owner's day (`YYYY-MM-DD`) of an instant. */
export const reportDay = (ms: number, tz: string = REPORT_TIME_ZONE): string => localDay(ms, tz);

/** The owner's month (`YYYY-MM`) of an instant. */
export const reportMonth = (ms: number, tz: string = REPORT_TIME_ZONE): string => localMonth(ms, tz);

/** The first moment (ms) of the owner's calendar month that contains `ms`, moved by `offsetMonths` months. */
export function reportMonthStart(ms: number, offsetMonths = 0, tz: string = REPORT_TIME_ZONE): number {
  const p = zonedParts(ms, tz);
  const total = p.year * 12 + (p.month - 1) + offsetMonths;
  const year = Math.floor(total / 12);
  return wallToUtc(year, total - year * 12 + 1, 1, 0, 0, 0, 0, tz);
}

/** The first moment (ms) of a `YYYY-MM` month on the owner's calendar. */
export function reportMonthStartOf(month: string, tz: string = REPORT_TIME_ZONE): number {
  return wallToUtc(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1, 0, 0, 0, 0, tz);
}

/** The week number (Monday-first, see `weekIndex` in insightsTime.ts) of an integer-milliseconds column, on the owner's calendar. */
export function weekSql(column: SQLWrapper, now: number, tz: string = REPORT_TIME_ZONE): SQL {
  return sql`((((${column} + ${offsetSql(column, now, tz)}) / 86400000) - 4) / 7)`;
}

/** The first moment (ms) of a stored day text (`YYYY-MM-DD`, e.g. the owner's "beta starts on") on the owner's calendar. */
export function betaStartSql(dayColumn: SQLWrapper, now: number, tz: string = REPORT_TIME_ZONE): SQL {
  const asUtcMidnight = sql`(cast(strftime('%s', ${dayColumn}) as integer) * 1000)`;
  return sql`(${asUtcMidnight} - ${offsetSql(asUtcMidnight, now, tz)})`;
}

/**
 * SQL for "`expr` (integer ms) plus `days` CALENDAR days, at the same clock time in `tz`": `expr + days x 24 h`, corrected by the difference of the zone's offsets at both ends
 * (so 30 days after 20 Oct 00:35 in Cairo is 19 Nov 00:35, not 18 Nov 23:35). Used where a limit counts days that the dentist reads as dates.
 */
export function addCalendarDaysSql(expr: SQLWrapper, days: number, now: number, tz: string = REPORT_TIME_ZONE): SQL {
  const plain = sql`(${expr} + ${lit(days * 86_400_000)})`;
  return sql`(${plain} + ${offsetSql(expr, now, tz)} - ${offsetSql(plain, now, tz)})`;
}
