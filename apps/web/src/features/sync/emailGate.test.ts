import { describe, expect, it, vi } from 'vitest';
import type { SyncRequest, SyncResponse } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import type { OutboxRow } from '@/storage/db';
import { isEmailUnverified, useEmailGate } from './emailGate';
import { createSend } from './send';

const row = (id: string): OutboxRow => ({ id, type: 'app_opened', at: 1_800_000_000_000, data: {}, attempts: 0, lastError: null });
const ok = (ids: string[]): SyncResponse => ({ accepted: ids, licence: 'l', notifications: [] });

describe('sync while the owner requires a verified email', () => {
  it('recognises the refusal', () => {
    expect(isEmailUnverified(new ApiError(403, 'email_unverified'))).toBe(true);
    expect(isEmailUnverified(new ApiError(403, 'forbidden'))).toBe(false);
    expect(isEmailUnverified(new ApiError(0, 'offline'))).toBe(false);
    expect(isEmailUnverified(null)).toBe(false);
  });

  it('the first refusal switches the gate on and is still reported as a failure (the events stay queued)', async () => {
    const post = vi.fn(async () => Promise.reject(new ApiError(403, 'email_unverified')));
    const onBlocked = vi.fn();
    const send = createSend({ post, deviceId: async () => 'd', isOnline: () => true, isBlocked: () => false, onBlocked });
    await expect(send([row('a')])).rejects.toMatchObject({ code: 'email_unverified' });
    expect(onBlocked).toHaveBeenCalledTimes(1);
  });

  it('while the gate is on nothing is sent at all: no request reaches the server, however often it retries', async () => {
    const post = vi.fn(async (b: SyncRequest) => ok(b.events.map((e) => e.id)));
    const send = createSend({ post, deviceId: async () => 'd', isOnline: () => true, isBlocked: () => true });
    for (let i = 0; i < 5; i++) await expect(send([row('a')])).rejects.toMatchObject({ code: 'email_unverified' });
    expect(post).not.toHaveBeenCalled();
  });

  it('once verified the gate is cleared and sending works again', async () => {
    useEmailGate.getState().block();
    expect(useEmailGate.getState().blocked).toBe(true);
    useEmailGate.getState().clear();
    const post = vi.fn(async (b: SyncRequest) => ok(b.events.map((e) => e.id)));
    const send = createSend({ post, deviceId: async () => 'd', isOnline: () => true, isBlocked: () => useEmailGate.getState().blocked });
    await expect(send([row('a')])).resolves.toMatchObject({ accepted: ['a'] });
  });
});
