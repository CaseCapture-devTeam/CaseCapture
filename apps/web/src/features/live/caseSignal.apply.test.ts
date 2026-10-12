import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { tombstoneId, type CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { makeCase } from '@/features/drive/fakeDrive';
import { applyCaseSignal, type ApplyDeps, type CaseSignalMessage } from './caseSignal';

/**
 * RECEIVING the removal signal: the other device's removal is applied at once, by the same rules the Drive pass uses (the later trash action wins; a deletion
 * note beats any copy), the open editor lets go with the usual notice, and what the signal cannot decide is left to Drive.
 */
const mocks = vi.hoisted(() => ({ toast: vi.fn(), look: vi.fn(), call: vi.fn(), fetch: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), confirmDialog: vi.fn(async () => true), toast: mocks.toast }));
vi.mock('@/features/drive/beat', async (orig) => ({ ...(await orig<typeof import('@/features/drive/beat')>()), lookAtDriveNow: mocks.look }));
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: mocks.call }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
const OTHER = '9a8b7c6d-1111-4222-8333-444455556666';

let userId: string;
let n = 0;
let open: string | null;
let gone: Array<[string, string]>;

const deps = (over: Partial<ApplyDeps> = {}): ApplyDeps => ({
  db,
  isOpen: (id) => id === open,
  onOpenGone: (id, why) => void gone.push([id, why]),
  lookAtDrive: () => void mocks.look({ ifOlderThanMs: 1000, why: 'signal' }),
  selfDevice: () => 'me-device-1',
  ...over,
});
const msg = (action: CaseSignalMessage['action'], at: number, over: Partial<CaseSignalMessage> = {}): CaseSignalMessage => ({ type: 'case', code: CODE, action, at, ...over });
const put = (over: Partial<CaseRecord> = {}) => db.cases.put({ ...makeCase('c1', 5000), syncId: CODE, driveSyncedAt: 5000, ...over });

