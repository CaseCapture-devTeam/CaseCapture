import { useState } from 'react';

/** A PC-wide screen (the width where the chart folds of the team page start open). */
export const WIDE_QUERY = '(min-width: 1024px)';

/** A wide PC screen (the width where the Track tab puts the mouth beside the stages). */
export const XL_QUERY = '(min-width: 1280px)';

/**
 * Is the screen PC-wide? Read ONCE when the page part appears, to decide which folds start open (the chart ones open on a PC, every fold closed on a phone and a small tablet). It does not follow
 * a later resize, so nothing opens or closes under the reader's finger.
 */
export function useWide(query: string = WIDE_QUERY): boolean {
  const [wide] = useState(() => {
    try {
      return typeof matchMedia === 'function' && matchMedia(query).matches;
    } catch {
      return false;
    }
  });
  return wide;
}
