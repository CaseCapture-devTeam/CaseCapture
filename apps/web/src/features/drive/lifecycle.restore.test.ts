import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, DRIVE_SCOPE, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { AUTH_KEY, type DriveAuthRecord } from './auth';
import { FakeDrive, makeCase, makePhoto } from './fakeDrive';
import { resetBackgroundSession } from './fullPhotos';
import { afterDriveConnected, backupNowDrive, restoreNowDrive, startDrive, stopDrive } from './lifecycle';
import { DRIVE_IDLE, useDrive } from './store';

const mocks = vi.hoisted(() => ({
  confirmDialog: vi.fn(async (_o: { title: string; body?: string; confirmLabel?: string; cancelLabel?: string }) => true),
  toast: vi.fn(),
  provider: { current: null as unknown },
  trackFeature: vi.fn(async () => undefined),
}));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: mocks.trackFeature, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), confirmDialog: mocks.confirmDialog, toast: mocks.toast }));
// The real engine and lifecycle run; only Google itself is swapped for the in-memory Drive.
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
// Everything below waits for a state, never for a fixed time: the machine may be busy (the whole suite runs in parallel).
const WAIT = { timeout: 8000 };
/** startDrive looks up the saved connection and starts the engine a moment later: wait until it has. */
const engineStarted = () => vi.waitFor(() => expect(useDrive.getState().ready).toBe(true), WAIT);

let userId: string;
let n = 0;
let drive: FakeDrive;

