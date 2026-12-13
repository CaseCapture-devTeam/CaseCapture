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
import { backupNowDrive, startDrive, stopDrive, updateOpenCaseNow } from './lifecycle';
import { useDrive } from './store';

/**
 * An OPEN case catches up with the newer copy from the other device: by itself when it is safe and the moment is right, otherwise held (and the bar says so),
 * and never by itself when both devices changed it. The real engine, restore and editor store run; Google is the in-memory Drive; the page's calm moment is
 * set by the test (its judgement is tested on its own in moment.test.ts).
 */
const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  provider: { current: null as unknown },
  calm: { on: false },
}));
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
vi.mock('./moment', async (orig) => {
  const m = await orig<typeof import('./moment')>();
  return {
    ...m,
    readMoment: (unsaved: boolean) => ({ unsaved, fieldFocused: false, overlayOpen: false, pointerDown: false, dragging: false, idleMs: mocks.calm.on ? 10_000 : 0 }),
  };
});

const licence = () => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } }) as unknown as LicenceClaims;
const record = (): DriveAuthRecord => ({ refreshToken: 'r', accessToken: 'a', expiresAt: Date.now() + 3_600_000, scope: DRIVE_SCOPE, email: 'dr@example.com', connectedAt: 1 });
const WAIT = { timeout: 8000 };
const engineStarted = () => vi.waitFor(() => expect(useDrive.getState().ready).toBe(true), WAIT);
const toastTexts = () => mocks.toast.mock.calls.map((c) => String(c[0]));

let userId: string;
let n = 0;
let drive: FakeDrive;

/** A case with a patient name, so "which copy is open" can be read from the editor. */
const named = (id: string, at: number, name: string, over: Partial<CaseRecord> = {}): CaseRecord => {
  const c = makeCase(id, at, over);
  return { ...c, patient: { ...c.patient, name } };
};
const openName = () => useEditor.getState().c?.patient.name;

