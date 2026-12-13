/**
 * Dates and time zones, in ONE place.
 *
 * The rule of the app: every date a dentist reads (and every "day" the app stores or counts for them) is TRUE in the dentist's own country, with that
 * country's summer time. A day is never "24 hours": when clocks change a day is 23 or 25 hours long, so "90 days from now" is computed on the CALENDAR
 * ({@link addCalendarDays}), at the same wall-clock time, never as 90 x 86,400,000 ms.
 *
 * No library: everything uses `Intl.DateTimeFormat(...).formatToParts` with an IANA zone name ("Africa/Cairo", "Asia/Riyadh", "Europe/London").
 *
 * Two kinds of value, never mixed:
 *  - an INSTANT (ms since 1970, UTC): "the page was updated at 00:35". It is shown in a zone.
 *  - a DATE-ONLY text (`YYYY-MM-DD`): "next visit 2026-11-02", a date of birth. It has no zone, it is NEVER shifted; use the `…DateOnly…` helpers.
 */

/** The zone used when we do not know the dentist's (the owner's country). Egypt has summer time again: never use a fixed offset for it. */
export const DEFAULT_TIME_ZONE = 'Africa/Cairo';

export const DAY_MS_24H = 86_400_000;

/** No real moment of this app is older than this; a smaller number is a "0 / missing time" that would print as 1970. */
export const MIN_REAL_TIME_MS = Date.UTC(2015, 0, 1);
/** …or far in the future (a bad value, not a date). */
export const MAX_REAL_TIME_MS = Date.UTC(2200, 0, 1);

/**
 * True for a moment that is safe to print: a finite number between 2015 and 2200. `0`, `null`, `undefined`, `NaN`, a string or a 1970 epoch are NOT
 * real, so the screen hides the line instead of printing "1 Jan 1970" / "Invalid Date" / "NaN".
 */
export function isRealTime(ms: unknown): ms is number {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= MIN_REAL_TIME_MS && ms <= MAX_REAL_TIME_MS;
}

const zoneCheck = new Map<string, boolean>();
/** Is this an IANA zone name this runtime knows? */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz === '' || tz.length > 64) return false;
  const known = zoneCheck.get(tz);
  if (known !== undefined) return known;
  let ok = true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    ok = false;
  }
  zoneCheck.set(tz, ok);
  return ok;
}

/** The zone to use: `tz` when it is a real zone, otherwise {@link DEFAULT_TIME_ZONE}. */
export const safeTimeZone = (tz: unknown): string => (isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE);

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
    formatters.set(timeZone, f);
  }
  return f;
}

