import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { isDeviceOnlyKey } from '@/storage/backup';
import { trackFeature } from '@/features/sync/caseEvents';
import { SHARE_PREFIX, allLocalShares, dropAllShares, forgetShare, loadShares, rememberShare, shareUrl, type ShareLocal } from './store';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `share-store-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const share = (caseId: string, n: number, over: Partial<ShareLocal> = {}): ShareLocal => ({
  shareId: `ABCDEFGHIJKLMN${String(n).padStart(2, '0')}`,
  caseId,
  key: KEY,
  hidePatient: true,
  scope: 'highlights',
  createdAt: 1000 + n,
  diesAt: 1000 + n + 7 * 86_400_000,
  ...over,
});

describe('local share records', () => {
  it('keeps a link under share.links.<caseId> as { shares: [...] }', async () => {
    const s = share('case-1', 1);
    await rememberShare(s);
    expect((await db.kv.get('share.links.case-1'))?.value).toEqual({ shares: [s] });
    expect(await loadShares('case-1')).toEqual([s]);
  });

  it('every row is device-only (never in a backup or the Drive library)', async () => {
    await rememberShare(share('case-1', 1));
    const keys = (await db.kv.toArray()).map((r) => r.key);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys.filter((k) => k.startsWith(SHARE_PREFIX))) expect(isDeviceOnlyKey(k)).toBe(true);
  });

  it('lists a case\'s links newest first and keeps cases apart', async () => {
    await rememberShare(share('case-1', 1));
    await rememberShare(share('case-1', 3));
    await rememberShare(share('case-1', 2));
    await rememberShare(share('case-2', 4));
    expect((await loadShares('case-1')).map((s) => s.createdAt)).toEqual([1003, 1002, 1001]);
    expect((await loadShares('case-2')).map((s) => s.shareId)).toEqual([share('case-2', 4).shareId]);
    expect(await loadShares('nobody')).toEqual([]);
  });

  it('remembering the same link again replaces it, not duplicates it', async () => {
    await rememberShare(share('case-1', 1));
    await rememberShare(share('case-1', 1, { diesAt: 5 }));
    const all = await loadShares('case-1');
    expect(all).toHaveLength(1);
    expect(all[0]!.diesAt).toBe(5);
  });

  it('two links made at the same moment both survive', async () => {
    await Promise.all([rememberShare(share('case-1', 1)), rememberShare(share('case-1', 2)), rememberShare(share('case-1', 3))]);
    expect(await loadShares('case-1')).toHaveLength(3);
  });

  it('forgetShare removes one link, and the row itself when it was the last', async () => {
    await rememberShare(share('case-1', 1));
    await rememberShare(share('case-1', 2));
    await forgetShare('case-1', share('case-1', 1).shareId);
    expect((await loadShares('case-1')).map((s) => s.shareId)).toEqual([share('case-1', 2).shareId]);
    await forgetShare('case-1', share('case-1', 2).shareId);
    expect(await db.kv.get('share.links.case-1')).toBeUndefined();
    await expect(forgetShare('case-1', 'ZZZZZZZZZZZZZZZZ')).resolves.toBeUndefined();
  });

  it('allLocalShares gathers every case, newest first', async () => {
    await rememberShare(share('case-1', 1));
    await rememberShare(share('case-2', 5));
    await rememberShare(share('case-3', 3));
    expect((await allLocalShares()).map((s) => s.createdAt)).toEqual([1005, 1003, 1001]);
  });

  it('ignores a damaged row instead of failing', async () => {
    await db.kv.put({ key: 'share.links.case-1', value: { shares: [{ shareId: 'x' }, share('case-1', 1), null, 'text'] } });
    await db.kv.put({ key: 'share.links.case-2', value: 'broken' });
    expect(await loadShares('case-1')).toEqual([share('case-1', 1)]);
    expect(await loadShares('case-2')).toEqual([]);
    expect(await allLocalShares()).toEqual([share('case-1', 1)]);
  });

  it('dropAllShares forgets every link of every case and leaves other rows alone (sign-out)', async () => {
    await db.kv.put({ key: 'settings', value: { doctor: 'Dr Z' } });
    await rememberShare(share('case-1', 1));
    await rememberShare(share('case-2', 2));
    await dropAllShares();
    expect(await allLocalShares()).toEqual([]);
    expect(await db.kv.get('settings')).toBeDefined();
  });
});

describe('shareUrl', () => {
  it('puts the key after # so no request ever carries it', () => {
    expect(shareUrl('https://app.example', 'ABCDEFGHIJKLMNOP', KEY)).toBe(`https://app.example/s/ABCDEFGHIJKLMNOP#${KEY}`);
    expect(shareUrl('https://app.example/', 'ABCDEFGHIJKLMNOP', KEY)).toBe(`https://app.example/s/ABCDEFGHIJKLMNOP#${KEY}`);
    expect(new URL(shareUrl('https://app.example', 'ABCDEFGHIJKLMNOP', KEY)).search).toBe('');
  });
});

describe('usage tracking', () => {
  it("'share_link' is a feature the usage counter accepts (a type check: this file would not compile otherwise)", () => {
    const feature: Parameters<typeof trackFeature>[0] = 'share_link';
    expect(feature).toBe('share_link');
  });
});
