import type { RECEIPT_APPS, receiptReadSchema } from '@casecapture/shared';
import type { z } from 'zod';
import type { EngineLine } from '../reader/engine';
import { mergeReadings, type PictureSize } from './receiptMerge';

/**
 * Reading a payment screenshot ON THE DENTIST'S DEVICE (InstaPay / Vodafone Cash, English or Arabic).
 *
 * Two layers, like the other readers:
 *  - {@link parseReceiptText}: pure text -> {@link ReceiptRead}. Digits of either script, both reading orders, no guessing: a field that
 *    cannot be told apart is left out (the dentist can type it; the server holds whatever it cannot check).
 *  - {@link scanReceiptImage}: the adapter (SHA-256 of the picture + two on-device readings merged by {@link mergeReadings}). The picture never leaves the device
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
/** Vodafone Cash screens print no name (a logo only): these phrases are theirs. The reader's last-letter mistakes ("بنجام") are tolerated. */
const VODA_PHRASES = [/المبلغ\s*الكلي\s*المستحق/, /لقد\s*تم\s*الدفع\s*بنج/];
const OPERATION_NUMBER = /رقم\s*العملي[ةه]/;
const POUNDS_AR = /جنيه|جنية/;

function detectApp(text: string): ReceiptApp | undefined {
  const i = text.search(INSTA);
  const v = text.search(VODA);
  if (i >= 0 && (v < 0 || i < v)) return 'instapay';
  if (v >= 0) return 'vodafone_cash';
  if (VODA_PHRASES.some((p) => p.test(text)) || (OPERATION_NUMBER.test(text) && POUNDS_AR.test(text))) return 'vodafone_cash';
  return undefined;
}

/* ------------------------------ amount ------------------------------ */

