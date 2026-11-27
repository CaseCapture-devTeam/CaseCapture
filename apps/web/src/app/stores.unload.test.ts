import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from './stores';
import { blankCase } from '@/features/cases/repo';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';

let userId: string;
let n = 0;

beforeEach(async () => {
  userId = `editor-unload-${++n}`;
  await openUserDb(userId);
  const c = blankCase(getSpecialty('endo'));
  c.id = 'c1';
  c.createdAt = 1;
  c.updatedAt = 1000;
  await db.cases.put(c);
  await useEditor.getState().open('c1');
});

afterEach(async () => {
  useEditor.getState().close();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  sessionStorage.clear();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('saving when the page leaves', () => {
  it('keeps the latest case in sessionStorage if the page hides before the debounce fires', () => {
    useEditor.getState().update((d) => void (d.patient.name = 'Lost?'));
    window.dispatchEvent(new Event('pagehide'));
    const raw = sessionStorage.getItem('cc:unsaved:c1');
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!).c.patient.name).toBe('Lost?');
  });

  it('recovers an unsaved edit when the case is reopened after leaving', async () => {
    useEditor.getState().update((d) => void (d.patient.name = 'Recovered'));
    window.dispatchEvent(new Event('pagehide'));
    useEditor.getState().close();
    await useEditor.getState().open('c1');
    expect(useEditor.getState().c?.patient.name).toBe('Recovered');
    expect((await db.cases.get('c1'))?.patient.name).toBe('Recovered');
  });

  it('recovers a snapshot even when its updatedAt matches the database', async () => {
    useEditor.getState().close();
    const dbCopy = (await db.cases.get('c1'))!;
    const pending = structuredClone(dbCopy);
    pending.patient.name = 'Interrupted';
    sessionStorage.setItem('cc:unsaved:c1', JSON.stringify({ c: pending, at: Date.now() }));
    await useEditor.getState().open('c1');
    expect(useEditor.getState().c?.patient.name).toBe('Interrupted');
    expect((await db.cases.get('c1'))?.patient.name).toBe('Interrupted');
  });
});
