import type { StorageTestResult } from '@/features/sync/storageTest';

/**
 * THE DEVICE CHECK ("This device"). A handful of questions about the device the app runs on, each answered with a tick or a warning in plain words and, for a warning, the exact steps
 * to put it right. It looks at the device only: nothing it reads (storage, permission, speed) leaves it, and no case, name or picture is involved.
 *
 * `evaluate` is pure (facts in, lines out) so every rule is tested without a browser; `readFacts` asks the browser (cheap questions at start, the two network timings only on demand).
 */

export type LineId = 'persistent' | 'space' | 'notifications' | 'installed' | 'network' | 'storageSpeed' | 'huawei';
export type LineStatus = 'ok' | 'warn' | 'info';

export interface DeviceLine {
  id: LineId;
  status: LineStatus;
  /** Which sentence and which steps of the translations apply to it (`deviceCheck.line.<id>.<variant>` / `deviceCheck.steps.<id>.<variant>`). */
  variant: string;
  /** A warning that puts the dentist's cases at risk (the browser may clear them, or there is no room): the only kind the Home banner speaks about. */
  affectsData: boolean;
  /** Numbers and words the sentence uses (sizes, seconds). */
  params: Record<string, string | number>;
}

export interface NetworkTiming {
  /** How long the little request took (ms); null when it failed or timed out. */
  ms: number | null;
}

export interface DeviceFacts {
  /** `navigator.storage.persisted()`; null when the browser cannot say. */
  persisted: boolean | null;
  /** The device was already asked to protect the data once (we ask once). */
  persistAsked: boolean;
  usedBytes: number | null;
  quotaBytes: number | null;
  /** `Notification.permission`, or 'unsupported' without notifications. */
  notification: NotificationPermission | 'unsupported';
  /** Whether the phone's browser needs the app installed for notifications (iPhone) or cannot do them at all. */
  pushSupport: 'ok' | 'needs-install' | 'unsupported';
  installed: boolean | null;
  ua: string;
  /** Extra words that identify the device when the browser hides them from the user agent (the model from the client hints). */
  model: string;
  /** Our own server (`/health`) and Google Drive's address, timed; null when not measured (the cheap check at start). */
  ours: NetworkTiming | null;
  google: NetworkTiming | null;
  storageTest: Pick<StorageTestResult, 'verdict' | 'pictureMs' | 'at'> | null;
}

/** A free-space warning: under this many bytes left, or more than this share used. */
export const LOW_FREE_BYTES = 200 * 1024 * 1024;
export const HIGH_USED_SHARE = 0.9;
/** A request to our server or to Google slower than this (ms) is called slow. */
export const SLOW_NETWORK_MS = 3_000;

export const isIos = (ua: string): boolean => /iPhone|iPad|iPod/.test(ua);

/** Huawei / Honor / HarmonyOS: from the user agent or the model the client hints give. A tablet that asks for desktop sites hides it; then the network line carries the same help. */
export function isHuaweiLike(ua: string, model = ''): boolean {
  return /HUAWEI|HONOR|HMSCore|HuaweiBrowser|HarmonyOS|OpenHarmony|MatePad/i.test(`${ua} ${model}`);
}

