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
  c.patient.name = 'Original';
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

  it('recovers a snapshot while preserving live patient page, team and charges from the database', async () => {
    useEditor.getState().close();
    const dbCopy = (await db.cases.get('c1'))!;
    dbCopy.patientPage = { id: 'page1' } as never;
    dbCopy.team = { id: 'team1', key: 'a'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: Date.now(), hash: '', appliedSeq: 0 } as never;
    dbCopy.patientPageCharge = { chargedAt: 1, method: 'wallet' } as never;
    dbCopy.teamCharge = { chargedAt: 2, method: 'wallet' } as never;
    await db.cases.put(dbCopy);

    const pending = structuredClone(dbCopy);
    pending.patient.name = 'Recovered';
<<<<<<< HEAD
    delete (pending as unknown as Record<string, unknown>).patientPage;
    delete (pending as unknown as Record<string, unknown>).team;
    delete (pending as unknown as Record<string, unknown>).patientPageCharge;
    delete (pending as unknown as Record<string, unknown>).teamCharge;
    sessionStorage.setItem('cc:unsaved:c1', JSON.stringify({ c: pending, at: Date.now() }));

    await useEditor.getState().open('c1');
    expect(useEditor.getState().c?.patient.name).toBe('Recovered');
    expect(useEditor.getState().c?.patientPage?.id).toBe('page1');
    expect(useEditor.getState().c?.team?.id).toBe('team1');
    expect(useEditor.getState().c?.patientPageCharge).toBeTruthy();
    expect(useEditor.getState().c?.teamCharge).toBeTruthy();
    expect((await db.cases.get('c1'))?.patient.name).toBe('Recovered');
    expect(sessionStorage.getItem('cc:unsaved:c1')).toBeNull();
  });

  it('ignores a stale snapshot and leaves the database untouched', async () => {
    useEditor.getState().close();
    const dbCopy = (await db.cases.get('c1'))!;
    dbCopy.updatedAt = 2000;
    await db.cases.put(dbCopy);

    const pending = structuredClone(dbCopy);
    pending.updatedAt = 1000;
    pending.patient.name = 'Stale';
    sessionStorage.setItem('cc:unsaved:c1', JSON.stringify({ c: pending, at: Date.now() }));

    await useEditor.getState().open('c1');
    expect(useEditor.getState().c?.patient.name).toBe('Original');
    expect((await db.cases.get('c1'))?.patient.name).toBe('Original');
    expect(sessionStorage.getItem('cc:unsaved:c1')).toBeNull();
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