export interface ZonedParts {
  year: number;
  /** 1-12. */
  month: number;
  /** 1-31. */
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What the wall clock and calendar of `tz` show at the instant `ms`. */
export function zonedParts(ms: number, tz: string = DEFAULT_TIME_ZONE): ZonedParts {
  const out: ZonedParts = { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, weekday: 4 };
  for (const p of partsFormatter(safeTimeZone(tz)).formatToParts(new Date(ms))) {
    switch (p.type) {
      case 'year':
        out.year = Number(p.value);
        break;
      case 'month':
        out.month = Number(p.value);
        break;
      case 'day':
        out.day = Number(p.value);
        break;
      case 'hour':
        out.hour = Number(p.value) % 24;
        break;
      case 'minute':
        out.minute = Number(p.value);
        break;
      case 'second':
        out.second = Number(p.value);
        break;
      case 'weekday':
        out.weekday = Math.max(0, WEEKDAYS.indexOf(p.value));
        break;
    }
  }
  return out;
}

const wholeSecond = (ms: number): number => Math.floor(ms / 1000) * 1000;

/** The offset of `tz` from UTC at the instant `ms`, in ms (Cairo: +2 h in winter, +3 h in summer). */
export function zoneOffsetMs(ms: number, tz: string = DEFAULT_TIME_ZONE): number {
  const p = zonedParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - wholeSecond(ms);
}

/**
 * The instant at which the wall clock of `tz` shows exactly this date and time. Summer-time safe:
 *  - a time that happens twice (clocks go back) gives the FIRST one;
 *  - a time that never happens (clocks go forward) gives the same moment as the wall clock one hour later would, so it is never earlier than asked.
 * Returns NaN for a date that does not exist (31 February).
 */
export function wallToUtc(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, millis = 0, tz: string = DEFAULT_TIME_ZONE): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second, millis);
  const check = new Date(guess);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return Number.NaN;
  const zone = safeTimeZone(tz);
  const before = zoneOffsetMs(guess - DAY_MS_24H, zone);
  const after = zoneOffsetMs(guess + DAY_MS_24H, zone);
  const candidates = before === after ? [before] : [before, after];
  const wanted = Date.UTC(year, month - 1, day, hour, minute, second);
  const valid: number[] = [];
  for (const o of candidates) {
    const t = guess - o;
    const p = zonedParts(t, zone);
    if (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) === wanted) valid.push(t);
  }
  if (valid.length > 0) return Math.min(...valid);
  // A skipped wall time: read it with the offset that was in force before the jump (the result then lands after the gap).
  return guess - before;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** The calendar date (`YYYY-MM-DD`) that `tz` shows at the instant `ms`. This is "the dentist's today" when `ms` is now. */
