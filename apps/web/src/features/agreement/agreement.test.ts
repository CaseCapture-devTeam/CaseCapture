import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { PhotoRecord } from '@/domain/types';
import { ensureAgreement } from './agreement';
import { consentSignature } from './logic';

const mocks = vi.hoisted(() => ({ confirm: vi.fn(async () => true) }));
vi.mock('@/ui/overlays', () => ({ confirmDialog: mocks.confirm }));

const sp = getSpecialty('ortho');
const faceCat = photoCategoriesFor(sp).find((c) => c.kind === 'face')!.id;
const photo = (id: string, category: string) => ({ id, category }) as PhotoRecord;
const t = ((key: string) => key) as never;

let dbId = '';
let n = 0;
const save = async (over: Record<string, unknown> = {}) => {
  const c = { ...blankCase(sp, {}), id: 'c1', ...over };
  await db.cases.put(c);
  return c;
};
const addPhoto = (p: PhotoRecord) => db.photos.put({ ...p, caseId: 'c1' } as PhotoRecord);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  dbId = `agreement-${++n}`;
  await openUserDb(dbId);
  mocks.confirm.mockReset().mockResolvedValue(true);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(dbId);
});

describe('one case agreement at the moment of sharing', () => {
  it('does not ask when the case has no face photo', async () => {
    await save();
    await addPhoto(photo('m1', 'intraoral'));
    expect(await ensureAgreement(t, { caseId: 'c1' })).toBe(true);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('asks once, remembers the time and signature on the case, then stays quiet', async () => {
    const c = await save();
    await addPhoto(photo('f1', faceCat));
    expect(await ensureAgreement(t, { caseId: 'c1' })).toBe(true);
    const saved = await db.cases.get('c1');
    expect(saved!.patientConsent!.at).toBeGreaterThan(0);
    expect(saved!.patientConsent!.sig).toBe(consentSignature(c, [photo('f1', faceCat)]));
    expect(await ensureAgreement(t, { caseId: 'c1' })).toBe(true);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });

  it('stops when the dentist cancels and records nothing', async () => {
    mocks.confirm.mockResolvedValueOnce(false);
    await save();
    await addPhoto(photo('f1', faceCat));
    expect(await ensureAgreement(t, { caseId: 'c1' })).toBe(false);
    expect((await db.cases.get('c1'))!.patientConsent).toBeUndefined();
  });

  it('asks again when a new face photo arrives', async () => {
    await save();
    await addPhoto(photo('f1', faceCat));
    await ensureAgreement(t, { caseId: 'c1' });
    await addPhoto(photo('f2', faceCat));
    await ensureAgreement(t, { caseId: 'c1' });
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
  });

  it('asks even without a face photo when personal details are published (portfolio)', async () => {
    await save();
    expect(await ensureAgreement(t, { caseId: 'c1', force: true })).toBe(true);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });

  it('never asks for the sample case', async () => {
    await save({ sample: { v: 1, at: 1, story: 'ortho' } });
    await addPhoto(photo('f1', faceCat));
    expect(await ensureAgreement(t, { caseId: 'c1', force: true })).toBe(true);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('does not add the confirmation to the editor undo history', async () => {
    const c = await save();
    await addPhoto(photo('f1', faceCat));
    useEditor.setState({
      ...useEditor.getState(),
      c,
      past: ['older'],
      future: ['newer'],
      flush: async () => {
        const live = useEditor.getState().c;
        if (live) await db.cases.put(live);
      },
    } as never);
    await ensureAgreement(t, { caseId: 'c1' });
    expect(useEditor.getState().past).toEqual(['older']);
    expect(useEditor.getState().future).toEqual(['newer']);
    expect((await db.cases.get('c1'))!.patientConsent).toBeDefined();
  });
});
