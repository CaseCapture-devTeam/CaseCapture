import { create } from 'zustand';

/**
 * What the screens show about the Google Drive backup.
 *  - off:            not available (the owner switched it off, the plan has no Drive backup, or this server has no Google set up)
 *  - disconnected:   available, not connected
 *  - idle:           connected, everything is backed up (or waiting for the next automatic pass)
 *  - backing_up:     a pass is running
 *  - paused_offline: no internet; carries on by itself
 *  - error_auth:     the dentist must connect again
 *  - error_full:     the dentist's Drive has no space left
 *  - error:          a problem the app keeps retrying
 */
export type DriveStatus = 'off' | 'disconnected' | 'idle' | 'backing_up' | 'paused_offline' | 'error_auth' | 'error_full' | 'error';

/** Connected states (a connection exists, whatever it is doing). `error_auth` is not one: that connection is dead. */
export const CONNECTED_STATUSES: readonly DriveStatus[] = ['idle', 'backing_up', 'paused_offline', 'error_full', 'error'];
export const isConnectedStatus = (s: DriveStatus): boolean => CONNECTED_STATUSES.includes(s);
/** States that need the dentist's attention (the sync indicator shows a warning dot). */
export const isProblemStatus = (s: DriveStatus): boolean => s === 'error_auth' || s === 'error_full' || s === 'error';

export interface DriveState {
  status: DriveStatus;
  /** False until the saved connection has been looked up (the card shows "checking" instead of flashing "disconnected"). */
  ready: boolean;
  lastBackupAt: number | null;
  /** Items waiting to be backed up. */
  pendingCount: number;
  progress: { done: number; total: number } | null;
  /** The Google account, when known. */
  email: string | null;
  /** A short code of the last problem ('offline', 'rate_limited', 'some_cases_failed'…). */
  lastError: string | null;
  /** Go to Google to connect (leaves the page; the dentist comes back to where they were). */
  connect: (returnTo?: string) => Promise<void>;
  /** Stop backing up. Files already in Drive stay there. */
  disconnect: () => Promise<void>;
  /** Run a backup pass now. */
  backupNow: () => Promise<void>;
}

export const DRIVE_IDLE = { status: 'off', ready: false, lastBackupAt: null, pendingCount: 0, progress: null, email: null, lastError: null } as const satisfies Partial<DriveState>;

// The actions live in the lifecycle module (it owns the engine); it is loaded on demand so this file stays free of cycles.
export const useDrive = create<DriveState>(() => ({
  ...DRIVE_IDLE,
  connect: async (returnTo) => (await import('./lifecycle')).connectDrive(returnTo),
  disconnect: async () => (await import('./lifecycle')).disconnectDrive(),
  backupNow: async () => (await import('./lifecycle')).backupNowDrive(),
}));
