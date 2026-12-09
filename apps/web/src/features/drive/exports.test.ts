import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutputFormat } from '@/domain/types';
import type { GeneratedFile } from '@/features/export/generate';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { EXPORT_PREFIX, KV, exportKey, resetDriveBookkeeping } from './bookkeeping';
import {
  DriveSaveError,
  exportsReadyNow,
  keepBothName,
  loadExportRecord,
  patientFolderName,
  saveExportsToDrive,
  setExportSource,
  stashExports,
  takeStashedExports,
  STASH_MAX_AGE_MS,
  useExportRecords,
} from './exports';
import { FakeDrive, makeCase, pic } from './fakeDrive';
import { AuthExpired, Offline, QuotaExceeded, RateLimited } from './provider';

const MIME = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf', html: 'text/html' } as const;
const file = (format: OutputFormat, name = `Ali_CaseCapture.${format}`, size = 1000): GeneratedFile => ({ format, name, mime: MIME[format], data: pic(size, MIME[format]) });
const all = () => [file('pptx'), file('pdf'), file('html')];
const patient = (name: string, fileNo = '') => ({ ...makeCase('x').patient, name, fileNo });
const theCase = (over = {}) => makeCase('case-1', 5000, { patient: patient('Ali Hassan', '12'), ...over });

let userId: string;
let n = 0;
let drive: FakeDrive;
let online: boolean;
let refreshAuth: ReturnType<typeof vi.fn<() => Promise<unknown>>>;

