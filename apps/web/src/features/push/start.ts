import i18n from '@/i18n';
import { usePush } from './store';

/** Look again at most this often when the app comes back to the front (the dentist may have allowed or blocked notifications in the browser meanwhile). */
const RECHECK_MS = 60_000;

let stopCurrent: (() => void) | null = null;

/**
 * Start for the signed-in dentist (app start, account switch): make the server and this phone agree, and again when the app language changes (the
 * notification is worded in it) or the app comes back to the front. Returns the stop function.
 */
export function startPush(): () => void {
  stopPush();
  let last = Date.now();
  void usePush.getState().sync();
  const onLang = () => {
    if (usePush.getState().state === 'on') void usePush.getState().sync();
  };
  const onVisible = () => {
    if (document.visibilityState !== 'visible' || Date.now() - last < RECHECK_MS) return;
    last = Date.now();
    void usePush.getState().sync();
  };
  i18n.on('languageChanged', onLang);
  document.addEventListener('visibilitychange', onVisible);
  const stop = () => {
    i18n.off('languageChanged', onLang);
    document.removeEventListener('visibilitychange', onVisible);
    usePush.getState().reset();
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

/** Stop (sign-out, account switch). Safe when it never started. */
export function stopPush(): void {
  stopCurrent?.();
}
