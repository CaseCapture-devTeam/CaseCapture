/**
 * Was the page PAUSED by the device while a sync pass ran? A phone or tablet browser can stop running a page's timers (power saving, a screen that went off,
 * a background tab, a page "frozen" by the browser); the pass then simply waits and its steps look slow without any request being slow. This is a light
 * heartbeat that runs ONLY while a pass runs (never otherwise: battery): a 1-second tick; a tick that comes 5 seconds or more after the last one means the
 * device did not run the page in between. It also tells when the tab was hidden and when the browser froze the page.
 * Both the monotonic clock and the wall clock are compared (a device that sleeps may stop one and not the other); the larger gap counts.
 */

import { creditPause } from '@/lib/timeLimit';

export const TICK_MS = 1_000;
/** A tick this long after the previous one is a pause. */
export const PAUSE_MIN_MS = 5_000;

export interface WatchSink {
  /** The page did not run for `ms` (about), noticed now. */
  paused(ms: number): void;
  /** The tab became hidden (true) or visible (false); also told once when the watch starts. */
  hidden(is: boolean): void;
  /** The browser froze the page. */
  froze(): void;
}

export interface PauseWatchDeps {
  perf: () => number;
  wall: () => number;
  setTick?: (fn: () => void, ms: number) => unknown;
  clearTick?: (id: unknown) => void;
  /** Where visibilitychange / freeze are heard (default: the real document); null = nowhere. */
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> | null;
}

export interface PauseWatch {
  start(sink: WatchSink): void;
  stop(): void;
}

export function createPauseWatch(deps: PauseWatchDeps): PauseWatch {
  const setTick = deps.setTick ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearTick = deps.clearTick ?? ((id: unknown) => clearInterval(id as ReturnType<typeof setInterval>));
  const doc = deps.doc === undefined ? (typeof document === 'undefined' ? null : document) : deps.doc;
  let timer: unknown = null;
  let off: (() => void) | null = null;

  const stop = () => {
    if (timer !== null) clearTick(timer);
    timer = null;
    off?.();
    off = null;
  };

  return {
    start(sink) {
      stop();
      let lastPerf = deps.perf();
      let lastWall = deps.wall();
      timer = setTick(() => {
        const p = deps.perf();
        const w = deps.wall();
        const gap = Math.max(p - lastPerf, w - lastWall);
        lastPerf = p;
        lastWall = w;
        if (gap >= PAUSE_MIN_MS) {
          // (A request that was waiting meanwhile does not lose that time: see `creditPause`.)
          creditPause(Math.round(gap - TICK_MS), deps.wall());
          try {
            sink.paused(Math.round(gap - TICK_MS));
          } catch {
            /* a screen that cannot keep the note never breaks a pass */
          }
        }
      }, TICK_MS);
      if (doc) {
        const onVis = () => sink.hidden(doc.visibilityState === 'hidden');
        const onFreeze = () => sink.froze();
        doc.addEventListener('visibilitychange', onVis);
        doc.addEventListener('freeze', onFreeze);
        off = () => {
          doc.removeEventListener('visibilitychange', onVis);
          doc.removeEventListener('freeze', onFreeze);
        };
        sink.hidden(doc.visibilityState === 'hidden');
      }
    },
    stop,
  };
}
