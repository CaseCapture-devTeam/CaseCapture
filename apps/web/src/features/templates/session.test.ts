import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultContentDoc, type ContentDoc } from '@casecapture/shared';
import { allSpecialties, getSpecialty, useSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createTemplateSession } from './session';
import { addNewItemsToMine, keepMine, resetTemplate, restoreTemplate, standardUpdateFor } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
let clock: number;
const track = vi.fn();
const opened: ReturnType<typeof createTemplateSession>[] = [];
const newSession = () => {
  const s = createTemplateSession({ delay: 50, now: () => ++clock, track });
  opened.push(s);
  return s;
};

/** The owner publishes version `version` with edits to the standard. */
async function publish(version: number, edit: (d: ContentDoc) => void) {
  const d = defaultContentDoc();
  edit(d);
  expect(await useContent.getState().accept({ ...d, version, publishedAt: '2026-01-01T00:00:00.000Z' })).toBe(true);
}

beforeEach(async () => {
  userId = `tpl-session-${++n}`;
  await openUserDb(userId);
  clock = 1_000_000;
  track.mockClear();
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
});
afterEach(async () => {
  // Every session saves what it still holds before the database goes away (a pending autosave must not leak into the next test).
  await Promise.all(opened.splice(0).map((s) => s.getState().close()));
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the editing session (Dexie-backed autosave)', () => {
  it('writes nothing until the first edit; then autosaves after the pause, refreshing the open screens', async () => {
    const s = newSession();
    await s.getState().open('ortho');
    expect(s.getState().status).toBe('ready');
    expect(await db.templates.count()).toBe(0);

    s.getState().edit((d) => ({ ...d, findings: [...d.findings, 'Retained primary tooth'] }));
    expect(s.getState().save).toBe('saving');
    expect(await db.templates.count()).toBe(0); // still waiting for the pause
    await vi.waitFor(() => expect(s.getState().save).toBe('saved'));

    const row = (await db.templates.get('ortho'))!;
    expect(row).toMatchObject({ id: 'ortho', baseId: 'ortho', baseVersion: 0, builtIn: true });
    expect(row.findings.at(-1)).toBe('Retained primary tooth');
    expect(row.baseSnapshot!.findings).toEqual(BUILT_IN_SPECIALTIES.ortho!.findings); // the standard it was made from
    expect(row.nextSlot).toEqual({ problem: 4, steps: 3 });
    expect(row.updatedAt).toBeGreaterThan(1_000_000);
    // useSpecialties was refreshed: the new-case picker and the case editor already use it
    expect(useSpecialties.getState().custom.map((c) => c.id)).toEqual(['ortho']);
    expect(getSpecialty('ortho').findings.at(-1)).toBe('Retained primary tooth');
    expect(allSpecialties().filter((x) => x.id === 'ortho')).toHaveLength(1); // in its own place, not twice
  });

  it('typing is merged into one undo step, structure changes are not; undo and redo are saved too', async () => {
    const s = newSession();
    await s.getState().open('ortho');
    const add = (v: string) => s.getState().edit((d) => ({ ...d, cc: [...d.cc, v] }));
    const rename = (i: number, v: string) => s.getState().edit((d) => ({ ...d, cc: d.cc.map((x, j) => (j === i ? v : x)) }));
    add('A');
    add('B'); // another add is another step
    rename(s.getState().draft!.cc.length - 1, 'BC');
    rename(s.getState().draft!.cc.length - 1, 'BCD'); // typing after an add belongs to the add
    expect(s.getState().past).toHaveLength(2);
    s.getState().undo();
    expect(s.getState().draft!.cc.at(-1)).toBe('A');
    s.getState().undo();
    expect(s.getState().draft!.cc).toEqual(BUILT_IN_SPECIALTIES.ortho!.cc);
    s.getState().redo();
    expect(s.getState().draft!.cc.at(-1)).toBe('A');
    await vi.waitFor(() => expect(s.getState().save).toBe('saved'));
    expect((await db.templates.get('ortho'))!.cc.at(-1)).toBe('A');
  });

  it('a draft that breaks a rule stays on screen and is not saved; fixing it saves it', async () => {
    const s = newSession();
    await s.getState().open('ortho');
    s.getState().edit((d) => ({ ...d, steps: d.steps.map((c, i) => (i === 0 ? { ...c, label: '' } : c)) }));
    expect(s.getState().issues.map((i) => i.code)).toContain('required');
    expect(s.getState().save).toBe('invalid');
    await new Promise((r) => setTimeout(r, 120));
    expect(await db.templates.count()).toBe(0);
    expect(await s.getState().flush()).toBe(false);

    s.getState().edit((d) => ({ ...d, steps: d.steps.map((c, i) => (i === 0 ? { ...c, label: 'First' } : c)) }));
    await vi.waitFor(() => expect(s.getState().save).toBe('saved'));
    expect((await db.templates.get('ortho'))!.steps[0]).toMatchObject({ label: 'First', slot: 0 });
  });

  it('removing a column keeps the others\' slots; a new one gets a fresh slot; slots survive a reload', async () => {
    const s = newSession();
    await s.getState().open('ortho');
    s.getState().edit((d) => ({ ...d, problem: d.problem.filter((c) => c.label !== 'Skeletal') }));
    s.getState().edit((d) => ({ ...d, problem: [...d.problem, { label: 'Habits', presets: [] }] }));
    expect(s.getState().draft!.problem.map((c) => [c.label, c.slot])).toEqual([['Pathology', 0], ['Dental', 2], ['Soft tissue', 3], ['Habits', 4]]);
    await s.getState().close();
    expect(s.getState().status).toBe('idle');
    expect((await db.templates.get('ortho'))!.problem.map((c) => c.slot)).toEqual([0, 2, 3, 4]);

    await s.getState().open('ortho'); // editing again starts from the saved copy
    expect(s.getState().draft!.problem.map((c) => c.slot)).toEqual([0, 2, 3, 4]);
    s.getState().edit((d) => ({ ...d, problem: [...d.problem, { label: 'More', presets: [] }] }));
    expect(s.getState().draft!.problem.at(-1)!.slot).toBe(5);
  });

  it('keeps the base version and snapshot of the first save, and counts one anonymous event per editing session', async () => {
    const s = newSession();
    await s.getState().open('endo');
    s.getState().edit((d) => ({ ...d, cc: [...d.cc, 'One'] }));
    await vi.waitFor(() => expect(s.getState().save).toBe('saved'));
    s.getState().edit((d) => ({ ...d, cc: [...d.cc, 'Two'] }));
    await vi.waitFor(() => expect(s.getState().savedAt).toBeGreaterThan(0));
    await s.getState().flush();
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('endo');

    // The owner publishes newer content; saving again must NOT make the template look "up to date".
    await publish(3, (d) => d.specialties.items.endo!.cc.push('Owner added'));
    s.getState().edit((d) => ({ ...d, cc: [...d.cc, 'Three'] }));
    await s.getState().flush();
    expect((await db.templates.get('endo'))!).toMatchObject({ baseVersion: 0 });
    await s.getState().close();

    await s.getState().open('endo');
    s.getState().edit((d) => ({ ...d, cc: [...d.cc, 'Four'] }));
    await s.getState().flush();
    expect(track).toHaveBeenCalledTimes(2); // a new session counts again
  });

  it('counts a saved change (template_edit) at most once a minute, so autosave after every pause does not flood the counts', async () => {
    const trackEdit = vi.fn();
    let at = 5_000_000;
    const s = createTemplateSession({ delay: 10, now: () => at, track, trackEdit });
    opened.push(s);
    await s.getState().open('endo');
    expect(trackEdit).not.toHaveBeenCalled(); // opening and looking is not an edit
    s.getState().edit((d) => ({ ...d, cc: [...d.cc, 'One'] }));
    await vi.waitFor(() => expect(s.getState().save).toBe('saved'));
    expect(trackEdit.mock.calls).toEqual([['endo']]);
    at += 20_000;
    s.getState().edit((d) => ({ ...d, cc: [...d.cc, 'Two'] }));
    await s.getState().flush();
    expect(trackEdit).toHaveBeenCalledTimes(1); // 20 s later: the same burst of editing
    at += 61_000;
    s.getState().edit((d) => ({ ...d, cc: [...d.cc, 'Three'] }));
    await s.getState().flush();
    expect(trackEdit).toHaveBeenCalledTimes(2);
    // a change that could not be saved (nothing written) is not counted
    expect(JSON.stringify(trackEdit.mock.calls)).not.toContain('One');
  });

  it('an id with no standard version is "missing"', async () => {
    const s = newSession();
    await s.getState().open('no-such-specialty');
    expect(s.getState().status).toBe('missing');
  });
});