export function localDay(ms: number, tz: string = DEFAULT_TIME_ZONE): string {
  if (!Number.isFinite(ms)) return '';
  const p = zonedParts(ms, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** `YYYY-MM` of the month that `tz` shows at the instant `ms`. */
export function localMonth(ms: number, tz: string = DEFAULT_TIME_ZONE): string {
  return localDay(ms, tz).slice(0, 7);
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Is this a real calendar date written `YYYY-MM-DD`? */
export function isDateOnly(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DAY_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1 && t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Whole days since 1970-01-01 of a `YYYY-MM-DD` date (pure calendar arithmetic, no zone). NaN when not a date. */
export function dateOnlyNumber(day: string): number {
  if (!isDateOnly(day)) return Number.NaN;
  const m = DAY_RE.exec(day)!;
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS_24H);
}

/** The `YYYY-MM-DD` of a day number from {@link dateOnlyNumber}. */
export function dateOnlyFromNumber(n: number): string {
  const d = new Date(n * DAY_MS_24H);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** `YYYY-MM-DD` plus `n` calendar days (n may be negative). Pure calendar arithmetic: never shifted by a zone. */
export function addDaysToDateOnly(day: string, n: number): string {
  return dateOnlyFromNumber(dateOnlyNumber(day) + n);
}

/** Whole calendar days from date `a` to date `b` (both `YYYY-MM-DD`). */
export const daysBetweenDateOnly = (a: string, b: string): number => dateOnlyNumber(b) - dateOnlyNumber(a);

/** Whole days since 1970-01-01 of the calendar DATE that `tz` shows at the instant `ms`. */
export function localDayNumber(ms: number, tz: string = DEFAULT_TIME_ZONE): number {
  if (!Number.isFinite(ms)) return Number.NaN;
  const p = zonedParts(ms, tz);
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / DAY_MS_24H);
}

/** The first moment of the calendar day that `tz` shows at `ms` (00:00 there; on the rare days when 00:00 is skipped, the first moment that exists). */
export function startOfLocalDay(ms: number, tz: string = DEFAULT_TIME_ZONE): number {
  if (!Number.isFinite(ms)) return Number.NaN;
  const p = zonedParts(ms, tz);
  return wallToUtc(p.year, p.month, p.day, 0, 0, 0, 0, tz);
}

/** The first moment of the calendar day AFTER the one that `tz` shows at `ms`. */
export function startOfNextLocalDay(ms: number, tz: string = DEFAULT_TIME_ZONE): number {
  if (!Number.isFinite(ms)) return Number.NaN;
  return startOfLocalDay(addCalendarDays(startOfLocalDay(ms, tz) + 12 * 3_600_000, 1, tz), tz);
}

/**
 * `n` CALENDAR days after (or before, if negative) the instant `ms`, at the same wall-clock time in `tz`. Summer-time safe: 90 days after
 * "20 Oct 00:35" is "18 Jan 00:35" whatever the clocks did in between (a plain + 90 x 24 h would land on 17 Jan 23:35).
 */
export function addCalendarDays(ms: number, n: number, tz: string = DEFAULT_TIME_ZONE): number {
  if (!Number.isFinite(ms) || !Number.isFinite(n)) return Number.NaN;
  const p = zonedParts(ms, tz);
  const millis = ms - wholeSecond(ms);
  const moved = new Date(Date.UTC(p.year, p.month - 1, p.day + n));
  return wallToUtc(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate(), p.hour, p.minute, p.second, millis, tz);
}

/**
 * `n` calendar MONTHS after `ms`, same wall-clock time; a day that does not exist in the target month ("31 Jan" + 1 month) becomes the month's last day.
 */
export function addCalendarMonths(ms: number, n: number, tz: string = DEFAULT_TIME_ZONE): number {
  if (!Number.isFinite(ms) || !Number.isFinite(n)) return Number.NaN;
  const p = zonedParts(ms, tz);
  const millis = ms - wholeSecond(ms);
  const total = p.year * 12 + (p.month - 1) + n;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return wallToUtc(year, month + 1, Math.min(p.day, last), p.hour, p.minute, p.second, millis, tz);
}

/** How many calendar days the date shown at `bMs` is after the date shown at `aMs` in `tz` (negative when before). Not "hours / 24". */
export function daysBetween(aMs: number, bMs: number, tz: string = DEFAULT_TIME_ZONE): number {
  return localDayNumber(bMs, tz) - localDayNumber(aMs, tz);
}

/** Is `ms` on the same calendar day as `otherMs` in `tz`? */
export const isSameLocalDay = (ms: number, otherMs: number, tz: string = DEFAULT_TIME_ZONE): boolean => localDay(ms, tz) === localDay(otherMs, tz);

/**
 * A `YYYY-MM-DD` that a date box (`<input type="date">`) gave -> an instant on that calendar day in `tz`: noon by default (the middle of the day, so a one-hour
 * summer-time move can never change its date), or the first moment of the day. null when the text is not a real date.
 */
export function parseDateInput(day: string, tz: string = DEFAULT_TIME_ZONE, at: 'noon' | 'start' = 'noon'): number | null {
  if (!isDateOnly(day)) return null;
  const m = DAY_RE.exec(day)!;
  const t = wallToUtc(Number(m[1]), Number(m[2]), Number(m[3]), at === 'noon' ? 12 : 0, 0, 0, 0, tz);
  return Number.isFinite(t) ? t : null;
}

/** The value for a date box (`YYYY-MM-DD`) that shows the day an instant falls on in `tz`; '' when the instant is not a real time. */
export function toDateInput(ms: number | null | undefined, tz: string = DEFAULT_TIME_ZONE): string {
  return isRealTime(ms) ? localDay(ms, tz) : '';
}

/**
 * The language tag the app prints dates with. Arabic always uses Western digits next to the Arabic month names (owner 2026-11-28: one style of numbers
 * across the app; the counts in the words were Western already). `latinDigits` is kept for the callers that still pass it; it no longer changes anything.
 */
export const dateLocale = (lang: string, _latinDigits = true): string => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');

/**
 * Print an INSTANT as a date (and optionally a time) on `tz`'s calendar. Returns '' (so the caller can hide the line) when `ms` is not a real time.
 */
export function formatInstant(
  ms: unknown,
  lang: string,
  tz: string = DEFAULT_TIME_ZONE,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
  latinDigits = false,
): string {
  if (!isRealTime(ms)) return '';
  return new Intl.DateTimeFormat(dateLocale(lang, latinDigits), { ...options, timeZone: safeTimeZone(tz) }).format(new Date(ms));
}

/**
 * Print a DATE-ONLY value (`YYYY-MM-DD`) in words. It never shifts: it is formatted on the UTC calendar because it was built on the UTC calendar.
 * Returns '' when the text is not a real date.
 */
export function formatDateOnly(
  day: unknown,
  lang: string,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' },
  latinDigits = false,
): string {
  if (!isDateOnly(day)) return '';
  const m = DAY_RE.exec(day)!;
  return new Intl.DateTimeFormat(dateLocale(lang, latinDigits), { ...options, timeZone: 'UTC' }).format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)));
}

