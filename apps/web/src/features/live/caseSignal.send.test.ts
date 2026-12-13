import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { caseSignalSchema } from '@casecapture/shared';
import { tombstoneId } from '@/domain/types';
import { db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { blankCase, deleteCaseForever, emptyTrash, purgeTrash, restoreCase, restoreCases, trashCase, trashCases } from '@/features/cases/repo';
import { signalCase } from './caseSignal';

/**
 * SENDING the removal signal: the case actions tell the server "this case code, this action, this time" and nothing else, without ever holding the action up.
 */
const mocks = vi.hoisted(() => ({ call: vi.fn(), deviceId: vi.fn() }));
vi.mock('@/features/auth/api', async (orig) => ({ ...(await orig<typeof import('@/features/auth/api')>()), authedCall: mocks.call }));
vi.mock('@/features/team/device', () => ({ currentDeviceId: mocks.deviceId }));
vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
const quiet = () => new Promise((r) => setTimeout(r, 60));
const sentBodies = () => mocks.call.mock.calls.map((c) => c[2] as Record<string, unknown>);

beforeAll(async () => {
  await openUserDb('case-signal-send');
});
afterAll(async () => {
  await deleteUserDb('case-signal-send');
});
beforeEach(async () => {
  await db.cases.clear();
  await db.tombstones.clear();
  await db.photos.clear();
  await db.snapshots.clear();
  mocks.call.mockReset();
  mocks.call.mockResolvedValue({ ok: true, delivered: 1 });
  mocks.deviceId.mockReset();
  mocks.deviceId.mockReturnValue('dev1234abcd');
  setOnline(true);
  useSession.setState({ status: 'signedIn' });
});

async function seed(over: Partial<ReturnType<typeof blankCase>> = {}) {
  const c = { ...blankCase(getSpecialty('endo')), ...over };
  await db.cases.add(c);
  return c;
}

describe('the case actions tell the other devices', () => {
  it('moving to the trash sends { code, action: trashed, at } with the very stamp the action wrote, and the device id header', async () => {
    const c = await seed();
    await trashCase(c.id);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(1));
    const row = (await db.cases.get(c.id))!;
    expect(mocks.call.mock.calls[0]).toEqual(['POST', '/me/case-signal', { code: c.syncId, action: 'trashed', at: row.trashAct!.at }, { 'X-Team-Device': 'dev1234abcd' }]);
    expect(caseSignalSchema.safeParse(sentBodies()[0]).success).toBe(true);
  });

  it('bringing back sends restored with the new stamp', async () => {
    const c = await seed();
    await trashCase(c.id);
    await restoreCase(c.id);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(2));
    const row = (await db.cases.get(c.id))!;
    expect(sentBodies()[1]).toEqual({ code: c.syncId, action: 'restored', at: row.trashAct!.at });
  });

  it('the bulk versions send one signal per case', async () => {
    const a = await seed();
    const b = await seed();
    await trashCases([a.id, b.id]);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(2));
    expect(sentBodies().map((s) => [s.code, s.action]).sort()).toEqual([[a.syncId, 'trashed'], [b.syncId, 'trashed']].sort());
    mocks.call.mockClear();
    await restoreCases([a.id, b.id]);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(2));
    expect(sentBodies().every((s) => s.action === 'restored')).toBe(true);
  });

  it('deleting for good sends deleted with the time of the deletion note, and so does emptying the trash (one per case)', async () => {
    const a = await seed();
    await deleteCaseForever(a.id);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(1));
    const note = (await db.tombstones.get(tombstoneId('case', a.id)))!;
    expect(sentBodies()[0]).toEqual({ code: a.syncId, action: 'deleted', at: note.at });

    mocks.call.mockClear();
    const b = await seed();
    const c = await seed();
    await trashCases([b.id, c.id]);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(2));
    mocks.call.mockClear();
    expect(await emptyTrash()).toBe(2);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(2));
    expect(sentBodies().map((s) => [s.code, s.action]).sort()).toEqual([[b.syncId, 'deleted'], [c.syncId, 'deleted']].sort());
  });

  it('the automatic 30-day purge is nobody\'s action: nothing is sent', async () => {
    await seed({ deletedAt: Date.now() - 40 * 86400_000 });
    await purgeTrash();
    await quiet();
    expect(await db.cases.count()).toBe(0);
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('a case with no anonymous id sends nothing', async () => {
    const c = await seed({ syncId: undefined });
    await trashCase(c.id);
    await quiet();
    expect(mocks.call).not.toHaveBeenCalled();
  });
});

describe('it never gets in the way', () => {
  it('offline: no call, and the action itself still works', async () => {
    setOnline(false);
    const c = await seed();
    await trashCase(c.id);
    await quiet();
    expect(mocks.call).not.toHaveBeenCalled();
    expect((await db.cases.get(c.id))!.trashAct).toMatchObject({ on: true });
  });

  it('signed out (or locked): no call', async () => {
    const c = await seed();
    for (const status of ['signedOut', 'locked'] as const) {
      useSession.setState({ status });
      await trashCase(c.id);
      await quiet();
    }
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('a failing call is swallowed (nothing thrown, no unhandled rejection) and the action is done', async () => {
    mocks.call.mockRejectedValue(new Error('server down'));
    const c = await seed();
    await expect(trashCase(c.id)).resolves.toBeUndefined();
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(1));
    await quiet();
    expect((await db.cases.get(c.id))!.trashAct).toMatchObject({ on: true });
  });

  it('a slow call does not hold the action up', async () => {
    mocks.call.mockReturnValue(new Promise(() => undefined)); // never answers
    const c = await seed();
    await expect(trashCase(c.id)).resolves.toBeUndefined();
    await expect(deleteCaseForever(c.id)).resolves.toBeUndefined();
  });

  it('without a device lock the header is simply left out', async () => {
    mocks.deviceId.mockReturnValue(null);
    signalCase('3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e', 'trashed', 5);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(1));
    expect(mocks.call.mock.calls[0]).toEqual(['POST', '/me/case-signal', { code: '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e', action: 'trashed', at: 5 }, undefined]);
  });
});

describe('privacy', () => {
  it('nothing but code, action and at leaves the device: no name, no local id, no note, no photo', async () => {
    const base = blankCase(getSpecialty('endo'));
    const c = await seed({ patient: { ...base.patient, name: 'Mona Ali', phone: '01000000000' }, notes: 'secret clinical note' } as never);
    await trashCase(c.id);
    await restoreCase(c.id);
    await deleteCaseForever(c.id);
    await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledTimes(3));
    for (const call of mocks.call.mock.calls) {
      expect(call[0]).toBe('POST');
      expect(call[1]).toBe('/me/case-signal');
      expect(Object.keys(call[2] as object).sort()).toEqual(['action', 'at', 'code']);
      const everything = JSON.stringify(call);
      for (const secret of ['Mona', '01000000000', 'secret clinical note', c.id]) expect(everything).not.toContain(secret);
      expect(Object.keys(call[3] as object)).toEqual(['X-Team-Device']);
    }
  });
});
