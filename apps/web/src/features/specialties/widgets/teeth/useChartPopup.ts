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
import { useCallback, useState, type RefObject } from 'react';
import { useMediaQuery } from '@/lib/hooks';
import type { MouthPickMods } from './MouthChart';
import { useSelectionEscape, useToothSelection } from './useToothSelection';

/** From this width on the page has its two columns (map | controls) and the choices open as a popover next to the map; narrower, as a bottom sheet. */
export const POPOVER_QUERY = '(min-width: 1024px)';

export function useChartPopup(rows: readonly (readonly string[])[], root: RefObject<HTMLElement | null>) {
  const sheet = !useMediaQuery(POPOVER_QUERY);
  const sel = useToothSelection(rows);
  const [openState, setOpen] = useState(false);
  const [addingState, setAdding] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  // The pop-up needs a tooth to talk about: if the selection emptied by itself (the dentition changed) it is closed.
  const open = openState && sel.selected.size > 0;
  const adding = open && addingState;

  const close = useCallback(() => {
    setOpen(false);
    setAdding(false);
  }, []);
  const { clear: clearSelection, tap, replace, addAll } = sel;
  const clear = useCallback(() => {
    clearSelection();
    close();
  }, [clearSelection, close]);

  const onPick = useCallback(
    (fdi: string, _el: Element, mods: MouthPickMods) => {
      setKeyboard(!!mods.keyboard);
      if (adding) {
        if (tap(fdi, { shift: mods.shift, add: true }).size === 0) close();
        return;
      }
      setAdding(false);
      setOpen(tap(fdi, { shift: mods.shift, ctrl: mods.ctrl }).size > 0);
    },
    [adding, tap, close],
  );
  const onRange = useCallback(
    (fdis: string[]) => {
      setKeyboard(false);
      if (adding) addAll(fdis);
      else {
        replace(fdis);
        setAdding(false);
      }
      setOpen(true);
    },
    [adding, addAll, replace],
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
      setOpen(true);
    },
    [replace, clear],
  );
  /** The ‹ › buttons of the pop-up: move to another tooth. */
  const go = useCallback((fdi: string) => replace([fdi]), [replace]);

  /** Puts the keyboard back on the last tapped tooth (when the pop-up closes), without scrolling. */
  const focusTooth = useCallback(() => {
    const fdi = sel.lastFdi.current;
    if (fdi) root.current?.querySelector<HTMLElement>(`[data-fdi="${fdi}"]`)?.focus({ preventScroll: true });
  }, [sel.lastFdi, root]);

  // Escape clears the selection when the pop-up is closed (and, with a sheet, while the sheet is out of the way).
  useSelectionEscape(root, sel.selected.size > 0 && (!open || (sheet && adding)), clear, sel.lastFdi);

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
    startAdding: useCallback(() => setAdding(true), []),
    doneAdding: useCallback(() => setAdding(false), []),
  };
}
