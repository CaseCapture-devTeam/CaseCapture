import { useEffect, useRef, useState } from 'react';
import Dexie from 'dexie';
import { db } from '@/storage/db';

/**
 * How long a screen's live query waits after the data changed before it reads again. A backup pass stamps cases and photos one write at a time; without this every stamp
 * made the Library, Home, the plan cards and the hero read ALL the cases again, which on a slow tablet is seconds of work for nothing the dentist can see.
 */
export const LIVE_DEBOUNCE_MS = 150;

type Mutated = (parts: Record<string, unknown>) => void;
/** Dexie's own "something was written" event (also fired for writes made in another tab); its parts are named `idb://<database>/<table>/<index>`. */
const mutated = Dexie as unknown as { on: ((event: 'storagemutated', fn: Mutated) => void) & { storagemutated: { unsubscribe: (fn: Mutated) => void } } };

/**
 * Like `useLiveQuery(querier, [])` for a query that reads only the given tables of the signed-in dentist's database (no props or state in it): the first read is immediate, and after a
 * change to one of the tables the next read waits `waitMs`; every change that arrives meanwhile (a burst of backup stamps) is folded into that ONE read, and the earlier answer stays on
 * screen until then. Changes made by another tab count too (Dexie tells every tab). A read that fails keeps the earlier answer; while there is NO answer yet (the very first read failed:
 * the database was still opening, or busy), it is tried again after a moment (1, 2, 4... seconds, at most every 8) instead of leaving the screen without data until something else changes.
 */
export const FIRST_READ_RETRY_MS = 1000;
export const FIRST_READ_RETRY_MAX_MS = 8000;

export function useDebouncedLiveQuery<T>(tables: readonly string[], querier: () => Promise<T> | T, initial?: T, waitMs: number = LIVE_DEBOUNCE_MS): T | undefined {
  const [value, setValue] = useState<T | undefined>(initial);
  // The newest querier is the one that runs (it may close over things that change between renders).
  const latest = useRef(querier);
  latest.current = querier;
  const key = tables.join('|');

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let reading = false;
    let again = false;
    let answered = false;
    let failures = 0;
    const prefixes = key.split('|').map((t) => `idb://${db.name}/${t}/`);

    const arm = () => {
      if (timer !== null || !alive) return;
      timer = setTimeout(() => {
        timer = null;
        void read();
      }, waitMs);
    };
    const read = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        const result = await latest.current();
        answered = true;
        failures = 0;
        if (alive) setValue(result);
      } catch {
        /* the database is closing or busy: the earlier answer stays; with none yet, try again soon */
        if (!answered && alive) {
          failures++;
          if (timer === null) {
            timer = setTimeout(() => {
              timer = null;
              void read();
            }, Math.min(FIRST_READ_RETRY_MS * 2 ** (failures - 1), FIRST_READ_RETRY_MAX_MS));
          }
        }
      } finally {
        reading = false;
        if (again && alive) {
          again = false;
          arm();
        }
      }
    };
    const onMutated: Mutated = (parts) => {
      if (Object.keys(parts).some((k) => prefixes.some((p) => k.startsWith(p)))) arm();
    };

    void read();
    mutated.on('storagemutated', onMutated);
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      try {
        mutated.on.storagemutated.unsubscribe(onMutated);
      } catch {
        /* nothing to undo */
      }
    };
  }, [key, waitMs]);

  return value;
}
