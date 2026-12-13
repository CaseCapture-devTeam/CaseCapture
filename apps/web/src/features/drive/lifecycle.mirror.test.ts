import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, DRIVE_SCOPE, type LicenceClaims } from '@casecapture/shared';
import { api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { AUTH_KEY, type DriveAuthRecord } from './auth';
import { REPORTED_KEY } from './account';
import { afterDriveConnected, disconnectDrive, startDrive, stopDrive } from './lifecycle';
import { readOffer } from './offer';
import { useDrive } from './store';

/** The account-mirror parts of the Drive lifecycle: a confirmed restore after "Your cases are in your Google Drive", and what the account is told. */

const engines = vi.hoisted(() => ({
  made: [] as { start: () => void; stop: () => void; runNow: ReturnType<typeof vi.fn>; restoreNow: ReturnType<typeof vi.fn> }[],
  /** What a restore does when the engine is asked for one (a test can hold it open, or make it fail). */
  restore: async (): Promise<void> => undefined,
}));
vi.mock('./engine', () => ({
  createDriveEngine: () => {
    const e = {
      start: vi.fn(),
      stop: vi.fn(),
      runNow: vi.fn(async () => undefined),
      restoreNow: vi.fn(() => engines.restore()),
      runPass: vi.fn(async () => undefined),
      checkRestore: vi.fn(async () => undefined),
      declineOffer: vi.fn(),
      heldCases: () => [],
      lookOnForeground: () => false,
      schedule: vi.fn(),
      status: () => ({}),
      refreshPending: vi.fn(async () => undefined),
    };
    engines.made.push(e as never);
    return e;
  },
}));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const licence = { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } } as unknown as LicenceClaims;
const record = (over: Partial<DriveAuthRecord> = {}): DriveAuthRecord => ({ refreshToken: 'r', accessToken: 'a', expiresAt: Date.now() + 3_600_000, scope: DRIVE_SCOPE, email: 'cases@example.com', connectedAt: 1, ...over });
const settle = () => new Promise((r) => setTimeout(r, 40));

