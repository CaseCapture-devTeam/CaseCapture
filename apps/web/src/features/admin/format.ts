/** Small pure helpers for the console: money, percentages, dates, contact links. No React here, so they are easy to test. */

/* ------------------------------ money ------------------------------ */

// Money, number and percent text (and the change between two periods) are written by the shared package, so the weekly e-mail prints the same text.
import { dateText, dateTimeText, timeText } from '@/lib/dates';
export { formatEgp, formatNumber, formatPercent, percentChange } from '@casecapture/shared';

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Turn what someone typed ("250", "٢٥٠", "250.5", "1,250") into a plain "1250.5" (or '' when there is nothing usable). */
function cleanNumber(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[٫]/g, '.')
    .replace(/[,٬\s]/g, '')
    .trim();
}

/** "250" or "250.5" pounds → 25000 / 25050 piasters. `null` when it is not a valid non-negative amount (max 2 decimals). */
export function egpToPiasters(input: string): number | null {
  const s = cleanNumber(input);
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** 25000 → "250", 25050 → "250.50". The value that goes back into an input box. */
export function piastersToEgp(piasters: number): string {
  const whole = Math.trunc(piasters / 100);
  const frac = Math.abs(piasters % 100);
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
}

/* ------------------------------ dates ------------------------------ */

const locale = (lang: string) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');

/** The console prints moments on the owner's own calendar (the device's time zone, summer time included). A moment that is not real (0, missing, invalid) prints a dash. */
export const formatDay = (iso: string | number, lang: string): string => dateText(iso, locale(lang), { day: 'numeric', month: 'short', year: 'numeric' }) || '—';
export const formatShortDay = (iso: string | number, lang: string): string => dateText(iso, locale(lang), { day: 'numeric', month: 'short' }) || '—';
export const formatTime = (iso: string | number, lang: string): string => timeText(iso, locale(lang), { hour: '2-digit', minute: '2-digit' }) || '—';
export const formatStamp = (iso: string | number, lang: string): string =>
  dateTimeText(iso, locale(lang), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) || '—';

/** "YYYY-MM-DD" in the viewer's own calendar day (used to group a timeline by day). */
export function dayKey(iso: string | number): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "3 days ago" style text for a date, in the current language. */
export function relativeDays(iso: string | null | undefined, lang: string, now = Date.now()): string {
  if (!iso) return '—';
  const diff = new Date(iso).getTime() - now;
  const days = Math.round(diff / 86_400_000);
  const rtf = new Intl.RelativeTimeFormat(locale(lang), { numeric: 'auto' });
  if (Math.abs(days) >= 1) return rtf.format(days, 'day');
  const hours = Math.round(diff / 3_600_000);
  if (Math.abs(hours) >= 1) return rtf.format(hours, 'hour');
  return rtf.format(Math.round(diff / 60_000), 'minute');
}

/** The date an `<input type="date">` gives ("2026-09-30") → the ISO instant at the start (or end) of that day. */
export function dateInputToIso(value: string, edge: 'start' | 'end'): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const d = new Date(`${value}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/* ------------------------------ contact links ------------------------------ */

/** Digits only, no "+": what wa.me wants. */
export const phoneDigits = (phone: string): string => phone.replace(/\D/g, '');

export function whatsappLink(phone: string, text?: string): string {
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${phoneDigits(phone)}${q}`;
}

/** The letters shown in a round avatar. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = [...parts[0]][0] ?? '';
  const last = parts.length > 1 ? ([...parts[parts.length - 1]][0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** Millionths of a US dollar -> "$0.04" (four decimals below one cent, so a tiny spend does not read as zero). */
export function usdText(micro: number, lang: string): string {
  const dollars = micro / 1_000_000;
  const digits = micro > 0 && micro < 10_000 ? 4 : 2;
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(dollars);
}
