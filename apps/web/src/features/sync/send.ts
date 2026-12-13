import type { SyncEvent, SyncRequest, SyncResponse, SyncSendResult } from '@casecapture/shared';
import { ApiError, isApiError } from '@/features/auth/api';
import { traceOp } from '@/features/diagnostics/criticalOps';
import type { OutboxRow } from '@/storage/db';
import { isEmailUnverified } from './emailGate';

export interface SendDeps {
  /** POST /v1/sync (already handles the access pass and one silent refresh). */
  post: (body: SyncRequest) => Promise<SyncResponse>;
  deviceId: () => Promise<string>;
  isOnline?: () => boolean;
  /** True while the server has said "verify your email first": nothing is sent (no network call at all). */
  isBlocked?: () => boolean;
  /** Called once when the server refuses with `email_unverified`. */
  onBlocked?: () => void;
}

/**
 * Builds the `send` function for the shared sync engine.
 *  - It sends only the four event fields (never the local bookkeeping such as attempts or errors).
 *  - Any network or server problem is thrown, so the engine keeps the events and retries with backoff.
 *  - A 403 `email_unverified` switches the email gate on: nothing else is sent until the dentist verifies.
 *  - A 422 `invalid_event` means one event in the batch can never be accepted: that single event is reported as
 *    `rejected` so the engine drops it and the rest of the queue is not blocked forever.
 */
export function createSend(deps: SendDeps) {
  const isOnline = deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  return async function send(batch: OutboxRow[]): Promise<SyncSendResult> {
    return traceOp('sync.send', async () => {
      if (!isOnline()) throw new ApiError(0, 'offline', 'Network unavailable');
      if (deps.isBlocked?.()) throw new ApiError(403, 'email_unverified', 'Verify your email to sync.');
      const events = batch.map(({ id, type, at, data }) => ({ id, type, at, data })) as SyncEvent[];
      try {
        const res = await deps.post({ deviceId: await deps.deviceId(), events });
        return { accepted: res.accepted, licence: res.licence, notifications: res.notifications, contentVersion: res.contentVersion, announcements: res.announcements };
      } catch (e) {
        if (isApiError(e) && e.status === 422 && e.code === 'invalid_event' && e.index !== null && batch[e.index]) {
          return { accepted: [], rejected: [batch[e.index].id] };
        }
        if (isEmailUnverified(e)) deps.onBlocked?.();
        throw e;
      }
    });
  };
}
