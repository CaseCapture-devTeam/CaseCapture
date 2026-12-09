import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneratedFile } from '@/features/export/generate';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { exportKey } from './bookkeeping';
import { DriveFilesError, downloadDriveExport, ensureCaseFolder, listDriveExports, loadExportRecord, saveExportsToDrive, setExportSource, useExportRecords } from './exports';
import { FakeDrive, makeCase, pic } from './fakeDrive';
import { createDriveEngine } from './engine';
import { AuthExpired, Offline } from './provider';

/** The files of a case in Google Drive, on a device that did not make them (a restored case has nothing saved here). */

const pdf = (size = 1000): GeneratedFile => ({ format: 'pdf', name: 'x.pdf', mime: 'application/pdf', data: pic(size, 'application/pdf') });
const patient = (name: string) => ({ ...makeCase('x').patient, name, fileNo: '' });
const theCase = (over = {}) => makeCase('case-1', 5000, { patient: patient('Ali Hassan'), ...over });

let userId: string;
let n = 0;
let drive: FakeDrive;
let online: boolean;
let refreshAuth: ReturnType<typeof vi.fn<() => Promise<unknown>>>;

beforeEach(async () => {
  userId = `drive-files-${++n}`;
  await openUserDb(userId);
  drive = new FakeDrive();
  online = true;
  refreshAuth = vi.fn<() => Promise<unknown>>(async () => 'new-token');
  setExportSource({ provider: drive, db, isOnline: () => online, refreshAuth });
  useExportRecords.setState({ records: {}, rootLink: null });
});
afterEach(async () => {
  setExportSource(null);
  closeUserDb();
  await deleteUserDb(userId);
});

/** A case as a second device has it: restored from Drive, so no folder is remembered. */
async function restoredCase() {
  // The first device saved two files; this device only has the case.
  await saveExportsToDrive(theCase(), [pdf(1000), { ...pdf(2000), format: 'pptx', name: 'x.pptx' }]);
  await db.kv.delete(exportKey('case-1'));
  useExportRecords.setState({ records: {}, rootLink: null });
  await db.cases.put({ ...theCase(), driveFolderId: null });
}

describe('ensureCaseFolder', () => {
  it('finds the folder of a restored case and remembers it: the case\'s driveFolderId and the note every screen reads', async () => {
    await restoredCase();
    await ensureCaseFolder({ id: 'case-1', driveFolderId: null });
    const folder = drive.exportFolders.get('case-1')!;
    expect((await db.cases.get('case-1'))!.driveFolderId).toBe(folder.id);
    const rec = await loadExportRecord('case-1');
    expect(rec).toMatchObject({ folderId: folder.id, folderLink: `https://drive.google.com/drive/folders/${folder.id}`, files: {} });
    expect(useExportRecords.getState().records['case-1']).toEqual(rec);
  });

  it('is a change to Drive bookkeeping only: the case is NOT waiting for backup afterwards (its change time and backup stamp stay)', async () => {
    await restoredCase();
    // The case is backed up (it came from Drive): its backup stamp matches its change time.
    await db.cases.update('case-1', { driveSyncedAt: 5000 });
    const engine = createDriveEngine({ db, provider: drive, refreshAuth: async () => undefined, now: () => 10_000, isOnline: () => true, onStatus: () => undefined, listen: false });
    await engine.refreshPending();
    const waitingBefore = engine.status().pending; // (the library file may count: what matters is that the case does not add to it)
    await ensureCaseFolder({ id: 'case-1', driveFolderId: null });
    const row = (await db.cases.get('case-1'))!;
    expect(row.driveFolderId).toBe(drive.exportFolders.get('case-1')!.id);
    expect(row.updatedAt).toBe(5000);
    expect(row.driveSyncedAt).toBe(5000);
    await engine.refreshPending();
    expect(engine.status().pending).toBe(waitingBefore);
  });

  it('looks at most once per case (a case with no folder is not searched again on every screen)', async () => {
    await db.cases.put({ ...theCase(), driveFolderId: null });
    await ensureCaseFolder({ id: 'case-1', driveFolderId: null });
    await ensureCaseFolder({ id: 'case-1', driveFolderId: null });
    expect(drive.count('getCaseFolder')).toBe(1);
    expect(useExportRecords.getState().records['case-1']).toBeUndefined();
  });

  it('does nothing when the folder is already remembered, when Drive is not connected, or offline; and never throws', async () => {
    await saveExportsToDrive(theCase(), [pdf()]);
    drive.calls.length = 0;
    await ensureCaseFolder({ id: 'case-1', driveFolderId: null });
    expect(drive.count('getCaseFolder')).toBe(0);

    await db.cases.put({ ...theCase({ id: 'case-2' }), driveFolderId: null });
    online = false;
    await ensureCaseFolder({ id: 'case-2', driveFolderId: null });
    expect(drive.count('getCaseFolder')).toBe(0);
    online = true;
    setExportSource(null);
    await expect(ensureCaseFolder({ id: 'case-2', driveFolderId: null })).resolves.toBeUndefined();
    expect(drive.count('getCaseFolder')).toBe(0);
  });

  it('a problem while looking is forgotten and tried again on a later screen', async () => {
    await restoredCase();
    drive.fail('getCaseFolder', () => new Offline('down'));
    await expect(ensureCaseFolder({ id: 'case-1', driveFolderId: null })).resolves.toBeUndefined();
    expect(useExportRecords.getState().records['case-1']).toBeUndefined();
    await ensureCaseFolder({ id: 'case-1', driveFolderId: null });
    expect(useExportRecords.getState().records['case-1']?.folderId).toBe(drive.exportFolders.get('case-1')!.id);
  });
});

describe('listDriveExports / downloadDriveExport', () => {
  it('lists the files that are in Drive and downloads one, on a device that did not save them', async () => {
    await restoredCase();
    const files = await listDriveExports('case-1');
    expect(files.map((f) => [f.format, f.size]).sort()).toEqual([
      ['pdf', 1000],
      ['pptx', 2000],
    ]);
    const blob = await downloadDriveExport(files.find((f) => f.format === 'pdf')!.fileId);
    expect(blob.size).toBe(1000);
  });

  it('is empty for a case with no exported files', async () => {
    expect(await listDriveExports('case-9')).toEqual([]);
  });

  it('says why it cannot: not connected, offline, sign-in, a file that is gone', async () => {
    online = false;
    await expect(listDriveExports('case-1')).rejects.toMatchObject({ reason: 'offline' });
    online = true;
    drive.fail('listExports', () => new AuthExpired('no'), 2);
    await expect(listDriveExports('case-1')).rejects.toMatchObject({ reason: 'auth' });
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    drive.fail('listExports', () => new Error('boom'));
    await expect(listDriveExports('case-1')).rejects.toBeInstanceOf(DriveFilesError);
    await expect(downloadDriveExport('missing')).rejects.toMatchObject({ reason: 'missing' });
    setExportSource(null);
    await expect(listDriveExports('case-1')).rejects.toMatchObject({ reason: 'not_connected' });
  });

  it('a refused sign-in is renewed once and the call tried again', async () => {
    await restoredCase();
    drive.fail('listExports', () => new AuthExpired('expired'), 1);
    expect(await listDriveExports('case-1')).toHaveLength(2);
    expect(refreshAuth).toHaveBeenCalledTimes(1);
  });
});
