import { useLayoutEffect } from 'react';

/**
 * Is an "Add a photo to…" sheet open right now? The tooth pop-up on a wide screen is a popover that closes on a tap OUTSIDE it: the sheet opened from inside it
 * is outside as far as the popover can tell, so the popover asks this before it closes (see ToothPopup). A counter, because two sheets may overlap while one slides away.
 */
let open = 0;
export const pointSheetIsOpen = (): boolean => open > 0;

/** Call from the sheet with whether it is open: it counts itself in while it is (in a LAYOUT effect: before the dialog moves the focus, which the popover would see as leaving). */
export function useSheetOpenFlag(isOpen: boolean): void {
  useLayoutEffect(() => {
    if (!isOpen) return;
    open++;
    return () => {
      // the sheet slides away a moment after it closes: the popover must not see the closing tap as an outside one either
      window.setTimeout(() => void (open = Math.max(0, open - 1)), 250);
    };
  }, [isOpen]);
}