beforeEach(async () => {
  userId = `drive-exports-${++n}`;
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

describe('names', () => {
  it('folder: the patient name only (no file number); "Unnamed case" when there is no name; no characters Drive dislikes', () => {
    expect(patientFolderName({ id: 'abc', patient: patient('Ali Hassan', '12') })).toBe('Ali Hassan');
    expect(patientFolderName({ id: 'abc', patient: patient('Ali Hassan') })).toBe('Ali Hassan');
    expect(patientFolderName({ id: 'abcdefghijkl', patient: patient('  ') })).toBe('Unnamed case abcdef');
    expect(patientFolderName({ id: 'abc', patient: patient('Ali/Hassan:  "H"\n') })).toBe('Ali Hassan H');
    expect(patientFolderName({ id: 'abc', patient: patient('علي حسن', '٧') })).toBe('علي حسن');
    expect(patientFolderName({ id: 'abc', patient: patient('x'.repeat(200)) }).length).toBe(80);
  });

  it('keep both: a date and time are added before the extension', () => {
    expect(keepBothName('Ali_CaseCapture.pptx', new Date(2026, 9, 2, 14, 5))).toBe('Ali_CaseCapture (2026-10-02 14-05).pptx');
    expect(keepBothName('noext', new Date(2026, 0, 3, 9, 30))).toBe('noext (2026-01-03 09-30)');
  });
});

describe('saveExportsToDrive', () => {
  it('saves all formats into one folder named after the patient, and remembers them on the device', async () => {
    const seen: string[] = [];
    const res = await saveExportsToDrive(theCase(), all(), { onProgress: (p) => seen.push(`${p.index}/${p.total}:${p.format}`) });
    expect(res.saved).toEqual(['pptx', 'pdf', 'html']);
    const folder = drive.exportFolders.get('case-1')!;
    expect(folder.name).toBe('Ali Hassan');
    expect(folder.files.map((f) => f.name)).toEqual(['Ali Hassan.pptx', 'Ali Hassan.pdf', 'Ali Hassan.html']);
    expect(folder.files.map((f) => f.format)).toEqual(['pptx', 'pdf', 'html']);
    expect(folder.files.find((f) => f.format === 'html')!.mime).toBe('text/html');
    expect(new Set(seen)).toEqual(new Set(['1/3:pptx', '2/3:pdf', '3/3:html']));
    const rec = await loadExportRecord('case-1');
    expect(rec).toMatchObject({ folderId: folder.id, folderLink: res.folderLink });
    expect(Object.keys(rec!.files).sort()).toEqual(['html', 'pdf', 'pptx']);
    expect(useExportRecords.getState().records['case-1']).toEqual(rec);
    expect((await db.kv.get(KV.exportsRoot))?.value).toMatchObject({ link: 'https://drive.google.com/drive/folders/xroot-1' });
    expect(useExportRecords.getState().rootLink).toBe('https://drive.google.com/drive/folders/xroot-1');
  });

  it('saving the same files again REPLACES them (no copies), passing the remembered file id', async () => {
    await saveExportsToDrive(theCase(), all());
    const spy = vi.spyOn(drive, 'saveExport');
    await saveExportsToDrive(theCase(), all());
    const folder = drive.exportFolders.get('case-1')!;
    expect(folder.files).toHaveLength(3);
    expect(folder.files.every((f) => f.revisions === 2)).toBe(true);
    const asked = spy.mock.calls.map(([r]) => [r.format, r.replaceFileId, r.keepBoth]);
    expect(asked.every(([, id, keep]) => !!id && keep === false)).toBe(true);
  });

  it('"keep both" makes a new file with a date suffix, and the first file stays the one that is replaced later', async () => {
    await saveExportsToDrive(theCase(), [file('pdf')]);
    const first = (await loadExportRecord('case-1'))!.files.pdf!;
    await saveExportsToDrive(theCase(), [file('pdf')], { keepBoth: ['pdf'] });
    const folder = drive.exportFolders.get('case-1')!;
    expect(folder.files).toHaveLength(2);
    expect(folder.files[1]).toMatchObject({ copy: true });
    expect(folder.files[1]!.name).toMatch(/^Ali Hassan \(\d{4}-\d{2}-\d{2} \d{2}-\d{2}\)\.pdf$/);
    expect((await loadExportRecord('case-1'))!.files.pdf!.fileId).toBe(first.fileId);
    await saveExportsToDrive(theCase(), [file('pdf')]);
    expect(folder.files).toHaveLength(2);
    expect(folder.files[0]!.revisions).toBe(2);
  });

  it('a renamed patient: the same folder is used (the provider renames it)', async () => {
    await saveExportsToDrive(theCase(), [file('pdf')]);
    await saveExportsToDrive(theCase({ patient: patient('Ali Hassan Mahmoud', '12') }), [file('pdf')]);
    expect(drive.exportFolders.size).toBe(1);
    expect(drive.exportFolders.get('case-1')!.name).toBe('Ali Hassan Mahmoud');
    expect(drive.exportFolders.get('case-1')!.files[0]!.name).toBe('Ali Hassan Mahmoud.pdf');
  });

  it('a Google sign-in that is refused is renewed ONCE, then the save goes through', async () => {
    drive.fail('saveExport', () => new AuthExpired('x'), 1);
    const res = await saveExportsToDrive(theCase(), [file('pdf')]);
    expect(res.saved).toEqual(['pdf']);
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(drive.count('saveExport')).toBe(2);
  });

  it('still refused after the renewal: stops with "auth" (no endless loop); a renewal that fails stops too', async () => {
    drive.fail('saveExport', () => new AuthExpired('x'), 5);
    await expect(saveExportsToDrive(theCase(), [file('pdf')])).rejects.toMatchObject({ reason: 'auth', format: 'pdf' });
    expect(refreshAuth).toHaveBeenCalledTimes(1);
    expect(drive.count('saveExport')).toBe(2);

    refreshAuth.mockRejectedValueOnce(new AuthExpired('revoked'));
    await expect(saveExportsToDrive(theCase(), [file('pdf')])).rejects.toMatchObject({ reason: 'auth' });
  });

  it('Drive full: says "full"; the files saved before it stay saved, and a retry does only the rest', async () => {
    drive.fail((c) => c === 'saveExport:case-1/pdf', () => new QuotaExceeded('full'), 1);
    const err = await saveExportsToDrive(theCase(), all()).catch((e: DriveSaveError) => e);
    expect(err).toBeInstanceOf(DriveSaveError);
    expect(err).toMatchObject({ reason: 'full', format: 'pdf' });
    expect(Object.keys((await loadExportRecord('case-1'))!.files)).toEqual(['pptx']);
    // Retry with the files that are left.
    const res = await saveExportsToDrive(theCase(), [file('pdf'), file('html')]);
    expect(res.saved).toEqual(['pdf', 'html']);
    expect(drive.exportFolders.get('case-1')!.files.map((f) => f.revisions)).toEqual([1, 1, 1]);
  });

  it('maps the other problems to plain reasons', async () => {
    drive.fail('saveExport', () => new RateLimited('slow'), 1);
    await expect(saveExportsToDrive(theCase(), [file('pdf')])).rejects.toMatchObject({ reason: 'busy' });
    drive.fail('saveExport', () => new Offline('x'), 1);
    await expect(saveExportsToDrive(theCase(), [file('pdf')])).rejects.toMatchObject({ reason: 'offline' });
    drive.fail('saveExport', () => new Error('boom'), 1);
    await expect(saveExportsToDrive(theCase(), [file('pdf')])).rejects.toMatchObject({ reason: 'failed' });
  });

  it('offline: nothing is attempted; not connected: nothing is attempted', async () => {
    online = false;
    expect(exportsReadyNow()).toBe(false);
    await expect(saveExportsToDrive(theCase(), [file('pdf')])).rejects.toMatchObject({ reason: 'offline' });
    expect(drive.count('saveExport')).toBe(0);
    setExportSource(null);
    await expect(saveExportsToDrive(theCase(), [file('pdf')])).rejects.toMatchObject({ reason: 'not_connected' });
  });

  it('cancelling stops the save and reports "cancelled"', async () => {
    const controller = new AbortController();
    drive.before = async () => controller.abort();
    await expect(saveExportsToDrive(theCase(), all(), { signal: controller.signal })).rejects.toMatchObject({ reason: 'cancelled' });
    expect(drive.exportFolders.get('case-1')?.files ?? []).toHaveLength(0);
  });

  it('queues ONE anonymous usage event per save action: the feature word and the specialty only', async () => {
    await saveExportsToDrive(theCase(), all());
    await new Promise((r) => setTimeout(r, 30));
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'feature_used', data: { feature: 'drive_export_save', specialty: 'endo' } });
    expect(Object.keys(rows[0]!.data as object).sort()).toEqual(['feature', 'specialty']);
    expect(JSON.stringify(rows[0])).not.toMatch(/Ali|Hassan|CaseCapture|case-1/);
  });

  it('a save that fails before anything is saved sends no usage event', async () => {
    drive.fail('saveExport', () => new QuotaExceeded('full'), 1);
    await saveExportsToDrive(theCase(), [file('pdf')]).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 30));
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('bookkeeping', () => {
  it('the record is device-only (drive.* key) and goes when the Drive account changes', async () => {
    await saveExportsToDrive(theCase(), [file('pdf')]);
    expect(exportKey('case-1').startsWith('drive.')).toBe(true);
    expect(await db.kv.get(exportKey('case-1'))).toBeDefined();
    await resetDriveBookkeeping(db, Date.now());
    expect(await db.kv.where('key').startsWith(EXPORT_PREFIX).count()).toBe(0);
    expect(await db.kv.get(KV.exportsRoot)).toBeUndefined();
  });
});

describe('files kept while the dentist is at Google', () => {
  it('are kept, come back once, and are then forgotten', async () => {
    expect(await stashExports('case-1', all())).toBe(true);
    const back = await takeStashedExports('case-1');
    expect(back?.map((f) => f.format)).toEqual(['pptx', 'pdf', 'html']);
    expect(back?.[0]).toMatchObject({ name: 'Ali_CaseCapture.pptx', mime: MIME.pptx });
    expect(await takeStashedExports('case-1')).toBeNull();
  });

  it('are thrown away after a day, for any case, and are for one case only', async () => {
    await stashExports('case-1', all());
    await stashExports('case-2', all());
    expect(await takeStashedExports('case-3')).toBeNull();
    expect(await takeStashedExports('case-1', Date.now() + STASH_MAX_AGE_MS + 1000)).toBeNull();
    expect(await takeStashedExports('case-2')).toBeNull(); // the old one was cleared along the way
  });
});
