import { isConnectedStatus, isProblemStatus, type DriveStatus } from '@/features/drive/store';

/**
 * What the sync panel says first. The panel says "All synced" ONLY when all of these hold:
 *  - the last pass finished without a problem,
 *  - nothing on this device is waiting to be sent (no case or photo newer than its last upload, and no deletion note or library change),
 *  - the last successful look at Google Drive is younger than 10 minutes while the tab is visible and online.
 * Otherwise it says what is true, one line, in this order of importance:
 *  1. "Not sent yet: N cases"
 *  2. "Cannot reach Google Drive (timed out)" / "Cannot reach Google Drive" / "Backup issue"
 *  3. "Cannot reach our server"
 *  4. "Another tab is syncing"
 *  5. "Waiting for a good moment to update the open case"
 *  6. "Last checked 25 min ago"
 * (Syncing, offline and paused-for-e-mail are decided before this, by the panel itself.)
 */

/** A look at Google Drive older than this is "stale" while the tab is visible and online. */
export const FRESH_LOOK_MS = 10 * 60 * 1000;

export type Headline =
  | { kind: 'unsent'; count: number }
  | { kind: 'drive_timeout' }
  | { kind: 'drive_down' }
  | { kind: 'drive_problem' }
  | { kind: 'server' }
  /** Things for our own server (usage counts) are waiting, no error: the old "N waiting". */
  | { kind: 'waiting'; count: number }
  | { kind: 'other_tab' }
  | { kind: 'held'; count: number }
  | { kind: 'stale'; at: number | null }
  | { kind: 'synced' };

export interface HeadlineInput {
  /** Google Drive is available AND connected on this device (without it, nothing here can be "unsent" or "stale"). */
  driveConnected: boolean;
  driveStatus: DriveStatus;
  driveLastError: string | null;
  /** Cases (plus deletion notes and the library file) waiting to go to Google Drive. */
  driveUnsent: number;
  /** Cases a newer copy is waiting for (they are open in the editor). */
  heldCases: number;
  /** The last successful look at Google Drive for newer copies (a time), or null when there has not been one. */
  lastLookAt: number | null;
  /** Usage counts waiting for our own server, and the error of the last try. */
  serverPending: number;
  serverLastError: string | null;
  now: number;
  online: boolean;
  visible: boolean;
}

export function headlineOf(i: HeadlineInput): Headline {
  const drive = i.driveConnected;
  if (drive && i.driveUnsent > 0) return { kind: 'unsent', count: i.driveUnsent };
  // Usage counts waiting for our own server (no error) come before a Drive problem, as they always did.
  if (i.serverPending > 0 && !i.serverLastError) return { kind: 'waiting', count: i.serverPending };
  if (drive && i.driveLastError === 'timeout') return { kind: 'drive_timeout' };
  if (drive && i.driveStatus === 'paused_offline' && i.online && i.driveLastError !== 'our_server') return { kind: 'drive_down' };
  if ((drive && (i.driveLastError === 'our_server' || i.driveLastError === 'our_server_timeout')) || (i.serverPending > 0 && i.serverLastError)) return { kind: 'server' };
  if (drive && i.driveLastError === 'busy_elsewhere') return { kind: 'other_tab' };
  if (drive && isProblemStatus(i.driveStatus)) return { kind: 'drive_problem' };
  if (drive && i.driveLastError) return { kind: 'drive_problem' };
  if (drive && i.heldCases > 0) return { kind: 'held', count: i.heldCases };
  // A look that is old (or has never happened) is only a problem while somebody is looking at the tab: a hidden tab is not expected to look.
  if (drive && isConnectedStatus(i.driveStatus) && i.online && i.visible && (i.lastLookAt === null || i.now - i.lastLookAt > FRESH_LOOK_MS)) return { kind: 'stale', at: i.lastLookAt };
  return { kind: 'synced' };
}
