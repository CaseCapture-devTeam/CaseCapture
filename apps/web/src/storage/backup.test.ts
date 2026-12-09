import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord, Snapshot, Tombstone } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from './db';
import { isBusy } from '@/app/busy';
import { exportBackup, importBackup, isDeviceOnlyKey, readLibraryData } from './backup';
import { FakeDrive } from '@/features/drive/fakeDrive';
import { FullPhotosError, setFullPhotoSource } from '@/features/drive/fullPhotos';

// The test database keeps pictures as plain bytes, which have no stuck reader: the readability check is told which photos are "stuck".
const guard = vi.hoisted(() => ({ unreadable: new Set<string>() }));
vi.mock('@/features/photos/health/probe', async (orig) => {
  const m = await orig<typeof import('@/features/photos/health/probe')>();
  return {
    ...m,
    unreadableOf: async (photos: readonly { id: string }[], opts?: unknown) => {
      const bad = photos.filter((p) => guard.unreadable.has(p.id)).map((p) => p.id);
      return bad.length ? bad : m.unreadableOf(photos as never, opts as never);
    },
  };
});

vi.mock('@/features/sync/caseEvents', () => ({
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackFeature: vi.fn(),
  trackStatusChanged: vi.fn(),
}));

// The test database cannot keep real Blobs (it keeps them as empty objects), so pictures are plain bytes here and the size of what
// reaches the database on import is read through a hook that sees the record before it is stored.
const bytes = (...n: number[]) => new Uint8Array(n) as unknown as Blob;
const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 4, h: 3,
  blob: bytes(1, 2, 3, n + 1), thumb: bytes(9, n + 1), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n, hash: `${n}`.repeat(16), ...over,
});
const newCase = (over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(getSpecialty('endo')), charge: null, ...over });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `backup-test-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

/** Everything on the device that can be compared, in a stable order, with pictures reduced to their byte length. */
async function dump() {
  const photos = (await db.photos.orderBy('id').toArray()).map(({ blob, thumb, ...rest }) => ({ ...rest, blob: (blob as unknown as Uint8Array).length, thumb: (thumb as unknown as Uint8Array).length }));
  return {
    cases: await db.cases.orderBy('id').toArray(),
    photos,
    snapshots: await db.snapshots.orderBy('id').toArray(),
    learned: await db.learned.orderBy('id').toArray(),
    pairs: await db.pairs.orderBy('id').toArray(),
    corrections: (await db.corrections.toArray()).map(({ id: _id, ...rest }) => rest).sort((a, b) => a.at - b.at),
    kv: await db.kv.orderBy('key').toArray(),
    templates: await db.templates.orderBy('id').toArray(),
    tombstones: await db.tombstones.orderBy('id').toArray(),
  };
}

async function seed() {
  // case a carries photos on diagnosis points (a finding the records wrote, one the dentist typed): they must come back with the case
  const a = newCase({ id: 'case-a', updatedAt: 5000, pointPhotos: { v: 1, points: { 'i:teeth|caries.deep': [{ id: 'case-a-p1', t: '47' }], 'c:bruxism': [{ id: 'case-a-p0' }, { id: 'case-a-p1' }] } } });
  const b = newCase({ id: 'case-b', updatedAt: 6000 });
  await db.cases.bulkPut([a, b]);
  await db.photos.bulkPut([photo(a.id, 0), photo(a.id, 1, { cover: true, category: 'intraoral' }), photo(b.id, 0)]);
  await db.snapshots.put({ id: 'snap-1', caseId: a.id, at: 4000, label: 'Before', data: a } as Snapshot);
  await db.learned.put({ id: 'f::x', field: 'f', value: 'x', count: 3, lastUsed: 7, custom: true, pinned: false, hidden: false });
  await db.pairs.put({ id: 'a||b', a: 'a', b: 'b', count: 4 });
  await db.kv.put({ key: 'settings', value: { doctor: 'Dr Mona' } });
  await db.templates.put({ id: 'tpl-1', baseId: 'endo', updatedAt: 3000 } as never);
  await db.corrections.bulkAdd([
    { specialty: 'endo', features: [1, 2], nameHint: 'a', from: 'extraoral', to: 'intraoral', at: 11 },
    { specialty: 'endo', features: [3, 4], nameHint: 'b', from: 'intraoral', to: 'extraoral', at: 12 },
  ]);
  await db.tombstones.put({ id: 'case:gone', kind: 'case', refId: 'gone', caseId: 'gone', at: 9000 });
}

async function wipe() {
  for (const t of db.tables) await t.clear();
}

/** Build a `.ccbackup` file by hand (any combination of parts; missing parts are simply left out, like in old files). */
async function makeFile(parts: { cases?: unknown[]; photos?: PhotoRecord[]; snapshots?: unknown[]; tombstones?: unknown[]; corrections?: unknown[]; photoMeta?: unknown[]; noBinary?: boolean }) {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify({ app: 'casecapture', version: 1, exportedAt: 1 }));
  if (parts.cases) zip.file('cases.json', JSON.stringify(parts.cases));
  if (parts.snapshots) zip.file('snapshots.json', JSON.stringify(parts.snapshots));
  if (parts.tombstones) zip.file('tombstones.json', JSON.stringify(parts.tombstones));
  if (parts.corrections) zip.file('corrections.json', JSON.stringify(parts.corrections));
  const photos = parts.photos ?? [];
  zip.file('photos.json', JSON.stringify(parts.photoMeta ?? photos.map(({ blob: _b, thumb: _t, ...meta }) => meta)));
  for (const p of photos) {
    zip.file(`photos/${p.id}.bin`, p.blob as unknown as Uint8Array);
    zip.file(`photos/${p.id}.thumb.bin`, p.thumb as unknown as Uint8Array);
  }
  return zip.generateAsync({ type: 'blob' });
}

describe('.ccbackup round trip', () => {
  it('export, wipe, import gives back the same cases, photos (with stamps and fingerprints), versions, learning data and deletion notes', async () => {
    await seed();
    const before = await dump();
    const file = await exportBackup();

    await wipe();
    expect((await dump()).cases).toHaveLength(0);

    const sizes = new Map<string, { size: number; type: string }>();
    db.photos.hook('creating', (_key, obj) => {
      sizes.set(obj.id, { size: obj.blob.size, type: obj.blob.type });
    });
    const res = await importBackup(file);
    expect(res).toEqual({ cases: 2 });

    // Pictures went through the file intact (sizes seen on their way into the database).
    expect(sizes.get('case-a-p0')).toEqual({ size: 4, type: 'image/jpeg' });
    expect([...sizes.keys()].sort()).toEqual(['case-a-p0', 'case-a-p1', 'case-b-p0']);

    const after = await dump();
    expect(after.cases.find((c) => c.id === 'case-a')!.pointPhotos).toEqual(before.cases.find((c) => c.id === 'case-a')!.pointPhotos);
    expect(after.cases.find((c) => c.id === 'case-b')!.pointPhotos).toBeUndefined();
    // The database cannot hold the imported pictures as real bytes in this test, so compare everything except their length.
    const strip = (d: typeof before) => ({ ...d, photos: d.photos.map(({ blob: _b, thumb: _t, ...rest }) => rest) });
    expect(strip(after)).toEqual(strip(before));
    expect(after.photos.map((p) => p.hash)).toEqual(['0000000000000000', '1111111111111111', '0000000000000000']);
    expect(after.tombstones).toEqual([{ id: 'case:gone', kind: 'case', refId: 'gone', caseId: 'gone', at: 9000 }]);
  });

  it('importing the same file again (or over the same data) changes nothing and does not duplicate corrections', async () => {
    await seed();
    const file = await exportBackup();

    // On the same device it came from: nothing is added.
    expect((await importBackup(file)).cases).toBe(0);
    expect(await db.corrections.count()).toBe(2);
    const once = await dump();

    // Wipe, then twice in a row.
    await wipe();
    await importBackup(file);
    await importBackup(file);
    const twice = await dump();
    const strip = (d: typeof once) => ({ ...d, photos: d.photos.map(({ blob: _b, thumb: _t, ...rest }) => rest) });
    expect(strip(twice)).toEqual(strip(once));
    expect(twice.corrections).toHaveLength(2);
    expect(twice.cases).toHaveLength(2);
    expect(twice.photos).toHaveLength(3);
  });

  it('a file with the same correction written twice adds it once', async () => {
    const c = { specialty: 'endo', features: [1], nameHint: 'x', from: 'a', to: 'b', at: 5 };
    const file = await makeFile({ corrections: [c, { ...c, id: 99 }] });
    await importBackup(file);
    expect(await db.corrections.count()).toBe(1);
  });

  it('an old-format file (no stamps, fingerprints, sync ids or deletion notes) still imports', async () => {
    const old = newCase({ id: 'old-case', updatedAt: 10 });
    delete (old as Partial<CaseRecord>).syncId;
    delete (old as Partial<CaseRecord>).countedAt;
    const p = photo('old-case', 0);
    const meta: Record<string, unknown> = { ...p };
    for (const k of ['blob', 'thumb', 'updatedAt', 'hash']) delete meta[k];
    const file = await makeFile({ cases: [old], photos: [p], photoMeta: [meta] });

    expect(await importBackup(file)).toEqual({ cases: 1 });
    const got = await db.cases.get('old-case');
    expect(got?.syncId).toMatch(/^[0-9a-f-]{36}$/);
    expect(got?.countedAt).toBeNull();
    const stored = await db.photos.get('old-case-p0');
    expect(stored?.updatedAt).toBeUndefined();
    expect(stored?.hash).toBeUndefined();
    expect(await db.tombstones.count()).toBe(0);
  });

  it('refuses a file that is not a CaseCapture backup', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ app: 'other' }));
    await expect(importBackup(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow(/not a CaseCapture backup/);
  });

  it('export and import count as a long job while they run, and not after (even when the file is refused)', async () => {
    await seed();
    const out = exportBackup();
    expect(isBusy()).toBe(true);
    const file = await out;
    expect(isBusy()).toBe(false);
    const back = importBackup(file);
    expect(isBusy()).toBe(true);
    await back;
    expect(isBusy()).toBe(false);
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ app: 'other' }));
    await expect(importBackup(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow();
    expect(isBusy()).toBe(false);
  });
});

describe('restoring with deletions', () => {
  const note = (kind: 'case' | 'photo', refId: string, caseId: string, at: number): Tombstone => ({ id: `${kind}:${refId}`, kind, refId, caseId, at });

  it('a note newer than the device copy deletes the case with its photos and versions, and is kept', async () => {
    const a = newCase({ id: 'x', updatedAt: 100 });
    await db.cases.put(a);
    await db.photos.put(photo('x', 0));
    await db.snapshots.put({ id: 'sx', caseId: 'x', at: 1, label: 'v', data: a } as Snapshot);
    await importBackup(await makeFile({ tombstones: [note('case', 'x', 'x', 200)] }));
    expect(await db.cases.count()).toBe(0);
    expect(await db.photos.count()).toBe(0);
    expect(await db.snapshots.count()).toBe(0);
    expect((await db.tombstones.get('case:x'))?.at).toBe(200);
  });

  it('a note in the file deletes the case here however recently it was saved (deleted for good is final)', async () => {
    await db.cases.put(newCase({ id: 'x', updatedAt: 300 }));
    await db.photos.put(photo('x', 0));
    await importBackup(await makeFile({ tombstones: [note('case', 'x', 'x', 200)] }));
    expect(await db.cases.count()).toBe(0);
    expect(await db.photos.count()).toBe(0);
    expect((await db.tombstones.get('case:x'))?.at).toBe(200);
  });

  it('a case that was brought back from a file after the note stays, and the note is not kept', async () => {
    await db.cases.put(newCase({ id: 'x', updatedAt: 300, revivedAt: 250 }));
    await db.photos.put(photo('x', 0));
    await importBackup(await makeFile({ tombstones: [note('case', 'x', 'x', 200)] }));
    expect(await db.cases.count()).toBe(1);
    expect(await db.photos.count()).toBe(1);
    expect(await db.tombstones.count()).toBe(0);
  });

  it('a case the file itself says was deleted (its own note is newer) is not brought back, nor its photos and versions', async () => {
    const c = newCase({ id: 'x', updatedAt: 100 });
    const file = await makeFile({ cases: [c], tombstones: [note('case', 'x', 'x', 500)], photos: [photo('x', 0), photo('x', 1)], snapshots: [{ id: 'sx', caseId: 'x', at: 1, label: 'v', data: c }] });
    expect(await importBackup(file)).toEqual({ cases: 0 });
    expect(await db.cases.count()).toBe(0);
    expect(await db.photos.count()).toBe(0);
    expect(await db.snapshots.count()).toBe(0);
  });

  it('a case in the file that this device deleted for good comes back on purpose: stamped revivedAt after the note, the note and the picture notes go away, the pictures come back', async () => {
    await db.tombstones.bulkPut([note('case', 'x', 'x', 500), note('photo', 'x-p0', 'x', 500)]);
    const c = newCase({ id: 'x', updatedAt: 100 });
    const file = await makeFile({ cases: [c], photos: [photo('x', 0), photo('x', 1)], snapshots: [{ id: 'sx', caseId: 'x', at: 1, label: 'v', data: c }] });
    expect(await importBackup(file)).toEqual({ cases: 1 });
    const back = (await db.cases.get('x'))!;
    expect(back.revivedAt).toBeGreaterThan(500);
    // only the dentist's act sets it: the content is the file's, untouched
    expect(back.updatedAt).toBe(100);
    expect((await db.photos.toArray()).map((p) => p.id).sort()).toEqual(['x-p0', 'x-p1']);
    expect(await db.snapshots.count()).toBe(1);
    expect(await db.tombstones.count()).toBe(0);
  });

  it('a case that is not behind any note is imported as it is (no revivedAt)', async () => {
    await importBackup(await makeFile({ cases: [newCase({ id: 'x', updatedAt: 100 })] }));
    expect((await db.cases.get('x'))!.revivedAt).toBeUndefined();
  });

  it('a case in the file that was restored or edited after the device deleted it comes back and the old note goes away', async () => {
    await db.tombstones.bulkPut([note('case', 'x', 'x', 150), note('photo', 'x-p0', 'x', 150)]);
    const file = await makeFile({ cases: [newCase({ id: 'x', updatedAt: 400 })], photos: [photo('x', 0, { updatedAt: 400 })] });
    expect(await importBackup(file)).toEqual({ cases: 1 });
    expect(await db.cases.count()).toBe(1);
    expect(await db.photos.count()).toBe(1);
    expect(await db.tombstones.count()).toBe(0);
  });

  it('a photo note deletes that photo only, unless the photo was changed after it', async () => {
    await db.cases.put(newCase({ id: 'x', updatedAt: 100 }));
    await db.photos.bulkPut([photo('x', 0, { updatedAt: 100 }), photo('x', 1, { updatedAt: 900 })]);
    await importBackup(await makeFile({ tombstones: [note('photo', 'x-p0', 'x', 200), note('photo', 'x-p1', 'x', 200)] }));
    expect((await db.photos.toArray()).map((p) => p.id)).toEqual(['x-p1']);
  });

  it('ignores deletion notes that are malformed', async () => {
    await db.cases.put(newCase({ id: 'x', updatedAt: 100 }));
    await importBackup(await makeFile({ tombstones: [{ id: 'case:x', kind: 'case', refId: 'x', at: 'later' }, { id: 'oops', kind: 'case', refId: 'x', caseId: 'x', at: 999 }, null] }));
    expect(await db.cases.count()).toBe(1);
    expect(await db.tombstones.count()).toBe(0);
  });

  it('a newer photo in the file changes the details of the device photo but keeps the device image', async () => {
    await db.cases.put(newCase({ id: 'x', updatedAt: 100 }));
    await db.photos.put(photo('x', 0, { category: 'extraoral', updatedAt: 100 }));
    const incoming = photo('x', 0, { category: 'intraoral', cover: true, order: 4, updatedAt: 300, blob: bytes(7, 7) });
    await importBackup(await makeFile({ photos: [incoming] }));
    const p = (await db.photos.get('x-p0'))!;
    expect(p).toMatchObject({ category: 'intraoral', cover: true, order: 4, updatedAt: 300 });
    expect((p.blob as unknown as Uint8Array).length).toBe(4); // the device's own image
  });
});

describe('the keys of shared links never travel in a backup', () => {
  const KEY = 'SHAREKEY-do-not-leak-0123456789abcdefghijk';
  const row = { key: 'share.links.case-a', value: { shares: [{ shareId: 'AAAAAAAAAAAAAAAA', caseId: 'case-a', key: KEY, hidePatient: true, scope: 'full', createdAt: 1, diesAt: 2 }] } };

  it('treats every "share." row as device-only', () => {
    expect(isDeviceOnlyKey('share.links.case-a')).toBe(true);
    expect(isDeviceOnlyKey('share.anything')).toBe(true);
    expect(isDeviceOnlyKey('settings')).toBe(false);
  });

  it('a .ccbackup file has no share key, and the Drive library data has none either', async () => {
    await seed();
    await db.kv.put(row);
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await exportBackup());
    const all = (await Promise.all(Object.keys(zip.files).filter((name) => name.endsWith('.json')).map((name) => zip.file(name)!.async('text')))).join(' ');
    for (const secret of [KEY, 'share.links', 'AAAAAAAAAAAAAAAA']) expect(all, secret).not.toContain(secret);
    expect(JSON.stringify(await readLibraryData())).not.toContain(KEY);
  });

  it('importing a file that carries a share row (from an older or hand-made file) does not create it', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await makeFile({ cases: [newCase({ id: 'case-s', updatedAt: 9000 })], photos: [] }));
    zip.file('kv.json', JSON.stringify([row, { key: 'settings', value: { doctor: 'Dr Z' } }]));
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    expect(await db.kv.get('share.links.case-a')).toBeUndefined();
    expect(await db.kv.get('settings')).toBeDefined();
  });
});

describe('what the team preview kept never travels in a backup', () => {
  const row = { key: 'team.sample.sample-1', value: { v: 1, entries: [{ id: 'abcdefghijkl', note: 'TEAM-SAMPLE-ENTRY' }] } };

  it('treats every "team." row as device-only', () => {
    expect(isDeviceOnlyKey('team.sample.sample-1')).toBe(true);
    expect(isDeviceOnlyKey('team.sample.own.case-a')).toBe(true);
    expect(isDeviceOnlyKey('teams')).toBe(false);
  });

  it('a .ccbackup file and the Drive library data carry none of it, and an import does not create it', async () => {
    await seed();
    await db.kv.put(row);
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await exportBackup());
    const all = (await Promise.all(Object.keys(zip.files).filter((name) => name.endsWith('.json')).map((name) => zip.file(name)!.async('text')))).join(' ');
    expect(all).not.toContain('TEAM-SAMPLE-ENTRY');
    expect(JSON.stringify(await readLibraryData())).not.toContain('TEAM-SAMPLE-ENTRY');
    await db.kv.delete(row.key);
    zip.file('kv.json', JSON.stringify([row, { key: 'settings', value: { doctor: 'Dr Z' } }]));
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    expect(await db.kv.get(row.key)).toBeUndefined();
  });
});

describe('the Google Drive bookkeeping never travels in a backup', () => {
  it('a .ccbackup file has no sign-in tokens, no Drive ids and no "already copied" stamps', async () => {
    await seed();
    await db.kv.bulkPut([
      { key: 'drive.auth', value: { refreshToken: 'SECRET-REFRESH', accessToken: 'SECRET-ACCESS' } },
      { key: 'drive.id.root', value: 'folder-1' },
      { key: 'drive.lastBackupAt', value: 5 },
    ]);
    await db.cases.update('case-a', { driveFolderId: 'folder-a', driveSyncedAt: 5000 });
    await db.photos.put(photo('case-a', 0, { driveFileId: 'file-1', driveSyncedAt: 1000, driveSig: 'sig' }));
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await exportBackup());
    const all = (await Promise.all(Object.keys(zip.files).filter((name) => name.endsWith('.json')).map((name) => zip.file(name)!.async('text')))).join('\n');
    for (const secret of ['SECRET-REFRESH', 'SECRET-ACCESS', 'drive.auth', 'drive.id', 'drive.lastBackupAt', 'folder-a', 'file-1', 'driveFolderId', 'driveFileId', 'driveSyncedAt', 'driveSig']) {
      expect(all, secret).not.toContain(secret);
    }
    // Everything else of the settings is still there.
    expect(JSON.parse(await zip.file('kv.json')!.async('text')).map((r: { key: string }) => r.key)).toEqual(['settings']);
  });

  it('importing an older file that carries them ignores them (the tokens and ids of another device are not true here)', async () => {
    const c = newCase({ id: 'case-z', updatedAt: 9000, driveFolderId: 'other-drive-folder', driveSyncedAt: 9000 });
    const p = photo('case-z', 0, { driveFileId: 'other-file', driveSyncedAt: 1000, driveSig: 'x' });
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await makeFile({ cases: [c], photos: [p] }));
    zip.file('kv.json', JSON.stringify([{ key: 'drive.auth', value: { refreshToken: 'FOREIGN' } }, { key: 'drive.id.root', value: 'x' }, { key: 'settings', value: { doctor: 'Dr Z' } }]));
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    expect(await db.kv.get('drive.auth')).toBeUndefined();
    expect(await db.kv.get('drive.id.root')).toBeUndefined();
    expect(await db.kv.get('settings')).toBeDefined();
    const row = (await db.cases.get('case-z'))!;
    expect(row.driveFolderId ?? null).toBeNull();
    expect(row.driveSyncedAt ?? null).toBeNull();
    const ph = (await db.photos.get('case-z-p0'))!;
    expect([ph.driveFileId ?? null, ph.driveSyncedAt ?? null, ph.driveSig ?? null]).toEqual([null, null, null]);
  });

  it('the library helper leaves the device-only keys out', async () => {
    await db.kv.bulkPut([
      { key: 'settings', value: 1 },
      { key: 'drive.auth', value: 2 },
    ]);
    const { readLibraryData } = await import('./backup');
    expect((await readLibraryData()).kv.map((r) => r.key)).toEqual(['settings']);
  });
});

describe('exporting photos that are still small previews (restored from Google Drive)', () => {
  const real = bytes(7, 7, 7, 7, 7, 7);
  let drive: FakeDrive;
  let online: boolean;
  beforeEach(() => {
    drive = new FakeDrive();
    online = true;
    setFullPhotoSource({ provider: drive, db, isOnline: () => online });
  });
  afterEach(() => setFullPhotoSource(null));

  async function seedPreview() {
    await db.cases.put(newCase({ id: 'case-a' }));
    await db.photos.put(photo('case-a', 0, { pending: true, blob: bytes(1), thumb: bytes(1) }));
    drive.fulls.set('case-a/case-a-p0', real);
  }

  it('downloads the real images first (with progress), so the file is a complete copy', async () => {
    await seedPreview();
    const progress: [number, number][] = [];
    const file = await exportBackup({ onProgress: (d, t) => void progress.push([d, t]) });
    expect(progress.at(-1)).toEqual([1, 1]);
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(file);
    expect([...(await zip.file('photos/case-a-p0.bin')!.async('uint8array'))]).toEqual([7, 7, 7, 7, 7, 7]);
    const meta = JSON.parse(await zip.file('photos.json')!.async('text')) as { pending?: boolean }[];
    expect(meta[0]!.pending).toBe(false);
  });

  it('offline: stops with a clear reason and writes no file', async () => {
    await seedPreview();
    online = false;
    await expect(exportBackup()).rejects.toBeInstanceOf(FullPhotosError);
    await expect(exportBackup()).rejects.toMatchObject({ reason: 'offline' });
  });

  it('a device with no previews needs neither Drive nor the network', async () => {
    setFullPhotoSource(null);
    await db.cases.put(newCase({ id: 'case-b' }));
    await db.photos.put(photo('case-b', 0));
    await expect(exportBackup()).resolves.toBeInstanceOf(Blob);
    expect(drive.calls).toEqual([]);
  });
});

describe('the dentist\'s "also bin the Drive folder" choice stays on the device', () => {
  it('is never written to a .ccbackup file, and a file can never carry it in', async () => {
    await seed();
    await db.tombstones.put({ id: 'case:gone', kind: 'case', refId: 'gone', caseId: 'gone', at: 99, trashDriveFolder: true });
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await exportBackup());
    expect(await zip.file('tombstones.json')!.async('text')).not.toContain('trashDriveFolder');
    expect(JSON.parse(await zip.file('tombstones.json')!.async('text')).map((t: { id: string }) => t.id)).toContain('case:gone');

    // A (hand-made or older) file that asks for it is ignored: the note comes in, the choice does not.
    await db.tombstones.clear();
    await importBackup(await makeFile({ cases: [], tombstones: [{ id: 'case:other', kind: 'case', refId: 'other', caseId: 'other', at: 5, trashDriveFolder: true }] }));
    const note = await db.tombstones.get('case:other');
    expect(note).toBeDefined();
    expect(note!.trashDriveFolder).toBeUndefined();
  });
});

describe('exportBackup when pictures cannot be opened', () => {
  it('makes no file: a device known to be stuck, or one unreadable picture among many, stops it before anything is packed', async () => {
    const { bindHealth } = await import('@/features/photos/health/signal');
    const { PicturesUnreadableError } = await import('@/features/photos/health/guard');
    await db.cases.put(newCase({ id: 'c1' }));
    await db.photos.bulkPut(Array.from({ length: 30 }, (_, i) => photo('c1', i)));
    const asked: string[] = [];
    try {
      bindHealth({ check: (r) => void asked.push(r), stuck: () => true });
      await expect(exportBackup()).rejects.toBeInstanceOf(PicturesUnreadableError);
      expect(asked).toContain('backup');
      expect(isBusy()).toBe(false);

      // Not known to be stuck, but one picture (the last page) cannot be read.
      asked.length = 0;
      bindHealth({ check: (r) => void asked.push(r), stuck: () => false });
      guard.unreadable.add('c1-p29');
      await expect(exportBackup()).rejects.toBeInstanceOf(PicturesUnreadableError);
      expect(asked).toContain('backup');

      guard.unreadable.clear();
      expect(await exportBackup()).toBeTruthy();
    } finally {
      guard.unreadable.clear();
      bindHealth(null);
    }
  });
});
