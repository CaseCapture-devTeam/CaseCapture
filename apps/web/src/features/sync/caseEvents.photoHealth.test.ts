import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncEventSchema } from '@casecapture/shared';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { trackPhotoHealth } from './caseEvents';

const used = async () =>
  (await db.outbox.toArray())
    .filter((e) => e.type === 'feature_used')
    .map((e) => e.data as { feature: string })
    .map((d) => d.feature)
    .sort();

beforeAll(async () => {
  await openUserDb('case-events-photo-health-test');
});
afterAll(() => deleteUserDb('case-events-photo-health-test'));
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await db.outbox.clear();
  await db.kv.clear();
});
afterEach(() => vi.useRealTimers());

describe('picture health is counted for the owner, at most once a day per device', () => {
  it('"stuck" is counted once per day however often it happens', async () => {
    vi.setSystemTime(new Date('2026-03-01T09:00:00Z'));
    await trackPhotoHealth('photos_stuck');
    await trackPhotoHealth('photos_stuck');
    vi.setSystemTime(new Date('2026-03-01T23:59:00Z'));
    await trackPhotoHealth('photos_stuck');
    expect(await used()).toEqual(['photos_stuck']);
    // The next day counts again.
    vi.setSystemTime(new Date('2026-03-02T00:01:00Z'));
    await trackPhotoHealth('photos_stuck');
    expect(await used()).toEqual(['photos_stuck', 'photos_stuck']);
  });

  it('"healed" has its own count, also once a day, and does not use up the "stuck" one', async () => {
    vi.setSystemTime(new Date('2026-04-01T09:00:00Z'));
    await trackPhotoHealth('photos_stuck');
    await trackPhotoHealth('photos_healed');
    await trackPhotoHealth('photos_healed');
    expect(await used()).toEqual(['photos_healed', 'photos_stuck']);
  });

  it('remembers the day on the device, not only in memory (a restarted app does not count again)', async () => {
    vi.setSystemTime(new Date('2026-05-01T09:00:00Z'));
    await trackPhotoHealth('photos_stuck');
    expect(await db.kv.get('tracked.photoHealth')).toBeTruthy();
    expect((await db.kv.get('tracked.photoHealth'))!.value).toEqual({ photos_stuck: '2026-05-01' });
  });

  it('the event is the feature name and nothing else, and passes the shared schema', async () => {
    vi.setSystemTime(new Date('2026-06-01T09:00:00Z'));
    await trackPhotoHealth('photos_healed');
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toEqual({ feature: 'photos_healed' });
    expect(syncEventSchema.safeParse({ id: rows[0]!.id, type: rows[0]!.type, at: rows[0]!.at, data: rows[0]!.data }).success).toBe(true);
  });
});
