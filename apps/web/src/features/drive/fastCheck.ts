import type { FastCheck } from './engine';

/**
 * "Keep my devices in step": how often this device looks at Google Drive for cases from the dentist's other device.
 *  - `standard`: when the app opens, then about every 5 minutes while the app is open on the screen (a pass runs every 5 minutes and looks at Drive when the
 *    last look is over 4 minutes old; a hidden tab runs the full check only every 30 minutes), at once when another device says it saved a change, and whenever the tab is
 *    hidden or the internet comes back.
 *  - `faster`: all of that, and also about every minute while the app is open and visible.
 * A look is the cheap listing only; uploads happen only when something is waiting.
 */
export type DriveSyncMode = 'standard' | 'faster';
export const DEFAULT_SYNC_MODE: DriveSyncMode = 'standard';
export const isSyncMode = (v: unknown): v is DriveSyncMode => v === 'standard' || v === 'faster';

/** What the browser says about the connection (not in every browser, so everything is optional). */
export interface ConnectionInfo {
  saveData?: boolean;
  /** 'cellular' on browsers that tell (Android Chrome). */
  type?: string;
}

export interface FastEnvironment {
  visible: boolean;
  online: boolean;
  connection?: ConnectionInfo | null;
  /** The case editor has typing that is not saved yet. */
  unsavedTyping: boolean;
}

/** Is this a good moment for a "Faster" look? Not in a hidden tab, offline, on a metered / data-saver connection, or while typing is unsaved. */
export function fastCheckAllowed(env: FastEnvironment): boolean {
  if (!env.visible || !env.online || env.unsavedTyping) return false;
  const c = env.connection;
  if (c?.saveData === true || c?.type === 'cellular') return false;
  return true;
}

/** The setting and the moment, read from the browser, for the engine. */
export function browserFastCheck(deps: { mode: () => DriveSyncMode; unsavedTyping: () => boolean; isOnline: () => boolean }): FastCheck {
  return {
    enabled: () => deps.mode() === 'faster',
    allowed: () =>
      fastCheckAllowed({
        visible: typeof document === 'undefined' || document.visibilityState === 'visible',
        online: deps.isOnline(),
        connection: typeof navigator === 'undefined' ? null : (navigator as Navigator & { connection?: ConnectionInfo }).connection,
        unsavedTyping: deps.unsavedTyping(),
      }),
  };
}
