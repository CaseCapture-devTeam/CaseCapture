/**
 * Which teeth of a chart are selected, shared by the findings chart and the planning chart. A plain tap selects ONLY that tooth (and the
 * pop-up opens on it, see ToothPopup.tsx); Shift + click extends along the row from the last tapped tooth, Ctrl / Cmd + click (and a tap
 * while "Add more teeth" is on) adds a tooth to the selection or takes it out. The selection stays after choosing an option, so a second
 * option can go onto the same teeth.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { compareFdi } from './numbering';

const EMPTY: ReadonlySet<string> = new Set();

/** The teeth from `a` to `b` along the row that holds both (inclusive); just `b` when they sit in different rows. */
export function rangeInRow(rows: readonly (readonly string[])[], a: string, b: string): string[] {
  const row = rows.find((r) => r.includes(a) && r.includes(b));
  if (!row) return [b];
  const i = row.indexOf(a);
  const j = row.indexOf(b);
  return row.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** The tooth next to `fdi` along its row in viewer order (`step` 1 = to the viewer's right), wrapping round within the row. */
export function neighbourInRow(rows: readonly (readonly string[])[], fdi: string, step: 1 | -1): string {
  const row = rows.find((r) => r.includes(fdi));
  if (!row) return fdi;
  return row[(row.indexOf(fdi) + step + row.length) % row.length]!;
}

export interface TapMods {
  shift?: boolean;
  ctrl?: boolean;
  /** "Add more teeth" is on: a plain tap toggles. */
  add?: boolean;
}

export function useToothSelection(rows: readonly (readonly string[])[]) {
  const [set, setSet] = useState<ReadonlySet<string>>(EMPTY);
  /** The last tooth tapped: the anchor of a Shift range and the tooth that gets the focus back when the pop-up closes. */
  const lastFdi = useRef<string | null>(null);

  // Teeth that are not drawn any more (the dentition changed) leave the selection.
  const selected = useMemo(() => {
    const shown = new Set(rows.flat());
    const keep = [...set].filter((f) => shown.has(f));
    return keep.length === set.size ? set : new Set(keep);
  }, [set, rows]);
  const list = useMemo(() => [...selected].sort(compareFdi), [selected]);

  /**
   * A tooth was tapped. Returns the selection it leads to (so the caller can tell whether anything is left selected).
   * Plain: just that tooth. Ctrl / Cmd or `add`: in or out. Shift: the range from the last tapped tooth is added.
   */
  const tap = useCallback(
    (fdi: string, mods: TapMods = {}): ReadonlySet<string> => {
      const anchor = lastFdi.current;
      let next: Set<string>;
      if (mods.shift && anchor && anchor !== fdi && selected.size > 0) {
        next = new Set([...selected, ...rangeInRow(rows, anchor, fdi)]);
        // the anchor stays where the range started
      } else if (mods.ctrl || mods.add) {
        next = new Set(selected);
        if (next.has(fdi)) next.delete(fdi);
        else next.add(fdi);
        lastFdi.current = fdi;
      } else {
        next = new Set([fdi]);
        lastFdi.current = fdi;
      }
      setSet(next);
      return next;
    },
    [selected, rows],
  );

  /** Shift + arrow on the keyboard: extend the selection along the row from the last tapped tooth (or from where the keys started). */
  const extend = useCallback(
    (from: string, to: string) => {
      const anchor = lastFdi.current ?? from;
      if (!lastFdi.current) lastFdi.current = from;
      setSet(new Set([...selected, ...rangeInRow(rows, anchor, to)]));
    },
    [selected, rows],
  );

  /** Exactly these teeth (quadrant and quick-select buttons, a drag). The last of them becomes the anchor. */
  const replace = useCallback((teeth: Iterable<string>) => {
    const next = new Set(teeth);
    const last = [...next].pop();
    if (last) lastFdi.current = last;
    setSet(next);
  }, []);
  /** Add teeth to the selection (a drag while "Add more teeth" is on). */
  const addAll = useCallback(
    (teeth: Iterable<string>) => {
      const next = new Set([...selected, ...teeth]);
      const last = [...teeth].pop();
      if (last) lastFdi.current = last;
      setSet(next);
    },
    [selected],
  );
  const clear = useCallback(() => setSet(EMPTY), []);

  return { selected, list, tap, extend, replace, addAll, clear, lastFdi };
}

/**
 * Escape, when nothing deeper wants it, clears the selection and puts the keyboard back on the last tapped tooth. Listens on the document in
 * the capture phase, so an enclosing dialog does not close on the same key press; a picker that is on a deeper level takes the key first (it goes back one level). Only while the focus is inside the chart or nowhere (not in another dialog on top of it).
 * While the pop-up is open it is `active = false`: the pop-up takes Escape itself (it closes and gives the focus back to the tooth).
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
