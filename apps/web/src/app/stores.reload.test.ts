import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from './stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';

/** The open editor loads a newer copy that came in from the other device: in place, with the undo history cleared and nothing typed saved over it. */
let userId: string;
let n = 0;
const named = (name: string, updatedAt: number): CaseRecord => {
  const c = blankCase(getSpecialty('endo'));
  return { ...c, id: 'c1', updatedAt, createdAt: 1, patient: { ...c.patient, name }, charge: null };
};

beforeEach(async () => {
  userId = `editor-reload-${++n}`;
  await openUserDb(userId);
  await db.cases.put(named('Old', 5000));
  await useEditor.getState().open('c1');
});
afterEach(async () => {
  useEditor.getState().close();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('useEditor.reloadFromDb', () => {
  it('shows the copy now in the database, clears undo and redo, and marks the case saved', async () => {
    useEditor.getState().update((d) => void (d.patient.name = 'Typed'));
    await useEditor.getState().flush();
    useEditor.getState().update((d) => void (d.patient.name = 'Typed more'));
    await useEditor.getState().flush();
    expect(useEditor.getState().past.length).toBeGreaterThan(0);
    useEditor.getState().undo();
    expect(useEditor.getState().future.length).toBeGreaterThan(0);

    await db.cases.put(named('From the other device', 9000));
    expect(await useEditor.getState().reloadFromDb('c1')).toBe(true);
    const s = useEditor.getState();
    expect(s.c?.patient.name).toBe('From the other device');
    expect(s.c?.updatedAt).toBe(9000);
    expect(s.past).toEqual([]);
    expect(s.future).toEqual([]);
    expect(s).toMatchObject({ save: 'saved', savedAt: 9000, loading: false, missing: false });
    // Undo has nothing to bring back: the old version cannot overwrite the other device's work.
    useEditor.getState().undo();
    expect(useEditor.getState().c?.patient.name).toBe('From the other device');
  });

  it('drops typing that was waiting to be saved (it belongs to the old copy), and never saves it over the new one', async () => {
    useEditor.getState().update((d) => void (d.patient.name = 'Typed a moment ago'));
    expect(useEditor.getState().save).toBe('saving');
    await db.cases.put(named('From the other device', 9000));
    expect(await useEditor.getState().reloadFromDb('c1')).toBe(true);
    await useEditor.getState().flush();
    await new Promise((r) => setTimeout(r, 800)); // longer than the editor's own save delay
    expect((await db.cases.get('c1'))!.patient.name).toBe('From the other device');
    expect((await db.cases.get('c1'))!.updatedAt).toBe(9000);
    expect(useEditor.getState().c?.patient.name).toBe('From the other device');
  });

  it('a save asked while the new copy is being loaded writes nothing: the old copy in memory can never land on top of the new one', async () => {
    await db.cases.put(named('From the other device', 9000));
    const loading = useEditor.getState().reloadFromDb('c1');
    // In the same breath the dentist changes something and the page asks for a save (it went to the background, a step changed...).
    useEditor.getState().update((d) => void (d.patient.name = 'Old copy, edited'));
    await useEditor.getState().flush();
    expect((await db.cases.get('c1'))!.patient.name).toBe('From the other device');
    expect(await loading).toBe(true);
    await new Promise((r) => setTimeout(r, 750)); // past the autosave delay: nothing is waiting any more
    expect((await db.cases.get('c1'))!.patient.name).toBe('From the other device');
    expect(useEditor.getState().c!.patient.name).toBe('From the other device');
    expect(useEditor.getState().save).toBe('saved');
  });

  it('does nothing for a case that is not the open one, or no longer exists', async () => {
    expect(await useEditor.getState().reloadFromDb('other')).toBe(false);
    expect(useEditor.getState().c?.patient.name).toBe('Old');
    await db.cases.delete('c1');
    expect(await useEditor.getState().reloadFromDb('c1')).toBe(false);
  });
});
