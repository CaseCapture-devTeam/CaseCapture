import type { DriveStatus } from '@/features/drive/store';
import type { OfferState } from '@/features/drive/offer';

/**
 * What Home says to a dentist who signs in on a device that has no cases (pure rules, no screens).
 *  - none:       nothing special (a truly new dentist keeps the first-case card; a device with cases and no restore shows the normal Home)
 *  - connect:    the account backs up to Google Drive, this device has no cases and is not connected: "Connect this device to bring them here"
 *  - bringing:   cases are coming in from Google Drive right now (or are about to)
 *  - elsewhere:  the account has cases on another device but does not use Google Drive: explain where they are and how to bring them
 */
export type WelcomeBackState = 'none' | 'connect' | 'bringing' | 'elsewhere';

/** How long Home waits for the server's first count ("cases on your other devices") before it decides without it. */
export const ANSWER_GRACE_MS = 3000;

export interface WelcomeBackInput {
  /** Cases on this device (deleted ones not counted); null while the list is loading. */
  localCount: number | null;
  /** Cases this ACCOUNT has counted on the server across all devices (an anonymous number); null until the first answer, and offline. */
  casesElsewhere: number | null;
  /** The account says it backs up to Google Drive (another device connected it). Known offline, from the stored user. */
  accountUsesDrive: boolean;
  /** Drive backup exists for this dentist (plan, owner switch, Google client id). */
  driveAvailable: boolean;
  /** The saved connection has been looked up. */
  driveReady: boolean;
  driveStatus: DriveStatus;
  /** How many cases of how many are being brought in; null when no count has been reported. */
  restore: { done: number; total: number } | null;
  /** "We found N cases" is waiting for an answer on an empty device. */
  restoreOffer: number | null;
  /** The dentist just came back from Google asking for their cases and that restore has not ended (see the Drive store). */
  restoreWanted: boolean;
  /**
   * The running restore began on an empty device (the screen remembers that). A quiet pick-up of one newer case from another device on a device
   * full of cases is not worth a big card, so it does not count as "bringing".
   */
  restoreFromEmpty: boolean;
  online: boolean;
}

/** Is a restore running, or about to run, that Home should talk about? */
export function restoreIsActive(i: Pick<WelcomeBackInput, 'driveAvailable' | 'driveStatus' | 'restore' | 'restoreWanted' | 'restoreOffer' | 'localCount'>): boolean {
  if (!i.driveAvailable) return false;
  return i.restoreWanted || i.driveStatus === 'restoring' || i.restore !== null || (i.restoreOffer !== null && i.localCount === 0);
}

export function welcomeBackState(i: WelcomeBackInput): WelcomeBackState {
  if (i.localCount === null) return 'none';
  // A confirmed restore always counts (the dentist asked for it); anything else counts only if it began on an empty device.
  if (restoreIsActive(i) && (i.localCount === 0 || i.restoreFromEmpty || i.restoreWanted)) return 'bringing';
  if (i.localCount > 0) return 'none';
  if (i.accountUsesDrive && i.driveAvailable && i.driveReady && i.driveStatus === 'disconnected') return 'connect';
  if (i.casesElsewhere !== null && i.casesElsewhere > 0 && (!i.accountUsesDrive || !i.driveAvailable)) return 'elsewhere';
  return 'none';
}

/**
 * Home shows a quiet skeleton block (neither the first-case card nor this one) while it cannot tell yet: the case list is loading, or the device is
 * empty and online and the server has not answered yet ("how many cases elsewhere") and only a moment has passed, or the saved Drive connection
 * of an account that uses Drive has not been looked up. This is what stops an existing dentist from seeing "Your first case is two minutes away".
 */
export function welcomeBackWaiting(i: WelcomeBackInput & { graceOver: boolean }): boolean {
  if (i.localCount === null) return true;
  if (welcomeBackState(i) !== 'none') return false;
  if (i.localCount > 0) return false;
  if (i.casesElsewhere === null && i.online && !i.graceOver) return true;
  return i.accountUsesDrive && i.driveAvailable && !i.driveReady;
}

/**
 * "Not now" on the connect card turns it into one quiet line that stays. The mark is a "Not now" recorded after the card was first shown
 * (the card records the time it was shown in `mirrorAt`; a card is never on screen on a device with cases, so no other offer can have set a later pause).
 */
export function welcomeBackCollapsed(offer: Pick<OfferState, 'mirrorAt' | 'lastDismissedAt'> | null | undefined): boolean {
  return !!offer && offer.mirrorAt !== null && offer.lastDismissedAt !== null && offer.lastDismissedAt >= offer.mirrorAt;
}

/** How many placeholder case cards sit under the card while cases are coming in: what is still to come, at most 8 (4 while the total is not known). */
export const MAX_PLACEHOLDERS = 8;
export const UNKNOWN_TOTAL_PLACEHOLDERS = 4;
export function placeholderCount(restore: { done: number; total: number } | null): number {
  if (!restore) return UNKNOWN_TOTAL_PLACEHOLDERS;
  return Math.max(0, Math.min(restore.total - restore.done, MAX_PLACEHOLDERS));
}
