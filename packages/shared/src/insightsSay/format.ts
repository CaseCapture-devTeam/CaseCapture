/**
 * Numbers, money and times as words, per language. Moved here from the console so the page and the weekly e-mail print the same text.
 * Each helper keeps the locale it always had (they differ on purpose: numbers read "1,234" in English, weekday names follow en-GB).
 */

/** How much bigger `current` is than `previous`, in percent. `null` when there is nothing to compare with (previous is 0). */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** "EGP 250" / "٢٥٠ ج.م.‏"; shows piasters only when there are some. */
export function formatEgp(piasters: number, lang: string): string {
  const whole = piasters % 100 === 0;
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG', {
    style: 'currency',
    currency: 'EGP',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(piasters / 100);
}

export const formatNumber = (n: number, lang: string): string => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US').format(n);

export function formatPercent(value: number, lang: string, signed = false): string {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
    style: 'percent',
    maximumFractionDigits: 1,
    signDisplay: signed ? 'exceptZero' : 'auto',
  }).format(value / 100);
}

/** A plain number with at most one decimal ("3.2"), the way a conclusion words a count or an average. */
export const formatDecimal = (value: number, lang: string): string => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { maximumFractionDigits: 1 }).format(value);

const locale = (lang: string) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');

/** Weekday names, Monday first, in the viewer's language ("Mon" / "الإثنين"). */
export function weekdayNames(lang: string, style: 'short' | 'long' = 'short'): string[] {
  const fmt = new Intl.DateTimeFormat(locale(lang), { weekday: style, timeZone: 'UTC' });
  // 5 January 2026 was a Monday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2026, 0, 5 + i))));
}

/** An hour as a range on the clock: 13 -> "13:00-14:00" (digits follow the language). */
export function hourRange(hour: number, lang: string): string {
  const f = new Intl.NumberFormat(locale(lang), { minimumIntegerDigits: 2, useGrouping: false });
  return `${f.format(hour)}:${f.format(0)}-${f.format((hour + 1) % 24)}:${f.format(0)}`;
}
