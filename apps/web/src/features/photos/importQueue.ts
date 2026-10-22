import { noteImport } from '@/features/issues/sessionMarker';

/**
 * Runs `work` for every item with at most `limit` in flight at the same time, and answers the results in the order of the items.
 * One item that fails does not stop the others: its slot holds the error (`{ ok: false }`) and the rest go on. Used to bring photos in
 * a couple at a time: a dozen 12-megapixel photos decoded together are what used to kill the tab on a tablet.
 */
export type Settled<R> = { ok: true; value: R } | { ok: false; error: unknown };

export async function runLimited<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<Settled<R>[]> {
  const out: Settled<R>[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { ok: true, value: await work(items[i]!, i) };
      } catch (error) {
        out[i] = { ok: false, error };
      }
    }
  };
  const lanes = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  await Promise.all(Array.from({ length: lanes }, lane));
  return out;
}

/** True while photos are being brought in (the sorter's engines wait for this to be false before they load, see sorter/warm.ts). */
let active = 0;
const idleWaiters = new Set<() => void>();

export function importStarted(count = 0): () => void {
  active++;
  noteImport(true, count);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    active--;
    if (active === 0) noteImport(false);
    if (active === 0) for (const f of [...idleWaiters]) f();
  };
}

export const importIdle = (): boolean => active === 0;

/** Calls `fn` once, the next time no import is running (at once when none is). Returns a function that cancels it. */
export function whenImportIdle(fn: () => void): () => void {
  if (active === 0) {
    fn();
    return () => undefined;
  }
  const f = () => {
    idleWaiters.delete(f);
    fn();
  };
  idleWaiters.add(f);
  return () => idleWaiters.delete(f);
}
