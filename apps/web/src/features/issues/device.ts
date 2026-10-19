import type { IssueDevice, IssueFormFactor } from '@casecapture/shared';
import { db } from '@/storage/db';
import i18n from '@/i18n';
import { describeBrowser, runsInstalled, storageFacts } from '@/features/drive/diag/deviceInfo';

/**
 * What kind of device this is, in a few safe words, for a problem report: the browser family and major version, the system and its major version, phone / tablet / computer,
 * installed app or browser tab, the connection type the browser tells, how full the storage is and how many cases and photos are on the device. Never the full browser
 * string, never a device model, never an address.
 */

/** "Chrome 141 on Android 12" -> { browser: "Chrome 141", os: "Android 12" }. */
export function splitBrowser(described: string): { browser: string; os: string } {
  const i = described.indexOf(' on ');
  const browser = (i === -1 ? described : described.slice(0, i)).slice(0, 40) || 'unknown browser';
  const os = (i === -1 ? 'unknown system' : described.slice(i + 4)).slice(0, 40) || 'unknown system';
  return { browser, os };
}

/** Phone, tablet or computer from the browser string and the screen: a touch screen under 600 CSS pixels (its short side) is a phone, a bigger touch screen a tablet. */
export function formFactorOf(ua: string, coarse: boolean, shortSidePx: number): IssueFormFactor {
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  if (/iPhone|iPod|Android.*Mobile|Mobile.*Android/i.test(ua)) return 'phone';
  if (coarse && shortSidePx > 0) return shortSidePx < 600 ? 'phone' : 'tablet';
  if (/Windows NT|Macintosh|Mac OS X|CrOS|Linux|X11/i.test(ua)) return coarse ? 'tablet' : 'pc';
  return 'unknown';
}

/** The connection type the browser tells ("4g"), or null. */
export function netTypeNow(): string | null {
  try {
    const t = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType;
    return typeof t === 'string' && /^[a-z0-9-]{2,8}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

const mb = (bytes: number | null): number | undefined => (bytes === null ? undefined : Math.max(0, Math.round(bytes / (1024 * 1024))));

/** Reads the device. Never throws and never waits long (the storage question has its own 3 s limit); what cannot be read is left out. */
export async function readIssueDevice(): Promise<IssueDevice> {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const { browser, os } = splitBrowser(describeBrowser(ua));
  let coarse = false;
  let shortSide = 0;
  try {
    coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
    shortSide = typeof window !== 'undefined' ? Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0) : 0;
  } catch {
    /* unknown screen */
  }
  const count = (table: { count(): Promise<number> }): Promise<number | undefined> => table.count().catch(() => undefined);
  const [storage, cases, photos] = await Promise.all([storageFacts().catch(() => null), count(db.cases), count(db.photos)]);
  const used = storage ? mb(storage.usedBytes) : undefined;
  const quota = storage ? mb(storage.quotaBytes) : undefined;
  return {
    browser,
    os,
    formFactor: formFactorOf(ua, coarse, shortSide),
    installed: runsInstalled(),
    netType: netTypeNow(),
    ...(used !== undefined ? { storageUsedMb: used } : {}),
    ...(quota !== undefined ? { storageQuotaMb: quota } : {}),
    ...(cases !== undefined ? { cases } : {}),
    ...(photos !== undefined ? { photos } : {}),
    lang: i18n.language === 'ar' ? 'ar' : 'en',
  };
}
