import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from './db';
import { DEVICE_ONLY_PREFIXES, isDeviceOnlyKey, libraryKeyRanges, readLibraryData } from './backup';

let userId = '';
let n = 0;
beforeEach(async () => {
  userId = `library-read-${++n}-${Date.now()}`;
  await openUserDb(userId);
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const KEYS = [
  'settings', 'engage.weeks', 'a', 'z', 'zz.last',
  // Edges around every device-only prefix: just before, the prefix itself, inside, and just after.
  'drive', 'drive-', 'drive.', 'drive.exportStash.case-1', 'drive.id.photo', 'drivf',
  'hero.', 'hero.creditsHigh', 'hero', 'herp',
  'mirror.meta', 'mirror', 'share.link.1', 'shar', 'team.key.abc', 'team', 'sample.cue.x', 'sample.cues', 'sample.cue', 'sample.',
  'sync.notes', 'sync.mode', 'sync.note', 'sync',
];

describe('the library read (what a pass and a backup file take from the settings table)', () => {
  it('returns exactly the rows the old "read everything, then filter" returned', async () => {
    await db.kv.bulkPut(KEYS.map((key) => ({ key, value: key })));
    const read = (await readLibraryData()).kv.map((r) => r.key).sort();
    const old = KEYS.filter((k) => !isDeviceOnlyKey(k)).sort();
    expect(read).toEqual(old);
    expect(read).toContain('drive-');
    expect(read).not.toContain('drive.');
    expect(read).not.toContain('sample.cue.x');
    expect(read).not.toContain('sync.notes');
    expect(read).toContain('sync.mode');
  });

  it('never loads a device-only row (the exported files kept for a moment are tens of MB of Blobs)', async () => {
    await db.kv.bulkPut([
      { key: 'engage.weeks', value: 3 },
      { key: 'drive.exportStash.case-1', value: new Blob(['x'.repeat(100)]) },
      { key: 'drive.exportStash.case-2', value: new Blob(['y'.repeat(100)]) },
      { key: 'drive.id.photo.1', value: 'abc' },
      { key: 'share.link.1', value: 'k' },
    ]);
    const toArray = vi.spyOn(db.kv, 'toArray');
    const rows: string[] = [];
    const mw = {
      stack: 'dbcore' as const,
      name: 'count-kv-rows',
      create: (down: import('dexie').DBCore): import('dexie').DBCore => ({
        ...down,
        table: (name: string) => {
          const t = down.table(name);
          if (name !== 'kv') return t;
          return {
            ...t,
            query: async (req) => {
              const res = await t.query(req);
              for (const r of res.result as { key: string }[]) rows.push(r.key);
              return res;
            },
            openCursor: async (req) => {
              const c = await t.openCursor(req);
              if (!c) return c;
              const start = c.start.bind(c);
              c.start = (onNext) =>
                start(() => {
                  rows.push(c.key as string);
                  onNext();
                });
              return c;
            },
          };
        },
      }),
    };
    db.use(mw);
    // (A middleware added after opening applies to the next transaction; reopen to be sure.)
    db.close();
    await db.open();
    const lib = await readLibraryData();
    expect(lib.kv.map((r) => r.key)).toEqual(['engage.weeks']);
    expect(toArray).not.toHaveBeenCalled();
    expect(rows).toContain('engage.weeks'); // (the counter does see what is read)
    expect(rows.filter((k) => isDeviceOnlyKey(k))).toEqual([]);
  });

  it('the ranges are the gaps between the device-only prefixes, whatever the prefixes are', () => {
    const r = libraryKeyRanges(['b.', 'd.', 'b.x']);
    expect(r).toHaveLength(3);
    expect(r[0]![1]).toBe('b.');
    expect(r[1]).toEqual(['b.￿', 'd.']);
    expect(r[2]![0]).toBe('d.￿');
    expect(libraryKeyRanges()).toHaveLength(DEVICE_ONLY_PREFIXES.length + 1);
  });
});
