/**
 * The first minutes of the app, for the "Sync details" screen: when each start-up stage was reached (milliseconds since the page loaded), and how long the
 * tab was hidden. Event driven and free: no timer. The first sync pass uses it to say why it started late.
 */

const marks = new Map<string, number>();
let hiddenMs = 0;
let hiddenSince: number | null = null;
let listening = false;
const realClock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let clock: () => number = realClock;

export function setStartupClock(fn: (() => number) | null): void {
  clock = fn ?? realClock;
}
export function resetStartup(): void {
  marks.clear();
  hiddenMs = 0;
  hiddenSince = null;
}

export type StartMark = 'signedIn' | 'engineStarted' | 'firstPass';

/** The first time only. */
export function markStart(name: StartMark): void {
  if (!marks.has(name)) marks.set(name, Math.round(clock()));
}
export const startMark = (name: StartMark): number | null => marks.get(name) ?? null;

/** Starts counting hidden time (once). */
export function watchHiddenSinceStart(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  if (document.visibilityState === 'hidden') hiddenSince = clock();
  document.addEventListener('visibilitychange', () => {
    const now = clock();
    if (document.visibilityState === 'hidden') hiddenSince ??= now;
    else if (hiddenSince !== null) {
      hiddenMs += now - hiddenSince;
      hiddenSince = null;
    }
  });
}
/** Hidden time since the page loaded, up to now. */
export function hiddenSoFar(): number {
  return Math.round(hiddenMs + (hiddenSince !== null ? clock() - hiddenSince : 0));
}
