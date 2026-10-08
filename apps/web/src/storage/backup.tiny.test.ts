import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from './db';
import { exportBackup, importBackup } from './backup';

vi.mock('@/features/sync/caseEvents', () => ({
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackFeature: vi.fn(),
  trackStatusChanged: vi.fn(),
}));

/** The display copy of a thumbnail (the photoTiny table) is device-only: it is not in a .ccbackup file, and a file that names one is read without it. */

const MARK = 'TINYMARKER';
const bytes = (...n: number[]) => new Uint8Array(n) as unknown as Blob;
const photo = (caseId: string, n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `${caseId}-p${n}`, caseId, name: `p${n}.jpg`, category: 'extraoral', order: n, cover: false, w: 4, h: 3,
  blob: bytes(1, 2, 3, n + 1), thumb: bytes(9, n + 1), mime: 'image/jpeg', createdAt: 1000 + n, updatedAt: 1000 + n, hash: `${n}`.repeat(16), ...over,
});
const newCase = (over: Partial<CaseRecord> = {}): CaseRecord => ({ ...blankCase(getSpecialty('endo')), charge: null, ...over });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `backup-tiny-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('.ccbackup and the display copy', () => {
  it('an export holds no copy, in any of its files, and no photoTiny table', async () => {
    const c = newCase({ id: 'case-a', updatedAt: 5000 });
    await db.cases.put(c);
    await db.photos.bulkPut(Array.from({ length: 5 }, (_, i) => photo(c.id, i)));
    const tiny = new TextEncoder().encode(MARK).buffer as ArrayBuffer;
    await db.photoTiny.bulkPut(Array.from({ length: 5 }, (_, i) => ({ id: `${c.id}-p${i}`, bytes: tiny, type: 'image/jpeg', of: '2:image/jpeg:4x3' })));

    const file = await exportBackup();

    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(file);
    const names = Object.keys(zip.files).filter((f) => !zip.files[f]!.dir);
    expect(names.filter((f) => f.endsWith('.bin'))).toHaveLength(10);
    for (const name of names) {
      const text = new TextDecoder().decode(await zip.file(name)!.async('uint8array'));
      expect(text, name).not.toMatch(/tiny/i);
      expect(text, name).not.toContain(MARK);
    }
  });

  it('a file that names a copy anyway brings the photo in without it', async () => {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const c = newCase({ id: 'case-b', updatedAt: 6000 });
    const p = photo(c.id, 0);
    const { blob: _b, thumb: _t, ...meta } = p;
    zip.file('manifest.json', JSON.stringify({ app: 'casecapture', version: 1, exportedAt: 1 }));
    zip.file('cases.json', JSON.stringify([c]));
    zip.file('photos.json', JSON.stringify([{ ...meta, tiny: 'AAAA', tinyType: 'image/jpeg', tinyOf: 'x' }]));
    zip.file(`photos/${p.id}.bin`, p.blob as unknown as Uint8Array);
    zip.file(`photos/${p.id}.thumb.bin`, p.thumb as unknown as Uint8Array);
    await importBackup(await zip.generateAsync({ type: 'blob' }));
    const row = (await db.photos.get(p.id))!;
    expect(row).toBeDefined();
    expect(Object.keys(row).filter((k) => k.startsWith('tiny'))).toEqual([]);
  });

  it('importing over a photo that is here leaves its local copy alone', async () => {
    const c = newCase({ id: 'case-c', updatedAt: 6000 });
    await db.cases.put(c);
    await db.photos.put(photo(c.id, 0));
    const tiny = new TextEncoder().encode(MARK).buffer as ArrayBuffer;
    await db.photoTiny.put({ id: 'case-c-p0', bytes: tiny, type: 'image/jpeg', of: '2:image/jpeg:4x3' });
    const file = await exportBackup();
    await importBackup(file);
    const row = (await db.photoTiny.get('case-c-p0'))!;
    expect(row.of).toBe('2:image/jpeg:4x3');
    expect(row.bytes.byteLength).toBe(MARK.length);
    expect(Object.keys((await db.photos.get('case-c-p0'))!).filter((k) => k.startsWith('tiny'))).toEqual([]);
  });
});
