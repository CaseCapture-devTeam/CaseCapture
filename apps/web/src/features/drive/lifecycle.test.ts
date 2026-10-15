import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, DRIVE_SCOPE, type LicenceClaims } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { photoWithSync } from '@/storage/photoSync';
import { AUTH_KEY, driveAuth, type DriveAuthRecord } from './auth';
import { driveAvailable } from './available';
import { KV } from './bookkeeping';
import { afterDriveConnected, backupNowDrive, disconnectDrive, reconcileDrive, startDrive, stopDrive } from './lifecycle';
import { DRIVE_IDLE, useDrive } from './store';

const trackFeature = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const licence = (driveBackup: boolean) => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup, templates: true } }) as unknown as LicenceClaims;
function setAvailable(over: { licenceDrive?: boolean; globalDrive?: boolean; clientId?: string | null } = {}) {
  useSession.setState({ licence: licence(over.licenceDrive ?? true), online: true });
  useAppConfig.setState({ config: { driveClientId: over.clientId === undefined ? 'client-1' : over.clientId, globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: over.globalDrive ?? true } } as never });
}
const record = (over: Partial<DriveAuthRecord> = {}): DriveAuthRecord => ({ refreshToken: 'r', accessToken: 'a', expiresAt: Date.now() + 3_600_000, scope: DRIVE_SCOPE, email: 'dr@example.com', connectedAt: 1, ...over });
const settle = () => new Promise((r) => setTimeout(r, 30));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `drive-life-${++n}`;
  await openUserDb(userId);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  trackFeature.mockClear();
  setAvailable();
});
afterEach(async () => {
  stopDrive();
  vi.unstubAllGlobals();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('driveAvailable', () => {
  const global = { ...DEFAULT_GLOBAL_FEATURES };
  it('needs the plan feature, the global switch and a client id', () => {
    expect(driveAvailable({ licence: licence(true), global, clientId: 'x' })).toBe(true);
    expect(driveAvailable({ licence: licence(false), global, clientId: 'x' })).toBe(false);
    expect(driveAvailable({ licence: licence(true), global: { ...global, driveBackup: false }, clientId: 'x' })).toBe(false);
    expect(driveAvailable({ licence: licence(true), global, clientId: null })).toBe(false);
    expect(driveAvailable({ licence: licence(true), global, clientId: undefined })).toBe(false);
    expect(driveAvailable({ licence: null, global, clientId: 'x' })).toBe(false);
  });
});

describe('startDrive / stopDrive', () => {
  it('not available: the status is off and nothing runs', async () => {
    setAvailable({ globalDrive: false });
    await db.kv.put({ key: AUTH_KEY, value: record() });
    startDrive(userId);
    await settle();
    expect(useDrive.getState()).toMatchObject({ status: 'off', ready: true });
  });

  it('available but not connected: disconnected', async () => {
    startDrive(userId);
    expect(useDrive.getState().ready).toBe(false);
    await settle();
    expect(useDrive.getState()).toMatchObject({ status: 'disconnected', ready: true, email: null });
  });

  it('connected: the engine starts, the account email is known, and "back up now" runs a pass without throwing', async () => {
    await db.kv.put({ key: AUTH_KEY, value: record() });
    startDrive(userId);
    await settle();
    expect(useDrive.getState()).toMatchObject({ status: 'idle', ready: true, email: 'dr@example.com' });
    await expect(backupNowDrive()).resolves.toBeUndefined();
  });

  it('a connection Google no longer accepts shows as "reconnect needed" and runs no engine', async () => {
    await db.kv.put({ key: AUTH_KEY, value: record({ revoked: true }) });
    startDrive(userId);
    await settle();
    expect(useDrive.getState()).toMatchObject({ status: 'error_auth', email: 'dr@example.com' });
  });

  it('follows the owner switches and the licence while running', async () => {
    await db.kv.put({ key: AUTH_KEY, value: record() });
    startDrive(userId);
    await settle();
    expect(useDrive.getState().status).toBe('idle');
    useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: false } } as never });
    await settle();
    expect(useDrive.getState().status).toBe('off');
    useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
    await settle();
    expect(useDrive.getState().status).toBe('idle');
    useSession.setState({ licence: licence(false) });
    await settle();
    expect(useDrive.getState().status).toBe('off');
  });

  it('logout / account switch resets everything the screens know', async () => {
    await db.kv.put({ key: AUTH_KEY, value: record() });
    startDrive(userId);
    await settle();
    stopDrive();
    expect(useDrive.getState()).toMatchObject({ ...DRIVE_IDLE });
    // Safe to call again, and a late reconcile does nothing.
    stopDrive();
    await reconcileDrive();
    expect(useDrive.getState().status).toBe('off');
  });

  it('starting again for the same dentist is a no-op', async () => {
    startDrive(userId);
    startDrive(userId);
    await settle();
    expect(useDrive.getState().status).toBe('disconnected');
  });
});

