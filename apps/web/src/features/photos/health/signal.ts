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
