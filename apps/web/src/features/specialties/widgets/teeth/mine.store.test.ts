import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { setLibraryChangeHandler, type LibraryChangeKind } from '@/features/library/changes';
import { MINE_AUTOSAVE_MS, useToothOptions } from './mine.store';
import { MY_TOOTH_OPTIONS_KEY, addOwn, changeOwn, emptyMyToothOptions, type MyToothOptions } from '../toothOptionsConfig';

vi.mock('@/features/sync/caseEvents', () => ({ trackToothOptionOwn: vi.fn(async () => undefined), trackFeature: vi.fn(async () => undefined) }));
import { trackToothOptionOwn } from '@/features/sync/caseEvents';

let userId: string;
let n = 0;
const changes: LibraryChangeKind[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const named = (m: MyToothOptions, id: string, name: string, at: number) => changeOwn(addOwn(m, 'plan', id, at), 'plan', id, { label: { en: name, ar: name } }, at + 1);

beforeEach(async () => {
  userId = `mine-store-${++n}`;
  await openUserDb(userId);
  useToothOptions.getState().clear();
  changes.length = 0;
  setLibraryChangeHandler((k) => changes.push(k));
  vi.mocked(trackToothOptionOwn).mockClear();
});
afterEach(async () => {
  setLibraryChangeHandler(null);
  useToothOptions.getState().clear();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the dentist’s own tooth options in memory and on the device', () => {
  it('starts empty and unready, loads what is saved, and reads garbage as nothing', async () => {
    expect(useToothOptions.getState()).toMatchObject({ ready: false, mine: emptyMyToothOptions(), save: 'idle' });
    await useToothOptions.getState().load();
    expect(useToothOptions.getState().ready).toBe(true);
    await kvSet(MY_TOOTH_OPTIONS_KEY, { v: 1, findings: [], plan: [{ id: 'u_aaaaaaa1', label: { en: 'Splint', ar: 'جبيرة' } }, 'junk'], hidden: ['plan:whitening'], firstBySpecialty: {}, updatedAt: 99 });
    await useToothOptions.getState().load();
    expect(useToothOptions.getState().mine.plan.map((o) => o.id)).toEqual(['u_aaaaaaa1']);
    expect(useToothOptions.getState().mine.hidden).toEqual(['plan:whitening']);
    await kvSet(MY_TOOTH_OPTIONS_KEY, 'garbage');
    await useToothOptions.getState().load();
    expect(useToothOptions.getState().mine).toEqual(emptyMyToothOptions());
  });

  it('keeps the same object when a reload finds nothing new (screens that compare by identity do not redraw)', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, { ...emptyMyToothOptions(), hidden: ['plan:whitening'], updatedAt: 5 });
    await useToothOptions.getState().load();
    const a = useToothOptions.getState().mine;
    await useToothOptions.getState().load();
    expect(useToothOptions.getState().mine).toBe(a);
  });

  it('autosaves about 600 ms after the last change, once, and tells the library sync', async () => {
    await useToothOptions.getState().load();
    useToothOptions.getState().edit((m, at) => named(m, 'u_aaaaaaa2', 'Splint', at));
    expect(useToothOptions.getState().save).toBe('dirty');
    expect(await kvGet(MY_TOOTH_OPTIONS_KEY, null)).toBeNull(); // not yet
    await sleep(MINE_AUTOSAVE_MS / 2);
    useToothOptions.getState().edit((m, at) => changeOwn(m, 'plan', 'u_aaaaaaa2', { label: { en: 'Splints', ar: 'جبائر' } }, at)); // typing on: the wait starts again
    await sleep(MINE_AUTOSAVE_MS / 2 + 100);
    expect(await kvGet(MY_TOOTH_OPTIONS_KEY, null)).toBeNull();
    await sleep(MINE_AUTOSAVE_MS);
    const saved = await kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, emptyMyToothOptions());
    expect(saved.plan[0]).toMatchObject({ id: 'u_aaaaaaa2', label: { en: 'Splints', ar: 'جبائر' } });
    expect(useToothOptions.getState().save).toBe('saved');
    expect(changes).toEqual(['toothOptions']);
    expect(trackToothOptionOwn).toHaveBeenCalledTimes(1);
  });

  it('does not save (and does not tell anyone) while a new option has no name; saves once it has one', async () => {
    await useToothOptions.getState().load();
    useToothOptions.getState().edit((m, at) => addOwn(m, 'plan', 'u_aaaaaaa3', at));
    expect(await useToothOptions.getState().flush()).toBe(false);
    expect(useToothOptions.getState().save).toBe('invalid');
    expect(useToothOptions.getState().issues.some((i) => i.path === 'plan.0.label.en' && i.code === 'required')).toBe(true);
    expect(await kvGet(MY_TOOTH_OPTIONS_KEY, null)).toBeNull();
    expect(changes).toEqual([]);
    useToothOptions.getState().edit((m, at) => changeOwn(m, 'plan', 'u_aaaaaaa3', { label: { en: 'Splint', ar: 'Splint' } }, at));
    expect(await useToothOptions.getState().flush()).toBe(true);
    expect(useToothOptions.getState().save).toBe('saved');
    expect((await kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, emptyMyToothOptions())).plan).toHaveLength(1);
    expect(changes).toEqual(['toothOptions']);
  });

  it('a reload never overwrites changes that are not saved yet', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, { ...emptyMyToothOptions(), hidden: ['plan:whitening'], updatedAt: 5 });
    await useToothOptions.getState().load();
    useToothOptions.getState().edit((m, at) => ({ ...m, hidden: [], updatedAt: at }));
    await useToothOptions.getState().load();
    expect(useToothOptions.getState().mine.hidden).toEqual([]);
    await useToothOptions.getState().flush();
    expect(useToothOptions.getState().save).toBe('saved');
  });

  it('only a hidden option (nothing own) does not count as making an own option', async () => {
    await useToothOptions.getState().load();
    useToothOptions.getState().edit((m, at) => ({ ...m, hidden: ['plan:whitening'], updatedAt: at }));
    await useToothOptions.getState().flush();
    expect(trackToothOptionOwn).not.toHaveBeenCalled();
  });

  it('clearing (signing out) forgets the working copy', async () => {
    await useToothOptions.getState().load();
    useToothOptions.getState().edit((m, at) => ({ ...m, hidden: ['plan:whitening'], updatedAt: at }));
    useToothOptions.getState().clear();
    expect(useToothOptions.getState()).toMatchObject({ ready: false, mine: emptyMyToothOptions(), save: 'idle' });
    await sleep(MINE_AUTOSAVE_MS + 150); // the pending save is gone with it
    expect(await kvGet(MY_TOOTH_OPTIONS_KEY, null)).toBeNull();
  });
});
