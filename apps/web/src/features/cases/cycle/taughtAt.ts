import { kvGet, kvSet } from '@/storage/db';
import { noteLibraryChange } from '@/features/library/changes';

/**
 * WHEN the dentist taught each habit (the key-finding stars, the one-step-or-each choice). The habit maps themselves (`keyTaught.ts`, `wayTaught.ts`) keep
 * their old shape so everything that reads them is unchanged; the times live beside them in a small map of their own, `{ key: ms }`. They exist so two
 * devices can tell which choice is newer when the library file merges them (the newer one wins); a habit with no time here (taught before this existed)
 * counts as time 0, older than any dated one.
 */
export type TaughtTimes = Record<string, number>;

/** Whatever is stored → a clean `{ key: whole non-negative ms }`. */
export function cleanTimes(raw: unknown): TaughtTimes {
  const out: TaughtTimes = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (k.length > 0 && k.length <= 200 && k !== '__proto__' && typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = Math.floor(v);
  return out;
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Remember that `key` was taught at `at`, keeping only the times of the keys that are still in the habit map (`live`). Runs one after another, so quick
 * taps cannot overwrite each other; a failed write only loses the time. Tells the library it has something to send.
 */
export function stampTaught(timesKv: string, key: string, at: number, live: readonly string[]): void {
  chain = chain
    .then(async () => {
      const times = cleanTimes(await kvGet<unknown>(timesKv, {}));
      times[key] = at;
      const keep = new Set(live);
      for (const k of Object.keys(times)) if (!keep.has(k)) delete times[k];
      await kvSet(timesKv, times);
      noteLibraryChange('learning');
    })
    .catch(() => undefined);
}
