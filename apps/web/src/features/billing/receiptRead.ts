import type { RECEIPT_APPS, receiptReadSchema } from '@casecapture/shared';
import type { z } from 'zod';

/**
 * Reading a payment screenshot ON THE DENTIST'S DEVICE (InstaPay / Vodafone Cash, English or Arabic).
 *
 * Two layers, like the other readers:
 *  - {@link parseReceiptText}: pure text -> {@link ReceiptRead}. Digits of either script, both reading orders, no guessing: a field that
 *    cannot be told apart is left out (the dentist can type it; the server holds whatever it cannot check).
 *  - {@link readReceiptImage}: the thin adapter (SHA-256 of the picture + the on-device text reader). The picture never leaves the device
 *    here; only the small `ReceiptRead` summary goes up with the file.
 */

export type ReceiptRead = z.infer<typeof receiptReadSchema>;
export type ReceiptApp = (typeof RECEIPT_APPS)[number];

/* ------------------------------ text helpers ------------------------------ */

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

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/* ------------------------------ which app ------------------------------ */

const INSTA = /insta\s*-?\s*pay|إنستا\s*باي|انستا\s*باي|إنستاباي|انستاباي/i;
const VODA = /vodafone\s*cash|فودافون\s*كاش|vodafone|فودافون/i;

function detectApp(text: string): ReceiptApp | undefined {
  const i = text.search(INSTA);
  const v = text.search(VODA);
  if (i < 0 && v < 0) return undefined;
  if (i >= 0 && (v < 0 || i < v)) return 'instapay';
  return 'vodafone_cash';
}

/* ------------------------------ amount ------------------------------ */

