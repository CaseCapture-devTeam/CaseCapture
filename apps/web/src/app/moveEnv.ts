import { createMoveView } from './moveView';
import { leaveThisAddress, runMove, scanLocal, type MoveDeps } from './moveToMain';

/** The real parts of the move: this browser's storage, service workers and address bar. */
export function realMoveDeps(): MoveDeps {
  return {
    loc: location,
    online: () => navigator.onLine !== false,
    scan: () => scanLocal(typeof indexedDB === 'undefined' ? undefined : indexedDB),
    send: async (o) => (await import('./moveSend')).sendWhatIsLeft(o),
    backup: async (names) => (await import('./moveSend')).saveBackupFiles(names),
    leave: () =>
      leaveThisAddress({
        registrations: async () => (typeof navigator !== 'undefined' && navigator.serviceWorker ? [...(await navigator.serviceWorker.getRegistrations())] : []),
        forget: async (endpoint) => (await import('@/features/push/api')).pushApi.remove(endpoint),
      }),
    go: (url) => location.replace(url),
    view: createMoveView(),
  };
}

/** Starts the move on this page. Never throws; a failure leaves the page as it is (nothing is deleted). */
export function startMove(): void {
  try {
    void runMove(realMoveDeps()).catch(() => undefined);
  } catch {
    /* the screen could not be drawn: the page stays as it is */
  }
}