let userId: string;
let n = 0;
let setHint: ReturnType<typeof vi.spyOn>;
let clearHint: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  userId = `drive-mirror-life-${++n}`;
  await openUserDb(userId);
  engines.made.length = 0;
  engines.restore = async () => undefined;
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  useSession.setState({ licence, online: true, user: { id: userId, driveConnectedAt: null, driveAccountHint: null } as never, status: 'signedIn' });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  setHint = vi.spyOn(api, 'setDriveHint').mockResolvedValue({ ok: true });
  clearHint = vi.spyOn(api, 'clearDriveHint').mockResolvedValue({ ok: true });
});
afterEach(async () => {
  stopDrive();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('connecting from "Your cases are in your Google Drive"', () => {
  it('a confirmed restore: the cases come in at once, with no "Restore them?" question and no plain pass on top', async () => {
    startDrive(userId);
    await settle();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('cases@example.com', { restore: true });
    await settle();
    const engine = engines.made.at(-1)!;
    expect(engine.restoreNow).toHaveBeenCalledTimes(1);
    expect(engine.runNow).not.toHaveBeenCalled();
  });

  it('an ordinary connect only runs a pass (the first pass asks the usual question on an empty device)', async () => {
    startDrive(userId);
    await settle();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('cases@example.com');
    await settle();
    const engine = engines.made.at(-1)!;
    expect(engine.runNow).toHaveBeenCalledTimes(1);
    expect(engine.restoreNow).not.toHaveBeenCalled();
  });

  it('the return page can finish BEFORE the app has started the engine: the wish waits and the engine takes it exactly once', async () => {
    await db.kv.put({ key: AUTH_KEY, value: record() });
    // No engine yet (Root has not started the backup).
    await afterDriveConnected('cases@example.com', { restore: true });
    expect(engines.made).toHaveLength(0);
    startDrive(userId);
    await settle();
    expect(engines.made).toHaveLength(1);
    expect(engines.made[0]!.restoreNow).toHaveBeenCalledTimes(1);
    // A later start (licence change, sign-in again) does not repeat it.
    stopDrive();
    startDrive(userId);
    await settle();
    expect(engines.made[1]!.restoreNow).not.toHaveBeenCalled();
  });

  it('a wish that was never taken is forgotten when the dentist leaves', async () => {
    await afterDriveConnected('cases@example.com', { restore: true });
    startDrive(userId);
    stopDrive();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    startDrive(userId);
    await settle();
    expect(engines.made.at(-1)!.restoreNow).not.toHaveBeenCalled();
  });
});

describe('"a confirmed restore is pending" (what Home reads to say "Bringing your cases")', () => {
  const held = () => {
    let release: () => void = () => undefined;
    engines.restore = () => new Promise<void>((r) => (release = r));
    return () => release();
  };

  it('is true from the moment the dentist is back from Google until the restore has ended, then false', async () => {
    const release = held();
    startDrive(userId);
    await settle();
    expect(useDrive.getState().restoreWanted).toBe(false);
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('cases@example.com', { restore: true });
    expect(useDrive.getState().restoreWanted).toBe(true);
    await settle();
    expect(useDrive.getState().restoreWanted).toBe(true); // the restore is still running
    release();
    await settle();
    expect(useDrive.getState().restoreWanted).toBe(false);
  });

  it('is false again even when the restore fails (offline, Google trouble), so Home never waits for ever', async () => {
    engines.restore = async () => {
      throw new Error('offline');
    };
    startDrive(userId);
    await settle();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('cases@example.com', { restore: true });
    await settle();
    expect(useDrive.getState().restoreWanted).toBe(false);
  });

  it('is never set by an ordinary connect', async () => {
    startDrive(userId);
    await settle();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('cases@example.com');
    expect(useDrive.getState().restoreWanted).toBe(false);
  });

  it('survives the start of the backup when the return page finished first, and ends with the restore', async () => {
    const release = held();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('cases@example.com', { restore: true });
    expect(useDrive.getState().restoreWanted).toBe(true);
    startDrive(userId);
    expect(useDrive.getState().restoreWanted).toBe(true); // the start resets the store, but not this wish
    await settle();
    expect(useDrive.getState().restoreWanted).toBe(true);
    release();
    await settle();
    expect(useDrive.getState().restoreWanted).toBe(false);
  });

  it('is forgotten when the dentist leaves, or when there turns out to be no connection', async () => {
    held();
    await afterDriveConnected('cases@example.com', { restore: true });
    startDrive(userId); // no saved connection: nothing can be restored
    await settle();
    expect(useDrive.getState().restoreWanted).toBe(false);
    stopDrive();
    expect(useDrive.getState().restoreWanted).toBe(false);
  });
});

describe('what the account is told about Google Drive', () => {
  it('after any successful connect the account learns the Google e-mail, and the session shows it', async () => {
    startDrive(userId);
    await db.kv.put({ key: AUTH_KEY, value: record() });
    await afterDriveConnected('cases@example.com');
    await settle();
    expect(setHint).toHaveBeenCalledWith('cases@example.com');
    expect(useSession.getState().user).toMatchObject({ driveAccountHint: 'cases@example.com' });
    expect(useSession.getState().user?.driveConnectedAt).toBeTruthy();
    expect((await db.kv.get(REPORTED_KEY))?.value).toBeTypeOf('number');
  });

  it('is told nothing when Google gave no e-mail', async () => {
    await afterDriveConnected(null);
    expect(setHint).not.toHaveBeenCalled();
  });

  it('a device that was already connected before this version tells the account ONCE; offline it tries again at the next start', async () => {
    await db.kv.put({ key: AUTH_KEY, value: record() });
    setHint.mockRejectedValueOnce(new Error('offline'));
    startDrive(userId);
    await settle();
    expect(setHint).toHaveBeenCalledTimes(1);
    expect(await db.kv.get(REPORTED_KEY)).toBeUndefined();
    stopDrive();
    startDrive(userId);
    await settle();
    expect(setHint).toHaveBeenCalledTimes(2);
    expect((await db.kv.get(REPORTED_KEY))?.value).toBeTypeOf('number');
    stopDrive();
    startDrive(userId);
    await settle();
    expect(setHint).toHaveBeenCalledTimes(2);
  });

  it('the note is device-only: it never goes into a backup or the Drive library', async () => {
    const { isDeviceOnlyKey } = await import('@/storage/backup');
    expect(isDeviceOnlyKey(REPORTED_KEY)).toBe(true);
    expect(isDeviceOnlyKey('mirror.meta')).toBe(true);
    expect(isDeviceOnlyKey('mirror.before')).toBe(true);
  });
});

describe('disconnecting', () => {
  const signedInWithHint = () =>
    useSession.setState({ user: { id: userId, driveConnectedAt: '2026-10-01T00:00:00.000Z', driveAccountHint: 'cases@example.com' } as never });

  it('a plain disconnect leaves the account\'s note alone and marks this device as asked (no "Your cases are in your Google Drive" here)', async () => {
    signedInWithHint();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    startDrive(userId);
    await settle();
    await disconnectDrive();
    expect(clearHint).not.toHaveBeenCalled();
    expect(useSession.getState().user).toMatchObject({ driveAccountHint: 'cases@example.com' });
    expect((await readOffer()).mirrorAt).toBeTypeOf('number');
    expect(await db.kv.get(AUTH_KEY)).toBeUndefined();
  });

  it('"Also stop asking on my other devices" clears the account\'s note too', async () => {
    signedInWithHint();
    await db.kv.put({ key: AUTH_KEY, value: record() });
    startDrive(userId);
    await settle();
    await disconnectDrive({ forgetAccount: true });
    expect(clearHint).toHaveBeenCalledTimes(1);
    expect(useSession.getState().user).toMatchObject({ driveAccountHint: null, driveConnectedAt: null });
  });
});
