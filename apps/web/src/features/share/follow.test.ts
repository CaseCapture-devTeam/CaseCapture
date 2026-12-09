import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { isDeviceOnlyKey } from '@/storage/backup';

const mocks = vi.hoisted(() => ({ follow: vi.fn(), unfollow: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), followShareLink: mocks.follow, unfollowShareLink: mocks.unfollow }));

import { ShareFollowError } from './api';
import { FOLLOW_PREFIX, dropAllShares } from './store';
import { FOLLOW_STASH_KEY, FOLLOW_STASH_MAX_AGE_MS, clearFollowStash, readFollowStash, stashFollow } from './followStash';
import { followCase, loadFollow, loadFollows, markSeen, mergeFollows, rememberFollow, unfollowCase, type FollowLocal } from './follow';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `follow-${++n}`;
  await openUserDb(userId);
  localStorage.clear();
  mocks.follow.mockReset().mockResolvedValue(1);
  mocks.unfollow.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const ID = 'AbCdEfGhIjKlMnOp';
const ID2 = 'ZyXwVuTsRqPoNmLk';

describe('the follow stash (a visitor signs up first)', () => {
  it('keeps the link for a day, then forgets it; a damaged or wrong one is removed', () => {
    expect(stashFollow(ID, KEY, 'Orthodontics · Crowding', 'Dr. Sara', 1000)).toBe(true);
    expect(readFollowStash(1000 + 3_600_000)).toEqual({ shareId: ID, key: KEY, title: 'Orthodontics · Crowding', doctor: 'Dr. Sara', at: 1000 });
    expect(readFollowStash(1000 + FOLLOW_STASH_MAX_AGE_MS + 1)).toBeNull();
    expect(localStorage.getItem(FOLLOW_STASH_KEY)).toBeNull();
    localStorage.setItem(FOLLOW_STASH_KEY, '{"shareId":1}');
    expect(readFollowStash()).toBeNull();
    expect(localStorage.getItem(FOLLOW_STASH_KEY)).toBeNull();
    expect(stashFollow('short', KEY, '', '')).toBe(false);
    expect(stashFollow(ID, 'not a key', '', '')).toBe(false);
    stashFollow(ID, KEY, '', '');
    clearFollowStash();
    expect(readFollowStash()).toBeNull();
  });
});

describe('the follows kept on this device', () => {
  it('are device-only rows that hold the key, and sign-out throws them away', async () => {
    await rememberFollow({ shareId: ID, key: KEY, title: 'T', doctor: 'D', followedAt: 5 });
    const rows = (await db.kv.toArray()).map((r) => r.key).filter((k) => k.startsWith(FOLLOW_PREFIX));
    expect(rows).toEqual([FOLLOW_PREFIX + ID]);
    for (const k of rows) expect(isDeviceOnlyKey(k)).toBe(true);
    expect(await loadFollow(ID)).toMatchObject({ shareId: ID, key: KEY, title: 'T', doctor: 'D', followedAt: 5, seenRev: -1 });
    await dropAllShares();
    expect(await loadFollows()).toEqual([]);
  });

  it('following again keeps when it began and the copy already seen; a case that is not followed is not there', async () => {
    await rememberFollow({ shareId: ID, key: KEY, title: 'T', doctor: 'D', followedAt: 5 });
    await markSeen(ID, 3);
    await rememberFollow({ shareId: ID, key: KEY, title: '', doctor: '', followedAt: 99 });
    expect(await loadFollow(ID)).toMatchObject({ followedAt: 5, seenRev: 3, title: 'T', doctor: 'D' });
    expect(await loadFollow(ID2)).toBeNull();
    await markSeen(ID, 2); // never goes back
    expect((await loadFollow(ID))!.seenRev).toBe(3);
  });

  it('follow tells the server (id only), then keeps the key here; a refusal keeps nothing', async () => {
    expect(await followCase({ shareId: ID, key: KEY, title: 'T', doctor: 'D' })).toEqual({ kind: 'followed', saved: true });
    expect(mocks.follow).toHaveBeenCalledWith(ID);
    expect((await loadFollow(ID))!.key).toBe(KEY);
    mocks.follow.mockRejectedValueOnce(new ShareFollowError('followers_full'));
    expect(await followCase({ shareId: ID2, key: KEY, title: 'T', doctor: 'D' })).toEqual({ kind: 'failed', reason: 'followers_full' });
    expect(await loadFollow(ID2)).toBeNull();
    mocks.follow.mockRejectedValueOnce(new Error('offline'));
    expect(await followCase({ shareId: ID2, key: KEY, title: 'T', doctor: 'D' })).toEqual({ kind: 'failed', reason: 'error' });
  });

  it('unfollow tells the server first and then forgets the key; a server that cannot be reached keeps the follow', async () => {
    await rememberFollow({ shareId: ID, key: KEY, title: 'T', doctor: 'D' });
    mocks.unfollow.mockRejectedValueOnce(new Error('offline'));
    await expect(unfollowCase(ID)).rejects.toThrow();
    expect(await loadFollow(ID)).not.toBeNull();
    await unfollowCase(ID);
    expect(mocks.unfollow).toHaveBeenLastCalledWith(ID);
    expect(await loadFollow(ID)).toBeNull();
  });
});

describe('mergeFollows (the list)', () => {
  const local = (shareId: string, over: Partial<FollowLocal> = {}): FollowLocal => ({ shareId, key: KEY, title: shareId, doctor: '', followedAt: 10, seenRev: 0, ...over });
  const server = (shareId: string, over: Record<string, unknown> = {}) => ({ shareId, followedAt: 10, alive: true, rev: 0, updatedAt: null, ...over });

  it('marks a newer copy as updated and puts it first', () => {
    const rows = mergeFollows([local(ID, { followedAt: 50 }), local(ID2, { followedAt: 5, seenRev: 1 })], [server(ID, { rev: 0 }), server(ID2, { rev: 2, updatedAt: 9 })]);
    expect(rows.map((r) => [r.shareId, r.state, r.updated])).toEqual([[ID2, 'live', true], [ID, 'live', false]]);
  });

  it('a case followed before it was ever looked at is not "updated" (seen copy unknown)', () => {
    expect(mergeFollows([local(ID, { seenRev: -1 })], [server(ID, { rev: 4 })])[0]!.updated).toBe(false);
  });

  it('a link the server no longer lists, or lists as not alive, is "no longer shared"; no answer at all is "unknown"', () => {
    const rows = mergeFollows([local(ID), local(ID2)], [server(ID2, { alive: false })]);
    expect(rows.map((r) => r.state).sort()).toEqual(['gone', 'gone']);
    expect(mergeFollows([local(ID)], null)[0]!.state).toBe('unknown');
  });

  it('a follow made on another device is listed without a key', () => {
    const rows = mergeFollows([], [server(ID)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.local).toBeNull();
    expect(rows[0]!.state).toBe('live');
  });
});
