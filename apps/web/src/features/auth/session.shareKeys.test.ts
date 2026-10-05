import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { keepExports, loadKept } from '@/features/export/kept';
import { allLocalShares, rememberShare } from '@/features/share/store';
import { defaultSessionDeps } from './session';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `signout-shares-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('signing out forgets what must not stay on the device', () => {
  it('drops the finished files AND the keys of the shared links, but not the settings', async () => {
    await db.kv.put({ key: 'settings', value: { doctor: 'Dr Z' } });
    await keepExports('case-1', [{ format: 'pdf', name: 'a.pdf', mime: 'application/pdf', data: new Blob(['x']) }], { fingerprint: 'f' });
    await rememberShare({ shareId: 'AAAAAAAAAAAAAAAA', caseId: 'case-1', key: 'k'.repeat(43), hidePatient: true, scope: 'full', createdAt: 1, diesAt: 2 });
    expect(await loadKept('case-1')).not.toBeNull();
    expect(await allLocalShares()).toHaveLength(1);

    await defaultSessionDeps.clearKept!();

    expect(await loadKept('case-1')).toBeNull();
    expect(await allLocalShares()).toEqual([]);
    expect(await db.kv.get('settings')).toBeDefined();
  });
});
