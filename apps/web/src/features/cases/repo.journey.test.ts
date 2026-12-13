import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import type { CaseJourney } from '@/domain/types';
import { blankCase, duplicateCase, listSnapshots, saveCase, snapshot } from './repo';
import { addStage, addStepPhoto, cycleMark, deriveJourney, setAddedSteps, setNextVisit, setOwner } from './journey';

vi.mock('@/features/sync/caseEvents', () => ({
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackFeature: vi.fn(),
  trackStatusChanged: vi.fn(),
}));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: vi.fn(async () => undefined) }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `repo-journey-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho');
const richCase = async () => {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [{ text: 'Space closure', hl: false }] };
  let j: CaseJourney = addStage(undefined, getSpecialty('implant'), { newId: () => 'a1' });
  j = setAddedSteps(j, 'x:a1', [{ text: 'Place implant', hl: false }]);
  j = cycleMark(cycleMark(j, 'x:a1', 'Place implant', 5), 'p:0', 'Extractions', 6);
  j = setNextVisit(setOwner(j, 'p:0', 'Dr Sara'), '2026-12-01');
  c.journey = j;
  await db.cases.add(c);
  return c;
};

describe('duplicating a case with a journey', () => {
  it('a plain duplicate keeps the stages and owners but starts with every step planned and no next visit', async () => {
    const src = await richCase();
    const id = (await duplicateCase(src.id, false))!;
    const copy = (await db.cases.get(id))!;
    expect(copy.journey!.marks).toBeUndefined();
    expect(copy.journey!.nextVisit).toBeUndefined();
    expect(copy.journey!.stages).toEqual({ 'p:0': { owner: 'Dr Sara' } });
    expect(copy.journey!.added).toHaveLength(1);
    const view = deriveJourney(copy, sp);
    expect(view.stepsDone).toBe(0);
    expect(view.started).toBe(true); // the added stage is part of the plan
    // the source is untouched
    expect((await db.cases.get(src.id))!.journey!.marks).toBeDefined();
  });

  it('step photo links follow the copied photos on a duplicate, and a template keeps none', async () => {
    const c = blankCase(sp);
    c.steps = { '0': [{ text: 'Bonding', hl: false }] };
    c.journey = addStepPhoto(addStepPhoto(undefined, 'p:0', 'Bonding', 'ph1', 'before'), 'p:0', 'Bonding', 'ghost');
    await db.cases.add(c);
    await db.photos.add({ id: 'ph1', caseId: c.id, name: 'a.jpg', category: 'steps', order: 0, cover: false, w: 1, h: 1, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1 });
    const copy = (await db.cases.get((await duplicateCase(c.id, false))!))!;
    const [copied] = await db.photos.where('caseId').equals(copy.id).toArray();
    expect(copied!.id).not.toBe('ph1');
    expect(copy.journey!.photos).toEqual({ 'p:0|bonding': [{ id: copied!.id, r: 'b' }] });
    expect(deriveJourney(copy, sp, { photoIds: new Set([copied!.id]) }).stages[0]!.steps[0]!.photos).toEqual([{ id: copied!.id, role: 'before' }]);
    // the original keeps its own links
    expect((await db.cases.get(c.id))!.journey!.photos!['p:0|bonding']).toHaveLength(2);
    const tpl = (await db.cases.get((await duplicateCase(c.id, true))!))!;
    expect('journey' in tpl).toBe(false);
  });

  it('"use as template" never copies status, dates or the next visit either', async () => {
    const src = await richCase();
    const copy = (await db.cases.get((await duplicateCase(src.id, true))!))!;
    expect(copy.journey!.marks).toBeUndefined();
    expect(copy.journey!.nextVisit).toBeUndefined();
    expect(JSON.stringify(copy.journey)).not.toContain('"at"');
  });

  it('a case with a journey that only held progress ends up with no journey field at all', async () => {
    const c = blankCase(sp);
    c.steps = { '0': [{ text: 'A', hl: false }] };
    c.journey = cycleMark(undefined, 'p:0', 'A', 1);
    await db.cases.add(c);
    const copy = (await db.cases.get((await duplicateCase(c.id, false))!))!;
    expect('journey' in copy).toBe(false);
  });

  it('a case without a journey duplicates exactly as before', async () => {
    const c = blankCase(sp);
    await db.cases.add(c);
    const copy = (await db.cases.get((await duplicateCase(c.id, true))!))!;
    expect('journey' in copy).toBe(false);
  });
});

describe('saved versions and the journey', () => {
  it('a snapshot keeps the journey, so restoring a version brings the marks back', async () => {
    const c = await richCase();
    await snapshot(c, 'before');
    const [snap] = await listSnapshots(c.id);
    expect(snap!.data.journey).toEqual(c.journey);
    expect(deriveJourney(snap!.data, sp).stages[0]!.steps[0]!.status).toBe('done');
  });

  it('saving the case stores the journey, and saving it without one stores none', async () => {
    const c = await richCase();
    await saveCase(structuredClone(c));
    expect((await db.cases.get(c.id))!.journey).toEqual(c.journey);
    const cleared = structuredClone(c);
    delete cleared.journey;
    await saveCase(cleared);
    expect('journey' in (await db.cases.get(c.id))!).toBe(false);
  });
});
