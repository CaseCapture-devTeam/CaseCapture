import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { loadShares, rememberShare, type ShareLocal } from '@/features/share/store';
import { blankCase, deleteCaseForever, deleteCasesForever, emptyTrash } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackFeature: vi.fn(),
  trackStatusChanged: vi.fn(),
}));

const revoke = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/features/share/api', () => ({ revokeShare: (id: string) => revoke.fn(id) }));

const share = (caseId: string, n: number): ShareLocal => ({
  shareId: `SHAREID${String(n).padStart(9, '0')}`,
  caseId,
  key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
  hidePatient: false,
  scope: 'full',
  createdAt: n,
  diesAt: n + 1,
});

beforeAll(async () => {
  await openUserDb('repo-share-test');
});
afterAll(async () => {
  await deleteUserDb('repo-share-test');
});
beforeEach(async () => {
  await db.cases.clear();
  await db.kv.clear();
  revoke.fn.mockReset();
  revoke.fn.mockResolvedValue(true);
});

async function seed() {
  const c = blankCase(getSpecialty('endo'));
  await db.cases.add(c);
  await rememberShare(share(c.id, 1));
  await rememberShare(share(c.id, 2));
  return c;
}

describe('deleting a case for good switches its shared links off', () => {
  it('revokes every link of the case, then forgets them on the device', async () => {
    const c = await seed();
    const other = blankCase(getSpecialty('endo'));
    await db.cases.add(other);
    await rememberShare(share(other.id, 3));
    await deleteCaseForever(c.id);
    expect(revoke.fn.mock.calls.map((x) => x[0]).sort()).toEqual([share(c.id, 1).shareId, share(c.id, 2).shareId]);
    expect(await loadShares(c.id)).toEqual([]);
    expect(await db.cases.get(c.id)).toBeUndefined();
    // another case's link is untouched
    expect(await loadShares(other.id)).toHaveLength(1);
  });

  it('does the same when the trash is emptied or many cases are deleted at once', async () => {
    const a = await seed();
    const b = await seed();
    await db.cases.update(b.id, { deletedAt: 5 });
    await emptyTrash();
    expect(revoke.fn).toHaveBeenCalledTimes(2);
    expect(await loadShares(b.id)).toEqual([]);
    await deleteCasesForever([a.id]);
    expect(revoke.fn).toHaveBeenCalledTimes(4);
  });

  it('a failed revoke (offline) never blocks the deletion, and the device still forgets the link', async () => {
    const c = await seed();
    revoke.fn.mockRejectedValue(Object.assign(new Error('offline'), { code: 'offline' }));
    await expect(deleteCaseForever(c.id)).resolves.toBeUndefined();
    expect(await db.cases.get(c.id)).toBeUndefined();
    expect(await loadShares(c.id)).toEqual([]);
  });

  it('a server that never answers holds the deletion for a few seconds at most', async () => {
    const c = await seed();
    revoke.fn.mockImplementation(() => new Promise(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const done = deleteCaseForever(c.id);
      let finished = false;
      void done.then(() => (finished = true));
      // let the deletion reach the server call (real async work: the database), which is when its waiting time starts
      for (let i = 0; i < 500 && revoke.fn.mock.calls.length < 2; i++) await new Promise((r) => setImmediate(r));
      expect(revoke.fn).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(3000);
      expect(finished).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      await done;
      expect(finished).toBe(true);
      expect(await loadShares(c.id)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a case that never had a link makes no call at all', async () => {
    const c = blankCase(getSpecialty('endo'));
    await db.cases.add(c);
    await deleteCaseForever(c.id);
    expect(revoke.fn).not.toHaveBeenCalled();
  });
});
