import { describe, expect, it, vi } from 'vitest';
import type { PaymentRequestDto } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import type { PendingRequestRow } from '@/storage/db';
import { createPendingFlusher, isPermanentFailure, newPendingRow, type PendingStore } from './pending';

/** A tiny in-memory stand-in for the on-device table. */
function memoryStore(rows: PendingRequestRow[]): PendingStore & { rows: PendingRequestRow[] } {
  const store = {
    rows,
    list: async () => [...store.rows].sort((a, b) => a.createdAt - b.createdAt),
    add: async (r: PendingRequestRow) => void store.rows.push(r),
    remove: async (id: string) => void (store.rows = store.rows.filter((r) => r.id !== id)),
    update: async (id: string, patch: Partial<PendingRequestRow>) => void (store.rows = store.rows.map((r) => (r.id === id ? { ...r, ...patch } : r))),
  };
  return store;
}

const row = (id: string, createdAt: number): PendingRequestRow => ({
  id,
  createdAt,
  fields: { kind: 'plan', planCode: 'basic', billing: 'monthly', method: 'instapay', senderPhone: '+201012345678', transactionRef: 'REF' + id, clientRequestId: `req-${id}` },
  receipt: new Blob(['x'], { type: 'image/png' }),
  fileName: `${id}.png`,
  attempts: 0,
});
const request = { id: 'srv', referenceCode: 'CC-AAAAA' } as PaymentRequestDto;

