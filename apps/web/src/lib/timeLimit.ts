/**
 * A time limit on a network request, so that one hanging request can never freeze the sync for ever (a tablet once sat on "Sync now" for
 * more than five minutes while the server itself answered at once: one request in that copy of the app never came back).
 *
 * Every request the sync makes goes through `fetchLimited`: our own server (`features/auth/api.ts`) and Google Drive (`features/drive/driveCore.ts`).
 * A request that is not answered in time is cancelled and throws `SyncTimeoutError`; each caller turns that into its own kind of "could not
 * reach it" (an offline-like failure with `reason: 'timeout'`), so the pass ends and the normal back-off retries it.
 */

/** Small calls (a list, one file's details, a token, anything to our own server). */
export const SMALL_CALL_MS = 30_000;
/** A file going up or coming down: this much plus `FILE_PER_MB_MS` for every megabyte. */
export const FILE_BASE_MS = 120_000;
export const FILE_PER_MB_MS = 10_000;

/** The limit for a request that moves a file of `bytes` (the base alone when the size is not known). */
export const fileLimitMs = (bytes = 0): number => FILE_BASE_MS + Math.ceil(Math.max(0, bytes) / (1024 * 1024)) * FILE_PER_MB_MS;

/**
 * Time the device did NOT run this page (a phone or tablet that paused it; see `features/drive/diag/pauseWatch.ts`, which tells us while a sync pass runs). A request's clock does not
 * run in that time: its answer may already be waiting, and cancelling the request the moment the page wakes up would throw a good answer away. Kept small and in memory.
 */
const pauses: { at: number; ms: number }[] = [];
export function creditPause(ms: number, at = Date.now()): void {
  if (!(ms > 0)) return;
  pauses.push({ at, ms });
  if (pauses.length > 50) pauses.splice(0, pauses.length - 50);
}
export function resetPauseCredit(): void {
  pauses.length = 0;
}
/** Paused time noticed since `since` (ms since 1970). */
const pausedSince = (since: number): number => pauses.reduce((sum, p) => (p.at >= since ? sum + p.ms : sum), 0);

/** A request was not answered within its limit. */
export class SyncTimeoutError extends Error {
  readonly reason = 'timeout' as const;
  constructor(readonly limitMs: number) {
    super(`No answer within ${Math.round(limitMs / 1000)} seconds.`);
    this.name = 'SyncTimeoutError';
  }
}

/**
 * `fetch` with a time limit. The caller's own `init.signal` (and `also`, a second one) still work (it cancels the request, which then rejects as it always did).
 * The limit also covers reading the body: the timer is left running after the headers arrive, because an answer whose body never finishes
 * hangs just as well. Cancelling a request that already finished is harmless.
 */
export async function fetchLimited(doFetch: typeof fetch, input: RequestInfo | URL, init: RequestInit = {}, limitMs = SMALL_CALL_MS, also?: AbortSignal): Promise<Response> {
  const owns = [init.signal ?? undefined, also].filter((s): s is AbortSignal => !!s);
  const ac = new AbortController();
  let timedOut = false;
  const onOwn = () => ac.abort();
  const done = () => owns.forEach((s) => s.removeEventListener('abort', onOwn));
  if (owns.some((s) => s.aborted)) ac.abort();
  else owns.forEach((s) => s.addEventListener('abort', onOwn, { once: true }));
  // A fetch that ignores its cancel signal must still stop waiting: the limit rejects this promise by itself as well.
  let expire: (e: SyncTimeoutError) => void = () => undefined;
  const expired = new Promise<never>((_, reject) => {
    expire = reject;
  });
  expired.catch(() => undefined);
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = (ms: number) => {
    timer = setTimeout(() => {
      // Time the device paused the page does not count against the request: if that leaves time on the clock, wait for the rest.
      const left = limitMs - (Date.now() - startedAt - Math.min(pausedSince(startedAt), Date.now() - startedAt));
      if (left > 50 && pausedSince(startedAt) > 0) {
        arm(left);
        return;
      }
      timedOut = true;
      ac.abort();
      done();
      expire(new SyncTimeoutError(limitMs));
    }, ms);
    // (In Node the timer must not keep a process alive; browsers return a number and have no `unref`.)
    (timer as unknown as { unref?: () => void }).unref?.();
  };
  arm(limitMs);
  try {
    const res = await Promise.race([doFetch(input, { ...init, signal: ac.signal }), expired]);
    // Nothing more to wait for when there is no body to read.
    if (!res.body) {
      clearTimeout(timer);
      done();
    }
    return res;
  } catch (e) {
    clearTimeout(timer);
    done();
    if (timedOut) throw new SyncTimeoutError(limitMs);
    throw e;
  }
}
