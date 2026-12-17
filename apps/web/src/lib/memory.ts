/**
 * How much memory this device has, in the few words the app needs. `navigator.deviceMemory` is a rounded number of gigabytes (0.25 .. 8) that
 * Chrome-based browsers give (Safari and Firefox do not): unknown is `null`. Nothing here is ever sent anywhere except as a plain number in a problem report.
 */

interface NavigatorMemory {
  deviceMemory?: number;
  userAgent?: string;
}

const nav = (): NavigatorMemory => (typeof navigator === 'undefined' ? {} : (navigator as NavigatorMemory));

/** The device's memory in gigabytes (rounded by the browser), or null when the browser does not tell. */
export function deviceMemoryGb(): number | null {
  const m = nav().deviceMemory;
  return typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : null;
}

/** Four gigabytes or less: one photo at a time while importing. */
export function isLowMemory(): boolean {
  const m = deviceMemoryGb();
  return m !== null && m <= 4;
}

/**
 * Should the photo sorter use its lightest path (face finder and colour rules only, no picture fingerprint model, engine let go when idle)?
 * Under 6 GB, or unknown on an Android device (tablets and phones that do not tell their memory are usually the small ones).
 */
export function wantsLightSorter(): boolean {
  const m = deviceMemoryGb();
  if (m !== null) return m < 6;
  return /android/i.test(nav().userAgent ?? '');
}

/** How many photos may be made ready at the same time while importing: 1 on a small device, else 2. */
export function importConcurrency(): number {
  return isLowMemory() ? 1 : 2;
}

/** The JavaScript memory in use right now in megabytes (Chrome only), or null. */
export function usedHeapMb(): number | null {
  const p = typeof performance === 'undefined' ? undefined : (performance as unknown as { memory?: { usedJSHeapSize?: number } });
  const b = p?.memory?.usedJSHeapSize;
  return typeof b === 'number' && b > 0 ? Math.round(b / 1048576) : null;
}
