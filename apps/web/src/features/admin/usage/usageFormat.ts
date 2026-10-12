import { BYTES_PER_GB } from './usageCost';

/** Money, sizes and big numbers the way the Usage page writes them (English or Arabic digits, never a raw float). */

const locale = (lang: string) => (lang === 'ar' ? 'ar-EG' : 'en-US');

/** "$7.40", "$0.031", "$148": more digits for small amounts so a tiny cost never shows as zero. */
export function formatUsd(value: number, lang: string): string {
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 3 : abs === 0 ? 2 : 4;
  return new Intl.NumberFormat(locale(lang), { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

export function formatEur(value: number, lang: string): string {
  const whole = Number.isInteger(value);
  return new Intl.NumberFormat(locale(lang), { style: 'currency', currency: 'EUR', minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(value);
}

export const formatMoney = (value: number, currency: 'USD' | 'EUR', lang: string): string => (currency === 'EUR' ? formatEur(value, lang) : formatUsd(value, lang));

/** A price as the list holds it: "$0.30", "$5.00", "$0.001" (two decimals at least, four at most). */
export const formatUsdPrice = (value: number, lang: string): string => new Intl.NumberFormat(locale(lang), { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value);

/** A price per unit as typed in the price list: no trailing zeros, up to 4 decimals ("0.001", "5", "0.3"). */
export const formatPrice = (value: number, lang: string): string => new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 4 }).format(value);

/** 1,234,567 -> "1.2M"; Arabic gets its own short form from the browser. */
export const formatCompact = (value: number, lang: string): string => new Intl.NumberFormat(locale(lang), { notation: 'compact', maximumFractionDigits: 1 }).format(value);

/** "310 MB", "3.8 GB": decimal units (1 GB = a billion bytes), the way the file store is sold. */
export function formatBytes(bytes: number, lang: string): string {
  const unit = (n: number, name: string, digits: number) => `${new Intl.NumberFormat(locale(lang), { maximumFractionDigits: digits }).format(n)} ${name}`;
  if (bytes >= BYTES_PER_GB) return unit(bytes / BYTES_PER_GB, 'GB', bytes >= 10 * BYTES_PER_GB ? 1 : 2);
  if (bytes >= 1_000_000) return unit(bytes / 1_000_000, 'MB', bytes >= 100_000_000 ? 0 : 1);
  if (bytes >= 1000) return unit(bytes / 1000, 'KB', 0);
  return unit(bytes, 'B', 0);
}

/** A whole percent of a 0..1 share ("62%"). */
export const formatShare = (share: number, lang: string): string => new Intl.NumberFormat(locale(lang), { style: 'percent', maximumFractionDigits: 0 }).format(share);
