import { startResourceTimings } from './resourceTimings';
import { watchHiddenSinceStart } from './startup';
import { startSwWatch } from './swWatch';

/** The free, event-driven watchers behind the "Sync details" log, started once when the app opens (no timers: nothing runs unless the browser reports something). */
export function startDiagnostics(): void {
  try {
    startResourceTimings();
    watchHiddenSinceStart();
    startSwWatch();
  } catch {
    /* the log is a help; it never stops the app */
  }
}