const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?`;
const CUR = String.raw`(?:(?<![A-Za-z])(?:EGP|E\.\s?G\.\s?P\.?|L\.\s?E\.?|LE)(?![A-Za-z])|جنيه|جنية|ج\.\s?م\.?|جم)`;
const AMOUNT_BEFORE_CUR = new RegExp(`${NUM}\\s*${CUR}`, 'i');
const AMOUNT_AFTER_CUR = new RegExp(`${CUR}\\s*${NUM}`, 'i');
const AMOUNT_LABEL = /amount|total|transferred|sent|paid|المبلغ|مبلغ|قيمة|الاجمالي|الإجمالي|تم تحويل|تم دفع/i;
/** Lines that print other sums (the fee, what is left in the wallet): never the payment. */
const NOT_THE_PAYMENT = /fee|fees|charge|commission|balance|رسوم|مصاريف|مصروفات|عمولة|الرصيد|رصيد/i;
const MAX_EGP = 10_000_000;

const toPiasters = (whole: string, frac = ''): number => Number(whole.replace(/,/g, '')) * 100 + Number(frac.padEnd(2, '0') || 0);

function amountIn(line: string, needCurrency: boolean): number | undefined {
  const m = AMOUNT_BEFORE_CUR.exec(line) ?? AMOUNT_AFTER_CUR.exec(line);
  const hit = m ?? (needCurrency ? null : new RegExp(NUM).exec(line));
  if (!hit) return undefined;
  const p = toPiasters(hit[1]!, hit[2]);
  return p > 0 && p <= MAX_EGP * 100 ? p : undefined;
}

function findAmount(ls: string[]): number | undefined {
  // 1) a line that says "Amount" / "المبلغ" (the number is on it, or on the line after it)
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!;
    if (!AMOUNT_LABEL.test(l) || NOT_THE_PAYMENT.test(l)) continue;
    const here = amountIn(l, false);
    if (here !== undefined) return here;
    const next = ls[i + 1];
    if (next && !NOT_THE_PAYMENT.test(next)) {
      const a = amountIn(next, false);
      if (a !== undefined) return a;
    }
  }
  // 2) the first number printed with a currency
  for (const l of ls) {
    if (NOT_THE_PAYMENT.test(l)) continue;
    const a = amountIn(l, true);
    if (a !== undefined) return a;
  }
  return undefined;
}

/* ------------------------------ reference ------------------------------ */

const REF_LABEL = /reference|ref\b|ref\.|transaction|txn|trx|رقم العملية|رقم العمليه|رقم المرجع|المرجع|رقم المعاملة|رقم الحركة/i;
const PHONE_LIKE = /^(?:\+?20)?0?1[0125]\d{8}$/;
const ID_TOKEN = /[A-Za-z0-9][A-Za-z0-9_-]{5,}/g;

function idTokens(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(ID_TOKEN)) {
    const tok = m[0].replace(/[-_]+$/, '');
    if (tok.length < 6 || tok.length > 64) continue;
    if ((tok.match(/\d/g)?.length ?? 0) < 3) continue; // a word, not an id
    if (PHONE_LIKE.test(tok)) continue;
    if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(tok)) continue;
    out.push(tok);
  }
  return out;
}

const longest = (xs: string[]): string | undefined => xs.reduce<string | undefined>((best, x) => (best === undefined || x.length > best.length ? x : best), undefined);

function findRef(ls: string[]): string | undefined {
  for (let i = 0; i < ls.length; i++) {
    const m = REF_LABEL.exec(ls[i]!);
    if (!m) continue;
    // after the label on its own line first, then the next two lines (a sparse reading splits label and value)
    const after = ls[i]!.slice(m.index + m[0].length);
    const found = longest(idTokens(after)) ?? longest(idTokens(ls[i + 1] ?? '')) ?? longest(idTokens(ls[i + 2] ?? ''));
    if (found) return found;
  }
  return undefined;
}

/* ------------------------------ receiver ------------------------------ */

const RECEIVER_LABEL = /\bto\b|receiver|recipient|beneficiary|إلى|الى|المستلم|المستفيد|المرسل إليه|المحول إليه/i;
const SENDER_LABEL = /\bfrom\b|sender|من\s|المرسل(?! إليه)|المحول من|من:/i;
const IPA = /[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9.-]*/;
const PHONE_IN_TEXT = /(?:\+?\s?20[\s-]?)?0?\s?1[0125](?:[\s-]?\d){8}/;

function phoneDigits(raw: string): string | undefined {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('20') && d.length === 12) d = `0${d.slice(2)}`;
  else if (d.length === 10 && d.startsWith('1')) d = `0${d}`;
  return /^01[0125]\d{8}$/.test(d) ? d : undefined;
}

function receiverIn(s: string): string | undefined {
  const ipa = IPA.exec(s);
  if (ipa) return ipa[0].toLowerCase().slice(0, 80);
  const ph = PHONE_IN_TEXT.exec(s);
  return ph ? phoneDigits(ph[0]) : undefined;
}

function findReceiver(ls: string[]): string | undefined {
  // a line (or the next one) that names the receiver
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!;
    const m = RECEIVER_LABEL.exec(l);
    if (!m) continue;
    // "From: a  To: b" on one line: look only after the receiver word
    const found = receiverIn(l.slice(m.index + m[0].length)) ?? (SENDER_LABEL.test(ls[i + 1] ?? '') ? undefined : receiverIn(ls[i + 1] ?? ''));
    if (found) return found;
  }
  // nothing labelled: the first one that is not on a "From" line
  for (let i = 0; i < ls.length; i++) {
    if (SENDER_LABEL.test(ls[i]!)) continue;
    const found = receiverIn(ls[i]!);
    if (found) return found;
  }
  return undefined;
}

/* ------------------------------ date and time ------------------------------ */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  يناير: 1, فبراير: 2, مارس: 3, أبريل: 4, ابريل: 4, إبريل: 4, مايو: 5, يونيو: 6, يونية: 6, يوليو: 7, يولية: 7, أغسطس: 8, اغسطس: 8, سبتمبر: 9, أكتوبر: 10, اكتوبر: 10, نوفمبر: 11, ديسمبر: 12,
};
const MONTH_NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

interface DayParts {
  y: number;
  m: number;
  d: number;
  at: number;
  len: number;
}

function findDate(text: string): DayParts | undefined {
  const cands: DayParts[] = [];
  const add = (m: RegExpExecArray, y: number, mo: number, d: number) => cands.push({ y, m: mo, d, at: m.index, len: m[0].length });
  let m: RegExpExecArray | null;
  // 2026-10-12 (also 2026/10/12)
  const iso = /(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g;
  while ((m = iso.exec(text))) add(m, +m[1]!, +m[2]!, +m[3]!);
  // 12/10/2026 (day first, as the Egyptian apps print it) and 12-10-26
  const dmy = /(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/g;
  while ((m = dmy.exec(text))) add(m, m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[2]!, +m[1]!);
  // 12 Oct 2026 / ١٢ أكتوبر ٢٠٢٦
  const dMonY = new RegExp(`(?<!\\d)(\\d{1,2})\\s*(?:of\\s+)?(${MONTH_NAMES})[a-z]*\\.?,?\\s*(\\d{4})`, 'gi');
  while ((m = dMonY.exec(text))) add(m, +m[3]!, MONTHS[m[2]!.toLowerCase()]!, +m[1]!);
  // Oct 12, 2026
  const monDY = new RegExp(`(${MONTH_NAMES})[a-z]*\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})`, 'gi');
  while ((m = monDY.exec(text))) add(m, +m[3]!, MONTHS[m[1]!.toLowerCase()]!, +m[2]!);
  cands.sort((a, b) => a.at - b.at);
  return cands[0];
}

interface Clock {
  h: number;
  mi: number;
  at: number;
}

function findTimes(text: string): Clock[] {
  const out: Clock[] = [];
  for (const m of text.matchAll(/(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|am|pm|ص|م)?/g)) {
    let h = +m[1]!;
    const mi = +m[2]!;
    const suffix = m[3]?.toLowerCase();
    if (suffix === 'pm' || suffix === 'م') h = h % 12 + 12;
    else if (suffix === 'am' || suffix === 'ص') h = h % 12;
    if (h > 23 || mi > 59) continue;
    out.push({ h, mi, at: m.index });
  }
  return out;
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

function findPaidAt(text: string, now: number): number | undefined {
  const date = findDate(text);
  if (!date) return undefined;
  // A year before 1700 is the Hijri calendar (e.g. 1448): which day that is cannot be told for sure, so it is left unread.
  if (date.y < 1700 || date.m < 1 || date.m > 12 || date.d < 1 || date.d > 31) return undefined;
  const times = findTimes(text);
  // the time closest after the date (same line or the next), else the closest one anywhere
  const clock = times.find((c) => c.at >= date.at + date.len) ?? times[0];
  if (!clock) return undefined;
  const t = cairoToUtc(date.y, date.m, date.d, clock.h, clock.mi);
  if (t === undefined || t <= 0) return undefined;
  if (t > now + 36 * 3_600_000 || t < Date.UTC(2020, 0, 1)) return undefined; // from the future or from before these apps: unsure
  return t;
}

/* ------------------------------ the whole read ------------------------------ */

export interface ParseOptions {
  /** The reader's own certainty, 0..1. Passed through (clamped). */
  confidence?: number;
  /** Clock for the "not from the future" check (tests). */
  now?: number;
}

/**
 * Text read from a payment screenshot -> the fields we could find. Nothing is invented: an unclear field is missing, and text that is
 * not a receipt gives an (almost) empty answer. `imageHash` is added by {@link readReceiptImage}.
 */
export function parseReceiptText(raw: string, opts: ParseOptions = {}): ReceiptRead {
  const text = normalizeReceiptText(raw ?? '');
  const ls = lines(text);
  const out: ReceiptRead = {};
  const amount = findAmount(ls);
  const ref = findRef(ls);
  const receiver = findReceiver(ls);
  const paidAt = findPaidAt(text, opts.now ?? Date.now());
  if (amount !== undefined) out.amount = amount;
  if (ref !== undefined) out.ref = ref;
  if (receiver !== undefined) out.receiver = receiver;
  if (paidAt !== undefined) out.paidAt = paidAt;
  const app = detectApp(text);
  // 'unknown' says "this looked like a receipt of some other app"; plain noise stays empty.
  if (app) out.app = app;
  else if (Object.keys(out).length > 0) out.app = 'unknown';
  if (opts.confidence !== undefined && Number.isFinite(opts.confidence)) out.confidence = Math.min(1, Math.max(0, opts.confidence));
  return out;
}

/** A read worth showing: at least the amount or the transaction id came out. */
export const readFoundSomething = (r: ReceiptRead): boolean => r.amount !== undefined || r.ref !== undefined;

/* ------------------------------ the picture ------------------------------ */

async function bytesOf(blob: Blob): Promise<ArrayBuffer> {
  return typeof blob.arrayBuffer === 'function' ? blob.arrayBuffer() : new Response(blob).arrayBuffer();
}

/** SHA-256 of the picture's bytes as 64 lower-case hex characters (the server's "seen this exact picture before" check). */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await bytesOf(blob));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What a text reader hands back: the words as one text, and how sure it is (0..100). */
export type ReceiptTextReader = (image: Blob, signal?: AbortSignal) => Promise<{ text: string; confidence: number }>;

/** The real reader: the same on-device engine the photos use (English + Arabic data; English only when the Arabic data cannot be loaded). */
export const readTextOnDevice: ReceiptTextReader = async (image, signal) => {
  const [{ createBrowserRaster }, { recognizeRaster }, { getEngine }] = await Promise.all([import('../reader/raster'), import('../reader/read'), import('../reader/engine')]);
  const engine = getEngine();
  let langs = 'eng+ara';
  try {
    await engine.warm(langs, signal);
  } catch {
    langs = 'eng';
  }
  const raster = await createBrowserRaster(image);
  try {
    const r = await recognizeRaster(raster, { langs, layout: 'sparse', engine, signal, timeoutMs: 30_000 });
    const confs = r.words.map((w) => w.conf).filter((c) => Number.isFinite(c));
    const confidence = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
    // one line per reader line, so "Amount" and its number stay together
    const text = r.lines.length ? r.lines.map((l) => l.text).join('\n') : r.text;
    return { text, confidence };
  } finally {
    raster.close();
  }
};

/** Read a screenshot on the device. Rejects when the picture cannot be read at all (the caller falls back to typing). */
export async function readReceiptImage(file: Blob, reader: ReceiptTextReader = readTextOnDevice, opts: { signal?: AbortSignal; now?: number } = {}): Promise<ReceiptRead> {
  const [imageHash, { text, confidence }] = await Promise.all([sha256Hex(file).catch(() => undefined), reader(file, opts.signal)]);
  const read = parseReceiptText(text, { confidence: confidence / 100, now: opts.now });
  if (imageHash) read.imageHash = imageHash;
  return read;
}

/* ------------------------------ the amount box ------------------------------ */

/** What the dentist typed in the amount box ("300", "300.50", "٣٠٠") -> piasters; null when empty or not an amount. */
export function textToPiasters(text: string): number | null {
  const t = normalizeReceiptText(text).replace(/[,\s]/g, '');
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const p = toPiasters(m[1]!, m[2]);
  return p > 0 ? p : null;
}

/** 30000 -> "300", 30050 -> "300.50" (the text that goes into the amount box). */
export const piastersToText = (p: number): string => (p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2));
