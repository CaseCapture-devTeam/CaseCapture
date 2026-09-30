/** Small pure helpers for the console: money, percentages, dates, contact links. No React here, so they are easy to test. */

/* ------------------------------ money ------------------------------ */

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

/** "EGP 250" / "٢٥٠ ج.م.‏"; shows piasters only when there are some. */
export function formatEgp(piasters: number, lang: string): string {
  const whole = piasters % 100 === 0;
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG', {
    style: 'currency',
    currency: 'EGP',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(piasters / 100);
}

export const formatNumber = (n: number, lang: string): string => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US').format(n);

/* ------------------------------ percentages ------------------------------ */

/** How much bigger `current` is than `previous`, in percent. `null` when there is nothing to compare with (previous is 0). */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export function formatPercent(value: number, lang: string, signed = false): string {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', {
    style: 'percent',
    maximumFractionDigits: 1,
    signDisplay: signed ? 'exceptZero' : 'auto',
  }).format(value / 100);
}

/* ------------------------------ dates ------------------------------ */

const locale = (lang: string) => (lang === 'ar' ? 'ar-EG' : 'en-GB');

export const formatDay = (iso: string | number, lang: string): string => new Date(iso).toLocaleDateString(locale(lang), { day: 'numeric', month: 'short', year: 'numeric' });
export const formatShortDay = (iso: string | number, lang: string): string => new Date(iso).toLocaleDateString(locale(lang), { day: 'numeric', month: 'short' });
export const formatTime = (iso: string | number, lang: string): string => new Date(iso).toLocaleTimeString(locale(lang), { hour: '2-digit', minute: '2-digit' });
export const formatStamp = (iso: string | number, lang: string): string =>
  new Date(iso).toLocaleString(locale(lang), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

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