beforeEach(async () => {
  userId = `drive-catchup-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  mocks.provider.current = drive;
  mocks.toast.mockClear();
  mocks.calm.on = false;
  resetBackgroundSession();
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  await db.kv.put({ key: AUTH_KEY, value: record() });
});
afterEach(async () => {
  stopDrive();
  useEditor.getState().close();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

/** This device is in step with Drive at 5000 and the case is open in the editor; the other device saved a newer copy (8000). */
async function openBehind(over: { localAt?: number; syncedAt?: number; remoteAt?: number } = {}) {
  await db.cases.put({ ...named('c1', over.localAt ?? 5000, 'Old name'), driveSyncedAt: over.syncedAt ?? 5000 });
  drive.seedCase(named('c1', over.remoteAt ?? 8000, 'New name'));
  await useEditor.getState().open('c1');
  expect(openName()).toBe('Old name');
  // The undo history of the open case: an old state in it must never come back over the other device's work.
  useEditor.setState({ past: [named('c1', 4000, 'Older name')], future: [named('c1', 4500, 'Redo name')] });
  startDrive(userId);
  await engineStarted();
}

describe('safe case (nothing of its own waiting on this device)', () => {
  it('at a calm moment the newer copy comes in now, the open editor shows it, the undo history is cleared, and one notice says so', async () => {
    await openBehind();
    mocks.calm.on = true;
    await backupNowDrive();
    await vi.waitFor(() => expect(openName()).toBe('New name'), WAIT);
    expect(useEditor.getState()).toMatchObject({ past: [], future: [], save: 'saved' });
    expect(useEditor.getState().c?.updatedAt).toBe(8000);
    expect((await db.cases.get('c1'))!.updatedAt).toBe(8000);
    await vi.waitFor(() => expect(toastTexts()).toEqual(['Updated from your other device']), WAIT);
    expect(mocks.toast.mock.calls[0]![1]).toMatchObject({ tone: 'ok' });
    expect(useDrive.getState()).toMatchObject({ restoreHeld: 0, restoreHeldIds: [] });
    // It came in; it is not sent back.
    await backupNowDrive();
    expect(drive.count('putCase:c1')).toBe(0);
    expect(toastTexts()).toEqual(['Updated from your other device']);
  });

  it('the same in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await openBehind();
    mocks.calm.on = true;
    await backupNowDrive();
    await vi.waitFor(() => expect(toastTexts()).toEqual(['تم التحديث من جهازك الآخر']), WAIT);
  });

  it('at a wrong moment it is held (the editor keeps the dentist\'s copy, the bar can say so), and it is not sent over the newer copy', async () => {
    await openBehind();
    await backupNowDrive();
    expect(openName()).toBe('Old name');
    expect(useEditor.getState().past).toHaveLength(1);
    expect(useDrive.getState()).toMatchObject({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: [] });
    expect(toastTexts()).toEqual([]);
    expect(drive.count('putCase:c1')).toBe(0);
    expect((await db.cases.get('c1'))!.updatedAt).toBe(5000);
  });

  it('typing that is not saved yet is never a calm moment, even when the dentist has not touched the screen', async () => {
    await openBehind();
    mocks.calm.on = true;
    useEditor.setState({ save: 'saving' });
    await backupNowDrive();
    expect(useDrive.getState().restoreHeldIds).toEqual(['c1']);
    expect(openName()).toBe('Old name');
  });

  it('a held copy comes in by itself when the moment turns right (a light check about every second, no new look until then)', async () => {
    await openBehind();
    await backupNowDrive();
    expect(useDrive.getState().restoreHeldIds).toEqual(['c1']);
    const listed = drive.count('listCases');
    await new Promise((r) => setTimeout(r, 1500));
    expect(drive.count('listCases')).toBe(listed); // waiting costs nothing at Google
    mocks.calm.on = true;
    await vi.waitFor(() => expect(openName()).toBe('New name'), WAIT);
    expect(useEditor.getState().past).toEqual([]);
    await vi.waitFor(() => expect(toastTexts()).toEqual(['Updated from your other device']), WAIT);
    await vi.waitFor(() => expect(useDrive.getState().restoreHeld).toBe(0), WAIT);
  });

  it('"Update now" brings it in whatever the moment, saving what was typed first (which then makes it a both-changed case: this device\'s copy is kept as a version)', async () => {
    // The other device's copy is newer than anything typed now (real clocks: the typed save is stamped "now").
    await openBehind({ remoteAt: Date.now() + 3_600_000 });
    await backupNowDrive();
    expect(useDrive.getState().restoreHeldIds).toEqual(['c1']);
    // The dentist types something, then taps "Update now" straight away.
    useEditor.getState().update((d) => void (d.patient.name = 'Typed name'));
    expect(useEditor.getState().save).toBe('saving');
    expect(await updateOpenCaseNow('c1')).toBe(true);
    await vi.waitFor(() => expect(openName()).toBe('New name'), WAIT);
    const versions = await db.snapshots.where('caseId').equals('c1').toArray();
    expect(versions.map((v) => v.label)).toEqual(["This device's version, replaced by a newer copy"]);
    expect((versions[0]!.data as CaseRecord).patient.name).toBe('Typed name');
    expect(toastTexts()).toEqual(['Updated from your other device']);
    expect(useDrive.getState().restoreHeld).toBe(0);
  });

  it('"Update now" without typing is the plain safe update (no version needed)', async () => {
    await openBehind();
    await backupNowDrive();
    expect(await updateOpenCaseNow('c1')).toBe(true);
    await vi.waitFor(() => expect(openName()).toBe('New name'), WAIT);
    expect(await db.snapshots.where('caseId').equals('c1').count()).toBe(0);
    expect(useEditor.getState()).toMatchObject({ past: [], future: [] });
  });
});

describe('both devices changed the case', () => {
  it('is never applied by itself while open, even at a calm moment: it stays held as a both-changed case and this device\'s copy is not sent over it', async () => {
    await openBehind({ localAt: 6000, syncedAt: 5000 });
    mocks.calm.on = true;
    await backupNowDrive();
    expect(useDrive.getState()).toMatchObject({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: ['c1'] });
    expect(openName()).toBe('Old name');
    // The check that waits for a calm moment does not run for it, and another look still holds it.
    await new Promise((r) => setTimeout(r, 1500));
    await backupNowDrive();
    expect(openName()).toBe('Old name');
    expect(useDrive.getState().restoreHeldConflict).toEqual(['c1']);
    expect(drive.count('putCase:c1')).toBe(0);
    expect(toastTexts()).toEqual([]);
  });

  it('"Update now" goes through the existing conflict path: this device\'s copy is kept as a saved version, the editor loads the other copy', async () => {
    await openBehind({ localAt: 6000, syncedAt: 5000 });
    await backupNowDrive();
    expect(useDrive.getState().restoreHeldConflict).toEqual(['c1']);
    expect(await updateOpenCaseNow('c1')).toBe(true);
    await vi.waitFor(() => expect(openName()).toBe('New name'), WAIT);
    const versions = await db.snapshots.where('caseId').equals('c1').toArray();
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ label: "This device's version, replaced by a newer copy" });
    expect((versions[0]!.data as CaseRecord).patient.name).toBe('Old name');
    expect(useEditor.getState()).toMatchObject({ past: [], future: [] });
    expect(toastTexts()).toEqual(['Updated from your other device']);
    expect(useDrive.getState()).toMatchObject({ restoreHeld: 0, restoreHeldConflict: [] });
  });
});

describe('a case that is not open', () => {
  it('keeps today\'s behaviour: it comes in, with the usual notice, whatever the moment', async () => {
    await db.cases.put({ ...named('c1', 5000, 'Old name'), driveSyncedAt: 5000 });
    drive.seedCase(named('c1', 8000, 'New name'));
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    expect((await db.cases.get('c1'))!.patient.name).toBe('New name');
    expect(toastTexts()).toEqual(['1 case arrived from your Google Drive']);
    expect(useDrive.getState().restoreHeld).toBe(0);
  });

  it('another case open in the editor does not hold it', async () => {
    await db.cases.put({ ...named('c1', 5000, 'Old name'), driveSyncedAt: 5000 });
    await db.cases.put(named('other', 100, 'Other'));
    drive.seedCase(named('c1', 8000, 'New name'));
    await useEditor.getState().open('other');
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    expect((await db.cases.get('c1'))!.patient.name).toBe('New name');
    expect(openName()).toBe('Other');
    expect(toastTexts()).toEqual(['1 case arrived from your Google Drive']);
  });
});

describe('opening a case looks at Drive first', () => {
  it('asks for a quiet look when Drive was not looked at in the last 20 seconds, and not again within 20 seconds', async () => {
    await db.cases.put({ ...named('c1', 5000, 'One'), driveSyncedAt: 5000 });
    await db.cases.put({ ...named('c2', 5000, 'Two'), driveSyncedAt: 5000 });
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    const real = Date.now.bind(Date);
    let offset = 0;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + offset);
    try {
      const base = drive.count('listCases');
      // Just looked: opening a case adds no look.
      await useEditor.getState().open('c1');
      await new Promise((r) => setTimeout(r, 150));
      expect(drive.count('listCases')).toBe(base);
      // 25 seconds later another case is opened: a look.
      offset = 25_000;
      await useEditor.getState().open('c2');
      await vi.waitFor(() => expect(drive.count('listCases')).toBe(base + 1), WAIT);
      // ...and it counts: opening the first again right away does not look again.
      useEditor.getState().close();
      await useEditor.getState().open('c1');
      await new Promise((r) => setTimeout(r, 150));
      expect(drive.count('listCases')).toBe(base + 1);
    } finally {
      spy.mockRestore();
    }
  });

  it('a case that was behind updates within seconds of being opened (the look finds a newer copy and the calm moment applies it)', async () => {
    await db.cases.put({ ...named('c1', 5000, 'Old name'), driveSyncedAt: 5000 });
    startDrive(userId);
    await engineStarted();
    await backupNowDrive();
    drive.seedCase(named('c1', 8000, 'New name'));
    const real = Date.now.bind(Date);
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + 30_000);
    try {
      mocks.calm.on = true;
      await useEditor.getState().open('c1');
      await vi.waitFor(() => expect(openName()).toBe('New name'), WAIT);
      await vi.waitFor(() => expect(toastTexts()).toEqual(['Updated from your other device']), WAIT);
    } finally {
      spy.mockRestore();
    }
  });
});
