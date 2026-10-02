import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { identityRecipe, type CompositeInfo, type EditRecipe } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { FakeDrive } from '@/features/drive/fakeDrive';
import { photoSignature } from '@/features/drive/serialize';
import { setFullPhotoSource } from '@/features/drive/fullPhotos';
import { closeUserDb, db, deleteUserDb, openUserDb } from './db';
import { exportBackup, importBackup } from './backup';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

// As in backup.test.ts: the test database keeps no real Blobs, so pictures are plain bytes.
const bytes = (...n: number[]) => new Uint8Array(n) as unknown as Blob;
const RECIPE: EditRecipe = {
  ...identityRecipe(),
  rotate90: 3,
  straighten: -4.5,
  crop: { x: 0.05, y: 0.1, w: 0.9, h: 0.8 },
  contrast: 25,
  annotations: [
    { type: 'ellipse', id: 'e1', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, color: '#1E88E5', width: 0.008 },
    { type: 'text', id: 't1', x: 0.2, y: 0.8, text: 'عاج', color: '#FFFFFF', size: 0.045 },
  ],
};
const COMPOSITE: CompositeInfo = {
  kind: 'beforeAfter',
  leftId: 'case-a-p0',
  rightId: 'case-a-p1',
  layout: { orientation: 'stacked', divider: false, showLabels: true, beforeLabel: 'قبل', afterLabel: 'بعد', left: { zoom: 1.5, panX: -0.25, panY: 0 }, right: { zoom: 1, panX: 0, panY: 0.5 } },
};
const photo = (n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `case-a-p${n}`, caseId: 'case-a', name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 4, h: 3,
  blob: bytes(1, 2, 3, n + 1), thumb: bytes(9, n + 1), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n, hash: `${n}`.repeat(16), ...over,
});
const newCase = (over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(getSpecialty('endo')), id: 'case-a', updatedAt: 5000, charge: null, ...over });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `backup-edit-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  setFullPhotoSource(null);
  closeUserDb();
  await deleteUserDb(userId);
});

async function wipe() {
  for (const t of db.tables) await t.clear();
}
async function zipOf(file: Blob) {
  const { default: JSZip } = await import('jszip');
  return JSZip.loadAsync(file);
}
/** Capture what reaches the database on import (it cannot hold real pictures here). */
function watchImport() {
  const seen = new Map<string, { orig?: number; edit?: EditRecipe; composite?: CompositeInfo; blob: number }>();
  const hook = (_key: unknown, obj: PhotoRecord) => {
    seen.set(obj.id, { orig: obj.orig?.size, edit: obj.edit, composite: obj.composite, blob: obj.blob.size });
  };
  db.photos.hook('creating', hook);
  return seen;
}

describe('.ccbackup with edited photos', () => {
  it('writes the untouched original next to the picture, and the recipe in the photo list, never the original inside the list', async () => {
    await db.cases.put(newCase());
    await db.photos.bulkPut([photo(0, { orig: bytes(5, 5, 5, 5, 5), edit: RECIPE }), photo(1)]);
    const zip = await zipOf(await exportBackup());
    expect(zip.file('photos/case-a-p0.orig.bin')).not.toBeNull();
    expect(zip.file('photos/case-a-p1.orig.bin')).toBeNull();
    const meta = JSON.parse(await zip.file('photos.json')!.async('text')) as Record<string, unknown>[];
    expect(meta.find((m) => m.id === 'case-a-p0')!.edit).toEqual(RECIPE);
    expect(meta.some((m) => 'orig' in m)).toBe(false);
  });

  it('export, wipe, import brings back the original, the recipe and a before/after picture\'s settings', async () => {
    await db.cases.put(newCase());
    await db.photos.bulkPut([photo(0, { orig: bytes(5, 5, 5, 5, 5), edit: RECIPE }), photo(1), photo(2, { composite: COMPOSITE })]);
    const file = await exportBackup();
    await wipe();
    const seen = watchImport();
    expect(await importBackup(file)).toEqual({ cases: 1 });
    expect(seen.get('case-a-p0')).toMatchObject({ orig: 5, edit: RECIPE, blob: 4 });
    expect(seen.get('case-a-p1')).toMatchObject({ orig: undefined, edit: undefined });
    expect(seen.get('case-a-p2')!.composite).toEqual(COMPOSITE);
    const stored = (await db.photos.get('case-a-p0'))!;
    expect(stored.hash).toBe('0000000000000000');
    expect(stored.updatedAt).toBe(1000);
  });

  it('a file made before the photo editor existed imports exactly as before', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ app: 'casecapture', version: 1, exportedAt: 1 }));
    zip.file('cases.json', JSON.stringify([newCase()]));
    const p = photo(0);
    const { blob: _b, thumb: _t, ...meta } = p;
    zip.file('photos.json', JSON.stringify([meta]));
    zip.file('photos/case-a-p0.bin', p.blob as unknown as Uint8Array);
    zip.file('photos/case-a-p0.thumb.bin', p.thumb as unknown as Uint8Array);
    const seen = watchImport();
    expect(await importBackup(await zip.generateAsync({ type: 'blob' }))).toEqual({ cases: 1 });
    expect(seen.get('case-a-p0')).toMatchObject({ orig: undefined, edit: undefined, composite: undefined, blob: 4 });
  });

  it('a recipe without its original (or the other way round) is let go: the picture is kept as an ordinary photo', async () => {
    await db.cases.put(newCase());
    await db.photos.bulkPut([photo(0, { orig: bytes(5, 5), edit: RECIPE }), photo(1, { orig: bytes(6, 6), edit: RECIPE })]);
    const file = await exportBackup();
    const zip = await zipOf(file);
    // Damage the file: the first photo loses its original, the second its recipe is turned to nonsense.
    zip.remove('photos/case-a-p0.orig.bin');
    const meta = JSON.parse(await zip.file('photos.json')!.async('text')) as Record<string, unknown>[];
    meta.find((m) => m.id === 'case-a-p1')!.edit = { v: 'x' };
    meta.find((m) => m.id === 'case-a-p0')!.composite = { kind: 'collage' };
    zip.file('photos.json', JSON.stringify(meta));
    await wipe();
    const seen = watchImport();
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    expect(seen.get('case-a-p0')).toMatchObject({ orig: undefined, edit: undefined, composite: undefined, blob: 4 });
    expect(seen.get('case-a-p1')).toMatchObject({ orig: undefined, edit: undefined });
  });

  it('a recipe from a newer app version is read as far as it is understood', async () => {
    await db.cases.put(newCase());
    await db.photos.put(photo(0, { orig: bytes(5, 5), edit: RECIPE }));
    const zip = await zipOf(await exportBackup());
    const meta = JSON.parse(await zip.file('photos.json')!.async('text')) as Record<string, unknown>[];
    meta[0]!.edit = { ...RECIPE, v: 2, vignette: 0.5, annotations: [...RECIPE.annotations, { type: 'laser', x: 1 }] };
    zip.file('photos.json', JSON.stringify(meta));
    await wipe();
    const seen = watchImport();
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    expect(seen.get('case-a-p0')!.edit).toEqual(RECIPE);
  });

  it('a photo restored from Google Drive as a preview gets its real picture AND its original before the file is written', async () => {
    const drive = new FakeDrive();
    const full = photo(0, { orig: bytes(5, 5, 5, 5, 5), edit: RECIPE });
    await db.cases.put(newCase({ driveSyncedAt: 5000 }));
    drive.seedCase(newCase(), [full]);
    await db.photos.put({ ...full, blob: full.thumb, orig: undefined, pending: true, driveSig: photoSignature(full), driveFileId: null, driveSyncedAt: 1000 });
    setFullPhotoSource({ provider: drive, db, isOnline: () => true });
    const zip = await zipOf(await exportBackup());
    expect(zip.file('photos/case-a-p0.orig.bin')).not.toBeNull();
    expect(await zip.file('photos/case-a-p0.bin')!.async('uint8array')).toEqual(new Uint8Array([1, 2, 3, 1]));
  });
});