const mb = (bytes: number): string => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0, Math.round(bytes / 1024 ** 2))} MB`);
const seconds = (ms: number): string => `${Math.round(ms / 100) / 10}`;

export function evaluate(f: DeviceFacts): DeviceLine[] {
  const lines: DeviceLine[] = [];
  const ios = isIos(f.ua);

  // 1. Will the browser keep the cases? (Without the promise it may clear them when the device runs short of space.)
  if (f.persisted === true) lines.push({ id: 'persistent', status: 'ok', variant: 'yes', affectsData: false, params: {} });
  else if (f.persisted === false) lines.push({ id: 'persistent', status: 'warn', variant: f.persistAsked ? 'noAsked' : 'no', affectsData: true, params: {} });
  else lines.push({ id: 'persistent', status: 'info', variant: 'unknown', affectsData: false, params: {} });

  // 2. Room left.
  if (f.usedBytes !== null && f.quotaBytes !== null && f.quotaBytes > 0) {
    const free = Math.max(0, f.quotaBytes - f.usedBytes);
    const low = free < LOW_FREE_BYTES || f.usedBytes / f.quotaBytes > HIGH_USED_SHARE;
    lines.push({ id: 'space', status: low ? 'warn' : 'ok', variant: low ? 'low' : 'ok', affectsData: low, params: { free: mb(free), used: mb(f.usedBytes) } });
  } else lines.push({ id: 'space', status: 'info', variant: 'unknown', affectsData: false, params: {} });

  // 3. Notifications: only the state; the question is asked by the notifications card, never here.
  if (f.pushSupport === 'unsupported' || f.notification === 'unsupported') lines.push({ id: 'notifications', status: 'info', variant: 'unsupported', affectsData: false, params: {} });
  else if (f.pushSupport === 'needs-install') lines.push({ id: 'notifications', status: 'info', variant: 'needsInstall', affectsData: false, params: {} });
  else if (f.notification === 'granted') lines.push({ id: 'notifications', status: 'ok', variant: 'on', affectsData: false, params: {} });
  else if (f.notification === 'denied') lines.push({ id: 'notifications', status: 'warn', variant: 'blocked', affectsData: false, params: {} });
  else lines.push({ id: 'notifications', status: 'info', variant: 'ask', affectsData: false, params: {} });

  // 4. Installed app or a tab in the browser. (On an iPhone or iPad a tab's saved cases are cleared after a week without opening it: that one is about the data.)
  if (f.installed === true) lines.push({ id: 'installed', status: 'ok', variant: 'yes', affectsData: false, params: {} });
  else if (f.installed === false) lines.push({ id: 'installed', status: 'warn', variant: ios ? 'iosTab' : 'no', affectsData: ios, params: {} });
  else lines.push({ id: 'installed', status: 'info', variant: 'unknown', affectsData: false, params: {} });

  // 5. Reach: our server and Google Drive, timed (only when measured).
  if (f.ours || f.google) {
    const bad = (t: NetworkTiming | null): boolean => !!t && (t.ms === null || t.ms > SLOW_NETWORK_MS);
    const failed = (t: NetworkTiming | null): boolean => !!t && t.ms === null;
    const ours = f.ours;
    const google = f.google;
    if (bad(ours) || bad(google)) {
      const which = bad(ours) && bad(google) ? 'both' : bad(google) ? 'google' : 'ours';
      lines.push({
        id: 'network',
        status: 'warn',
        variant: which,
        affectsData: false,
        params: {
          ours: ours ? (ours.ms === null ? '-' : seconds(ours.ms)) : '-',
          google: google ? (google.ms === null ? '-' : seconds(google.ms)) : '-',
          failed: failed(ours) || failed(google) ? 1 : 0,
        },
      });
    } else lines.push({ id: 'network', status: 'ok', variant: 'ok', affectsData: false, params: { ours: ours?.ms === null || !ours ? '-' : seconds(ours.ms), google: google?.ms === null || !google ? '-' : seconds(google.ms) } });
  }

  // 6. How fast the device's own storage answers (the result of the storage test, when it was run).
  if (f.storageTest) {
    const v = f.storageTest.verdict;
    const fine = v === 'fast' || v === 'empty';
    lines.push({ id: 'storageSpeed', status: fine ? 'ok' : 'warn', variant: fine ? 'fast' : v === 'picturesStuck' ? 'stuck' : 'slow', affectsData: false, params: { pictureMs: Math.round(f.storageTest.pictureMs) } });
  }

  // 7. A Huawei / Honor / HarmonyOS device (often without Google's services): the settings that make the backup and notifications dependable there.
  if (isHuaweiLike(f.ua, f.model)) lines.push({ id: 'huawei', status: 'info', variant: 'guide', affectsData: false, params: {} });

  return lines;
}

/** The warnings the Home banner may speak about: only those that put the cases at risk. */
export const dataWarnings = (lines: readonly DeviceLine[]): DeviceLine[] => lines.filter((l) => l.status === 'warn' && l.affectsData);

/* ------------------------------------------------ asking the browser ------------------------------------------------ */

const PERSIST_ASKED_KEY = 'cc.deviceCheck.persistAsked';

export function persistAsked(): boolean {
  try {
    return localStorage.getItem(PERSIST_ASKED_KEY) === '1';
  } catch {
    return false;
  }
}
const markPersistAsked = (): void => {
  try {
    localStorage.setItem(PERSIST_ASKED_KEY, '1');
  } catch {
    /* nothing to remember it with */
  }
};

/** Never waits longer than `ms`; a question the browser does not answer is `null`. */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]).catch(() => null);
}

/** Asks the browser to keep this site's data (the answer is the browser's: Chrome decides by itself, Firefox asks a question). Remembers that we asked. Never throws. */
export async function requestPersistence(): Promise<boolean | null> {
  markPersistAsked();
  try {
    const s = typeof navigator === 'undefined' ? undefined : navigator.storage;
    if (!s?.persist) return null;
    return await within(s.persist(), 10_000);
  } catch {
    return null;
  }
}

/** Times one small request: the time it took, or null when it failed or took longer than `limitMs`. */
export async function timeRequest(url: string, limitMs = 8_000, fetcher: typeof fetch = fetch): Promise<NetworkTiming> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), limitMs);
  const t0 = Date.now();
  try {
    const res = await fetcher(url, { cache: 'no-store', signal: ctl.signal });
    // The answer itself is not used; reading it makes sure the whole (tiny) reply came.
    await res.arrayBuffer();
    return { ms: res.ok ? Date.now() - t0 : null };
  } catch {
    return { ms: null };
  } finally {
    clearTimeout(timer);
  }
}

export const OUR_HEALTH_URL = '/health';
/** A small public file of Google Drive's own address (no sign-in needed): if this is slow or fails, the backup will be too. */
export const GOOGLE_PROBE_URL = 'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest?fields=id';

interface UaData {
  getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string }>;
}

async function clientModel(): Promise<string> {
  try {
    const data = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
    const v = await within<{ model?: string }>(data?.getHighEntropyValues?.(['model']) ?? Promise.resolve({}), 1_000);
    return v?.model ?? '';
  } catch {
    return '';
  }
}

export interface ReadOptions {
  /** Also time the two network requests (on demand; the check at start never does, it must cost nothing). */
  network: boolean;
  storageTest: DeviceFacts['storageTest'];
  pushSupport: DeviceFacts['pushSupport'];
}

/** Asks the browser the cheap questions (and, on demand, times the network). Never throws; what cannot be read is null. */
export async function readFacts(opts: ReadOptions): Promise<DeviceFacts> {
  const s = typeof navigator === 'undefined' ? undefined : navigator.storage;
  const [persisted, estimate, model] = await Promise.all([
    s?.persisted ? within(s.persisted(), 3_000) : Promise.resolve(null),
    s?.estimate ? within(s.estimate(), 3_000) : Promise.resolve(null),
    clientModel(),
  ]);
  const [ours, google] = opts.network ? await Promise.all([timeRequest(OUR_HEALTH_URL), timeRequest(GOOGLE_PROBE_URL)]) : [null, null];
  const installed = ((): boolean | null => {
    try {
      if (window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: fullscreen)').matches || window.matchMedia?.('(display-mode: minimal-ui)').matches) return true;
      if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
      return false;
    } catch {
      return null;
    }
  })();
  return {
    persisted: typeof persisted === 'boolean' ? persisted : null,
    persistAsked: persistAsked(),
    usedBytes: typeof estimate?.usage === 'number' ? estimate.usage : null,
    quotaBytes: typeof estimate?.quota === 'number' ? estimate.quota : null,
    notification: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
    pushSupport: opts.pushSupport,
    installed,
    ua: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    model,
    ours,
    google,
    storageTest: opts.storageTest,
  };
}