const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?`;
const CUR = String.raw`(?:(?<![A-Za-z])(?:EGP|E\.\s?G\.\s?P\.?|L\.\s?E\.?|LE)(?![A-Za-z])|جنيه|جنية|ج\.\s?م\.?|جم)`;
const AMOUNT_BEFORE_CUR = new RegExp(`${NUM}\\s*${CUR}`, 'i');
const AMOUNT_AFTER_CUR = new RegExp(`${CUR}\\s*${NUM}`, 'i');
/** A line that names the amount that was transferred (the reader's small spelling mistakes, "المبلعغ", are tolerated). */
const AMOUNT_LABEL = /\b(?:transfer(?:red)?\s+amount|amount|transferred|sent|paid)\b|مبلغ\s*التحويل|(?:ال)?مبل[غع]{1,2}|قيمة|تم\s*تحويل|تم\s*دفع/i;
/**
 * A row that prints the total WITH the fee: "Total", "الإجمالي", "المبلغ الكلي المستحق". The caption "اجمالي المبلغ" (printed under the big amount)
 * is NOT one: it is followed by the word for "amount".
 */
const TOTAL_ROW = /\btotal\b|(?:ال)?[اإأ]جمال[يى](?!\s*(?:ال)?مبل)|الكلي|المستحق/i;
const FEE_ROW = /fee|charge|commission|رسوم|مصاريف|مصروفات|عمولة/i;
const BALANCE_ROW = /balance|الرصيد|رصيد/i;
/** Lines that print other sums (the fee, what is left in the wallet, the total with the fee): never the payment itself. */
const NOT_THE_PAYMENT = new RegExp(`${FEE_ROW.source}|${BALANCE_ROW.source}|${TOTAL_ROW.source}`, 'i');
const MAX_EGP = 10_000_000;

const toPiasters = (whole: string, frac = ''): number => Number(whole.replace(/,/g, '')) * 100 + Number(frac.padEnd(2, '0') || 0);
const fitsAmount = (p: number, allowZero: boolean): number | undefined => ((allowZero ? p >= 0 : p > 0) && p <= MAX_EGP * 100 ? p : undefined);

/** A line without what is not money: clock times, dates, phone numbers and long ids. */
function withoutNoise(line: string): string {
  return line
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    .replace(/(?<!\d)\d{1,4}[-/]\d{1,2}[-/]\d{1,4}(?!\d)/g, ' ')
    .replace(new RegExp(PHONE_IN_TEXT.source, 'g'), ' ')
    .replace(/\d{9,}/g, ' ');
}

function amountIn(line: string, needCurrency: boolean, allowZero = false): number | undefined {
  const s = withoutNoise(line);
  const m = AMOUNT_BEFORE_CUR.exec(s) ?? AMOUNT_AFTER_CUR.exec(s);
  const hit = m ?? (needCurrency ? null : new RegExp(NUM).exec(s));
  if (!hit) return undefined;
  return fitsAmount(toPiasters(hit[1]!, hit[2]), allowZero);
}

const CLEAN_AMOUNT_LINE = new RegExp(String.raw`^[\s"'“”«»|.:\-–—•·]*(?:(?:EGP|LE|L\.E\.?|جنيه)\s*)?${NUM}[^\d]{0,14}$`, 'i');

/**
 * A line that is just the amount: it starts with the number, nothing else digit-like is on it, and the few letters after it are where the
 * currency is printed ("650", "300 EGP", "10 ecP": the reader often garbles the currency).
 */
function cleanAmountLine(line: string | undefined, allowZero = false): number | undefined {
  const m = line ? CLEAN_AMOUNT_LINE.exec(line.trim()) : null;
  return m ? fitsAmount(toPiasters(m[1]!, m[2]), allowZero) : undefined;
}

/** The value of a "label value" row: on the row itself, else the row below when that is just an amount. */
function rowValue(ls: string[], i: number): number | undefined {
  return amountIn(ls[i]!, false, true) ?? cleanAmountLine(ls[i + 1], true);
}

/** "4,300" / "650" / "300.50" (the biggest number on the screen, as the picture reader wrote it) -> piasters. */
function bigNumberToPiasters(text: string | undefined): number | undefined {
  const m = text ? new RegExp(`^${NUM}$`).exec(text.trim()) : null;
  return m ? fitsAmount(toPiasters(m[1]!, m[2]), false) : undefined;
}

/**
 * The payment amount, never guessed. In this order:
 *  a. the number beside a "transfer amount" caption (on its line, else the line above when that is just an amount, else the line below);
 *  b. the biggest number printed on the screen (measured by the picture reader);
 *  c. the total minus the fee, when the screen prints both (a total and no fee label at all: the total is the amount);
 *  d. the first number printed with a currency.
 * Fee, balance and total rows are never taken as the payment, and when the screen also prints a total and a fee, amount + fee must be
 * the total or the amount is left out.
 */
function findAmount(ls: string[], bigNumber?: string): number | undefined {
  const big = bigNumberToPiasters(bigNumber);
  let total: number | undefined;
  let fee: number | undefined;
  let feeLabel = false;
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!;
    if (TOTAL_ROW.test(l)) total ??= rowValue(ls, i);
    else if (FEE_ROW.test(l)) {
      feeLabel = true;
      fee ??= rowValue(ls, i);
    }
  }

  let amount: number | undefined;
  for (let i = 0; i < ls.length && amount === undefined; i++) {
    const l = ls[i]!;
    if (!AMOUNT_LABEL.test(l) || NOT_THE_PAYMENT.test(l)) continue;
    amount = amountIn(l, false);
    if (amount !== undefined) break;
    // above / below the caption: only a line that is just an amount, and never another number than the biggest one on the screen
    for (const near of [ls[i - 1], ls[i + 1]]) {
      const a = cleanAmountLine(near);
      if (a !== undefined && (big === undefined || a === big)) {
        amount = a;
        break;
      }
    }
  }
  amount ??= big;

  if (amount !== undefined) return total !== undefined && fee !== undefined && amount + fee !== total ? undefined : amount;

  if (total !== undefined) {
    if (!feeLabel) return fitsAmount(total, false);
    return fee !== undefined && total > fee ? fitsAmount(total - fee, false) : undefined; // a fee that could not be read: not guessed
  }
  for (const l of ls) {
    if (NOT_THE_PAYMENT.test(l)) continue;
    const a = amountIn(l, true);
    if (a !== undefined) return a;
  }
  return undefined;
}

