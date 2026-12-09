import { useCallback, useRef, useState } from 'react';

/**
 * One pop-up session of choices on a tooth chart (a colleague who may edit the charts). The chart is given the session's chart while the pop-up is open (so every
 * tap shows at once) and the real chart otherwise. When the pop-up closes, `onEnd(base, final)` is told what the chart was when it opened and what it is now;
 * a session in which nothing changed is still reported (the caller sends nothing for it).
 */
export function useChartSession<T>(current: T, onEnd: (base: T, final: T) => void) {
  const [live, setLive] = useState<T | null>(null);
  const session = useRef<{ base: T; final: T } | null>(null);
  const latest = useRef(current);
  latest.current = current;
  const end = useRef(onEnd);
  end.current = onEnd;

  /** The pop-up opened (true) or closed (false). */
  const onPopup = useCallback((open: boolean) => {
    if (open) {
      if (session.current) return;
      session.current = { base: latest.current, final: latest.current };
      setLive(latest.current);
      return;
    }
    const s = session.current;
    session.current = null;
    setLive(null);
    if (s) end.current(s.base, s.final);
  }, []);

  /** The chart handed back after a tap; only counts while a session is open. */
  const onChange = useCallback((next: T) => {
    if (!session.current) return;
    session.current.final = next;
    setLive(next);
  }, []);

  return { value: live ?? current, onPopup, onChange };
}
