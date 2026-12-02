/**
 * What a tap on the tooth chart does, shared by the findings chart and the planning chart: it keeps the selection (see useToothSelection.ts)
 * and whether the pop-up is open (ToothPopup.tsx), and turns a tap, a Shift / Ctrl click, a drag, a quadrant or quick-select button into both.
 *
 * - Plain tap: only that tooth is selected and the pop-up opens on it. Shift: the range from the last tapped tooth. Ctrl / Cmd: the tooth is
 *   added to the selection or taken out of it. A drag (or a long press and slide) selects exactly the teeth passed over.
 * - "Add more teeth" (`adding`): the next taps add or take out teeth until Done. On a phone the sheet is out of the way meanwhile.
 * - Escape with the pop-up closed clears the selection; with it open, the pop-up takes Escape itself.
 * The page never moves by itself: nothing in here scrolls.
 */
import { useCallback, useEffect, useState, type RefObject } from 'react';
import { useMediaQuery } from '@/lib/hooks';
import type { MouthPickMods } from './MouthChart';
import { useSelectionEscape, useToothSelection } from './useToothSelection';

/** From this width on the page has its two columns (map | controls) and the choices open as a popover next to the map; narrower, as a bottom sheet. */
export const POPOVER_QUERY = '(min-width: 1024px)';

export function useChartPopup(rows: readonly (readonly string[])[], root: RefObject<HTMLElement | null>) {
  // A chart inside a dialog (Plan → "Choose another treatment") has no room beside it: its choices open as the bottom sheet, on every screen.
  const [inDialog, setInDialog] = useState(false);
  useEffect(() => setInDialog(!!root.current?.closest('[role="dialog"]')), [root]);
  const sheet = !useMediaQuery(POPOVER_QUERY) || inDialog;
  const sel = useToothSelection(rows);
  const [openState, setOpen] = useState(false);
  const [addingState, setAdding] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  // "Select teeth" mode: taps tick and untick teeth without opening the pop-up; Choose then opens ONE pop-up for all of them.
  const [picking, setPicking] = useState(false);
  // The tooth the pop-up was on just before a tap moved it to another one: the pop-up offers to keep it too ("+ UR4").
  const [prev, setPrev] = useState<string | null>(null);
  // The pop-up needs a tooth to talk about: if the selection emptied by itself (the dentition changed) it is closed.
  const open = openState && sel.selected.size > 0 && !picking;
  const adding = open && addingState;

  const close = useCallback(() => {
    setOpen(false);
    setAdding(false);
    setPrev(null);
  }, []);
  const { clear: clearSelection, tap, replace, addAll } = sel;
  const clear = useCallback(() => {
    clearSelection();
    setPicking(false);
    close();
  }, [clearSelection, close]);

  const onPick = useCallback(
    (fdi: string, _el: Element, mods: MouthPickMods) => {
      setKeyboard(!!mods.keyboard);
      if (picking) {
        tap(fdi, { shift: mods.shift, add: true });
        return;
      }
      if (adding) {
        if (tap(fdi, { shift: mods.shift, add: true }).size === 0) close();
        return;
      }
      setAdding(false);
      const before = open && !mods.shift && !mods.ctrl && sel.list.length === 1 && sel.list[0] !== fdi ? sel.list[0]! : null;
      setPrev(before);
      setOpen(tap(fdi, { shift: mods.shift, ctrl: mods.ctrl }).size > 0);
    },
    [picking, adding, tap, close, open, sel.list],
  );
  const onRange = useCallback(
    (fdis: string[]) => {
      setKeyboard(false);
      if (picking) {
        addAll(fdis);
        return;
      }
      if (adding) addAll(fdis);
      else {
        replace(fdis);
        setAdding(false);
      }
      setPrev(null);
      setOpen(true);
    },
    [picking, adding, addAll, replace],
  );
  /** Quadrant and quick-select buttons, and a button elsewhere on the page that asks for the pop-up: exactly these teeth (none = clear). */
  const select = useCallback(
    (teeth: string[], opts?: { keyboard?: boolean }) => {
      if (!teeth.length) {
        clear();
        return;
      }
      setKeyboard(!!opts?.keyboard);
      replace(teeth);
      setAdding(false);
      setPrev(null);
      // in "Select teeth" mode a quick pick only ticks the teeth: Choose opens the pop-up
      if (!picking) setOpen(true);
    },
    [replace, clear, picking],
  );
  /** "Select teeth": start with nothing ticked and the pop-up closed. */
  const startPicking = useCallback(() => {
    clearSelection();
    close();
    setPicking(true);
  }, [clearSelection, close]);
  /** A tooth was held (touch): ticking starts with it, like choosing photos on a phone; while ticking, a hold is a tap. */
  const onHold = useCallback(
    (fdi: string) => {
      setKeyboard(false);
      if (picking) {
        tap(fdi, { add: true });
        return;
      }
      close();
      replace([fdi]);
      setPicking(true);
    },
    [picking, tap, close, replace],
  );
  /** A chip of the pop-up ("+ UL3"): these teeth join the selection, and the pop-up stays. */
  const addTeeth = useCallback(
    (teeth: string[]) => {
      addAll(teeth);
      setPrev(null);
    },
    [addAll],
  );
  /** Choose: one pop-up for every ticked tooth. */
  const choosePicked = useCallback(() => {
    setPicking(false);
    setOpen(sel.selected.size > 0);
  }, [sel.selected.size]);
  /** The ‹ › buttons of the pop-up: move to another tooth. */
  const go = useCallback((fdi: string) => replace([fdi]), [replace]);

  /** Puts the keyboard back on the last tapped tooth (when the pop-up closes), without scrolling. */
  const focusTooth = useCallback(() => {
    const fdi = sel.lastFdi.current;
    if (fdi) root.current?.querySelector<HTMLElement>(`[data-fdi="${fdi}"]`)?.focus({ preventScroll: true });
  }, [sel.lastFdi, root]);

  // Escape clears the selection when the pop-up is closed (and, with a sheet, while the sheet is out of the way).
  useSelectionEscape(root, picking || (sel.selected.size > 0 && (!open || (sheet && adding))), clear, sel.lastFdi);

  return {
    sel,
    sheet,
    open,
    adding,
    keyboard,
    onPick,
    onRange,
    select,
    clear,
    close,
    go,
    focusTooth,
    picking,
    prev,
    onHold,
    addTeeth,
    startPicking,
    choosePicked,
    cancelPicking: clear,
    startAdding: useCallback(() => setAdding(true), []),
    doneAdding: useCallback(() => setAdding(false), []),
  };
}
