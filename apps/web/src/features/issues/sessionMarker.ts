import { deviceMemoryGb, usedHeapMb } from '@/lib/memory';
import { routePattern } from './scrub';

/**
 * WHEN A TAB IS KILLED, NOTHING CAN TELL US: the browser ends the page without running any code (an out-of-memory crash on a small tablet is exactly this). So the page leaves
 * a small note on the device while it runs and takes it away when it goes quietly (hidden, closed, reloaded by the app). A note that is still there the next time the app starts, with
 * nobody keeping it fresh, is a session that did not end: it becomes one problem report (`tab_reloaded`), with numbers only: how long it ran, whether photos were being brought in,
 * the device's memory class and the last memory reading. Never a name, a photo, a case or an address (the screen is a pattern: `/cases/:id`).
 *
 * One note per tab (own key), kept fresh every 20 seconds while the page is in front; a note nobody has touched for 75 seconds belongs to a dead page.
 * Nothing is written when the dentist switched problem reports off.
 */

export const MARKER_PREFIX = 'cc.session.';
export const BEAT_MS = 20_000;
export const STALE_MS = 75_000;

export interface SessionNote {
  /** Random, only to tell tabs apart. */
  id: string;
  startedAt: number;
  /** When the page last said it was alive. */
  beat: number;
  /** Photos are being brought in (the heaviest thing the app does with memory). */
  importing: boolean;
  /** How many photos the running import holds (0 when none). */
  importCount: number;
  /** The page's JavaScript memory in megabytes at the last beat (Chrome only). */
  heapMb: number | null;
  /** The highest heap reading of this session. */
  peakHeapMb: number | null;
  /** The screen as a pattern. */
  screen: string;
  /** The device memory class in gigabytes, or null. */
  deviceMemoryGb: number | null;
}

/** What the app does when it finds a session that did not end. */
export interface LostSession {
  ranSec: number;
  quietSec: number;
  importing: boolean;
  importCount: number;
  heapMb: number | null;
  peakHeapMb: number | null;
  screen: string;
  deviceMemoryGb: number | null;
}

export interface MarkerDeps {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> | null;
  now: () => number;
  /** False when problem reports are switched off (nothing is written then). */
  enabled: () => boolean;
  screen: () => string;
  isVisible: () => boolean;
  heap: () => number | null;
  memory: () => number | null;
}

function realStorage(): MarkerDeps['storage'] {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const realDeps = (enabled: () => boolean): MarkerDeps => ({
  storage: realStorage(),
  now: () => Date.now(),
  enabled,
  screen: () => (typeof location === 'undefined' ? '/' : routePattern(location.pathname)),
  isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  heap: usedHeapMb,
  memory: deviceMemoryGb,
});

const int = (v: unknown, max = 1e12): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0);

function parse(raw: string | null): SessionNote | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<SessionNote>;
    if (typeof v.id !== 'string' || typeof v.startedAt !== 'number' || typeof v.beat !== 'number') return null;
    return {
      id: v.id.slice(0, 32),
      startedAt: v.startedAt,
      beat: v.beat,
      importing: v.importing === true,
      importCount: int(v.importCount, 10_000),
      heapMb: typeof v.heapMb === 'number' ? int(v.heapMb, 100_000) : null,
      peakHeapMb: typeof v.peakHeapMb === 'number' ? int(v.peakHeapMb, 100_000) : null,
      screen: typeof v.screen === 'string' ? v.screen.slice(0, 80) : '/',
      deviceMemoryGb: typeof v.deviceMemoryGb === 'number' ? v.deviceMemoryGb : null,
    };
  } catch {
    return null;
  }
}

