import { useLayoutEffect, useState } from 'react';

/**
 * Keeps a panel in the page while it is open, and for `exitMs` after it closed (so its closing animation can play), then lets go.
 *
 * It is a plain timer, on purpose: the panel is gone `exitMs` after `open` turned false whatever the animation library did or did
 * not do. `AnimatePresence` only starts a leaving animation for a component that was already mounted when it started leaving; a
 * panel that opened and closed again before it was fully mounted (Radix mounts a portal's content one pass late) was never given
 * the signal and stayed on screen for ever, with its overlay.
 *
 * Nothing is shown at the very first render unless `open` is true, and `open` turning true and false again before a render
 * commits never shows anything.
 */
export function useExitPresence(open: boolean, exitMs: number): boolean {
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (open) {
      setHeld(true);
      return;
    }
    if (!held) return;
    const id = window.setTimeout(() => setHeld(false), exitMs);
    return () => window.clearTimeout(id);
  }, [open, held, exitMs]);
  return open || held;
}
