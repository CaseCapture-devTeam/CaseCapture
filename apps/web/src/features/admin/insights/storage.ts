import { useCallback, useState } from 'react';

/** What the owner chose on this page, kept in this browser only (a convenience: the page works the same without it). */

export const JOURNEY_KEY = 'console.insights.journey';
export const FOLDS_KEY = 'console.insights.folds';

export const JOURNEY_VIEWS = ['steps', 'hundred', 'river'] as const;
export type JourneyView = (typeof JOURNEY_VIEWS)[number];

export const FOLD_IDS = ['money', 'back', 'use', 'places', 'when', 'groups'] as const;
export type FoldId = (typeof FOLD_IDS)[number];

/** A saved JSON list, keeping only values from `allowed` (in the saved order); `fallback` when nothing usable is saved. */
export function readList<T extends string>(key: string, allowed: readonly T[], fallback: T[]): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    return parsed.filter((v): v is T => typeof v === 'string' && (allowed as readonly string[]).includes(v));
  } catch {
    return fallback;
  }
}

export function writeList(key: string, list: readonly string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // private window or blocked storage: the choice just lasts until the page is closed
  }
}

/** A list of ids that is saved every time it changes. */
export function usePersistedList<T extends string>(key: string, allowed: readonly T[], fallback: T[]): [T[], (next: T[]) => void] {
  const [list, setList] = useState<T[]>(() => readList(key, allowed, fallback));
  const set = useCallback(
    (next: T[]) => {
      setList(next);
      writeList(key, next);
    },
    [key],
  );
  return [list, set];
}

/** Turn `view` on or off. The last view that is on cannot be turned off (the page would have nothing to draw). */
export function toggleView(views: JourneyView[], view: JourneyView): JourneyView[] {
  if (!views.includes(view)) return JOURNEY_VIEWS.filter((v) => v === view || views.includes(v));
  return views.length <= 1 ? views : views.filter((v) => v !== view);
}
