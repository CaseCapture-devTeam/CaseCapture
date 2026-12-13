import { useDrive } from '@/features/drive/store';

/**
 * A CALM START. When the app opens, the first Google Drive pass is the one that matters to the dentist (what was changed here goes up, what was changed elsewhere comes
 * down). The picture health check and the thumbnail filler also read the stored pictures; started at the same moment on a slow tablet they queue behind each other and make
 * the Drive pass wait for its storage. So they wait until the first Drive pass of the session has ended, or this long, whichever comes first. Their other triggers
 * (a picture that fails to load, the app coming back to the front, the timers) are unchanged.
 */
export const CALM_START_MAX_MS = 20_000;

let stopCurrent: (() => void) | null = null;

/**
 * A promise that resolves when the first Drive pass of this session has ended, or after `maxMs`. (A device with no Drive connected simply waits the `maxMs`.)
 * Call `stopCalmStart` on sign-out.
 */
export function afterFirstDrivePass(maxMs: number = CALM_START_MAX_MS): Promise<void> {
  stopCalmStart();
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unsubscribe: (() => void) | null = null;
    const finish = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      unsubscribe?.();
      unsubscribe = null;
      if (stopCurrent === finish) stopCurrent = null;
      resolve();
    };
    const ended = () => useDrive.getState().passes.some((p) => p.outcome !== 'running');
    if (ended()) return finish();
    unsubscribe = useDrive.subscribe(() => {
      if (ended()) finish();
    });
    timer = setTimeout(finish, maxMs);
    stopCurrent = finish;
  });
}

/** Lets go of the wait (sign-out): whoever waits is released at once, and will find they have been stopped. */
export function stopCalmStart(): void {
  stopCurrent?.();
}
