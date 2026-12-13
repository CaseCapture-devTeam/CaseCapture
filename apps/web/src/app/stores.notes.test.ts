import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from './stores';
import { blankCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { setEditorSaveListener } from '@/features/live/afterSave';
import type { Write } from '@/features/syncnotes/apply';
import { editorAccess, setCoverCheck, setEditorChangeListener, setFlushListener } from '@/features/syncnotes/bridge';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';

/**
 * Change notes and the editor: the notes are made from the dentist's OWN actions (a change, a replacement, an undo, a redo), never from a copy that came in; a save tells which notes it holds; a note that comes
 * from another device is written into the open copy and its undo history (so an undo only takes back the dentist's own action); and the mirror's whole-case copy is skipped for a save that notes carried.
 */
let userId: string;
let n = 0;
let calls: Array<{ before: CaseRecord; after: CaseRecord }>;
let flushed: string[];
const named = (name: string, updatedAt: number): CaseRecord => {
  const c = blankCase(getSpecialty('endo'));
  return { ...c, id: 'c1', updatedAt, createdAt: 1, patient: { ...c.patient, name }, charge: null };
};

beforeEach(async () => {
  userId = `editor-notes-${++n}`;
  calls = [];
  flushed = [];
  await openUserDb(userId);
  await db.cases.put(named('Old', 5000));
  await useEditor.getState().open('c1');
  setEditorChangeListener((before, after) => void calls.push({ before, after }));
  setFlushListener({ start: () => 7, done: (id, mark) => void flushed.push(`${id}:${mark}`) });
});
afterEach(async () => {
  setEditorChangeListener(null);
  setFlushListener(null);
  setCoverCheck(null);
  setEditorSaveListener(null);
  useEditor.getState().close();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('notes are made from the dentist\'s own actions', () => {
  it('a change, an undo and a redo each tell the case before and after; a copy that came in does not', async () => {
    useEditor.getState().update((d) => void (d.patient.name = 'Typed'));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.before.patient.name).toBe('Old');
    expect(calls[0]!.after.patient.name).toBe('Typed');
    useEditor.getState().undo();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.before.patient.name).toBe('Typed');
    expect(calls[1]!.after.patient.name).toBe('Old');
    useEditor.getState().redo();
    expect(calls).toHaveLength(3);
    expect(calls[2]!.after.patient.name).toBe('Typed');
    // a replacement (a restored version) too
    useEditor.getState().replace(named('Replaced', 6000));
    expect(calls).toHaveLength(4);
    expect(calls[3]!.after.patient.name).toBe('Replaced');
    // a copy written by someone else and loaded into the editor makes no notes
    await db.cases.put(named('From the other device', 9000));
    expect(await useEditor.getState().reloadFromDb('c1')).toBe(true);
    expect(calls).toHaveLength(4);
  });

  it('a listener that throws never breaks an edit', () => {
    setEditorChangeListener(() => {
      throw new Error('notes broke');
    });
    expect(() => useEditor.getState().update((d) => void (d.patient.name = 'Typed'))).not.toThrow();
    expect(useEditor.getState().c?.patient.name).toBe('Typed');
  });

  it('a save tells which notes it holds', async () => {
    useEditor.getState().update((d) => void (d.patient.name = 'Typed'));
    await useEditor.getState().flush();
    expect(flushed).toEqual(['c1:7']);
  });

  it('the mirror\'s whole-case copy is skipped for a save notes carried, and only then', async () => {
    const told: string[] = [];
    setEditorSaveListener((id) => void told.push(id));
    setCoverCheck(() => true);
    useEditor.getState().update((d) => void (d.patient.name = 'Typed'));
    await useEditor.getState().flush();
    expect(told).toEqual([]);
    setCoverCheck(() => false);
    useEditor.getState().update((d) => void (d.patient.name = 'Typed again'));
    await useEditor.getState().flush();
    expect(told).toEqual(['c1']);
  });
});

describe('a note from another device in the open case', () => {
  const set = (field: string, v: unknown): Write => ({ k: 'set', p: ['.patient', `.${field}`], v });

  it('is written into the open copy and into the undo history, so an undo takes back only the dentist\'s own action', () => {
    const editor = useEditor.getState();
    editor.update((d) => void (d.patient.name = 'Mine'));
    const open = useEditor.getState().c!;
    const incoming = structuredClone(open);
    incoming.patient.cc = 'From the other device';
    expect(editorAccess()?.openId()).toBe('c1');
    expect(editorAccess()?.replaceOpen('c1', incoming, [set('cc', 'From the other device')])).toBe(true);
    expect(useEditor.getState().c?.patient.cc).toBe('From the other device');
    expect(useEditor.getState().c?.patient.name).toBe('Mine');
    // undo: the dentist's own change is taken back, the other device's is not
    useEditor.getState().undo();
    expect(useEditor.getState().c?.patient.name).toBe('Old');
    expect(useEditor.getState().c?.patient.cc).toBe('From the other device');
    // and redo brings the dentist's change back, again with the other device's word
    useEditor.getState().redo();
    expect(useEditor.getState().c?.patient.name).toBe('Mine');
    expect(useEditor.getState().c?.patient.cc).toBe('From the other device');
  });

  it('does nothing when another case is open now', () => {
    expect(editorAccess()?.replaceOpen('another', named('x', 1), [])).toBe(false);
    expect(useEditor.getState().c?.patient.name).toBe('Old');
  });
});
