import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from './stores';
import { blankCase, saveCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';

/**
 * The editor remembers WHEN a chip (step, finding, problem chip, plan value) appeared and was removed, from its own before/after of each action (never from a
 * comparison with the database). Two devices that meet use it to tell a removal from an addition.
 */
let userId: string;
let n = 0;
const ed = () => useEditor.getState();
const chips = (...names: string[]) => names.map((text) => ({ text, hl: false }));

beforeEach(async () => {
  userId = `editor-chiplog-${++n}`;
  await openUserDb(userId);
  const c = blankCase(getSpecialty('endo'));
  const base: CaseRecord = {
    ...c,
    id: 'c1',
    updatedAt: 5000,
    createdAt: 1,
    charge: null,
    steps: { '0': chips('Scaling', 'Polish') },
    findings: [{ text: 'Caries 16', flag: false }],
    problem: { '0': chips('Pain') },
    plan: [{ id: 'r1', label: 'Treatment', values: ['Root canal'] }],
  };
  await db.cases.put(base);
  await ed().open('c1');
  vi.spyOn(Date, 'now').mockReturnValue(10_000);
});
afterEach(async () => {
  vi.restoreAllMocks();
  ed().close();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the editor writes the chip memory', () => {
  it('removing a step, a finding, a problem chip and a plan value each write "gone"', () => {
    ed().update((d) => void (d.steps['0'] = chips('Scaling')));
    expect(ed().c?.chipLog).toEqual({ v: 1, gone: { 's:0|polish': 10_000 } });
    ed().update((d) => void (d.findings = []));
    ed().update((d) => void (d.problem['0'] = []));
    ed().update((d) => void (d.plan[0]!.values = []));
    expect(ed().c?.chipLog).toEqual({
      v: 1,
      gone: { 's:0|polish': 10_000, 'f|caries 16': 10_000, 'p:0|pain': 10_000, 'v:r1|root canal': 10_000 },
    });
  });

  it('removing a step of an added stage writes "gone" under the stage\'s own id', () => {
    ed().update((d) => void (d.journey = { v: 1, added: [{ id: 'x:abc', specialty: 'ortho', title: 'T', steps: chips('Aligner 1', 'Aligner 2') }] }));
    expect(ed().c?.chipLog?.born).toEqual({ 'g:x:abc': 10_000, 'x:abc|aligner 1': 10_000, 'x:abc|aligner 2': 10_000 });
    vi.spyOn(Date, 'now').mockReturnValue(12_000);
    ed().update((d) => void (d.journey!.added![0]!.steps = chips('Aligner 1')));
    expect(ed().c?.chipLog?.gone).toEqual({ 'x:abc|aligner 2': 12_000 });
    expect(ed().c?.chipLog?.born).toEqual({ 'g:x:abc': 10_000, 'x:abc|aligner 1': 10_000 });
  });

  it('removing a whole added stage writes "gone" for the stage and its steps; removing a whole plan row writes "gone" for the row and its values; putting them back writes "born"', () => {
    ed().update((d) => void (d.journey = { v: 1, added: [{ id: 'x:abc', specialty: 'ortho', title: 'T', steps: chips('Aligner 1') }] }));
    vi.spyOn(Date, 'now').mockReturnValue(12_000);
    ed().update((d) => {
      delete d.journey;
      d.plan = [];
    });
    expect(ed().c?.chipLog?.gone).toMatchObject({ 'g:x:abc': 12_000, 'x:abc|aligner 1': 12_000, 'r:r1': 12_000, 'v:r1|root canal': 12_000 });
    expect(ed().c?.chipLog?.born?.['g:x:abc']).toBeUndefined();
    vi.spyOn(Date, 'now').mockReturnValue(13_000);
    ed().update((d) => void (d.plan = [{ id: 'r1', label: 'Treatment', values: ['Root canal'] }]));
    expect(ed().c?.chipLog?.born).toMatchObject({ 'r:r1': 13_000 });
    expect(ed().c?.chipLog?.gone?.['r:r1']).toBeUndefined();
  });

  it('adding writes "born" and a chip that comes back loses its "gone"', () => {
    ed().update((d) => void (d.steps['0'] = [...(d.steps['0'] ?? []), ...chips('Whitening')]));
    expect(ed().c?.chipLog).toEqual({ v: 1, born: { 's:0|whitening': 10_000 } });
    vi.spyOn(Date, 'now').mockReturnValue(11_000);
    ed().update((d) => void (d.steps['0'] = chips('Scaling', 'Polish')));
    expect(ed().c?.chipLog).toEqual({ v: 1, gone: { 's:0|whitening': 11_000 } });
    vi.spyOn(Date, 'now').mockReturnValue(12_000);
    ed().update((d) => void (d.steps['0'] = chips('Scaling', 'Polish', 'Whitening')));
    expect(ed().c?.chipLog).toEqual({ v: 1, born: { 's:0|whitening': 12_000 } });
  });

  it('undo of a removal brings the chip back and makes it born again; undo of an addition removes it; redo does the same the other way', () => {
    ed().update((d) => void (d.steps['0'] = chips('Scaling')));
    expect(ed().c?.chipLog?.gone).toEqual({ 's:0|polish': 10_000 });
    vi.spyOn(Date, 'now').mockReturnValue(11_000);
    ed().undo();
    expect(ed().c?.steps['0']?.map((t) => t.text)).toEqual(['Scaling', 'Polish']);
    expect(ed().c?.chipLog).toEqual({ v: 1, born: { 's:0|polish': 11_000 } });
    vi.spyOn(Date, 'now').mockReturnValue(12_000);
    ed().redo();
    expect(ed().c?.steps['0']?.map((t) => t.text)).toEqual(['Scaling']);
    expect(ed().c?.chipLog).toEqual({ v: 1, gone: { 's:0|polish': 12_000 } });
    // the memory of the copy in the history is never reused as it was: an undo of an unrelated change keeps what happened since
    ed().update((d) => void (d.patient.name = 'Typed'));
    ed().undo();
    expect(ed().c?.chipLog).toEqual({ v: 1, gone: { 's:0|polish': 12_000 } });
  });

  it('replacing the case (a restored version) is a real change of chips too', () => {
    const base = ed().c!;
    ed().replace({ ...base, steps: { '0': chips('Scaling') }, chipLog: undefined });
    expect(ed().c?.chipLog).toEqual({ v: 1, gone: { 's:0|polish': 10_000 } });
  });

  it('a change that touches no chip leaves the memory alone (none is made up)', () => {
    ed().update((d) => void (d.patient.name = 'Typed'));
    ed().update((d) => void (d.doctor = 'Dr X'), 'doctor');
    ed().update((d) => void (d.steps['0'] = [{ text: 'SCALING', hl: true }, { text: 'polish', hl: false }]));
    expect(ed().c?.chipLog).toBeUndefined();
    ed().update((d) => void (d.steps['0'] = chips('Scaling')));
    const before = structuredClone(ed().c?.chipLog);
    ed().update((d) => void (d.patient.name = 'Typed again'));
    ed().update((d) => void (d.findings[0]!.flag = true));
    expect(ed().c?.chipLog).toEqual(before);
  });

  it('is saved with the case, and a service that saves an older copy in memory does not invent removals', async () => {
    ed().update((d) => void (d.steps['0'] = chips('Scaling')));
    await ed().flush();
    expect((await db.cases.get('c1'))!.chipLog).toEqual({ v: 1, gone: { 's:0|polish': 10_000 } });
    // A service saves an older copy of the case from memory (it lacks a step the database has): the database row is just that copy, no removal is written for it.
    const stale = { ...(await db.cases.get('c1'))!, steps: { '0': chips('Scaling') }, chipLog: undefined };
    stale.steps['0'] = [];
    await saveCase(stale);
    expect((await db.cases.get('c1'))!.chipLog).toBeUndefined();
    // another device's newer copy lands in the database and is loaded: its memory is its own
    await db.cases.put({ ...stale, updatedAt: 99_000, steps: { '0': chips('Scaling', 'Polish', 'Extra') } });
    expect(await ed().reloadFromDb('c1')).toBe(true);
    expect(ed().c?.chipLog).toBeUndefined();
  });
});
