import { create } from 'zustand';
import type { RestoreSummary } from './engine';
import type { DriveStatus } from './driveStatus';
import type { LockState } from './passLock';
import type { PassReport } from './passReport';

/**
 * What the screens show about the Google Drive backup.
 *  - off:            not available (the owner switched it off, the plan has no Drive backup, or this server has no Google set up)
 *  - disconnected:   available, not connected
 *  - idle:           connected, everything is backed up (or waiting for the next automatic pass)
 *  - restoring:      cases are being brought in from Drive (a restore, or a newer copy from another device)
 *  - backing_up:     a pass is running
 *  - paused_offline: no internet; carries on by itself
 *  - paused_pictures: this device cannot open its pictures right now; carries on by itself when it can
 *  - error_auth:     the dentist must connect again
 *  - error_full:     the dentist's Drive has no space left
 *  - error:          a problem the app keeps retrying
 */
export type { DriveStatus } from './driveStatus';

/** Connected states (a connection exists, whatever it is doing). `error_auth` is not one: that connection is dead. */
const CONNECTED_STATUSES: readonly DriveStatus[] = ['idle', 'restoring', 'backing_up', 'paused_offline', 'paused_pictures', 'error_full', 'error'];
export const isConnectedStatus = (s: DriveStatus): boolean => CONNECTED_STATUSES.includes(s);
/** States that need the dentist's attention (the sync indicator shows a warning dot). */
export const isProblemStatus = (s: DriveStatus): boolean => s === 'error_auth' || s === 'error_full' || s === 'error';

/** Why a "Sync now" did not finish (shown in plain words; see `drive.sync.error.*`). */
type DriveSyncProblem = 'offline' | 'auth' | 'full' | 'busy' | 'server' | 'timeout' | 'ourServer' | 'tabBusy' | 'some' | 'pictures' | 'unknown';

/** How the last "Sync now" ended. */
export type DriveSyncResult = { kind: 'up_to_date'; at: number } | { kind: 'arrived'; count: number; at: number } | { kind: 'error'; reason: DriveSyncProblem; at: number };

export interface DriveState {
  status: DriveStatus;
  /** False until the saved connection has been looked up (the card shows "checking" instead of flashing "disconnected"). */
  ready: boolean;
  lastBackupAt: number | null;
  /** Items waiting to be backed up. */
  pendingCount: number;
  /** Of those, the cases whose text is not in Drive yet (the others wait only for pictures). */
  pendingTextCount: number;
  progress: { done: number; total: number } | null;
  /** The Google account, when known. */
  email: string | null;
  /** A short code of the last problem ('offline', 'rate_limited', 'some_cases_failed'…). */
  lastError: string | null;
  /** While cases are being brought in from Drive: how many of how many. */
  restore: { done: number; total: number } | null;
  /** While an older Drive folder is being tidied into the readable layout: how many cases of how many. */
  tidy: { done: number; total: number } | null;
  /** When Drive was last checked for cases from other devices (and what was new brought in). */
  lastRestoreAt: number | null;
  /** The last time Drive was looked at for newer copies in this session (also when that look ended in a question). Null before the first look. */
  lastLookAt: number | null;
  /** An empty device and Drive has this many cases: the dialog "We found N cases" is waiting for the dentist. */
  restoreOffer: number | null;
  /**
   * The dentist just came back from Google asking for their cases ("Connect Google Drive" on a new device) and that restore has not ended yet:
   * true from that moment until the restore step finishes, so Home can say "Bringing your cases" before the engine has reported anything
   * (listing a large Drive takes a few seconds). Never set by an automatic check.
   */
  restoreWanted: boolean;
  /** Cases waiting for the editor to be closed before a newer copy from Drive can come in. */
  restoreHeld: number;
  /** Which cases those are, and of them the ones changed on both devices (the bar inside an open case reads these). */
  restoreHeldIds: string[];
  restoreHeldConflict: string[];
  /** Of those, the ones whose newer copy is only the app's own bookkeeping (no bar for them). */
  restoreHeldQuiet: string[];
  /** Case files of the last restore that could not be read (skipped). */
  restoreUnreadable: number;
  /** The last time a case from another device came in here: how long after it was saved there (ms, about; never below zero), and when. For "Sync details". */
  lastArrival: { afterMs: number; at: number } | null;
  /** The last send that put something into Drive: how many requests its sending step made, and when. */
  lastSend: { requests: number; at: number } | null;
  /** The log of the last 20 sync passes, newest first (kept in memory only; the "Sync details" screen shows it). */
  passes: PassReport[];
  /** Which tab runs the sync passes of this device: this one, another one, or nobody right now (see `passLock.ts`). */
  lock: LockState;
  /** How the last "Sync now" ended (null until the dentist presses it, and again after a disconnect). */
  lastSync: DriveSyncResult | null;
  /** Go to Google to connect (leaves the page; the dentist comes back to where they were). `intent: 'mirror'`: the cases are brought here as soon as it is connected. */
  connect: (returnTo?: string, opts?: { intent?: 'mirror' }) => Promise<void>;
  /** Stop backing up. Files already in Drive stay there. `forgetAccount`: the account also stops telling the dentist's other devices to connect. */
  disconnect: (opts?: { forgetAccount?: boolean }) => Promise<void>;
  /** Run a backup pass now. */
  backupNow: () => Promise<void>;
  /** "Restore from Google Drive": bring in every case that is new or newer. Resolves with what happened (undefined when not connected). */
  restoreNow: () => Promise<RestoreSummary | undefined>;
  /** "Sync now": one full pass right now (what is new in Drive comes in, then what is new here goes up). Resolves with how it ended (undefined when not connected). */
  syncNow: () => Promise<DriveSyncResult | undefined>;
  /** "Update now" on an open case a newer copy is waiting for: saves what is typed, brings the other device's copy in and loads it. Resolves with whether it came in. */
  updateOpenCase: (caseId: string) => Promise<boolean>;
}

export const DRIVE_IDLE = {
  status: 'off',
  ready: false,
  lastBackupAt: null,
  pendingCount: 0,
  pendingTextCount: 0,
  progress: null,
  email: null,
  lastError: null,
  restore: null,
  tidy: null,
  lastRestoreAt: null,
  lastLookAt: null,
  restoreOffer: null,
  restoreWanted: false,
  restoreHeld: 0,
  restoreHeldIds: [],
  restoreHeldConflict: [],
  restoreHeldQuiet: [],
  restoreUnreadable: 0,
  lastArrival: null,
  lastSend: null,
  lock: 'free',
  passes: [],
  lastSync: null,
} as const satisfies Partial<DriveState>;

// The actions live in the lifecycle module (it owns the engine); it is loaded on demand so this file stays free of cycles.
export const useDrive = create<DriveState>(() => ({
  ...DRIVE_IDLE,
  connect: async (returnTo, opts) => (await import('./lifecycle')).connectDrive(returnTo, opts),
  disconnect: async (opts) => (await import('./lifecycle')).disconnectDrive(opts),
  backupNow: async () => (await import('./lifecycle')).backupNowDrive(),
  restoreNow: async () => (await import('./lifecycle')).restoreNowDrive(),
  syncNow: async () => (await import('./lifecycle')).syncNowDrive(),
  updateOpenCase: async (caseId) => (await import('./lifecycle')).updateOpenCaseNow(caseId),
}));

(globalThis as any).__driveIdle = DRIVE_IDLE;
(globalThis as any).__driveStore = useDrive;
