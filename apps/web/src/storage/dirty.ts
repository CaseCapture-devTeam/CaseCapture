import type { CaseRecord } from '@/domain/types';

/**
 * THE DIRTY MARK of a case: `1` while the case has something the Google Drive backup does not have yet (`updatedAt > (driveSyncedAt ?? 0)`), `0` once it matches.
 * It is kept by two Dexie hooks on the `cases` table, so EVERY write door keeps it right without any caller knowing about it (the editor's save, an import, a restore
 * from Drive, a colleague's change, the instant mirror, trash / restore, the stamp the backup puts on a case after sending it). It exists only so the backup can ask the
 * database "which cases are waiting?" with an index (`cases.where('dirty').equals(1)`) instead of reading every case and every picture to find the one that changed.
 * Device-only: never in a backup file, in Drive, in a mirror message or in a snapshot comparison.
 */
export type DirtyMark = 0 | 1;

/**
 * THE RULE: a case waits for backup while it is newer than its last backup, UNLESS it will never be sent at all: the made-up sample (it stays on the device) is never "waiting".
 * (A trashed case is sent like any other, so it is waiting until it has been; a case deleted for good is not a row any more, its deletion note is counted apart.)
 * `sample` is read the same tolerant way as `features/sample/flag.ts` (an object); it is repeated here only because that module imports the database, which imports this one.
 */
export const dirtyOf = (c: Pick<CaseRecord, 'updatedAt' | 'driveSyncedAt'> & { sample?: unknown }): DirtyMark => {
  const sample = !!c.sample && typeof c.sample === 'object' && !Array.isArray(c.sample);
  return !sample && c.updatedAt > (c.driveSyncedAt ?? 0) ? 1 : 0;
};

type HookTable = {
  hook: {
    (event: 'creating', fn: (primKey: unknown, obj: CaseRecord) => void): void;
    (event: 'updating', fn: (mods: Partial<CaseRecord>, primKey: unknown, obj: CaseRecord) => Partial<CaseRecord> | void): void;
  };
};

/** Registers the two hooks on a database's `cases` table (before it is opened). */
export function installDirtyMarks(cases: HookTable): void {
  cases.hook('creating', (_key, obj) => {
    obj.dirty = dirtyOf(obj);
  });
  cases.hook('updating', (mods, _key, obj) => {
    // Only a change to one of the two numbers (or a missing / wrong mark) needs an answer; the rest of the record is none of this hook's business.
    const next = { ...obj, ...mods };
    const mark = dirtyOf(next);
    if (next.dirty !== mark) return { dirty: mark };
  });
}

/**
 * The one-time repair (the version-10 upgrade of the database, and the tests): works the mark of EVERY case out again with the rule. Idempotent. Returns how many marks were wrong.
 */
export async function repairDirtyMarks(cases: { toCollection(): { modify(fn: (c: CaseRecord) => void): Promise<number> } }): Promise<number> {
  let wrong = 0;
  await cases.toCollection().modify((c) => {
    const mark = dirtyOf(c);
    if (c.dirty !== mark) {
      c.dirty = mark;
      wrong++;
    }
  });
  return wrong;
}

/** Strips the device-only mark from a case that is about to leave the device (file, Drive, mirror). */
export function withoutDirty<T extends { dirty?: unknown }>(row: T): Omit<T, 'dirty'> {
  const { dirty: _dirty, ...rest } = row;
  return rest;
}
