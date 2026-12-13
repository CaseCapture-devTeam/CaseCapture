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
import { RateLimited, ServerError } from './provider';
import { startDrive, stopDrive, syncNowDrive } from './lifecycle';
import { DRIVE_IDLE, useDrive } from './store';

const mocks = vi.hoisted(() => ({
  confirmDialog: vi.fn(async () => true),
  toast: vi.fn(),
  provider: { current: null as unknown },
}));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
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
const WAIT = { timeout: 8000 };
const engineStarted = () => vi.waitFor(() => expect(useDrive.getState().ready).toBe(true), WAIT);

let userId: string;
let n = 0;
let drive: FakeDrive;

beforeEach(async () => {
  userId = `drive-life-sync-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  mocks.provider.current = drive;
  mocks.confirmDialog.mockClear();
  mocks.toast.mockClear();
  resetBackgroundSession();
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  await db.kv.put({ key: AUTH_KEY, value: record() });
});
afterEach(async () => {
  stopDrive();
  useEditor.setState({ c: null, photos: [] });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('"Sync now" (one full pass, started by the dentist)', () => {
  it('without a connection it does nothing', async () => {
    await db.kv.delete(AUTH_KEY);
    startDrive(userId);
    await engineStarted();
    expect(await syncNowDrive()).toBeUndefined();
    expect(useDrive.getState().lastSync).toBeNull();
  });

  it('nothing new either way: "Up to date", and the answer is kept for the screens', async () => {
    await db.cases.put(makeCase('mine', 100));
    startDrive(userId);
    await engineStarted();
    const r = await syncNowDrive();
    expect(r).toMatchObject({ kind: 'up_to_date' });
    expect(useDrive.getState().lastSync).toEqual(r);
    expect(useDrive.getState().status).toBe('idle');
    expect(useDrive.getState().lastRestoreAt).not.toBeNull();
  });

  it('what is new in Drive comes in first (no question, no second message), then what is new here goes up: "3 cases arrived"', async () => {
    await db.cases.put(makeCase('mine', 100));
    for (let i = 1; i <= 3; i++) drive.seedCase(makeCase(`far${i}`, 5000 + i), [makePhoto(`far${i}`, 0)]);
    startDrive(userId);
    await engineStarted();
    const r = await syncNowDrive();
    expect(r).toMatchObject({ kind: 'arrived', count: 3 });
    expect(await db.cases.count()).toBe(4);
    expect(drive.cases.has('mine')).toBe(true); // and the case made here went up in the same pass
    expect(mocks.confirmDialog).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled(); // the answer is the button's own line, not a second message
  });

  it('a problem is told in plain words, and Retry (the same button) works once Google is back', async () => {
    await db.cases.put(makeCase('mine', 100));
    startDrive(userId);
    await engineStarted();
    drive.fail('listCases', () => new RateLimited('slow down'));
    expect(await syncNowDrive()).toMatchObject({ kind: 'error', reason: 'busy' });
    expect(useDrive.getState().lastSync).toMatchObject({ kind: 'error', reason: 'busy' });
    // Retry
    expect(await syncNowDrive()).toMatchObject({ kind: 'up_to_date' });
    expect(useDrive.getState().lastSync).toMatchObject({ kind: 'up_to_date' });
    drive.fail('listCases', () => new ServerError('down', 503));
    expect(await syncNowDrive()).toMatchObject({ kind: 'error', reason: 'server' });
  });

  it('offline: says so, and nothing is started', async () => {
    startDrive(userId);
    await engineStarted();
    useSession.setState({ online: false });
    const r = await syncNowDrive();
    useSession.setState({ online: true });
    expect(r).toMatchObject({ kind: 'error', reason: 'offline' });
  });

  it('a pass that is already running is not doubled: asking twice at once runs one pass at a time', async () => {
    startDrive(userId);
    await engineStarted();
    drive.delay = 10;
    await Promise.all([syncNowDrive(), syncNowDrive()]);
    expect(drive.maxInFlight).toBeLessThanOrEqual(1);
    expect(useDrive.getState().status).toBe('idle');
  });

  it('a new connection (disconnect) forgets the answer', async () => {
    startDrive(userId);
    await engineStarted();
    await syncNowDrive();
    expect(useDrive.getState().lastSync).not.toBeNull();
    stopDrive();
    expect(useDrive.getState()).toMatchObject({ lastSync: DRIVE_IDLE.lastSync });
  });
});
