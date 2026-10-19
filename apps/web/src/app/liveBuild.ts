/**
 * Which build is live right now? Asked from `/version.json` (written by the build, see vite.version.ts): a few bytes, never answered by the offline
 * worker (it is not in the precache) and never kept by the browser (`no-store`, plus a changing query so no cache in between can answer either).
 * Any trouble (offline, slow, not there, not the expected shape, "dev") answers null: the caller then simply opens the saved version as before.
 */

/** The longest the check at open may take before the saved version is opened instead. */
export const OPEN_CHECK_MS = 1500;
/** The longest a check while the app is open may take. */
export const POLL_CHECK_MS = 6000;

const ID = /^[A-Za-z0-9._-]{1,64}$/;

export async function fetchLiveBuild(timeoutMs: number = POLL_CHECK_MS): Promise<string | null> {
  if (typeof fetch !== 'function') return null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store', credentials: 'omit', signal: ctrl?.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as { build?: unknown };
    const id = typeof body.build === 'string' ? body.build.trim() : '';
    return ID.test(id) && id !== 'dev' ? id : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
