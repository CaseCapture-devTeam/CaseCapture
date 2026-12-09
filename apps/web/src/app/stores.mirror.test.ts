import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from './stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { setEditorSaveListener } from '@/features/live/afterSave';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';

/**
 * The instant mirror is told about the dentist's OWN edit, and only that: right after the editor's `flush` saved it. A case that is written by anything else (a restore from
 * Drive, the mirror itself, a service) never goes through `flush`, so it is never announced, which is what keeps two devices from echoing each other.
 */
let userId: string;
let n = 0;
let told: string[];
const named = (name: string, updatedAt: number): CaseRecord => {
  const c = blankCase(getSpecialty('endo'));
  return { ...c, id: 'c1', updatedAt, createdAt: 1, patient: { ...c.patient, name }, charge: null };
};

beforeEach(async () => {
  userId = `editor-mirror-${++n}`;
  told = [];
  await openUserDb(userId);
  await db.cases.put(named('Old', 5000));
  await useEditor.getState().open('c1');
  setEditorSaveListener((id) => void told.push(id));
});
afterEach(async () => {
  setEditorSaveListener(null);
  useEditor.getState().close();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the editor tells the instant mirror about the dentist\'s own saves', () => {
  it('after an edit is saved, once; a flush with nothing to save tells nobody', async () => {
    await useEditor.getState().flush();
    expect(told).toEqual([]);
    useEditor.getState().update((d) => void (d.patient.name = 'Typed'));
    await useEditor.getState().flush();
    expect(told).toEqual(['c1']);
    await useEditor.getState().flush();
    expect(told).toEqual(['c1']);
  });

  it('a copy that came in from another device (written to the database, loaded into the editor) is never announced', async () => {
    await db.cases.put(named('From the other device', 9000));
    expect(await useEditor.getState().reloadFromDb('c1')).toBe(true);
    await useEditor.getState().flush();
    expect(told).toEqual([]);
    expect(useEditor.getState().c?.patient.name).toBe('From the other device');
  });

  it('a listener that throws never breaks the save', async () => {
    setEditorSaveListener(() => {
      throw new Error('mirror broke');
    });
    useEditor.getState().update((d) => void (d.patient.name = 'Typed'));
    await useEditor.getState().flush();
    expect(useEditor.getState().save).toBe('saved');
    expect((await db.cases.get('c1'))?.patient.name).toBe('Typed');
  });
});
