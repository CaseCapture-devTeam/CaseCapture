import { DEFAULT_TIME_ZONE, dateOnlyFromNumber, wallToUtc } from '@casecapture/shared';

/**
 * Time maths for the Insights page. Pure functions (no database, no clock).
 * Weeks are Monday-first weeks on EGYPT's calendar (Africa/Cairo, summer time included); the "busiest hours" grid is read in Egypt's own clock too.
 */

export const HOUR_MS = 3_600_000;
export const WEEK_MS = 7 * 24 * HOUR_MS;
/** 1970-01-05, the first Monday after the epoch, as a day number (days since 1970-01-01): the zero point of the week numbers. */
export const WEEK_ORIGIN_DAY = 4;

/** Whole weeks (Monday-first, on `timeZone`'s calendar) between the first Monday of 1970 and the day `ms` falls on there. */
export const weekIndex = (ms: number, timeZone: string = DEFAULT_TIMEZONE): number => Math.floor((localDayNumber(ms, timeZone) - WEEK_ORIGIN_DAY) / 7);

/** The first moment of week number `index` (its Monday, 00:00 on `timeZone`'s clock) as ms. */
export const weekStartMs = (index: number, timeZone: string = DEFAULT_TIMEZONE): number => {
  const monday = new Date((WEEK_ORIGIN_DAY + index * 7) * 86_400_000);
  return wallToUtc(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate(), 0, 0, 0, 0, timeZone);
};

/** 'YYYY-MM-DD' of week number `index`'s Monday (a calendar date: it has no time zone). */
export const weekStartDate = (index: number): string => dateOnlyFromNumber(WEEK_ORIGIN_DAY + index * 7);

/** The zone the owner's team works in. Egypt has summer time again, so the offset is +2 or +3 depending on the date: never hard-coded. */
export const DEFAULT_TIMEZONE = DEFAULT_TIME_ZONE;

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

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** Whole days since 1970-01-01 of the calendar DATE that the instant `ms` shows on a wall clock in `timeZone` (the date itself, not the instant). */
export function localDayNumber(ms: number, timeZone: string = DEFAULT_TIMEZONE): number {
  let f = dayFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
    dayFormatters.set(timeZone, f);
  }
  let year = 1970;
  let month = 1;
  let day = 1;
  for (const part of f.formatToParts(new Date(ms))) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
  }
  return Math.round(Date.UTC(year, month - 1, day) / (24 * HOUR_MS));
}

/**
 * The week of the weekly e-mail: the local date (as days since 1970) of the Sunday that began it. Weeks start on Sunday here because the
 * e-mail goes out on Sunday morning, so "this week" is the Sunday at or before `ms` on the Cairo calendar. NOT the Monday-based `weekIndex`
 * above: that one counts the chart's ISO weeks, and a Sunday-morning send would belong to the wrong one.
 */
export function sundayWeek(ms: number, timeZone: string = DEFAULT_TIMEZONE): number {
  // weekday 0 = Monday ... 6 = Sunday, so Monday is 1 day after the Sunday, Saturday 6 days, Sunday 0.
  return localDayNumber(ms, timeZone) - ((localSlot(ms, timeZone).weekday + 1) % 7);
}

/** True on Sunday between 08:00 and 08:59 on the Cairo clock. */
export function isSunday8(ms: number, timeZone: string = DEFAULT_TIMEZONE): boolean {
  const slot = localSlot(ms, timeZone);
  return slot.weekday === 6 && slot.hour === 8;
}
