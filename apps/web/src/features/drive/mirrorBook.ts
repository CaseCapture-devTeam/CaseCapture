import type { CaseCaptureDB } from '@/storage/db';

/**
 * The memory of cases that came in through the INSTANT MIRROR (features/live/mirror.ts) and that Google Drive has not yet confirmed.
 *
 * A mirrored copy is written like a newer copy from Drive seen early: the case is stamped as matching Drive at that version (`driveSyncedAt = updatedAt`), so this
 * device does not upload what it merely received. That stamp is only true once the SENDING device has put the same version into Drive. This note keeps, per case,
 * which version came in, what the stamp was before, and when; it is cleared as soon as a look at Drive shows that version (or a newer one) there. If it is still
 * not confirmed after `MIRROR_CONFIRM_GRACE_MS` (the sending device went away before it could upload), the stamp goes back to what it was and this device uploads
 * the version itself in its next pass: a change is never held only by a device that may be gone.
 *
 * Device only (a `drive.` key never goes into a backup or the Drive library). Nothing here is read by any server.
 */

export const MIRROR_BOOK_KEY = 'drive.mirrorUnconfirmed';
/** The versions this device SENT through the mirror, per case (see `noteMirrorSent`). */
export const MIRROR_SENT_KEY = 'drive.mirrorSent';
const SENT_KEEP = 40;
/** How long a mirrored version may wait for Drive to show it before this device sends it itself. */
export const MIRROR_CONFIRM_GRACE_MS = 5 * 60 * 1000;

interface Entry {
  /** The version that came in (the case's `updatedAt`). */
  at: number;
  /** The case's `driveSyncedAt` before it came in (null: never). */
  prev: number | null;
  /** When it came in on this device. */
  appliedAt: number;
}
type Book = Record<string, Entry>;

const read = async (db: CaseCaptureDB): Promise<Book> => {
  const raw = (await db.kv.get(MIRROR_BOOK_KEY))?.value;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Book) : {};
};
const write = async (db: CaseCaptureDB, book: Book): Promise<void> => {
  if (Object.keys(book).length === 0) await db.kv.delete(MIRROR_BOOK_KEY);
  else await db.kv.put({ key: MIRROR_BOOK_KEY, value: book });
};

/**
 * This device sent version `at` of `caseId` through the mirror: other devices may hold exactly that version now. If this device later CHANGES that same version in place
 * (merging another device's work into it without a new `updatedAt`, which a copy from Drive allows), the others would never see the change: so the merge must make it
 * a new version. `mirrorSentAt` says which version was sent last.
 */
export async function noteMirrorSent(db: CaseCaptureDB, caseId: string, at: number): Promise<void> {
  const book = (((await db.kv.get(MIRROR_SENT_KEY))?.value as Record<string, number> | undefined) ?? {}) as Record<string, number>;
  book[caseId] = Math.max(book[caseId] ?? 0, at);
  const ids = Object.keys(book);
  if (ids.length > SENT_KEEP) for (const id of ids.sort((a, b) => book[a]! - book[b]!).slice(0, ids.length - SENT_KEEP)) delete book[id];
  await db.kv.put({ key: MIRROR_SENT_KEY, value: book });
}

/** The version of `caseId` this device last sent through the mirror, or null. */
export async function mirrorSentAt(db: CaseCaptureDB, caseId: string): Promise<number | null> {
  const book = (await db.kv.get(MIRROR_SENT_KEY))?.value as Record<string, number> | undefined;
  return typeof book?.[caseId] === 'number' ? book[caseId]! : null;
}

/** A mirrored version of `caseId` was written (stamped as matching Drive): remember it until Drive shows it. */
export async function noteMirrorApplied(db: CaseCaptureDB, caseId: string, at: number, prev: number | null, now: number): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const book = await read(db);
    // (Several versions in a row: the first stamp that was really confirmed is the one to go back to.)
    book[caseId] = { at, prev: book[caseId]?.prev ?? prev, appliedAt: book[caseId]?.appliedAt ?? now };
    await write(db, book);
  });
}

/** A look at Drive saw these cases at these versions: a mirrored version that is there (or a newer one) is confirmed and forgotten. */
export async function confirmMirrors(db: CaseCaptureDB, seen: Iterable<[caseId: string, remoteAt: number]>): Promise<void> {
  if (!(await db.kv.get(MIRROR_BOOK_KEY))) return; // (the usual case: nothing waiting; one small local read)
  await db.transaction('rw', db.kv, async () => {
    const book = await read(db);
    let changed = false;
    for (const [id, remoteAt] of seen) {
      const e = book[id];
      if (e && remoteAt >= e.at) {
        delete book[id];
        changed = true;
      }
    }
    if (changed) await write(db, book);
  });
}

/**
 * Versions that came in more than `graceMs` ago and that Drive never showed: the case is stamped as it was before (so the next pass uploads it) when it is still
 * exactly that version. Returns how many cases were handed back to the upload.
 */
export async function demoteUnconfirmed(db: CaseCaptureDB, now: number, graceMs: number = MIRROR_CONFIRM_GRACE_MS): Promise<number> {
  if (!(await db.kv.get(MIRROR_BOOK_KEY))) return 0;
  return db.transaction('rw', db.kv, db.cases, async () => {
    const book = await read(db);
    let demoted = 0;
    let changed = false;
    for (const [id, e] of Object.entries(book)) {
      if (now - e.appliedAt < graceMs && now >= e.appliedAt) continue;
      delete book[id];
      changed = true;
      const row = await db.cases.get(id);
      if (row && row.updatedAt === e.at && row.driveSyncedAt === e.at) {
        await db.cases.update(id, { driveSyncedAt: e.prev });
        demoted++;
      }
    }
    if (changed) await write(db, book);
    return demoted;
  });
}
