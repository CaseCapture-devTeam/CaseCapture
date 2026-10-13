import { useEffect, useRef } from 'react';

/** How often a dialog that shows live numbers (how often a link was opened) asks again while it stays open and on screen. */
export const WHILE_OPEN_EVERY_MS = 30_000;

/**
 * Runs `tick` every 30 seconds while `active` (a dialog is open) AND the tab is on screen, and again whenever the window gets back the focus or the tab becomes visible.
 * It does not run at the moment `active` turns on: the dialog's own opening already asked once. The timer stops the moment `active` ends or the component goes away.
 */
export function useWhileOpen(active: boolean, tick: () => void, everyMs: number = WHILE_OPEN_EVERY_MS): void {
  const latest = useRef(tick);
  latest.current = tick;
  useEffect(() => {
    if (!active) return;
    const run = () => {
      if (!document.hidden) latest.current();
    };
    const timer = window.setInterval(run, everyMs);
    const onVisible = () => {
      if (!document.hidden) latest.current();
    };
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, everyMs]);
}
