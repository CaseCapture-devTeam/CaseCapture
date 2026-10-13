import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CaseCaptureDB } from '@/storage/db';
import { makeCase } from './fakeDrive';
import { MIRROR_BOOK_KEY, MIRROR_CONFIRM_GRACE_MS, MIRROR_SENT_KEY, confirmMirrors, demoteUnconfirmed, mirrorSentAt, noteMirrorApplied, noteMirrorSent } from './mirrorBook';


/** The memory of mirrored versions that Drive has not confirmed, and of the versions this device sent: small local notes, never read by a server. */
let db: CaseCaptureDB;
let n = 0;
beforeEach(async () => {
  db = new CaseCaptureDB(`mirror-book-${++n}`);
  await db.open();
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe('versions that came in through the mirror and wait for Drive', () => {
  it('Drive showing that version (or a newer one) forgets the note; an older one does not', async () => {
    await noteMirrorApplied(db, 'c1', 6000, 5000, 1000);
    await confirmMirrors(db, [['c1', 5500]]);
    expect((await db.kv.get(MIRROR_BOOK_KEY))?.value).toMatchObject({ c1: { at: 6000, prev: 5000, appliedAt: 1000 } });
    await confirmMirrors(db, [['other', 9999]]);
    expect(await db.kv.get(MIRROR_BOOK_KEY)).toBeDefined();
    await confirmMirrors(db, [['c1', 6000]]);
    expect(await db.kv.get(MIRROR_BOOK_KEY)).toBeUndefined();
  });

  it('several versions in a row keep the stamp from before the first one (the one that was really confirmed)', async () => {
    await noteMirrorApplied(db, 'c1', 6000, 5000, 1000);
    await noteMirrorApplied(db, 'c1', 6100, 6000, 2000);
    expect((await db.kv.get(MIRROR_BOOK_KEY))?.value).toMatchObject({ c1: { at: 6100, prev: 5000, appliedAt: 1000 } });
  });

  it('after the wait, a version Drive never showed is handed back to this device\'s own upload (the stamp goes back); before it, nothing happens', async () => {
    await db.cases.put(makeCase('c1', 6000, { driveSyncedAt: 6000 }));
    await noteMirrorApplied(db, 'c1', 6000, 5000, 1000);
    expect(await demoteUnconfirmed(db, 1000 + MIRROR_CONFIRM_GRACE_MS - 1)).toBe(0);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(6000);
    expect(await demoteUnconfirmed(db, 1000 + MIRROR_CONFIRM_GRACE_MS)).toBe(1);
    expect((await db.cases.get('c1'))!.driveSyncedAt).toBe(5000); // updatedAt 6000 > 5000: the next pass uploads it
    expect(await db.kv.get(MIRROR_BOOK_KEY)).toBeUndefined();
  });

  it('a case that moved on since (edited here, or replaced by a newer copy) is left alone, and a case that was never synced goes back to "never"', async () => {
    await db.cases.put(makeCase('moved', 6500, { driveSyncedAt: 6000 }));
    await db.cases.put(makeCase('fresh', 6000, { driveSyncedAt: 6000 }));
    await noteMirrorApplied(db, 'moved', 6000, 5000, 0);
    await noteMirrorApplied(db, 'fresh', 6000, null, 0);
    expect(await demoteUnconfirmed(db, MIRROR_CONFIRM_GRACE_MS + 1)).toBe(1);
    expect((await db.cases.get('moved'))!.driveSyncedAt).toBe(6000);
    expect((await db.cases.get('fresh'))!.driveSyncedAt).toBeNull();
  });

  it('a clock that jumped back does not strand a note for ever', async () => {
    await db.cases.put(makeCase('c1', 6000, { driveSyncedAt: 6000 }));
    await noteMirrorApplied(db, 'c1', 6000, 5000, 5_000_000);
    expect(await demoteUnconfirmed(db, 1_000)).toBe(1);
  });

  it('with nothing noted it does nothing at all', async () => {
    expect(await demoteUnconfirmed(db, 1e12)).toBe(0);
    await confirmMirrors(db, [['c1', 1]]);
    expect(await db.kv.get(MIRROR_BOOK_KEY)).toBeUndefined();
  });
});

describe('the versions this device sent', () => {
  it('remembers the newest version sent per case, and keeps only a few cases', async () => {
    expect(await mirrorSentAt(db, 'c1')).toBeNull();
    await noteMirrorSent(db, 'c1', 6000);
    await noteMirrorSent(db, 'c1', 5000); // never goes back
    expect(await mirrorSentAt(db, 'c1')).toBe(6000);
    for (let i = 0; i < 60; i++) await noteMirrorSent(db, `k${i}`, 7000 + i);
    const book = (await db.kv.get(MIRROR_SENT_KEY))!.value as Record<string, number>;
    expect(Object.keys(book).length).toBe(40);
    expect(book.k59).toBe(7059);
    expect(book.c1).toBeUndefined(); // (the oldest went)
  });
});
