import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { editedOf } from '@/domain/edited';
import { getSpecialty } from '@/app/stores';
import { blankCase, saveCase, trashCase, restoreCase } from './repo';
import { toGlance } from '@/storage/glance';
import { mergeRecent } from '@/features/dashboard/recentMix';
import { sameCaseContent } from '@/storage/mergeFields';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** "Last edited" is the dentist's own edit; the app's own saves (a page brought up to date, a charge memory ...) move the version clock but not that. */
let userId = '';
let n = 0;
let clock = 1_900_000_000_000;

beforeEach(async () => {
  userId = `repo-auto-${++n}`;
  await openUserDb(userId);
  clock = 1_900_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const made = async () => {
  const c = blankCase(getSpecialty('endo'));
  clock += 1000;
  await saveCase(c);
  return c;
};

describe('saveCase and "last edited"', () => {
  it('an ordinary save is an edit: the case was last edited now', async () => {
    const c = await made();
    const row = (await db.cases.get(c.id))!;
    expect(row.updatedAt).toBe(clock);
    expect(editedOf(row)).toBe(clock);
    expect(row.editedAt).toBeUndefined();
  });

  it('an automatic save moves the version clock but not "last edited"', async () => {
    const c = await made();
    const editedAt = clock;
    clock += 3 * 86_400_000;
    const again = (await db.cases.get(c.id))!;
    again.patientPageCharge = { chargedAt: clock };
    await saveCase(again, { auto: true });
    const row = (await db.cases.get(c.id))!;
    expect(row.updatedAt).toBe(clock); // still goes to the other devices
    expect(row.patientPageCharge).toEqual({ chargedAt: clock });
    expect(editedOf(row)).toBe(editedAt); // but is not an edit
    expect(row.dirty).toBe(1); // and is still waiting for the backup
  });

  it('automatic saves one after the other keep the very same edit time', async () => {
    const c = await made();
    const editedAt = clock;
    for (let i = 0; i < 3; i++) {
      clock += 60_000;
      const row = (await db.cases.get(c.id))!;
      row.shareAuto = i % 2 === 0 ? false : undefined;
      await saveCase(row, { auto: true });
    }
    expect(editedOf((await db.cases.get(c.id))!)).toBe(editedAt);
  });

  it('a real edit after automatic saves is an edit again', async () => {
    const c = await made();
    clock += 60_000;
    await saveCase((await db.cases.get(c.id))!, { auto: true });
    clock += 60_000;
    const row = (await db.cases.get(c.id))!;
    row.doctor = 'Dr. A';
    await saveCase(row);
    const after = (await db.cases.get(c.id))!;
    expect(editedOf(after)).toBe(clock);
    expect(after.editedAt).toBeUndefined();
    expect(after.autoAt).toBeUndefined();
  });

  it('a writer that knows nothing about it (the trash, a status change) still counts as an edit', async () => {
    const c = await made();
    clock += 60_000;
    await saveCase((await db.cases.get(c.id))!, { auto: true });
    clock += 60_000;
    await trashCase(c.id);
    const trashed = (await db.cases.get(c.id))!;
    expect(editedOf(trashed)).toBe(trashed.updatedAt);
    clock += 60_000;
    await restoreCase(c.id);
    const back = (await db.cases.get(c.id))!;
    expect(editedOf(back)).toBe(back.updatedAt);
    expect(back.updatedAt).toBeGreaterThan(trashed.updatedAt);
  });

  it('a stale copy in memory cannot move the edit time forward or back (the database decides)', async () => {
    const c = await made();
    const editedAt = clock;
    const stale = structuredClone((await db.cases.get(c.id))!);
    clock += 60_000;
    const row = (await db.cases.get(c.id))!;
    row.doctor = 'Dr. B';
    await saveCase(row); // a real edit at clock
    clock += 60_000;
    stale.patientPageCharge = { chargedAt: clock };
    await saveCase(stale, { auto: true });
    const after = (await db.cases.get(c.id))!;
    expect(editedOf(after)).toBeGreaterThan(editedAt); // the real edit of a moment ago is not lost
  });

  it('the bookkeeping pair is not content: two copies that differ only by it hold the same content', async () => {
    const c = await made();
    const a = structuredClone((await db.cases.get(c.id))!);
    const b = structuredClone(a);
    b.editedAt = 1;
    b.autoAt = 2;
    expect(sameCaseContent(a, b)).toBe(true);
  });
});

describe('where "last edited" is read', () => {
  it('Home lists and the glance order cases by the dentist\'s last edit, not by the app\'s saves', async () => {
    const a = await made();
    clock += 1000;
    const b = await made();
    const bEdit = (await db.cases.get(b.id))!.updatedAt;
    // the app saves the older case later, by itself
    clock += 86_400_000;
    await saveCase((await db.cases.get(a.id))!, { auto: true });
    const rows = await db.cases.toArray();
    expect(toGlance(rows).map((g) => g.id)).toEqual([b.id, a.id]);
    expect(toGlance(rows)[0]!.updatedAt).toBe(bEdit);
    expect(mergeRecent(rows, [], 10).map((x) => (x.kind === 'own' ? x.c.id : ''))).toEqual([b.id, a.id]);
  });
});
