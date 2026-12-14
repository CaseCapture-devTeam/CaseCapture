import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { editedOf } from '@/domain/edited';
import { blankCase, saveCase } from '@/features/cases/repo';
import { commitShareAuto } from '@/features/pages/commit';
import { commitPatientPageCharge } from '@/features/patientPage/service';
import { commitTeamCharge } from '@/features/team/lead/commit';
import { commitVideoCharge } from '@/features/caseVideo/commit';
import { getSpecialty, useEditor } from './stores';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/** The editor's autosave: what the dentist did is an edit; what the app did to the open case by itself (a page, a charge memory ...) is not. */
let userId = '';
let n = 0;
let clock = 1_900_000_000_000;
let id = '';

beforeEach(async () => {
  userId = `stores-auto-${++n}`;
  await openUserDb(userId);
  clock = 1_900_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const c = blankCase(getSpecialty('endo'));
  id = c.id;
  clock += 1000;
  await saveCase(c);
});
afterEach(async () => {
  useEditor.getState().close();
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const saved = async () => (await db.cases.get(id))!;

describe('the open case and the app\'s own changes', () => {
  it('a dentist\'s edit is an edit', async () => {
    const before = (await saved()).updatedAt;
    await useEditor.getState().open(id);
    clock += 5000;
    useEditor.getState().update((d) => void (d.doctor = 'Dr. A'));
    await useEditor.getState().flush();
    const row = await saved();
    expect(row.updatedAt).toBeGreaterThan(before);
    expect(editedOf(row)).toBe(row.updatedAt);
  });

  it('what the app changes by itself in the open case is saved without being an edit (page memory, shared-link switch, charges)', async () => {
    await useEditor.getState().open(id);
    const editedAt = editedOf(await saved());
    clock += 3 * 86_400_000;
    await commitPatientPageCharge(id, { chargedAt: clock });
    await commitShareAuto(id, false);
    await commitTeamCharge(id, { chargedAt: clock });
    await commitVideoCharge(id, { chargedAt: clock } as never);
    const row = await saved();
    expect(row.patientPageCharge).toBeTruthy();
    expect(row.shareAuto).toBe(false);
    expect(row.updatedAt).toBe(clock); // still reaches the other devices
    expect(editedOf(row)).toBe(editedAt); // but Home does not say "just now"
    // and the copy in the editor agrees, so the next save of it cannot change that
    expect(editedOf(useEditor.getState().c!)).toBe(editedAt);
  });

  it('the same without the case open', async () => {
    const editedAt = editedOf(await saved());
    clock += 86_400_000;
    await commitPatientPageCharge(id, { chargedAt: clock });
    await commitShareAuto(id, false);
    const row = await saved();
    expect(row.updatedAt).toBe(clock);
    expect(editedOf(row)).toBe(editedAt);
  });

  it('a real edit waiting at the same time makes the save an edit (nothing the dentist typed is hidden)', async () => {
    await useEditor.getState().open(id);
    clock += 5000;
    useEditor.getState().update((d) => void (d.doctor = 'Dr. B'));
    clock += 100; // the autosave has not run yet
    await commitShareAuto(id, false); // the app's change flushes the editor
    const row = await saved();
    expect(row.doctor).toBe('Dr. B');
    expect(row.shareAuto).toBe(false);
    expect(editedOf(row)).toBe(row.updatedAt);
  });

  it('an edit after an automatic save is an edit again', async () => {
    await useEditor.getState().open(id);
    clock += 60_000;
    await commitShareAuto(id, false);
    clock += 60_000;
    useEditor.getState().update((d) => void (d.doctor = 'Dr. C'));
    await useEditor.getState().flush();
    const row = await saved();
    expect(editedOf(row)).toBe(row.updatedAt);
    expect(row.updatedAt).toBe(clock);
  });

  it('undo and redo are the dentist\'s own actions', async () => {
    await useEditor.getState().open(id);
    clock += 5000;
    useEditor.getState().update((d) => void (d.doctor = 'Dr. D'));
    await useEditor.getState().flush();
    clock += 60_000;
    await commitShareAuto(id, false);
    clock += 60_000;
    useEditor.getState().undo();
    await useEditor.getState().flush();
    const row = await saved();
    expect(editedOf(row)).toBe(row.updatedAt);
  });
});
