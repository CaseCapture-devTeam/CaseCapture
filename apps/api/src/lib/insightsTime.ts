/**
 * Time maths for the Insights page. Pure functions (no database, no clock).
 * Weeks are ISO weeks (Monday first) counted in UTC; the "busiest hours" grid is read in Egypt's own clock.
 */

export const HOUR_MS = 3_600_000;
export const WEEK_MS = 7 * 24 * HOUR_MS;
/** 1970-01-05 00:00 UTC, the first Monday after the epoch: the zero point of the week numbers. */
export const WEEK_ORIGIN_MS = 4 * 24 * HOUR_MS;

/** Whole weeks (Monday-first, UTC) between the first Monday of 1970 and `ms`. */
export const weekIndex = (ms: number): number => Math.floor((ms - WEEK_ORIGIN_MS) / WEEK_MS);

/** Start of week number `index` as ms. */
export const weekStartMs = (index: number): number => WEEK_ORIGIN_MS + index * WEEK_MS;

/** 'YYYY-MM-DD' of week number `index`'s Monday (UTC). */
export const weekStartDate = (index: number): string => new Date(weekStartMs(index)).toISOString().slice(0, 10);

/** The zone the owner's team works in. Egypt has summer time again, so the offset is +2 or +3 depending on the date: never hard-coded. */
export const DEFAULT_TIMEZONE = 'Africa/Cairo';

const WEEKDAY_INDEX: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The weekday (0 = Monday … 6 = Sunday) and hour (0-23) that the instant `ms` shows on a wall clock in `timeZone`. */
export function localSlot(ms: number, timeZone: string = DEFAULT_TIMEZONE): { weekday: number; hour: number } {
  let weekday = 0;
  let hour = 0;
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) {
    if (part.type === 'weekday') weekday = WEEKDAY_INDEX[part.value] ?? 0;
    else if (part.type === 'hour') hour = Number(part.value) % 24;
  }
  return { weekday, hour };
}

/**
 * Turn counts per UTC hour (`hour` = whole hours since 1970, i.e. `ms / 3_600_000`) into a 7 x 24 grid on `timeZone`'s clock.
 * Every real time zone's offset is a whole number of hours here, so one UTC hour always lands inside one local hour.
 */
export function buildActivityGrid(buckets: readonly { hour: number; n: number }[], timeZone: string = DEFAULT_TIMEZONE): number[][] {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const { hour, n } of buckets) {
    const slot = localSlot(hour * HOUR_MS, timeZone);
    grid[slot.weekday]![slot.hour]! += n;
  }
  return grid;
}
