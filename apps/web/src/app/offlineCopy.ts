/**
 * Drops the app's offline copy on this device: every service worker of the site is unregistered and every Cache Storage cache is deleted. NOTHING ELSE: the
 * cases, the photos, the settings and the sign-in live in IndexedDB and localStorage, which are never touched here. After this a reload loads the app from the
 * network, exactly like a hard reload (Ctrl+Shift+R); the next visit installs a fresh offline copy by itself.
 * Used by the update's hard recovery (appUpdate.ts). The same steps are in public/reset.js (the by-hand /reset page) and public/boot-guard.js (plain scripts
 * that cannot import this file). Never throws, and never takes longer than `timeoutMs`.
 */
export async function dropOfflineCopy(timeoutMs = 5000): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  try {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (sw?.getRegistrations) jobs.push(sw.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister().catch(() => false)))));
  } catch {
    /* no service workers here */
  }
  try {
    const store = typeof caches !== 'undefined' ? caches : undefined;
    if (store?.keys) jobs.push(store.keys().then((ks) => Promise.all(ks.map((k) => store.delete(k).catch(() => false)))));
  } catch {
    /* no Cache Storage here */
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled(jobs), new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))]);
  clearTimeout(timer);
}