/** True when the text has a row for the fee or for the total with the fee (the Arabic reading saw what the English one cannot). */
export const hasFeeOrTotalRow = (raw: string): boolean => lines(normalizeReceiptText(raw)).some((l) => FEE_ROW.test(l) || TOTAL_ROW.test(l));

/* ------------------------------ reference ------------------------------ */

const REF_LABEL = /reference|ref\b|ref\.|transaction|txn|trx|رقم العملية|رقم العمليه|رقم المرجع|الرقم المرجعي|المرجع|رقم المعاملة|رقم الحركة/i;
const PHONE_LIKE = /^(?:\+?20)?0?1[0125]\d{8}$/;
const ID_TOKEN = /[A-Za-z0-9][A-Za-z0-9_-]{5,}/g;
const DATE_LABEL = /\bdate\b|\btime\b|التاريخ|تاريخ|الوقت/i;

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
  // No label read: one stand-alone run of 10-16 digits (not a phone, not on a date line) is the transaction number. Two of them: not guessed.
  const runs = new Set<string>();
  for (const l of ls) {
    if (findDate(l)) continue;
    for (const m of l.matchAll(/(?<![\dA-Za-z])\d{10,16}(?![\dA-Za-z])/g)) if (!PHONE_LIKE.test(m[0])) runs.add(m[0]);
  }
  return runs.size === 1 ? [...runs][0] : undefined;
}

/* ------------------------------ receiver ------------------------------ */

const L = String.raw`(?<![\p{L}])`;
const R = String.raw`(?![\p{L}])`;
const RECEIVER_LABEL = new RegExp(`${L}(?:to|receiver|recipient|beneficiary|إلى|الى|إلي|المستلم|المستفيد|المرسل إليه|المحول إليه)${R}`, 'iu');
/** A line that starts with the word for the sender ("From", "من"): the addresses on it and on the two lines after it are the sender's. */
const SENDER_LABEL = new RegExp(`^[\\s"'|.:\\-–—•·]*(?:from|sender|من|المرسل(?! إليه)|المحول من)${R}`, 'iu');
const IPA = /[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9.-]*/;
const PHONE_IN_TEXT = /(?<!\d)(?:\+?\s?20[\s-]?)?0?\s?1[0125](?:[\s-]?\d){8}(?!\d)/;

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

/**
 * The receiver: after a "To" label (on its line, then on up to four lines below, stopping at a sender, reference or date label), the first
 * phone or `name@bank` address. With no label: the last of two or more addresses (every layout prints the sender first); a single one is
 * not guessed.
 */
