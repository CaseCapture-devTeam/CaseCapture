import type { CaseCaptureDB } from '@/storage/db';
import type { Tombstone } from '@/domain/types';
import { KV } from './bookkeeping';

/**
 * WHICH DELETION NOTES ARE STILL WAITING for the backup.
 *
 * The notes are sent in one fixed order: oldest `at` first; among notes with the same `at`, pictures before cases (the case note is what tidies the empty folder), then by id.
 * `drive.lastTombstoneAt` (the MARKER) says "every note with `at` up to here has been sent". Deleting several cases at once (emptying the trash) writes all their notes with the
 * SAME `at`, and a pass sends only a few notes (`TOMBSTONES_PER_PASS`): the marker cannot move past an `at` until every note of that time is sent. So a pass that stops in the
 * middle of such a group also remembers WHERE it stopped (the CURSOR, `drive.tombstoneCursor`): the next pass goes on after it. (Before, the marker stayed behind, the same first
 * notes were sent again on every pass for ever, the rest never left the device, and every one of them was counted as "not sent yet".)
 *
 * The cursor only means something while it is ahead of the marker (`cursor.at > marker`). Whoever moves the marker by itself (a new Drive, a lowered floor) goes through
 * `setTombstoneMarker`, which forgets the cursor.
 */
export interface TombstoneCursor {
  at: number;
  rank: string;
}

/** The place of a note in the sending order, inside one `at`. */
export const tombstoneRank = (t: Pick<Tombstone, 'kind' | 'id'>): string => `${t.kind === 'photo' ? 0 : 1}:${t.id}`;

/** The sending order. */
export const byTombstoneOrder = (a: Tombstone, b: Tombstone): number => a.at - b.at || (tombstoneRank(a) < tombstoneRank(b) ? -1 : tombstoneRank(a) > tombstoneRank(b) ? 1 : 0);

export async function readTombstoneMarker(db: CaseCaptureDB): Promise<{ marker: number; cursor: TombstoneCursor | null }> {
  const marker = ((await db.kv.get(KV.lastTombstoneAt))?.value as number | undefined) ?? 0;
  const raw = (await db.kv.get(KV.tombstoneCursor))?.value as Partial<TombstoneCursor> | undefined;
  const cursor = raw && typeof raw.at === 'number' && typeof raw.rank === 'string' && raw.at > marker ? { at: raw.at, rank: raw.rank } : null;
  return { marker, cursor };
}

/** The deletion notes that still have to be sent, in sending order. */
export async function waitingTombstones(db: CaseCaptureDB): Promise<Tombstone[]> {
  const { marker, cursor } = await readTombstoneMarker(db);
  const rows = await db.tombstones.where('at').above(marker).toArray();
  return rows.filter((t) => !cursor || t.at > cursor.at || (t.at === cursor.at && tombstoneRank(t) > cursor.rank)).sort(byTombstoneOrder);
}

/** A note was sent. `groupDone`: it was the last waiting note of its `at`, so the marker itself moves on (otherwise only the cursor does). */
export async function noteTombstoneSent(db: CaseCaptureDB, t: Tombstone, groupDone: boolean): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    if (groupDone) {
      await db.kv.put({ key: KV.lastTombstoneAt, value: t.at });
      await db.kv.delete(KV.tombstoneCursor);
    } else {
      await db.kv.put({ key: KV.tombstoneCursor, value: { at: t.at, rank: tombstoneRank(t) } satisfies TombstoneCursor });
    }
  });
}

/** Moves the marker by itself (a new Drive, the floor): whatever the cursor said is no longer true. */
export async function setTombstoneMarker(db: CaseCaptureDB, value: number): Promise<void> {
  await db.kv.put({ key: KV.lastTombstoneAt, value });
  await db.kv.delete(KV.tombstoneCursor);
}

/** The newest time that counts as already sent (a note made newer than this is waiting again). */
export async function tombstoneFrontier(db: CaseCaptureDB): Promise<number> {
  const { marker, cursor } = await readTombstoneMarker(db);
  return Math.max(marker, cursor?.at ?? 0);
}