describe('offline payment requests are sent when the internet is back', () => {
  it('sends nothing while offline and keeps everything', async () => {
    const store = memoryStore([row('a', 1), row('b', 2)]);
    const submit = vi.fn(async () => request);
    const flusher = createPendingFlusher({ store, submit, isOnline: () => false });
    expect(await flusher.flush()).toEqual({ sent: 0, failed: 0, waiting: 2, flushFailed: false });
    expect(submit).not.toHaveBeenCalled();
    expect(store.rows).toHaveLength(2);
  });

  it('sends them oldest first once online, with the saved receipt file, then removes them', async () => {
    const store = memoryStore([row('b', 2), row('a', 1)]);
    const sent: string[] = [];
    const submit = vi.fn(async (_f, blob: Blob, name: string) => {
      expect(blob).toBeInstanceOf(Blob);
      sent.push(name);
      return request;
    });
    const onSent = vi.fn();
    const res = await createPendingFlusher({ store, submit, isOnline: () => true, onSent }).flush();
    expect(res).toEqual({ sent: 2, failed: 0, waiting: 0, flushFailed: false });
    expect(sent).toEqual(['a.png', 'b.png']);
    expect(store.rows).toHaveLength(0);
    expect(onSent).toHaveBeenCalledTimes(2);
  });

  it('a network failure keeps the request (and the rest waits behind it, in order)', async () => {
    const store = memoryStore([row('a', 1), row('b', 2)]);
    const submit = vi.fn(async () => {
      throw new ApiError(0, 'offline', 'Network unavailable');
    });
    const res = await createPendingFlusher({ store, submit, isOnline: () => true }).flush();
    expect(res).toEqual({ sent: 0, failed: 0, waiting: 2, flushFailed: false });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(store.rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(store.rows[0].attempts).toBe(1);
    expect(store.rows[0].failed).toBeFalsy();
  });

  it('a refusal that will never work marks it failed, and the next one is still sent', async () => {
    const store = memoryStore([row('a', 1), row('b', 2)]);
    const submit = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(422, 'validation_failed', 'x', { receipt: 'receipt_type_invalid' }))
      .mockResolvedValueOnce(request);
    const onFailed = vi.fn();
    const res = await createPendingFlusher({ store, submit, isOnline: () => true, onFailed }).flush();
    expect(res).toEqual({ sent: 1, failed: 1, waiting: 0, flushFailed: false });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ id: 'a', failed: true, error: 'receipt_type_invalid' });
    expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'receipt_type_invalid');
    // a failed one is not retried automatically
    submit.mockClear();
    await createPendingFlusher({ store, submit, isOnline: () => true }).flush();
    expect(submit).not.toHaveBeenCalled();
  });

  it('two flushes at once share one run (no double send)', async () => {
    const store = memoryStore([row('a', 1)]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const submit = vi.fn(async () => {
      await gate;
      return request;
    });
    const flusher = createPendingFlusher({ store, submit, isOnline: () => true });
    const p1 = flusher.flush();
    const p2 = flusher.flush();
    release();
    await Promise.all([p1, p2]);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('every retry of a request reuses the same clientRequestId (so a lost response can never make a duplicate)', async () => {
    const store = memoryStore([row('a', 1)]);
    const seen: string[] = [];
    const submit = vi
      .fn()
      .mockImplementationOnce(async (f: { clientRequestId: string }) => {
        seen.push(f.clientRequestId);
        throw new ApiError(0, 'offline', 'Network unavailable'); // e.g. the server saved it but the answer was lost
      })
      .mockImplementationOnce(async (f: { clientRequestId: string }) => {
        seen.push(f.clientRequestId);
        throw new ApiError(500, 'server_error');
      })
      .mockImplementationOnce(async (f: { clientRequestId: string }) => {
        seen.push(f.clientRequestId);
        return request;
      });
    const flusher = createPendingFlusher({ store, submit, isOnline: () => true });
    await flusher.flush();
    await flusher.flush();
    await flusher.flush();
    expect(seen).toEqual(['req-a', 'req-a', 'req-a']);
    expect(store.rows).toHaveLength(0);
  });

  it('a row saved before request ids existed gets one once, and keeps it across retries', async () => {
    const legacy = row('old', 1);
    delete (legacy.fields as { clientRequestId?: string }).clientRequestId;
    const store = memoryStore([legacy]);
    const seen: string[] = [];
    const submit = vi.fn(async (f: { clientRequestId: string }) => {
      seen.push(f.clientRequestId);
      if (seen.length === 1) throw new ApiError(0, 'offline');
      return request;
    });
    const flusher = createPendingFlusher({ store, submit, isOnline: () => true });
    await flusher.flush();
    await flusher.flush();
    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[1]).toBe(seen[0]);
  });

  it('tells "try later" errors from "never" errors', () => {
    expect(isPermanentFailure(new ApiError(0, 'offline'))).toBe(false);
    expect(isPermanentFailure(new ApiError(500, 'offline'))).toBe(false);
    expect(isPermanentFailure(new ApiError(429, 'rate_limited'))).toBe(false);
    expect(isPermanentFailure(new ApiError(401, 'unauthorized'))).toBe(false);
    expect(isPermanentFailure(new ApiError(422, 'validation_failed'))).toBe(true);
    expect(isPermanentFailure(new ApiError(413, 'receipt_too_large'))).toBe(true);
    expect(isPermanentFailure(new ApiError(403, 'account_suspended'))).toBe(true);
    expect(isPermanentFailure(new Error('boom'))).toBe(false);
  });

  it('surfaces a catastrophic flush failure instead of pretending nothing was sent', async () => {
    const store = memoryStore([row('a', 1)]);
    store.list = async () => {
      throw new Error('indexeddb crashed');
    };
    const submit = vi.fn();
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await createPendingFlusher({ store, submit, isOnline: () => true }).flush();
    expect(res).toEqual({ sent: 0, failed: 0, waiting: 0, flushFailed: true });
    expect(submit).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith('pending flush failed', expect.any(Error));
    consoleSpy.mockRestore();
  });

  it('newPendingRow keeps the receipt file and its name', () => {
    const file = new File(['x'], 'shot.png', { type: 'image/png' });
    const r = newPendingRow({ kind: 'pack', packCode: 'p5', method: 'vodafone_cash', senderPhone: '+201012345678', transactionRef: 'T1', clientRequestId: 'c1' }, file, 42);
    expect(r).toMatchObject({ createdAt: 42, fileName: 'shot.png', attempts: 0, failed: false });
    expect(r.receipt).toBe(file);
    expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
