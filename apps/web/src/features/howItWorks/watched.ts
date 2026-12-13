import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '@/features/auth/session';
import { kvGet, kvSet } from '@/storage/db';
import { PART_IDS, WATCHED_PARTS_KEY, parseWatchedParts, type PartId } from './logic';

/** The parts this dentist played to their end, from the device note in their own database. Never throws: a note that cannot be read counts as nothing watched. */
export async function readWatchedParts(): Promise<PartId[]> {
  try {
    return parseWatchedParts(await kvGet<unknown>(WATCHED_PARTS_KEY, []));
  } catch {
    return [];
  }
}

/** Remember (on this device, in this dentist's own database) that a part was played to its end. Nothing is saved for a visitor who is not signed in. Never throws. */
export async function rememberPartWatched(part: PartId): Promise<void> {
  if (useSession.getState().status !== 'signedIn') return;
  try {
    const now = parseWatchedParts(await kvGet<unknown>(WATCHED_PARTS_KEY, []));
    if (!now.includes(part)) await kvSet(WATCHED_PARTS_KEY, parseWatchedParts([...now, part]));
  } catch {
    /* the note could not be saved: the tick only shows for this visit, which is harmless */
  }
}

export function allPartsWatched(watched: readonly number[]): boolean {
  return PART_IDS.every((p) => watched.includes(p));
}

/**
 * The watched parts for the cards and for the part the tab opens on. A signed-in dentist's note is read once (`ready` is false until then, and the page waits so
 * it never opens on the wrong part for a moment); a visitor who is not signed in has nothing saved and is ready at once, ticks last for the visit.
 * `markWatched` ticks a part now and writes it to the device note; it returns the parts watched after it.
 */
export function useWatchedParts(): { watched: readonly PartId[]; ready: boolean; markWatched: (part: PartId) => PartId[] } {
  const signedIn = useSession((s) => s.status === 'signedIn');
  const [watched, setWatched] = useState<PartId[]>([]);
  const [ready, setReady] = useState(!signedIn);
  const latest = useRef<PartId[]>([]);

  useEffect(() => {
    if (!signedIn) {
      setReady(true);
      return;
    }
    let live = true;
    void readWatchedParts().then((stored) => {
      if (!live) return;
      // A part finished while the note was still being read is kept.
      const merged = parseWatchedParts([...stored, ...latest.current]);
      latest.current = merged;
      setWatched(merged);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [signedIn]);

  const markWatched = useCallback((part: PartId) => {
    const next = parseWatchedParts([...latest.current, part]);
    latest.current = next;
    setWatched(next);
    void rememberPartWatched(part);
    return next;
  }, []);

  return { watched, ready, markWatched };
}
