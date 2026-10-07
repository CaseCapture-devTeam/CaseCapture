import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { setToothOverride, parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { blankCase, duplicateCase } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: vi.fn(async () => undefined) }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `repo-progress-${++n}`;
  await openUserDb(userId);
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const seed = async () => {
  const c = blankCase(getSpecialty('ortho'));
  const chart = parseToothPlan({ formatVersion: 1, teeth: { '16': { plan: ['crown'] } }, somethingNew: 1 });
  c.widgets = { teethPlan: setToothOverride(setToothOverride(chart, '16', 'done'), '26', 'open') };
  await db.cases.add(c);
  return c;
};

describe("a copy never carries the dentist's finished / not finished corrections", () => {
  for (const asTemplate of [false, true]) {
    it(asTemplate ? '"use as template" drops them but keeps the planned teeth' : 'a plain duplicate drops them but keeps the planned teeth', async () => {
      const c = await seed();
      const id = (await duplicateCase(c.id, asTemplate))!;
      const copy = (await db.cases.get(id))!.widgets.teethPlan as Record<string, unknown>;
      expect('_state' in copy).toBe(false);
      expect(copy.teeth).toEqual({ '16': { plan: ['crown'] } });
      expect(copy.somethingNew).toBe(1);
      // the original keeps them
      expect(((await db.cases.get(c.id))!.widgets.teethPlan as { _state: unknown })._state).toEqual({ '16': 'done', '26': 'open' });
    });
  }

  it('a case with no plan chart copies without inventing one', async () => {
    const c = blankCase(getSpecialty('ortho'));
    await db.cases.add(c);
    const id = (await duplicateCase(c.id, false))!;
    expect((await db.cases.get(id))!.widgets.teethPlan).toBeUndefined();
  });
});
