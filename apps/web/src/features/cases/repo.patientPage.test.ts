import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import type { CasePatientPage } from '@/domain/types';
import { blankCase, deleteCaseForever, deleteCasesForever, duplicateCase } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: vi.fn(async () => undefined) }));
const stop = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/features/patientPage/service', () => ({ stopQuietly: (p: unknown) => stop.fn(p) }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `repo-patient-page-${++n}`;
  await openUserDb(userId);
  stop.fn.mockReset();
  stop.fn.mockResolvedValue(undefined);
});
afterEach(async () => {
  vi.useRealTimers();
  closeUserDb();
  await deleteUserDb(userId);
});

const PAGE: CasePatientPage = { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'ar', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 2, hash: 'h' };
const seed = async () => {
  const c = blankCase(getSpecialty('ortho'));
  c.patientPage = PAGE;
  c.patient.name = 'Mona';
  await db.cases.add(c);
  return c;
};

describe("a copy of a case never carries the patient's page", () => {
  it('a plain duplicate has none (it must never update or stop the original patient page)', async () => {
    const c = await seed();
    const id = (await duplicateCase(c.id, false))!;
    expect((await db.cases.get(id))!.patientPage).toBeUndefined();
    expect((await db.cases.get(c.id))!.patientPage).toEqual(PAGE);
  });

  it('"use as template" has none either', async () => {
    const c = await seed();
    const id = (await duplicateCase(c.id, true))!;
    expect((await db.cases.get(id))!.patientPage).toBeUndefined();
  });
});

describe('deleting a case for good stops its patient page', () => {
  it('asks the server to stop the page (best effort)', async () => {
    const c = await seed();
    await deleteCaseForever(c.id);
    expect(stop.fn).toHaveBeenCalledWith(PAGE);
    expect(await db.cases.get(c.id)).toBeUndefined();
  });

  it('a case without a page asks nothing', async () => {
    const c = blankCase(getSpecialty('ortho'));
    await db.cases.add(c);
    await deleteCasesForever([c.id]);
    expect(stop.fn).not.toHaveBeenCalled();
  });

  it('a failure never blocks the deletion', async () => {
    const c = await seed();
    stop.fn.mockRejectedValue(new Error('offline'));
    await expect(deleteCaseForever(c.id)).resolves.toBeUndefined();
    expect(await db.cases.get(c.id)).toBeUndefined();
  });

  it('does not wait long for a server that does not answer', async () => {
    const c = await seed();
    stop.fn.mockImplementation(() => new Promise(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const done = deleteCaseForever(c.id);
    let finished = false;
    void done.then(() => (finished = true));
    // let the deletion reach the server call (real async work: the database), which is when its waiting time starts
    for (let i = 0; i < 500 && stop.fn.mock.calls.length < 1; i++) await new Promise((r) => setImmediate(r));
    expect(stop.fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(finished).toBe(true);
    expect(await db.cases.get(c.id)).toBeUndefined();
  });
});
