/**
 * The editor's own undo/redo. A change is only recorded when the dentist finishes it (lets go of a handle, a slider or a drawing),
 * not on every tiny movement, so one drag is one step.
 */

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

export const HISTORY_LIMIT = 100;

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/** Changes what is shown WITHOUT recording a step (while a drag is still going on). */
export const showLive = <T>(h: History<T>, next: T): History<T> => ({ ...h, present: next });

/**
 * Records a finished change: `base` (what it looked like before the gesture started) becomes an undo step, unless nothing changed.
 * A new change ends any redo.
 */
export function commit<T>(h: History<T>, base: T, same: (a: T, b: T) => boolean): History<T> {
  if (same(base, h.present)) return { ...h, future: h.future };
  const past = [...h.past, base];
  return { past: past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past, present: h.present, future: [] };
}

/** One step: the new state is recorded straight away (a button press, not a drag). */
export function push<T>(h: History<T>, next: T, same: (a: T, b: T) => boolean): History<T> {
  if (same(h.present, next)) return h;
  return commit({ ...h, present: next }, h.present, same);
}

export const canUndo = <T>(h: History<T>): boolean => h.past.length > 0;
export const canRedo = <T>(h: History<T>): boolean => h.future.length > 0;

export function undo<T>(h: History<T>): History<T> {
  if (!canUndo(h)) return h;
  const past = h.past.slice(0, -1);
  return { past, present: h.past[h.past.length - 1]!, future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (!canRedo(h)) return h;
  return { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) };
}