describe('reset to standard', () => {
  it('deletes the row, the standard is back, and Undo puts the exact row back', async () => {
    const s = newSession();
    await s.getState().open('perio');
    s.getState().edit((d) => ({ ...d, findings: ['Only mine'] }));
    await s.getState().close();
    expect(getSpecialty('perio').findings).toEqual(['Only mine']);

    const row = (await resetTemplate('perio'))!;
    expect(await db.templates.get('perio')).toBeUndefined();
    expect(getSpecialty('perio')).toBe(BUILT_IN_SPECIALTIES.perio);

    await restoreTemplate(row);
    expect(await db.templates.get('perio')).toEqual(row);
    expect(getSpecialty('perio').findings).toEqual(['Only mine']);
  });
});

describe('the owner published newer content', () => {
  async function customisedOrtho() {
    const s = newSession();
    await s.getState().open('ortho');
    s.getState().edit((d) => ({
      ...d,
      findings: [...d.findings, 'My finding'],
      problem: d.problem.map((c) => (c.label === 'Skeletal' ? { ...c, label: 'Jaws' } : c)),
    }));
    await s.getState().close();
  }

  it('no banner while the version is the same, or the owner did not touch this specialty', async () => {
    await customisedOrtho();
    const tpl = (await db.templates.get('ortho'))!;
    expect(standardUpdateFor(tpl, BUILT_IN_SPECIALTIES.ortho, 0)).toBeNull();
    await publish(1, (d) => d.specialties.items.endo!.cc.push('x'));
    const std = (await import('@/features/content/merge')).standardSpecialty('ortho', useContent.getState().doc)!;
    expect(standardUpdateFor(tpl, std, 1)).toBeNull();
  });

  it('the banner lists what the owner changed; Keep mine records the new base and changes nothing else', async () => {
    await customisedOrtho();
    await publish(2, (d) => {
      d.specialties.items.ortho!.findings.push('Retained primary tooth');
      d.specialties.items.ortho!.problem[1]!.presets.push('Transverse deficiency');
    });
    const doc = useContent.getState().doc!;
    const std = (await import('@/features/content/merge')).standardSpecialty('ortho', doc)!;
    const before = (await db.templates.get('ortho'))!;
    const upd = standardUpdateFor(before, std, 2)!;
    expect(upd.newItems).toBe(2);
    expect(upd.approximate).toBe(false);
    expect(upd.changes.map((c) => c.section).sort()).toEqual(['findings', 'problem']);

    expect(await keepMine('ortho')).toBe(true);
    const after = (await db.templates.get('ortho'))!;
    expect(after.baseVersion).toBe(2);
    expect(after.findings).toEqual(before.findings); // untouched
    expect(after.problem).toEqual(before.problem);
    expect(standardUpdateFor(after, std, 2)).toBeNull();
    // a LATER owner change is compared with the standard of version 2, not with the original
    await publish(3, (d) => {
      d.specialties.items.ortho!.findings.push('Retained primary tooth');
      d.specialties.items.ortho!.problem[1]!.presets.push('Transverse deficiency');
      d.specialties.items.ortho!.findings.push('Another');
    });
    const std3 = (await import('@/features/content/merge')).standardSpecialty('ortho', useContent.getState().doc)!;
    expect(standardUpdateFor(after, std3, 3)!.changes).toEqual([{ section: 'findings', added: ['Another'], removed: [] }]);
  });

  it('Add the new items to mine appends them to the dentist\'s own (renamed) lists and records the base', async () => {
    await customisedOrtho();
    await publish(2, (d) => {
      d.specialties.items.ortho!.findings.push('Retained primary tooth');
      d.specialties.items.ortho!.problem[1]!.presets.push('Transverse deficiency');
    });
    expect(await addNewItemsToMine('ortho')).toBe(2);
    const row = (await db.templates.get('ortho'))!;
    expect(row.baseVersion).toBe(2);
    expect(row.findings).toEqual([...BUILT_IN_SPECIALTIES.ortho!.findings, 'My finding', 'Retained primary tooth']);
    const jaws = row.problem.find((c) => c.label === 'Jaws')!;
    expect(jaws.slot).toBe(1);
    expect(jaws.presets.at(-1)).toBe('Transverse deficiency');
    expect(useSpecialties.getState().custom[0]!.baseVersion).toBe(2);
    expect(await addNewItemsToMine('ortho')).toBe(0); // nothing new the second time
  });

  it('an older copy without a saved base can still bring in what is new (and says it is approximate)', async () => {
    await customisedOrtho();
    const row = (await db.templates.get('ortho'))!;
    const { baseSnapshot: _drop, ...old } = row;
    await db.templates.put(old as never);
    await publish(2, (d) => d.specialties.items.ortho!.findings.push('Retained primary tooth'));
    const std = (await import('@/features/content/merge')).standardSpecialty('ortho', useContent.getState().doc)!;
    const upd = standardUpdateFor(old as never, std, 2)!;
    expect(upd.approximate).toBe(true);
    expect(await addNewItemsToMine('ortho')).toBe(1);
  });
});
