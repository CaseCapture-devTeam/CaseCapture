import type { DriveStatus } from '@/features/drive/store';

/**
 * WHY something is not in Google Drive yet, in one plain sentence (the keys are `sync.reason.<key>`). Used by the sync panel and "Sync details", so the words
 * agree. The most useful true reason comes first:
 *  - the dentist must act: sign in again, Drive full;
 *  - no connection / Drive not answering / Google refused or is busy;
 *  - this device cannot open its pictures (its storage is slow or stuck);
 *  - the case text is already in Drive and only pictures are still going up.
 * `null` = no particular reason is known: the panel says the general sentence.
 */
export type UnsentReason = 'auth' | 'full' | 'offline' | 'timeout' | 'refused' | 'busy' | 'server' | 'storage' | 'picturesUp';

export interface UnsentReasonInput {
  online: boolean;
  status: DriveStatus;
  lastError: string | null;
  /** Cases waiting for anything. */
  pending: number;
  /** Of those, the cases whose text is not in Drive yet. */
  pendingText: number;
}

export function unsentReasonOf(i: UnsentReasonInput): UnsentReason | null {
  if (i.pending <= 0) return null;
  if (i.status === 'error_auth' || i.lastError === 'auth') return 'auth';
  if (i.status === 'error_full' || i.lastError === 'full') return 'full';
  if (!i.online || i.status === 'paused_offline' || i.lastError === 'offline') return 'offline';
  if (i.status === 'paused_pictures' || i.lastError === 'pictures') return 'storage';
  if (i.lastError === 'some_cases_failed') return 'refused';
  if (i.lastError === 'timeout' || i.lastError === 'our_server_timeout') return 'timeout';
  if (i.lastError === 'rate_limited') return 'busy';
  if (i.lastError === 'server' || i.lastError === 'our_server') return 'server';
  // Nothing is wrong, the case text is in Drive, and the pictures are on their way.
  if (i.pendingText === 0) return 'picturesUp';
  return null;
}
