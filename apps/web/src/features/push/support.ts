import { isIos, isStandalone } from '@/features/install/store';

/**
 * Can this device show notifications from CaseCapture?
 *  - `ok`            : yes (the browser has what is needed; the dentist may still say no).
 *  - `needs-install` : an iPhone or iPad that opens CaseCapture in Safari. Apple only allows notifications for an app that was added to the Home Screen.
 *  - `unsupported`   : the browser cannot do it at all (no service worker, no push, no notifications).
 */
export type PushSupport = 'ok' | 'needs-install' | 'unsupported';

/** What the check looks at, so it can be tested without a real browser. */
export interface PushEnv {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  ios: boolean;
  standalone: boolean;
}

export function readPushEnv(): PushEnv {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return { serviceWorker: false, pushManager: false, notification: false, ios: false, standalone: false };
  return {
    serviceWorker: 'serviceWorker' in navigator,
    pushManager: 'PushManager' in window,
    notification: 'Notification' in window,
    ios: isIos(navigator.userAgent, navigator.maxTouchPoints),
    standalone: isStandalone(),
  };
}

export function pushSupportOf(env: PushEnv): PushSupport {
  // Safari in a tab has no push at all; once the app is on the Home Screen it has. Say what to do rather than "not supported".
  if (env.ios && !env.standalone) return 'needs-install';
  if (!env.serviceWorker || !env.pushManager || !env.notification) return 'unsupported';
  return 'ok';
}

export const pushSupport = (): PushSupport => pushSupportOf(readPushEnv());