beforeEach(async () => {
  userId = `drive-life-restore-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  mocks.provider.current = drive;
  mocks.confirmDialog.mockClear();
  mocks.confirmDialog.mockImplementation(async () => true);
  mocks.toast.mockClear();
  resetBackgroundSession();
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  await db.kv.put({ key: AUTH_KEY, value: record() });
});
afterEach(async () => {
  stopDrive();
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

const seedDrive = (count: number) => {
  for (let i = 1; i <= count; i++) drive.seedCase(makeCase(`c${i}`, 5000 + i), [makePhoto(`c${i}`, 0)]);
};
const toastTexts = () => mocks.toast.mock.calls.map((c) => String(c[0]));

describe('a new device (no cases) that connects to a Drive with cases', () => {
  it('asks "We found 2 cases in your Google Drive"; Restore them brings them in and says so', async () => {
    seedDrive(2);
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    // The restore finishes a moment after the question is answered, and the message comes before the pass is over:
    // wait for the message, then for the pass to end (back to "idle") before looking at the final state.
    await vi.waitFor(() => expect(toastTexts()).toContain('2 cases arrived from your Google Drive'), WAIT);
    await vi.waitFor(() => expect(useDrive.getState()).toMatchObject({ restoreOffer: null, status: 'idle' }), WAIT);

    expect(mocks.confirmDialog).toHaveBeenCalledTimes(1);
    expect(mocks.confirmDialog.mock.calls[0]![0]).toMatchObject({ title: 'We found 2 cases in your Google Drive', confirmLabel: 'Restore them', cancelLabel: 'Not now' });
    expect(await db.cases.count()).toBe(2);
    expect(toastTexts()).toContain('2 cases arrived from your Google Drive');
    expect(useDrive.getState()).toMatchObject({ restoreOffer: null, status: 'idle' });
    expect(useDrive.getState().lastRestoreAt).not.toBeNull();
    // Photos are previews until needed.
    expect((await db.photos.toArray()).every((p) => p.pending)).toBe(true);
  });

  it('Not now restores nothing, and is not asked again until the app is opened next time', async () => {
    mocks.confirmDialog.mockImplementation(async () => false);
    seedDrive(2);
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    // "Not now" is recorded a moment after the question is answered.
    await vi.waitFor(() => expect(useDrive.getState().restoreOffer).toBeNull(), WAIT);
    expect(mocks.confirmDialog).toHaveBeenCalledTimes(1);
    expect(await db.cases.count()).toBe(0);
    await backupNowDrive();
    expect(mocks.confirmDialog).toHaveBeenCalledTimes(1);
    expect(toastTexts()).toEqual([]);
    // The button in Settings still works, without a question.
    const summary = await restoreNowDrive();
    expect(summary).toMatchObject({ restored: 2, manual: true });
    expect(mocks.confirmDialog).toHaveBeenCalledTimes(1);
  });

  it('the question is in Arabic for an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    seedDrive(2);
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    await vi.waitFor(() => expect(toastTexts()).toContain('وصلت حالتان من جوجل درايف'), WAIT);
    expect(mocks.confirmDialog.mock.calls[0]![0]).toMatchObject({
      title: 'عثرنا على حالتين في جوجل درايف',
      confirmLabel: 'استعدها',
      cancelLabel: 'ليس الآن',
    });
  });

  it('connecting looks at Drive in the very first pass (a new device gets its cases back)', async () => {
    seedDrive(1);
    startDrive(userId);
    await engineStarted();
    await afterDriveConnected('dr@example.com');
    // The first pass starts by itself (not awaited by afterDriveConnected), asks, and restores once the question is answered.
    await vi.waitFor(async () => expect(await db.cases.count()).toBe(1), WAIT);
    expect(drive.count('listCases')).toBeGreaterThan(0);
  });
});

describe('a device that already has cases', () => {
  it('brings the missing and newer ones in quietly, with one message; no question', async () => {
    await db.cases.put(makeCase('mine', 100));
    seedDrive(3);
    startDrive(userId);
    await engineStarted();
    // No question on this device, so the whole restore (and its message) happens inside the pass that is awaited.
    await backupNowDrive();
    expect(mocks.confirmDialog).not.toHaveBeenCalled();
    expect(await db.cases.count()).toBe(4);
    expect(toastTexts()).toEqual(['3 cases arrived from your Google Drive']);
  });

  it('says nothing when nothing arrived', async () => {
    await db.cases.put(makeCase('mine', 100));
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('the Settings button answers with what happened (nothing new, or how many)', async () => {
    await db.cases.put(makeCase('mine', 100));
    startDrive(userId);
    await engineStarted();
    expect(await restoreNowDrive()).toMatchObject({ restored: 0, removed: 0, unreadable: 0, manual: true });
    seedDrive(1);
    expect(await restoreNowDrive()).toMatchObject({ restored: 1 });
    expect(useDrive.getState().restore).toBeNull();
  });

  it('without a connection the button does nothing', async () => {
    expect(await restoreNowDrive()).toBeUndefined();
  });

  it('a case open in the editor waits; when the editor is closed it comes in by itself', { timeout: 20_000 }, async () => {
    await db.cases.put({ ...makeCase('c1', 5000), driveSyncedAt: 5000 });
    drive.seedCase(makeCase('c1', 8000));
    useEditor.setState({ c: makeCase('c1', 5000) });
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    expect(useDrive.getState().restoreHeld).toBe(1);
    expect((await db.cases.get('c1'))!.updatedAt).toBe(5000);

    // Closing the editor makes the app look again after a short pause (1.5 s, so the editor's own save lands first).
    useEditor.setState({ c: null });
    await vi.waitFor(() => expect(toastTexts()).toContain('1 case arrived from your Google Drive'), { timeout: 12_000 });
    await vi.waitFor(() => expect(useDrive.getState().restoreHeld).toBe(0), WAIT);
    expect((await db.cases.get('c1'))!.updatedAt).toBe(8000);
  });

  it('the screens know what is happening: restoring, with how many of how many', async () => {
    await db.cases.put(makeCase('mine', 100));
    seedDrive(2);
    drive.delay = 15;
    startDrive(userId);
    await engineStarted();
    const seen: string[] = [];
    const off = useDrive.subscribe((s) => {
      if (s.status === 'restoring') seen.push(s.restore ? `${s.restore.done}/${s.restore.total}` : 'checking');
    });
    await restoreNowDrive();
    off();
    expect(seen).toContain('checking');
    expect(seen).toContain('0/2');
    expect(seen).toContain('2/2');
    expect(useDrive.getState().status).toBe('idle');
    expect({ ...DRIVE_IDLE }.restore).toBeNull();
  });
});