/** Whole years between a date of birth and a day (both `YYYY-MM-DD`): the birthday counts on its own calendar day. null when either is not a date or the birth is later. */
export function ageInYears(birth: string, today: string): number | null {
  if (!isDateOnly(birth) || !isDateOnly(today) || birth > today) return null;
  const by = Number(birth.slice(0, 4));
  const ty = Number(today.slice(0, 4));
  let age = ty - by;
  if (today.slice(5) < birth.slice(5)) age -= 1;
  return age;
}

// ---------------------------------------------------------------- clock changes

export interface ZoneChange {
  /** The first instant (ms) the new offset is in force. */
  at: number;
  /** The offset (ms from UTC) from `at` on. */
  offset: number;
}

const changeCache = new Map<string, { from: number; to: number; changes: ZoneChange[]; start: number }>();

/**
 * Every moment between `fromMs` and `toMs` at which `tz` changes its clock (summer time starts or ends), found to the second, plus the offset in force at `fromMs`.
 * The server uses it to group rows by the dentist's (or the owner's) own day or month inside the database, which has no time zones of its own.
 */
export function zoneChanges(tz: string, fromMs: number, toMs: number): { start: number; changes: ZoneChange[] } {
  const zone = safeTimeZone(tz);
  const from = Math.floor(fromMs / DAY_MS_24H) * DAY_MS_24H;
  const to = Math.ceil(toMs / DAY_MS_24H) * DAY_MS_24H;
  const key = `${zone}|${from}|${to}`;
  const hit = changeCache.get(key);
  if (hit) return { start: hit.start, changes: hit.changes };
  const step = 5 * DAY_MS_24H;
  const changes: ZoneChange[] = [];
  const start = zoneOffsetMs(from, zone);
  let prev = start;
  for (let t = from + step; ; t += step) {
    const at = Math.min(t, to);
    const here = zoneOffsetMs(at, zone);
    if (here !== prev) {
      // bisect between at - step and at to the second
      let lo = at - step;
      let hi = at;
      while (hi - lo > 1000) {
        const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
        if (zoneOffsetMs(mid, zone) === prev) lo = mid;
        else hi = mid;
        if (mid === lo && mid === hi) break;
      }
      changes.push({ at: hi, offset: here });
      prev = here;
    }
    if (at >= to) break;
  }
  if (changeCache.size > 200) changeCache.clear();
  changeCache.set(key, { from, to, changes, start });
  return { start, changes };
}

/**
 * "N days left" the way a person counts: the whole days from `fromMs` to `toMs` on the wall clock of `tz`, rounded up (anything left counts as a day). Differs from
 * `(to - from) / 24 h` only across a clock change: a plan that ends in five calendar days at the same time of day has 5 days left, not 5 days and an hour.
 */
export function wallDaysUntil(fromMs: number, toMs: number, tz: string = DEFAULT_TIME_ZONE): number {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return Number.NaN;
  const wall = (ms: number): number => ms + zoneOffsetMs(ms, tz);
  return Math.ceil((wall(toMs) - wall(fromMs)) / DAY_MS_24H);
}
