import type { PaymentRequestDto } from '@casecapture/shared';
import { isApiError } from '@/features/auth/api';
import { db, type PendingRequestRow } from '@/storage/db';
import type { SubmissionFields } from './logic';

/**
 * Payment requests filled in while offline. The receipt file waits in this dentist's own on-device database (it
 * never leaves the device until it is sent to CaseCapture) and is sent automatically once the internet is back.
 */

export interface PendingStore {
  /** Oldest first. */
  list(): Promise<PendingRequestRow[]>;
  add(row: PendingRequestRow): Promise<void>;
  remove(id: string): Promise<void>;
  update(id: string, patch: Partial<PendingRequestRow>): Promise<void>;
}

/** The store on top of the open per-dentist database (looked up on every call: the database changes on account switch). */
export const dexiePendingStore: PendingStore = {
  list: () => db.pendingRequests.orderBy('createdAt').toArray(),
  add: async (row) => {
    await db.pendingRequests.put(row);
  },
  remove: (id) => db.pendingRequests.delete(id),
  update: async (id, patch) => {
    await db.pendingRequests.update(id, patch);
  },
};

export function newPendingRow(fields: SubmissionFields, receipt: File, now = Date.now()): PendingRequestRow {
  return { id: crypto.randomUUID(), createdAt: now, fields, receipt, fileName: receipt.name || 'receipt', attempts: 0, failed: false, error: null };
}

/**
 * A refusal that will never succeed by retrying (bad receipt, unknown plan, suspended account…).
 * Network trouble, server errors, "slow down" (429) and an expired pass (401) are all just "try again later".
 */
export function isPermanentFailure(e: unknown): boolean {
  if (!isApiError(e)) return false;
  return e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
}

export interface FlusherDeps {
  store: PendingStore;
  submit: (fields: SubmissionFields, receipt: Blob, fileName: string) => Promise<PaymentRequestDto>;
  isOnline: () => boolean;
  /** Called after each request the server accepted (refresh the history, tell the dentist). */
  onSent?: (row: PendingRequestRow, request: PaymentRequestDto) => void | Promise<void>;
  /** Called when the server refused one for good; it stays in the list marked as failed. */
  onFailed?: (row: PendingRequestRow, code: string) => void | Promise<void>;
}

export interface FlushResult {
  sent: number;
  failed: number;
  /** Still waiting (offline, server unreachable, rate limited). */
  waiting: number;
  /** True when the flush itself crashed (e.g. storage failure) before per-row accounting. */
  flushFailed: boolean;
}

export function createPendingFlusher(deps: FlusherDeps) {
  let inFlight: Promise<FlushResult> | null = null;

  async function run(): Promise<FlushResult> {
    const result: FlushResult = { sent: 0, failed: 0, waiting: 0, flushFailed: false };
    const rows = (await deps.store.list()).filter((r) => !r.failed);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!deps.isOnline()) {
        result.waiting += rows.length - i;
        break;
      }
      try {
        // Rows saved before request ids existed get one now and keep it, so even their retries are safe.
        let fields = row.fields;
        if (!fields.clientRequestId) {
          fields = { ...fields, clientRequestId: crypto.randomUUID() };
          await deps.store.update(row.id, { fields });
        }
        const request = await deps.submit(fields, row.receipt, row.fileName);
        await deps.store.remove(row.id);
        result.sent += 1;
        await deps.onSent?.(row, request);
      } catch (e) {
        if (isPermanentFailure(e)) {
          const code = isApiError(e) ? (Object.values(e.fields)[0] ?? e.code) : 'unknown';
          await deps.store.update(row.id, { failed: true, error: code, attempts: row.attempts + 1 });
          result.failed += 1;
          await deps.onFailed?.(row, code);
          continue;
        }
        // Not the request's fault: keep it, count the attempt, and stop here so order and rate limits are respected.
        await deps.store.update(row.id, { attempts: row.attempts + 1, error: isApiError(e) ? e.code : 'offline' }).catch(() => undefined);
        result.waiting += rows.length - i;
        break;
      }
    }
    return result;
  }

  return {
    /** Send everything waiting. Concurrent calls share one run. Never throws. */
    flush(): Promise<FlushResult> {
      inFlight ??= run()
        .catch((e): FlushResult => {
          console.error('pending flush failed', e);
          return { sent: 0, failed: 0, waiting: 0, flushFailed: true };
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
  };
}
