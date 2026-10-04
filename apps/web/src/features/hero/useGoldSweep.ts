import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '@/features/engagement/celebrate';

/**
 * The ONE sweep of light across a gold fill (see `.gold-fill` in index.css): it plays when the fill first appears and again each time the value
 * goes UP. `key` changes on a rise, so the sweep element is created anew and its one-shot animation plays once more; a value that stays or goes
 * down does not replay it. With `prefers-reduced-motion` there is no sweep at all (`play` is false). `visible` is false while there is nothing filled.
 */
export function useGoldSweep(value: number, visible: boolean): { play: boolean; key: number } {
  const previous = useRef(value);
  const [key, setKey] = useState(0);
  useEffect(() => {
    if (value > previous.current) setKey((k) => k + 1);
    previous.current = value;
  }, [value]);
  return { play: visible && !prefersReducedMotion(), key };
}
