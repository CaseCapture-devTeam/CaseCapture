import { DEFAULT_TIME_ZONE, isRealTime, isValidTimeZone } from '@casecapture/shared';

/**
 * The dentist's time zone, read from the device ("Africa/Cairo", "Asia/Riyadh" …). The phone already follows the country's summer time, so this is the
 * source of truth for every date the app shows. When a device cannot tell (a locked-down browser) the owner's country is used.
 */
export function userTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** A moment as ms from a number or an ISO text; NaN for anything else. */
export function toMs(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value !== '') return Date.parse(value);
  if (value instanceof Date) return value.getTime();
  return Number.NaN;
}

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

/**
 * Print a moment as a date in the dentist's own time zone. Returns '' for a moment that is not real (0 / missing / NaN / before 2015), so the caller hides the
 * line instead of printing "1 Jan 1970" or "Invalid Date".
 */
export function dateText(value: unknown, locale?: string | string[], options: Intl.DateTimeFormatOptions = DATE): string {
  const ms = toMs(value);
  if (!isRealTime(ms)) return '';
  return new Intl.DateTimeFormat(locale, { timeZone: userTimeZone(), ...options }).format(new Date(ms));
}

/** Print a moment's clock time (default 09:05 style for the locale); '' when not real. */
export function timeText(value: unknown, locale?: string | string[], options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }): string {
  return dateText(value, locale, options);
}

/** Print a moment as a date and a time; '' when not real. */
export function dateTimeText(
  value: unknown,
  locale?: string | string[],
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' },
): string {
  return dateText(value, locale, options);
}

/** Is this moment safe to print? (Re-exported so a component needs one import.) */
export { isRealTime };
