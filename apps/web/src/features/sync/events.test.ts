import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncEventSchema } from '@casecapture/shared';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { onTracked, pendingOfType, track } from './events';

const CASE = '3f2b6c1e-9d4a-4c1b-8e2a-5a6b7c8d9e0f';
let userId: string;
let n = 0;

beforeEach(async () => {
  userId = `events-test-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('track()', () => {
  it('queues a valid event with a fresh uuid and the current time', async () => {
    const before = Date.now();
    expect(await track('case_created', { caseId: CASE, specialty: 'ortho', caseTypeIndex: 1 })).toBe(true);
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row.attempts).toBe(0);
    expect(row.at).toBeGreaterThanOrEqual(before);
    // What is stored is exactly what the server will accept.
    expect(syncEventSchema.safeParse({ id: row.id, type: row.type, at: row.at, data: row.data }).success).toBe(true);
  });

  it('refuses an event with an extra key and never writes it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const bad = { caseId: CASE, specialty: 'ortho', caseTypeIndex: 0, patientName: 'Jane Doe' } as never;
    expect(await track('case_created', bad)).toBe(false);
    expect(await db.outbox.count()).toBe(0);
    expect(warn).toHaveBeenCalled();
    // The warning names the problem, but never echoes the offending value.
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Jane Doe');
  });

  it('refuses free text where an id or fixed word is expected', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await track('case_deleted', { caseId: 'Jane Doe root canal' } as never)).toBe(false);
    expect(await track('case_created', { caseId: CASE, specialty: 'Jane Doe', caseTypeIndex: 0 } as never)).toBe(false);
    expect(await track('case_status_changed', { caseId: CASE, status: 'thinking about it' } as never)).toBe(false);
    expect(await track('feature_used', { feature: 'ocr', note: 'text' } as never)).toBe(false);
    expect(await db.outbox.count()).toBe(0);
  });

  it('accepts the custom-template specialty ids that contain "~"', async () => {
    expect(await track('case_counted', { caseId: CASE, specialty: 'custom~my-ortho' })).toBe(true);
  });

  it('tells listeners only about events that were really queued', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const heard = vi.fn();
    const off = onTracked(heard);
    await track('case_deleted', { caseId: 'nope' } as never);
    expect(heard).not.toHaveBeenCalled();
    await track('app_opened', {});
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });

  it('counts pending events per type (the quota gate uses this)', async () => {
    await track('case_counted', { caseId: CASE, specialty: 'ortho' });
    await track('case_counted', { caseId: '11111111-2222-4333-8444-555555555555', specialty: 'endo' });
    await track('app_opened', {});
    expect(await pendingOfType('case_counted')).toBe(2);
    expect(await pendingOfType('case_created')).toBe(0);
  });
});