beforeEach(async () => {
  userId = `case-signal-apply-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  open = null;
  gone = [];
  mocks.toast.mockClear();
  mocks.look.mockReset();
  mocks.call.mockReset();
  mocks.fetch.mockReset();
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle', missing: false });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('trashed', () => {
  it('puts the case in this device\'s trash with the signal time, leaves its content and Drive stamps alone, and asks for one look at Drive', async () => {
    await put();
    expect(await applyCaseSignal(msg('trashed', 7000), deps())).toBe('applied');
    const row = (await db.cases.get('c1'))!;
    expect(row).toMatchObject({ deletedAt: 7000, trashAct: { at: 7000, on: true }, updatedAt: 5000, driveSyncedAt: 5000 });
    expect(mocks.look).toHaveBeenCalledTimes(1);
    expect(mocks.look).toHaveBeenCalledWith({ ifOlderThanMs: 1000, why: 'signal' });
  });

  it('a signal older than this device\'s own trash action is ignored, and so is one at the same time', async () => {
    await put({ deletedAt: null, trashAct: { at: 9000, on: false } });
    expect(await applyCaseSignal(msg('trashed', 8000), deps())).toBe('ignored');
    expect(await applyCaseSignal(msg('trashed', 9000), deps())).toBe('ignored');
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, trashAct: { at: 9000, on: false } });
    expect(mocks.look).not.toHaveBeenCalled();
  });

  it('a case that is open in the editor lets go through onOpenGone (once); one that is not open does not', async () => {
    await put();
    await put({ id: 'c2', syncId: OTHER });
    open = 'c1';
    await applyCaseSignal(msg('trashed', 7000), deps());
    expect(gone).toEqual([['c1', 'trashed']]);
    await applyCaseSignal(msg('trashed', 7000), deps()); // the same signal again
    expect(gone).toEqual([['c1', 'trashed']]);
    await applyCaseSignal(msg('trashed', 7100, { code: OTHER }), deps());
    expect(gone).toEqual([['c1', 'trashed']]);
  });
});

describe('restored', () => {
  it('brings the case back when the signal is newer than this device\'s trash action', async () => {
    await put({ deletedAt: 7000, trashAct: { at: 7000, on: true } });
    expect(await applyCaseSignal(msg('restored', 8000), deps())).toBe('applied');
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, trashAct: { at: 8000, on: false }, updatedAt: 5000 });
    expect(mocks.look).toHaveBeenCalledTimes(1);
  });

  it('is ignored when this device trashed it later', async () => {
    await put({ deletedAt: 9500, trashAct: { at: 9500, on: true } });
    expect(await applyCaseSignal(msg('restored', 8000), deps()), 'older').toBe('ignored');
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: 9500, trashAct: { at: 9500, on: true } });
  });

  it('a case from before the stamp existed (in the trash, no trashAct) is brought back too', async () => {
    await put({ deletedAt: 4000 });
    expect(await applyCaseSignal(msg('restored', 8000), deps())).toBe('applied');
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, trashAct: { at: 8000, on: false } });
  });
});

describe('deleted', () => {
  it('removes the case, its photos and versions, keeps a deletion note with the signal time, and tells the open editor', async () => {
    await put();
    await db.photos.put({ id: 'p1', caseId: 'c1', createdAt: 1, updatedAt: 1 } as never);
    await db.snapshots.put({ id: 's1', caseId: 'c1', at: 1, label: 'v', data: makeCase('c1') } as never);
    open = 'c1';
    expect(await applyCaseSignal(msg('deleted', 9000), deps())).toBe('applied');
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(await db.photos.where('caseId').equals('c1').count()).toBe(0);
    expect(await db.snapshots.where('caseId').equals('c1').count()).toBe(0);
    expect(await db.tombstones.get(tombstoneId('case', 'c1'))).toMatchObject({ kind: 'case', refId: 'c1', at: 9000 });
    expect(gone).toEqual([['c1', 'deleted']]);
    expect(mocks.look).toHaveBeenCalledTimes(1);
  });

  it('a case the dentist brought back from a file after the deletion time stays', async () => {
    await put({ revivedAt: 9500 });
    expect(await applyCaseSignal(msg('deleted', 9000), deps())).toBe('ignored');
    expect(await db.cases.get('c1')).toBeDefined();
    expect(mocks.look).not.toHaveBeenCalled();
  });

  it('twice: the second time changes nothing', async () => {
    await put();
    expect(await applyCaseSignal(msg('deleted', 9000), deps())).toBe('applied');
    expect(await applyCaseSignal(msg('deleted', 9000), deps())).toBe('ignored');
    expect(await db.tombstones.count()).toBe(1);
    expect(mocks.look).toHaveBeenCalledTimes(1);
  });
});

describe('what it ignores', () => {
  it('a code that matches no case here: nothing changes and no look is asked for', async () => {
    await put();
    for (const action of ['trashed', 'restored', 'deleted'] as const) expect(await applyCaseSignal(msg(action, 9000, { code: OTHER }), deps())).toBe('ignored');
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, updatedAt: 5000 });
    expect(await db.tombstones.count()).toBe(0);
    expect(mocks.look).not.toHaveBeenCalled();
  });

  it('this device\'s own echo (from = its own device id)', async () => {
    await put();
    expect(await applyCaseSignal(msg('trashed', 7000, { from: 'me-device-1' }), deps())).toBe('ignored');
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null });
    expect(await applyCaseSignal(msg('trashed', 7000, { from: 'other-device' }), deps())).toBe('applied');
  });

  it('signals that arrive out of order end in the state of the later action', async () => {
    await put();
    await applyCaseSignal(msg('restored', 8000), deps());
    expect(await applyCaseSignal(msg('trashed', 7000), deps())).toBe('ignored');
    expect(await db.cases.get('c1')).toMatchObject({ deletedAt: null, trashAct: { at: 8000, on: false } });
  });

  it('the same signal twice changes nothing the second time (no second look, no second notice)', async () => {
    await put();
    open = 'c1';
    expect(await applyCaseSignal(msg('trashed', 7000), deps())).toBe('applied');
    const after = await db.cases.get('c1');
    expect(await applyCaseSignal(msg('trashed', 7000), deps())).toBe('ignored');
    expect(await db.cases.get('c1')).toEqual(after);
    expect(mocks.look).toHaveBeenCalledTimes(1);
    expect(gone).toHaveLength(1);
  });
});

describe('with the real editor and notices', () => {
  it('trashed while open: the editor lets go without saving the typing, and one notice says so', async () => {
    await put({ driveSyncedAt: 5000 });
    // The app has these loaded long before a signal comes; load them first so the typing below is still waiting for its autosave when the signal arrives.
    await Promise.all([import('@/features/drive/lifecycle'), import('@/features/drive/restore'), import('@/features/team/device')]);
    await useEditor.getState().open('c1');
    useEditor.getState().update((d) => void (d.patient.name = 'Typed just now'));
    // Default dependencies: the real editor store and the real lifecycle notice.
    expect(await applyCaseSignal(msg('trashed', 7000))).toBe('applied');
    expect(useEditor.getState()).toMatchObject({ c: null, missing: true, past: [], future: [], save: 'idle' });
    expect(mocks.toast.mock.calls.map((c) => String(c[0]))).toEqual(['This case was moved to the trash on your other device.']);
    await new Promise((r) => setTimeout(r, 900));
    const row = (await db.cases.get('c1'))!;
    expect(row.patient.name).not.toBe('Typed just now');
    expect(row).toMatchObject({ deletedAt: 7000, updatedAt: 5000 });
    expect(mocks.look).toHaveBeenCalledWith({ ifOlderThanMs: 1000, why: 'signal' });
  });

  it('deleted while open: the case is gone, the editor says so once', async () => {
    await put();
    await useEditor.getState().open('c1');
    expect(await applyCaseSignal(msg('deleted', 9000))).toBe('applied');
    expect(await db.cases.get('c1')).toBeUndefined();
    expect(useEditor.getState()).toMatchObject({ c: null, missing: true });
    expect(mocks.toast.mock.calls.map((c) => String(c[0]))).toEqual(['This case was removed on your other device.']);
  });
});

describe('privacy', () => {
  it('applying a signal sends nothing anywhere', async () => {
    await put();
    await applyCaseSignal(msg('trashed', 7000), deps());
    await applyCaseSignal(msg('deleted', 9000), deps());
    expect(mocks.call).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
