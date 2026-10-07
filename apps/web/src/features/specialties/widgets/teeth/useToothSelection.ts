/**
 * Which teeth of a chart are selected, shared by the findings chart and the planning chart (there is no "select several" mode: a tap
 * adds or removes a tooth, and the panel under the chart works on whatever is selected).
 *
 * The smart reset: once an option was applied, removed or its note edited for the current selection (`applied()`), the NEXT tap starts a
 * new selection with just that tooth, so "16 → Caries, then 26 → Crown" needs no Clear. Taps made before choosing anything keep adding.
 * The selection stays visible after applying, so a second option can go onto the same teeth.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { compareFdi } from './numbering';

const EMPTY: ReadonlySet<string> = new Set();

interface State {
  set: ReadonlySet<string>;
  /** Something was chosen for this selection: the next tap starts a new one. */
  applied: boolean;
}

/** The teeth from `a` to `b` along the row that holds both (inclusive); just `b` when they sit in different rows. */
export function rangeInRow(rows: readonly (readonly string[])[], a: string, b: string): string[] {
  const row = rows.find((r) => r.includes(a) && r.includes(b));
  if (!row) return [b];
  const i = row.indexOf(a);
  const j = row.indexOf(b);
  return row.slice(Math.min(i, j), Math.max(i, j) + 1);
}

export function useToothSelection(rows: readonly (readonly string[])[]) {
  const [state, setState] = useState<State>({ set: EMPTY, applied: false });
  /** The last tooth tapped: the anchor of a Shift range and the tooth that gets the focus back after Escape. */
  const lastFdi = useRef<string | null>(null);

  // Teeth that are not drawn any more (the dentition changed) leave the selection.
  const selected = useMemo(() => {
    const shown = new Set(rows.flat());
    const keep = [...state.set].filter((f) => shown.has(f));
    return keep.length === state.set.size ? state.set : new Set(keep);
  }, [state.set, rows]);
  const list = useMemo(() => [...selected].sort(compareFdi), [selected]);

  const tap = useCallback(
    (fdi: string, shift = false) => {
      const cur = state.applied ? EMPTY : state.set;
      const anchor = lastFdi.current;
      if (shift && anchor && anchor !== fdi) {
        setState({ set: new Set([...cur, ...rangeInRow(rows, anchor, fdi)]), applied: false });
        return;
      }
      lastFdi.current = fdi;
      if (state.applied) {
        // the sole selected tooth tapped again closes the panel; any other tap starts afresh
        setState({ set: state.set.size === 1 && state.set.has(fdi) ? EMPTY : new Set([fdi]), applied: false });
        return;
      }
      const next = new Set(cur);
      if (next.has(fdi)) next.delete(fdi);
      else next.add(fdi);
      setState({ set: next, applied: false });
    },
    [state, rows],
  );

  /** Shift + arrow on the keyboard: extend the selection along the row from the last tapped tooth (or from where the keys started). */
  const extend = useCallback(
    (from: string, to: string) => {
      const anchor = lastFdi.current ?? from;
      if (!lastFdi.current) lastFdi.current = from;
      const cur = state.applied ? EMPTY : state.set;
      setState({ set: new Set([...cur, ...rangeInRow(rows, anchor, to)]), applied: false });
    },
    [state, rows],
  );

  const replace = useCallback((teeth: Iterable<string>) => setState({ set: new Set(teeth), applied: false }), []);
  const clear = useCallback(() => setState({ set: EMPTY, applied: false }), []);
  /** Tell the selection that something was chosen for it (an option applied or removed, a note edited, the teeth cleared). */
  const applied = useCallback(() => setState((s) => (s.applied ? s : { ...s, applied: true })), []);

  return { selected, list, tap, extend, replace, clear, applied, lastFdi };
}

/**
 * Escape, when nothing deeper wants it, clears the selection and puts the keyboard back on the last tapped tooth. Listens on the document in
 * the capture phase, so an enclosing dialog does not close on the same key press; a picker that is on a deeper level takes the key first (it goes back one level). Only while the focus is inside the chart or nowhere (not in another dialog on top of it).
 */
export function useSelectionEscape(root: RefObject<HTMLElement | null>, active: boolean, onEscape: () => void, lastFdi: RefObject<string | null>) {
  const handler = useRef(onEscape);
  handler.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const box = root.current;
      if (!box?.isConnected) return;
      const at = document.activeElement;
      if (at && at !== document.body && !box.contains(at)) return;
      if (box.querySelector('[data-picker-depth]:not([data-picker-depth="0"])')) return; // the option picker goes back a level first
      e.stopImmediatePropagation();
      e.preventDefault();
      handler.current();
      const fdi = lastFdi.current;
      if (fdi) box.querySelector<HTMLElement>(`[data-fdi="${fdi}"]`)?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [active, root, lastFdi]);
}
