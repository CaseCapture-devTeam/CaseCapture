import { describe, expect, it } from 'vitest';
import { CaseCaptureDB, LEGACY_DB_NAME, openUserDb, deleteUserDb, db } from './db';
import { claimLegacyData } from './legacy';
import { memoryMeta } from '@/test/memoryMeta';

describe('claiming pre-accounts data', () => {
  it('does nothing when there is no old database', async () => {
    const meta = memoryMeta();
    const target = new CaseCaptureDB('casecapture_nobody');
    await target.open();
    expect(await claimLegacyData('nobody', target, meta)).toBe(false);
    expect(meta.kv.has('legacyClaimedBy')).toBe(false);
    target.close();
  });

  it('copies every table into the first dentist’s database once, and keeps the old one', async () => {
    const legacy = new CaseCaptureDB(LEGACY_DB_NAME);
    await legacy.open();
    await legacy.table('cases').bulkPut([{ id: 'c1' }, { id: 'c2' }] as never[]);
    await legacy.table('learned').put({ id: 'f::x', field: 'f', value: 'x', count: 2, lastUsed: 1, custom: false, pinned: false, hidden: false });
    await legacy.table('kv').put({ key: 'settings', value: { doctor: 'Mona' } });
    legacy.close();

    const meta = memoryMeta();
    const first = new CaseCaptureDB('casecapture_first');
    await first.open();
    expect(await claimLegacyData('first', first, meta)).toBe(true);
    expect(await first.table('cases').count()).toBe(2);
    expect(await first.table('learned').count()).toBe(1);
    expect((await first.table('kv').get('settings'))?.value).toEqual({ doctor: 'Mona' });
    expect(meta.kv.get('legacyClaimedBy')).toBe('first');

    // The next dentist on this device does not get it.
    const second = new CaseCaptureDB('casecapture_second');
    await second.open();
    expect(await claimLegacyData('second', second, meta)).toBe(false);
    expect(await second.table('cases').count()).toBe(0);

    // The old database is left in place.
    const again = new CaseCaptureDB(LEGACY_DB_NAME);
    await again.open();
    expect(await again.table('cases').count()).toBe(2);
    again.close();
    first.close();
    second.close();
  });
});

describe('per-user database switching', () => {
  it('openUserDb re-points the shared `db` binding, keeping each user’s data separate', async () => {
    await openUserDb('alice');
    await db.table('cases').put({ id: 'a-case' } as never);
    await openUserDb('bob');
    expect(await db.table('cases').count()).toBe(0);
    await db.table('cases').put({ id: 'b-case' } as never);
    await openUserDb('alice');
    expect((await db.table('cases').toArray()).map((c) => c.id)).toEqual(['a-case']);
    await deleteUserDb('alice');
    await openUserDb('alice');
    expect(await db.table('cases').count()).toBe(0);
    await deleteUserDb('alice');
    await deleteUserDb('bob');
  });
});