function findReceiver(ls: string[]): string | undefined {
  // the sender's lines: the "From" line and the two after it, up to the receiver's own label
  const sender = new Set<number>();
  for (let i = 0; i < ls.length; i++) {
    if (!SENDER_LABEL.test(ls[i]!)) continue;
    sender.add(i);
    for (let k = 1; k <= 2 && i + k < ls.length; k++) {
      if (RECEIVER_LABEL.test(ls[i + k]!)) break;
      sender.add(i + k);
    }
  }
  for (let i = 0; i < ls.length; i++) {
    const m = RECEIVER_LABEL.exec(ls[i]!);
    if (!m) continue;
    const here = receiverIn(ls[i]!.slice(m.index + m[0].length));
    if (here) return here;
    for (let k = 1; k <= 4 && i + k < ls.length; k++) {
      const next = ls[i + k]!;
      if (SENDER_LABEL.test(next) || REF_LABEL.test(next) || DATE_LABEL.test(next)) break;
      if (sender.has(i + k)) continue;
      const found = receiverIn(next);
      if (found) return found;
    }
  }
  const all: string[] = [];
  for (const l of ls) {
    for (const m of l.matchAll(new RegExp(`${IPA.source}|${PHONE_IN_TEXT.source}`, 'g'))) {
      const one = receiverIn(m[0]);
      if (one && !all.includes(one)) all.push(one);
    }
  }
  return all.length >= 2 ? all[all.length - 1] : undefined;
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
  /** The biggest number on the picture (measured by its height), exactly as read: the amount when no caption says otherwise. */
  bigNumber?: string;
  /** The numbers of this picture are written in Arabic-Indic digits, which the reader cannot read: no number is reported at all. */
  arabicDigits?: boolean;
}

/**
 * Text read from a payment screenshot -> the fields we could find. Nothing is invented: an unclear field is missing, and text that is
 * not a receipt gives an (almost) empty answer. `imageHash` is added by {@link scanReceiptImage}.
 */
