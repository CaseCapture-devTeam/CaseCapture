import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, DRIVE_SCOPE, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { AUTH_KEY, type DriveAuthRecord } from './auth';
import { FakeDrive, makeCase } from './fakeDrive';
import { resetBackgroundSession } from './fullPhotos';
import { startDrive, stopDrive, syncNowDrive } from './lifecycle';
import { useDrive } from './store';

/**
 * A case that is OPEN in the editor and is removed on the other device (deleted for good, or moved to the trash): this device mirrors it with nothing asked,
 * the editor lets go of the case WITHOUT saving, and the dentist is told once. The real engine, restore and editor store run; Google is the in-memory Drive.
 */
const mocks = vi.hoisted(() => ({ toast: vi.fn(), provider: { current: null as unknown } }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), confirmDialog: vi.fn(async () => true), toast: mocks.toast }));
vi.mock('./google', () => ({
  GoogleDriveProvider: class {
    constructor() {
      return mocks.provider.current as object;
    }
  },
  MemoryIdCache: class {},
}));

const licence = () => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } }) as unknown as LicenceClaims;
const record = (): DriveAuthRecord => ({ refreshToken: 'r', accessToken: 'a', expiresAt: Date.now() + 3_600_000, scope: DRIVE_SCOPE, email: 'dr@example.com', connectedAt: 1 });
const WAIT = { timeout: 8000 };
const engineStarted = () => vi.waitFor(() => expect(useDrive.getState().ready).toBe(true), WAIT);
const toastTexts = () => mocks.toast.mock.calls.map((c) => String(c[0]));

let userId: string;
let n = 0;
let drive: FakeDrive;

const named = (id: string, at: number, name: string, over: Partial<CaseRecord> = {}): CaseRecord => {
  const c = makeCase(id, at, over);
  return { ...c, patient: { ...c.patient, name } };
};

beforeEach(async () => {
  userId = `drive-removal-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  mocks.provider.current = drive;
  mocks.toast.mockClear();
  resetBackgroundSession();
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  await db.kv.put({ key: AUTH_KEY, value: record() });
});
afterEach(async () => {
  stopDrive();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle', missing: false });
  closeUserDb();
  await deleteUserDb(userId);
});

/** In step with Drive at 5000, the case open in the editor, with undo history and typing that is not saved yet. */
async function openWithTyping() {
  await db.cases.put({ ...named('c1', 5000, 'Ali'), driveSyncedAt: 5000 });
  drive.seedCase(named('c1', 5000, 'Ali'));
  await useEditor.getState().open('c1');
  useEditor.getState().update((d) => void (d.patient.name = 'Typed just now'));
  expect(useEditor.getState()).toMatchObject({ save: 'saving' });
  expect(useEditor.getState().past.length).toBeGreaterThan(0);
  startDrive(userId);
  await engineStarted();
}

describe('the editor lets go of an open case that was removed on the other device', () => {
  it('deleted for good: the case is gone here, the editor shows "not found", the typing and the history are dropped without a save, and one notice says so', async () => {
    await openWithTyping();
    drive.seedDeleted('c1', 9000);
    await syncNowDrive();
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(useEditor.getState()).toMatchObject({ c: null, missing: true, past: [], future: [], save: 'idle' });
    // The autosave that was waiting is gone: nothing is written back, even after it would have fired.
    await new Promise((r) => setTimeout(r, 900));
    expect(await db.cases.get('c1')).toBeUndefined();
    await useEditor.getState().flush();
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(toastTexts()).toEqual(['This case was removed on your other device.']);
    expect(mocks.toast.mock.calls[0]![1]).toMatchObject({ tone: 'ok' });
    // Nothing is told twice, and nothing goes back to Drive.
    await syncNowDrive();
    await syncNowDrive();
    expect(toastTexts()).toHaveLength(1);
    expect(drive.cases.get('c1')).toMatchObject({ deleted: true });
  });

  it('moved to the trash: the case is in this device\'s trash, the editor lets go without saving, and one notice says so', async () => {
    await openWithTyping();
    drive.seedCase(named('c1', 8000, 'Ali', { deletedAt: 7000, trashAct: { at: 7000, on: true } }));
    await syncNowDrive();
    const row = (await db.cases.get('c1'))!;
    expect(row).toMatchObject({ deletedAt: 7000, trashAct: { at: 7000, on: true }, updatedAt: 8000 });
    expect(row.patient.name).toBe('Ali'); // the typing that was not saved is not written over the other device's copy
    expect(useEditor.getState()).toMatchObject({ c: null, missing: true, past: [], future: [], save: 'idle' });
    await new Promise((r) => setTimeout(r, 900));
    expect((await db.cases.get('c1'))!.updatedAt).toBe(8000);
    expect(toastTexts()).toEqual(['This case was moved to the trash on your other device.']);
    await syncNowDrive();
    expect(toastTexts()).toHaveLength(1);
    // It is not sent back: Drive already holds the trashed copy.
    expect(drive.count('putCase:c1')).toBe(0);
  });

  it('the same two notices in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await openWithTyping();
    drive.seedCase(named('c1', 8000, 'Ali', { deletedAt: 7000, trashAct: { at: 7000, on: true } }));
    await syncNowDrive();
    expect(toastTexts()).toEqual(['نُقلت هذه الحالة إلى المحذوفات على جهازك الآخر.']);
    mocks.toast.mockClear();
    useEditor.setState({ missing: false });
    await db.cases.put({ ...named('c2', 5000, 'Sara'), driveSyncedAt: 5000 });
    drive.seedCase(named('c2', 5000, 'Sara'));
    await useEditor.getState().open('c2');
    drive.seedDeleted('c2', 9000);
    await syncNowDrive();
    expect(toastTexts()).toEqual(['تمت إزالة هذه الحالة على جهازك الآخر.']);
  });

  it('another case is open: nothing is dropped and nothing is said', async () => {
    await db.cases.put({ ...named('c2', 5000, 'Sara'), driveSyncedAt: 5000 });
    await db.cases.put({ ...named('c1', 5000, 'Ali'), driveSyncedAt: 5000 });
    drive.seedCase(named('c2', 5000, 'Sara'));
    drive.seedCase(named('c1', 5000, 'Ali'));
    await useEditor.getState().open('c2');
    startDrive(userId);
    await engineStarted();
    drive.seedDeleted('c1', 9000);
    await syncNowDrive();
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(useEditor.getState().c?.id).toBe('c2');
    expect(toastTexts()).toEqual([]);
  });
});

describe('the editor store lets go', () => {
  it('letGo drops the case, the history and the waiting autosave; it answers whether that case was open', async () => {
    await db.cases.put({ ...named('c1', 5000, 'Ali'), driveSyncedAt: 5000 });
    await useEditor.getState().open('c1');
    useEditor.getState().update((d) => void (d.patient.name = 'x'));
    expect(useEditor.getState().letGo('other')).toBe(false);
    expect(useEditor.getState().c?.id).toBe('c1');
    expect(useEditor.getState().letGo('c1')).toBe(true);
    expect(useEditor.getState()).toMatchObject({ c: null, photos: [], past: [], future: [], missing: true, save: 'idle' });
    await db.cases.delete('c1');
    await new Promise((r) => setTimeout(r, 900));
    expect(await db.cases.get('c1')).toBeUndefined();
  });
});
