import { faceCheck } from './faceDetect';
import { photoEmbedder } from './embedPhoto';
import { importIdle, whenImportIdle } from '../importQueue';
import { wantsLightSorter } from '@/lib/memory';

/**
 * Gets the sorter's engines ready for the NEXT photos, but only when photos are not being brought in (an import and the engines' WebAssembly memory must not peak together),
 * a few seconds after the last import ended. It is NOT called when the Photos step opens (that loaded two engines for nothing, on a small tablet at the worst moment).
 * Light mode (a small device, see `wantsLightSorter`): the face finder only; the picture-fingerprint model is never loaded. Skipped on a connection set to save data.
 * Never throws. Returns a function that cancels the plan.
 */
export const WARM_DELAY_MS = 3_000;

export function warmSorterWhenIdle(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancelWait = whenImportIdle(() => {
    timer = setTimeout(() => {
      timer = null;
      if (importIdle()) warmNow();
    }, WARM_DELAY_MS);
  });
  return () => {
    cancelWait();
    if (timer) clearTimeout(timer);
  };
}

/** Loads the engines now (only if no import is running). */
export function warmNow(): void {
  try {
    const conn = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    faceCheck().warm();
    if (!wantsLightSorter()) photoEmbedder().warm();
  } catch {
    /* the sorter then loads on the first photo, as before */
  }
}