describe('disconnect and connect', () => {
  it('disconnect stops the engine, removes the sign-in and leaves other data', async () => {
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await db.kv.put({ key: 'settings', value: { doctor: 'Dr' } });
    startDrive(userId);
    await settle();
    await disconnectDrive();
    expect(useDrive.getState().status).toBe('disconnected');
    expect(await db.kv.get(AUTH_KEY)).toBeUndefined();
    expect(await db.kv.get('settings')).toBeDefined();
    expect(await driveAuth.readRecord()).toBeNull();
  });

  it('a finished connection starts the engine, remembers the account, counts the feature ONCE, and starts deletion notes from now', async () => {
    startDrive(userId);
    await settle();
    expect(useDrive.getState().status).toBe('disconnected');
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('dr@example.com');
    expect(useDrive.getState().status).toMatch(/idle|backing_up/);
    expect((await db.kv.get(KV.account))!.value).toBe('dr@example.com');
    expect(typeof (await db.kv.get(KV.lastTombstoneAt))!.value).toBe('number');
    expect(trackFeature).toHaveBeenCalledWith('drive_backup');
    await afterDriveConnected('dr@example.com');
    expect(trackFeature).toHaveBeenCalledTimes(1);
  });

  it('connecting a DIFFERENT Google account forgets which cases were already copied', async () => {
    await db.kv.put({ key: KV.account, value: 'old@example.com' });
    await db.cases.put({ id: 'c1', updatedAt: 5, driveSyncedAt: 5, driveFolderId: 'folder' } as never);
    await db.photos.put({ id: 'p1', caseId: 'c1', driveFileId: 'f', driveSyncedAt: 4, driveSig: 's' } as never);
    await db.kv.put({ key: `${KV.libraryHash}`, value: 'h' });
    await db.kv.put({ key: 'drive.id.root', value: 'x' });
    startDrive(userId);
    await settle();
    await db.kv.put({ key: AUTH_KEY, value: record({ email: 'new@example.com' }) });
    await afterDriveConnected('new@example.com');
    expect(await db.cases.get('c1')).toMatchObject({ driveSyncedAt: null, driveFolderId: null });
    expect(await photoWithSync(db, 'p1')).toMatchObject({ driveFileId: null, driveSyncedAt: null, driveSig: null });
    expect(await db.kv.get(KV.libraryHash)).toBeUndefined();
    expect((await db.kv.get('drive.id.root'))?.value).not.toBe('x');
    expect((await db.kv.get(KV.account))!.value).toBe('new@example.com');
  });

  it('reconnecting the SAME account keeps what is already copied', async () => {
    await db.kv.put({ key: KV.account, value: 'Dr@Example.com' });
    await db.cases.put({ id: 'c1', updatedAt: 5, driveSyncedAt: 5, driveFolderId: 'folder' } as never);
    startDrive(userId);
    await settle();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('dr@example.com');
    expect(await db.cases.get('c1')).toMatchObject({ driveSyncedAt: 5, driveFolderId: 'folder' });
  });
});
