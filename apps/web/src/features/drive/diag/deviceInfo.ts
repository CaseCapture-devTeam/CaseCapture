/**
 * What kind of device the "Sync details" screen runs on, in a few safe words: the browser family and its major version, the system and its major version, whether the
 * app runs as an installed app, and how full the device's storage is. Never the full browser string, never a device model.
 */

/** "Chrome 141 on Android 12", "Edge 130 on Windows 10", "Safari 17 on iOS 17"; "unknown browser" when nothing is recognised. */
export function describeBrowser(ua: string): string {
  const ver = (re: RegExp): string | null => re.exec(ua)?.[1]?.split('.')[0] ?? null;
  const pick = (): [string, string | null] | null => {
    if (/Edg(?:e|A|iOS)?\//.test(ua)) return ['Edge', ver(/Edg(?:e|A|iOS)?\/([\d.]+)/)];
    if (/OPR\//.test(ua)) return ['Opera', ver(/OPR\/([\d.]+)/)];
    if (/SamsungBrowser\//.test(ua)) return ['Samsung Internet', ver(/SamsungBrowser\/([\d.]+)/)];
    if (/HuaweiBrowser\//.test(ua)) return ['Huawei Browser', ver(/HuaweiBrowser\/([\d.]+)/)];
    if (/CriOS\//.test(ua)) return ['Chrome', ver(/CriOS\/([\d.]+)/)];
    if (/FxiOS\//.test(ua) || /Firefox\//.test(ua)) return ['Firefox', ver(/(?:FxiOS|Firefox)\/([\d.]+)/)];
    if (/Chrome\//.test(ua)) return ['Chrome', ver(/Chrome\/([\d.]+)/)];
    if (/Safari\//.test(ua) && /Version\//.test(ua)) return ['Safari', ver(/Version\/([\d.]+)/)];
    return null;
  };
  const b = pick();
  const harmony = /HarmonyOS/i.test(ua);
  let os: string | null = null;
  const android = ver(/Android\s+([\d.]+)/);
  if (android) os = `Android ${android}`;
  else if (/iPhone|iPad|iPod/.test(ua)) os = `iOS ${(/OS (\d+)[_\d]*/.exec(ua)?.[1] ?? '').trim()}`.trim();
  else if (/Windows NT/.test(ua)) os = `Windows ${/Windows NT 10/.test(ua) ? '10 or 11' : (ver(/Windows NT ([\d.]+)/) ?? '')}`.trim();
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  if (harmony) os = `${os ?? 'Android'}; HarmonyOS`;
  const browser = b ? `${b[0]}${b[1] ? ` ${b[1]}` : ''}` : 'unknown browser';
  return os ? `${browser} on ${os}` : browser;
}

/** Is the app running as an installed app (own window) rather than in a browser tab? null when the browser cannot say. */
export function runsInstalled(): boolean | null {
  try {
    if (typeof window === 'undefined') return null;
    if (window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: fullscreen)').matches || window.matchMedia?.('(display-mode: minimal-ui)').matches) return true;
    if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
    return false;
  } catch {
    return null;
  }
}

export interface StorageFacts {
  usedBytes: number | null;
  quotaBytes: number | null;
  /** The browser promises not to clear this storage; null when it cannot say. */
  persistent: boolean | null;
}

/** How full this device's storage for the app is. Never throws, never waits longer than 3 seconds. */
export async function storageFacts(): Promise<StorageFacts> {
  const out: StorageFacts = { usedBytes: null, quotaBytes: null, persistent: null };
  const s = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!s) return out;
  const limit = <T,>(p: Promise<T>): Promise<T | null> => Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000))]).catch(() => null);
  const [est, persisted] = await Promise.all([s.estimate ? limit(s.estimate()) : null, s.persisted ? limit(s.persisted()) : null]);
  if (est) {
    out.usedBytes = typeof est.usage === 'number' ? est.usage : null;
    out.quotaBytes = typeof est.quota === 'number' ? est.quota : null;
  }
  out.persistent = typeof persisted === 'boolean' ? persisted : null;
  return out;
}

/** "12 MB", "4.2 GB" (rounded). */
export function sizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}