/** The notes of OTHER tabs that nobody keeps fresh: their sessions did not end. They are taken away. The newest one is returned (one report per start is enough). */
export function takeLostSessions(deps: MarkerDeps, ownKey: string | null): LostSession | null {
  const st = deps.storage;
  if (!st) return null;
  const now = deps.now();
  let lost: SessionNote | null = null;
  try {
    const keys: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (k && k.startsWith(MARKER_PREFIX) && k !== ownKey) keys.push(k);
    }
    for (const k of keys) {
      const note = parse(st.getItem(k));
      if (!note) {
        st.removeItem(k);
        continue;
      }
      if (now - note.beat < STALE_MS) continue; // another tab, alive
      st.removeItem(k);
      if (!lost || note.beat > lost.beat) lost = note;
    }
  } catch {
    return null;
  }
  if (!lost) return null;
  return {
    ranSec: int((lost.beat - lost.startedAt) / 1000, 10_000_000),
    quietSec: int((now - lost.beat) / 1000, 100_000_000),
    importing: lost.importing,
    importCount: lost.importCount,
    heapMb: lost.heapMb,
    peakHeapMb: lost.peakHeapMb,
    screen: lost.screen,
    deviceMemoryGb: lost.deviceMemoryGb,
  };
}

/* ------------------------------ what the running page keeps ------------------------------ */

let own: { key: string; note: SessionNote; deps: MarkerDeps } | null = null;

function write(): void {
  if (!own) return;
  const { key, note, deps } = own;
  if (!deps.storage) return;
  if (!deps.enabled()) {
    try {
      deps.storage.removeItem(key);
    } catch {
      /* storage blocked */
    }
    return;
  }
  const heap = deps.heap();
  note.beat = deps.now();
  note.heapMb = heap;
  if (heap !== null && (note.peakHeapMb === null || heap > note.peakHeapMb)) note.peakHeapMb = heap;
  note.screen = deps.screen();
  try {
    deps.storage.setItem(key, JSON.stringify(note));
  } catch {
    /* storage full or blocked: no note, no report */
  }
}

/** Photos started or stopped being brought in (called by the import queue). */
export function noteImport(active: boolean, count = 0): void {
  if (!own) return;
  own.note.importing = active;
  own.note.importCount = active ? int(count, 10_000) : 0;
  write();
}

/**
 * Starts keeping the note for this page and looks for notes of sessions that did not end. Returns the session that was lost (or null) and the function that stops it (taking the note away).
 * Safe to call again: the first call wins until stopped.
 */
export function startSessionMarker(enabled: () => boolean, overrides: Partial<MarkerDeps> = {}): { lost: LostSession | null; stop: () => void } {
  if (own) return { lost: null, stop: stopSessionMarker };
  const deps: MarkerDeps = { ...realDeps(enabled), ...overrides };
  if (!deps.storage || !deps.enabled()) return { lost: null, stop: () => undefined };
  const id = Math.random().toString(36).slice(2, 12);
  const key = MARKER_PREFIX + id;
  const lost = takeLostSessions(deps, key);
  const now = deps.now();
  own = { key, deps, note: { id, startedAt: now, beat: now, importing: false, importCount: 0, heapMb: null, peakHeapMb: null, screen: deps.screen(), deviceMemoryGb: deps.memory() } };
  if (deps.isVisible()) write();

  const away = () => {
    try {
      deps.storage?.removeItem(key);
    } catch {
      /* storage blocked */
    }
  };
  const back = () => {
    if (own && deps.isVisible()) write();
  };
  const onVisibility = () => (deps.isVisible() ? back() : away());
  const timer = typeof window === 'undefined' ? null : window.setInterval(() => deps.isVisible() && write(), BEAT_MS);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', away);
    window.addEventListener('pageshow', back);
  }
  stopper = () => {
    if (timer !== null) window.clearInterval(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', away);
      window.removeEventListener('pageshow', back);
    }
    away();
    own = null;
    stopper = null;
  };
  return { lost, stop: stopSessionMarker };
}

let stopper: (() => void) | null = null;
/** Takes this page's note away and stops keeping it (sign-out, tests). */
export function stopSessionMarker(): void {
  stopper?.();
}
