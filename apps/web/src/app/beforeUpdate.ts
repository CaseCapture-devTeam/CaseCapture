/**
 * "Save everything, then reload": the forced update (appUpdate.forceUpdate) may reload the page in the middle of work, so it first asks every part of the app
 * that keeps something only in memory to put it somewhere safe. A part registers ONE function here (`onBeforeUpdate`); the updater runs them all at once and
 * waits for them, but never longer than `BEFORE_UPDATE_CAP_MS` in total: an update must not be held back by a slow network.
 * The real list is in updateFlushes.ts (one place, so it is easy to see what is covered). A function that throws is ignored.
 */

/** In total, how long the updater waits for everything to be put away before it reloads anyway. */
export const BEFORE_UPDATE_CAP_MS = 3000;

type Hook = () => Promise<void> | void;
const hooks = new Map<string, Hook>();

/** Register (or replace, by name) a function that saves what is only in memory. Returns the function that removes it. */
export function onBeforeUpdate(name: string, fn: Hook): () => void {
  hooks.set(name, fn);
  return () => {
    if (hooks.get(name) === fn) hooks.delete(name);
  };
}

/** The names registered (for tests and messages). */
export function beforeUpdateNames(): string[] {
  return [...hooks.keys()];
}

/** Runs every registered function at once; resolves when all are done or after `capMs`, whichever is first. Never throws. */
export async function runBeforeUpdate(capMs: number = BEFORE_UPDATE_CAP_MS): Promise<void> {
  const jobs = [...hooks.values()].map(async (fn) => {
    try {
      await fn();
    } catch {
      /* one part failing must not stop the update */
    }
  });
  if (!jobs.length) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(jobs), new Promise<void>((resolve) => (timer = setTimeout(resolve, capMs)))]);
  clearTimeout(timer);
}

/** Tests only. */
export function resetBeforeUpdate(): void {
  hooks.clear();
}
