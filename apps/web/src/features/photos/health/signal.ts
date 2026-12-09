/**
 * The two things the guards need from the picture-health store, without importing it: the photo service and the export step must stay
 * light (the store reaches the toast, usage events and the app shell). The store binds itself here when the app starts; where it is
 * not bound (a unit test, a screen without the signed-in app) the guards simply rely on their own reads.
 */
interface Hooks {
  /** Run a health check soon (one at a time; never throws). */
  check: (reason: string) => void;
  /** Did the last check say this device cannot read its pictures? */
  stuck: () => boolean;
}

let hooks: Hooks | null = null;

export function bindHealth(h: Hooks | null): void {
  hooks = h;
}

/** A guard met a picture it could not read: have the device looked at again right away. */
export function requestHealthCheck(reason: string): void {
  try {
    hooks?.check(reason);
  } catch {
    /* a check must never get in the way of the screen that asked */
  }
}

export const deviceKnownStuck = (): boolean => !!hooks?.stuck();

/** What a watcher is told about the device's picture health (the store sends it on every change). */
export interface HealthSnapshot {
  state: 'unknown' | 'ok' | 'stuck';
  /** When the last check finished (ms since 1970); moves after every check, whatever it found. */
  lastCheckAt: number;
}

const watchers = new Set<(s: HealthSnapshot) => void>();

/** Hear every change of the device's picture health (for work that waits for the pictures to open again). Returns the stop function. Never throws into the sender. */
export function watchHealth(fn: (s: HealthSnapshot) => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

/** The store tells its watchers; one that throws must not stop the others. */
export function emitHealth(s: HealthSnapshot): void {
  for (const fn of [...watchers]) {
    try {
      fn(s);
    } catch {
      /* a watcher must never get in the way of the store */
    }
  }
}
