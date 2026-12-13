import { faceCheck } from './faceDetect';
import { photoEmbedder } from './embedPhoto';

/**
 * Starts loading the sorter's face finder and fingerprint model in the background (they are fetched once, from our own address, then kept by the browser), so the first photos a dentist
 * adds do not wait for them. Skipped on a connection set to save data. Never throws; the returned function is for `useEffect` (nothing to undo).
 */
export function warmSorter(): void {
  try {
    const conn = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    faceCheck().warm();
    photoEmbedder().warm();
  } catch {
    /* the sorter then loads on the first photo, as before */
  }
}
