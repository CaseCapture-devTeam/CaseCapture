/**
 * Text helpers for payment screenshots (InstaPay / Vodafone Cash), shared by the phone (on-device reader) and the server (AI reader), so that
 * both sides fold digits, read amounts, convert Cairo time and recognise phone numbers in exactly one way.
 */

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN = '۰۱۲۳۴۵۶۷۸۹';

/** Plain text the rules can rely on: Western digits, one decimal point, no direction marks, tidy spaces. Lines are kept. */
export function normalizeReceiptText(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\r/g, '');
}

/** The largest amount a payment screenshot may show, in pounds. */
export const MAX_RECEIPT_EGP = 10_000_000;

/** "4300" + "5" -> 430050 piasters (the fraction is padded: ".5" is 50 piasters). Digits only; the caller has checked the shape. */
export const toPiasters = (whole: string, frac = ''): number => Number(whole.replace(/,/g, '')) * 100 + Number(frac.padEnd(2, '0') || 0);

/** What the dentist typed in the amount box ("300", "300.50", "٣٠٠") -> piasters; null when empty or not an amount. */
export function textToPiasters(text: string): number | null {
  const t = normalizeReceiptText(text).replace(/[,\s]/g, '');
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const p = toPiasters(m[1]!, m[2]);
  return p > 0 ? p : null;
}

/** The instant (UTC ms) at which Cairo's wall clock showed this date and time (the apps print Egypt time). */
export function cairoToUtc(y: number, mo: number, d: number, h: number, mi: number): number | undefined {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(asUtc).getUTCMonth() !== mo - 1) return undefined; // 31 Feb and friends
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    const offsetAt = (t: number) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
      return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) - t;
    };
    let t = asUtc - offsetAt(asUtc);
    t = asUtc - offsetAt(t);
    return t;
  } catch {
    return asUtc - 2 * 3_600_000; // no time-zone data: Egypt's winter time
  }
}

/** An Egyptian mobile number written any usual way ("010 5550 1234", "+20 10 5550 1234", "٠١٠٥٥٥٠١٢٣٤") -> the 11 digits "01[0125]xxxxxxxx", else undefined. */
export function receiptPhoneDigits(raw: string): string | undefined {
  let d = normalizeReceiptText(raw).replace(/\D/g, '');
  if (d.startsWith('0020') && d.length === 14) d = d.slice(2);
  if (d.startsWith('20') && d.length === 12) d = `0${d.slice(2)}`;
  else if (d.length === 10 && d.startsWith('1')) d = `0${d}`;
  return /^01[0125]\d{8}$/.test(d) ? d : undefined;
}