export function parseReceiptText(raw: string, opts: ParseOptions = {}): ReceiptRead {
  const text = normalizeReceiptText(raw ?? '');
  const ls = lines(text);
  const out: ReceiptRead = {};
  if (!opts.arabicDigits) {
    const amount = findAmount(ls, opts.bigNumber);
    const ref = findRef(ls);
    const receiver = findReceiver(ls);
    const paidAt = findPaidAt(text, opts.now ?? Date.now());
    if (amount !== undefined) out.amount = amount;
    if (ref !== undefined) out.ref = ref;
    if (receiver !== undefined) out.receiver = receiver;
    if (paidAt !== undefined) out.paidAt = paidAt;
  }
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

/** One reading of the picture by the text reader: its lines with boxes (source pixels), the picture's size and the mean word certainty 0..100. */
export interface ReceiptReading extends PictureSize {
  lines: EngineLine[];
  confidence: number;
}

/**
 * Which reading: 'english' = English data only (reads every Western digit correctly); 'mixed' = English + Arabic data (reads the labels
 * and the Arabic words, but corrupts digits). The mixed one resolves to null when the Arabic data cannot be loaded.
 */
export type ReceiptPass = 'english' | 'mixed';
export type ReceiptReader = (image: Blob, pass: ReceiptPass, signal?: AbortSignal) => Promise<ReceiptReading | null>;

/**
 * Measured in a real browser on real screenshots: the ENGLISH reading (the one the numbers come from) reads the big amount right only on the picture as it is
 * (with stretched contrast "750" came out as 790 and "10" as 1), so it gets no preparation. The MIXED reading only supplies labels and rows, and reads the grey
 * labels better with stretched contrast (no black-and-white). A screenshot is never tilted, and the automatic straightening misfires on these screens (it found
 * 2-6 degrees on a perfectly straight picture and then misread it): both readings are made without it.
 */
const MIXED_PREP = { contrast: true, binarize: false } as const;
const READ_TIMEOUT_MS = 30_000;

/** The real reader: the same on-device engine the photos use. */
export const readTextOnDevice: ReceiptReader = async (image, pass, signal) => {
  const [{ createBrowserRaster }, { recognizeRaster }, { getEngine }] = await Promise.all([import('../reader/raster'), import('../reader/read'), import('../reader/engine')]);
  const engine = getEngine();
  const langs = pass === 'english' ? 'eng' : 'eng+ara';
  if (pass === 'mixed') {
    try {
      await engine.warm(langs, signal);
    } catch (e) {
      if (signal?.aborted) throw e;
      return null; // no Arabic data (offline, blocked): the English reading stands alone
    }
  }
  const raster = await createBrowserRaster(image);
  try {
    const r = await recognizeRaster(raster, { langs, layout: pass === 'english' ? 'sparse' : 'block', ...(pass === 'mixed' ? { prep: MIXED_PREP } : {}), deskew: 0, engine, signal, timeoutMs: READ_TIMEOUT_MS });
    const confs = r.words.map((w) => w.conf).filter((c) => Number.isFinite(c));
    const confidence = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
    return { lines: r.lines, width: raster.width, height: raster.height, confidence };
  } finally {
    raster.close();
  }
};

/** A hint for the screen that is not part of the read the server gets. */
export type ReceiptScanNote = 'arabic_digits';

export interface ReceiptScan {
  read: ReceiptRead;
  /** `arabic_digits`: the numbers are written in Arabic-Indic digits, which cannot be read; nothing numeric was reported. */
  note?: ReceiptScanNote;
}

const FIELDS = ['amount', 'ref', 'receiver', 'paidAt'] as const;
const complete = (r: ReceiptRead): boolean => FIELDS.every((k) => r[k] !== undefined);

/**
 * Read a screenshot on the device. Rejects when the picture cannot be read at all (the caller falls back to typing).
 *
 * Reading 1 is English only: it reads the digits right. When it already gives amount, transaction id, receiver and time, that is all. Otherwise
 * reading 2 (English + Arabic) is merged with it for the labels; the digits still come from reading 1. If the second reading cannot be made,
 * the first result stands.
 */
export async function scanReceiptImage(file: Blob, reader: ReceiptReader = readTextOnDevice, opts: { signal?: AbortSignal; now?: number } = {}): Promise<ReceiptScan> {
  const hashed = sha256Hex(file).catch(() => undefined);
  const first = await reader(file, 'english', opts.signal);
  if (!first) throw new Error('no-reading');
  const size = { width: first.width, height: first.height };
  const m1 = mergeReadings(first.lines, null, size);
  const r1 = parseReceiptText(m1.lines.join('\n'), { now: opts.now, bigNumber: m1.bigNumber, confidence: first.confidence / 100 });

  let read = r1;
  let note: ReceiptScanNote | undefined;
  if (!complete(r1)) {
    let second: ReceiptReading | null = null;
    try {
      second = await reader(file, 'mixed', opts.signal);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
    }
    if (second) {
      const m2 = mergeReadings(first.lines, second.lines, size);
      const text2 = m2.lines.join('\n');
      const confidence = (first.confidence + second.confidence) / 2 / 100;
      const r2 = parseReceiptText(text2, { now: opts.now, bigNumber: m2.bigNumber, arabicDigits: m2.arabicDigits, confidence });
      read = r2;
      if (m2.arabicDigits) note = 'arabic_digits'; // nothing numeric from either reading: the first one may hold plausible-looking noise
      else {
        // the merged result, but never poorer than the English reading alone
        if (r2.ref === undefined && r1.ref !== undefined) read.ref = r1.ref;
        if (r2.receiver === undefined && r1.receiver !== undefined) read.receiver = r1.receiver;
        if (r2.paidAt === undefined && r1.paidAt !== undefined) read.paidAt = r1.paidAt;
        // an amount the Arabic labels did not confirm is only taken from the English reading when the Arabic one saw no fee / total row to check it against
        if (r2.amount === undefined && r1.amount !== undefined && !hasFeeOrTotalRow(text2)) read.amount = r1.amount;
        if (read.app === undefined && r1.app !== undefined) read.app = r1.app;
      }
    }
  }
  const imageHash = await hashed;
  if (imageHash) read.imageHash = imageHash;
  return note ? { read, note } : { read };
}

/** {@link scanReceiptImage} without the screen hint. */
export async function readReceiptImage(file: Blob, reader: ReceiptReader = readTextOnDevice, opts: { signal?: AbortSignal; now?: number } = {}): Promise<ReceiptRead> {
  return (await scanReceiptImage(file, reader, opts)).read;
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
