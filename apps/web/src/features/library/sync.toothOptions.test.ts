import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { librarySchema, type Library, type PrefsAnswer } from '@casecapture/shared';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useDrive } from '@/features/drive/store';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { MY_TOOTH_OPTIONS_KEY, addOwn, changeOwn, emptyMyToothOptions, setHidden, type MyToothOptions } from '@/features/specialties/widgets/toothOptionsConfig';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('./api', () => ({ libraryApi: api }));
vi.mock('@/app/crossTab', async (orig) => ({ ...(await orig<typeof import('@/app/crossTab')>()), postAccount: () => undefined }));
vi.mock('@/features/prefs/sync', () => ({ onPrefsAnswer: (_fn: (a: PrefsAnswer) => void) => () => undefined }));
vi.mock('@/features/sync/caseEvents', () => ({ trackToothOptionOwn: vi.fn(async () => undefined), trackFeature: vi.fn(async () => undefined) }));

import { TEMPLATE_PUSH_MS, STATE_KEY, startLibrarySync, stopLibrarySync, type LibraryState } from './sync';
import { noteLibraryChange } from './changes';
import { buildLibraryPayload, hashLibrary, isEmptyLibrary } from './payload';

/** The dentist's own tooth-chart options in the account's library file: pushed, merged (the newer copy wins as a whole) and converging. */

const SHA1 = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
const T = 1_790_000_000_000;
const l = (x: string) => ({ en: x, ar: x });
const withOne = (name: string, at: number, extra: Partial<MyToothOptions> = {}): MyToothOptions =>
  ({ ...changeOwn(addOwn(emptyMyToothOptions(), 'plan', 'u_aaaaaaa1', at), 'plan', 'u_aaaaaaa1', { label: l(name) }, at + 1), ...extra }) as MyToothOptions;
const file = (toothOptions: MyToothOptions | null): Library => buildLibraryPayload({ templates: [], learned: [], pairs: [], corrections: [], toothOptions })!;
const served = (library: Library, sha256 = SHA1) => ({ kind: 'file' as const, library, sha256 });
const kvMine = () => kvGet<MyToothOptions | null>(MY_TOOTH_OPTIONS_KEY, null);
const sentBody = (call = 0) => api.put.mock.calls[call]![0] as Library;
/** The machine is shared with other builders: give the device database room. */
const waitFor = <T,>(fn: () => T | Promise<T>) => vi.waitFor(fn, { timeout: 6000, interval: 25 });
const quiet = (ms = 40) => new Promise((r) => setTimeout(r, ms));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `library-tooth-${++n}`;
  await openUserDb(userId);
  useToothOptions.getState().clear();
  useDrive.setState({ status: 'idle' });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  api.get.mockReset().mockResolvedValue({ kind: 'none' });
  api.put.mockReset().mockResolvedValue({ sha256: SHA2, size: 10, at: 1 });
});
afterEach(async () => {
  stopLibrarySync();
  vi.useRealTimers();
  useToothOptions.getState().clear();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the library file with tooth options', () => {
  it('carries the section only when the dentist saved something; a file without it stays valid', () => {
    expect(file(null).toothOptions).toBeUndefined();
    expect(librarySchema.safeParse(file(null)).success).toBe(true);
    expect(isEmptyLibrary(file(null))).toBe(true);
    const lib = file(withOne('Splint', T));
    expect(lib.toothOptions!.plan[0]!.label.en).toBe('Splint');
    expect(librarySchema.safeParse(lib).success).toBe(true);
    expect(isEmptyLibrary(lib)).toBe(false);
    // a copy emptied by a reset is still sent (it is how other devices learn of the reset); one never saved is not
    expect(file({ ...emptyMyToothOptions(), updatedAt: T }).toothOptions).toMatchObject({ plan: [], updatedAt: T });
    expect(file(emptyMyToothOptions()).toothOptions).toBeUndefined();
  });

  it('is the same file (same fingerprint) on two devices holding the same options', async () => {
    expect(await hashLibrary(file(withOne('Splint', T)))).toBe(await hashLibrary(file(withOne('Splint', T))));
    expect(await hashLibrary(file(withOne('Splint', T)))).not.toBe(await hashLibrary(file(withOne('Splints', T))));
  });

  it('leaves a section out on its own when it does not fit, never the rest of the file', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = { ...withOne('Splint', T), plan: [{ id: 'caries', label: l('Not own') }] } as unknown as MyToothOptions;
    const lib = buildLibraryPayload({ templates: [], learned: [], pairs: [], corrections: [], toothOptions: broken });
    expect(lib).not.toBeNull();
    expect(lib!.toothOptions).toBeUndefined();
    warn.mockRestore();
  });

  it('holds only vocabulary: nothing patient-like is added to the file by the section', () => {
    const body = JSON.stringify(file(withOne('Splint', T, { hidden: ['plan:whitening'] })));
    expect(body).not.toMatch(/nameHint|patient|phone|email/i);
    expect(Object.keys(file(withOne('Splint', T)).toothOptions!).sort()).toEqual(['findings', 'firstBySpecialty', 'hidden', 'plan', 'updatedAt', 'v']);
  });
});

describe('syncing the dentist tooth options', () => {
  it('an account with no file is seeded with the options this device has', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, withOne('Splint', T));
    startLibrarySync(userId);
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(sentBody().toothOptions!.plan.map((o) => o.label.en)).toEqual(['Splint']);
  });

  it('a file without the section and a device that has options: the device pushes them', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, withOne('Splint', T));
    api.get.mockResolvedValue(served(file(null), SHA1));
    startLibrarySync(userId);
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![1]).toBe(SHA1);
    expect(sentBody().toothOptions!.updatedAt).toBeGreaterThan(0);
  });

  it('a newer file replaces the device copy as a whole (and the open screen reloads it); nothing is sent back', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, withOne('Old splint', T));
    api.get.mockResolvedValue(served(file(withOne('New splint', T + 5000, { hidden: ['plan:whitening'] })), SHA1));
    startLibrarySync(userId);
    await waitFor(async () => expect((await kvMine())!.plan[0]!.label.en).toBe('New splint'));
    expect((await kvMine())!.hidden).toEqual(['plan:whitening']);
    await waitFor(() => expect(useToothOptions.getState().mine.plan[0]?.label.en).toBe('New splint'));
    await quiet(80);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('an older file never replaces the device copy: the device pushes its own', async () => {
    await kvSet(MY_TOOTH_OPTIONS_KEY, withOne('New splint', T + 5000));
    api.get.mockResolvedValue(served(file(withOne('Old splint', T)), SHA1));
    startLibrarySync(userId);
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect((await kvMine())!.plan[0]!.label.en).toBe('New splint');
    expect(sentBody().toothOptions!.plan[0]!.label.en).toBe('New splint');
  });

  it('a device with none takes the file copy; a reset (an emptied newer copy) wins over older options', async () => {
    api.get.mockResolvedValue(served(file(withOne('Splint', T)), SHA1));
    startLibrarySync(userId);
    await waitFor(async () => expect((await kvMine())!.plan).toHaveLength(1));
    stopLibrarySync();
    api.get.mockResolvedValue(served(file({ ...emptyMyToothOptions(), updatedAt: T + 9000 }), SHA2));
    startLibrarySync(userId);
    await waitFor(async () => expect((await kvMine())!.plan).toHaveLength(0));
    expect((await kvMine())!.updatedAt).toBe(T + 9000);
  });

  it('two devices converge on the newer copy, whichever reads first', async () => {
    const a = withOne('From A', T + 100);
    const b = setHidden(withOne('From B', T), 'plan', 'crown.zirconia', true, T + 9000);
    // device A reads the file of B
    await kvSet(MY_TOOTH_OPTIONS_KEY, a);
    api.get.mockResolvedValue(served(file(b), SHA1));
    startLibrarySync(userId);
    await waitFor(async () => expect((await kvMine())!.updatedAt).toBe(b.updatedAt));
    await waitFor(async () => expect(await kvGet<LibraryState | null>(STATE_KEY, null)).toMatchObject({ sentHash: expect.any(String) }));
    expect(api.put).not.toHaveBeenCalled(); // it already holds exactly what the file says
    stopLibrarySync();
    // device B (its own notes about the server file) reads the older file of A and keeps its own
    await kvSet(STATE_KEY, null);
    await kvSet(MY_TOOTH_OPTIONS_KEY, b);
    api.get.mockResolvedValue(served(file(a), SHA1));
    startLibrarySync(userId);
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    await waitFor(async () => expect(await kvGet<LibraryState | null>(STATE_KEY, null)).toMatchObject({ sha: SHA2 }));
    expect((await kvMine())!.updatedAt).toBe(b.updatedAt);
  });

  it('a saved change is sent about 5 seconds later with the library, and an identical file is never sent twice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockResolvedValue(served(file(null), SHA1));
    startLibrarySync(userId);
    await waitFor(async () => expect(await kvGet<LibraryState | null>(STATE_KEY, null)).toMatchObject({ sha: SHA1 }));
    await kvSet(MY_TOOTH_OPTIONS_KEY, withOne('Splint', T));
    noteLibraryChange('toothOptions');
    await vi.advanceTimersByTimeAsync(TEMPLATE_PUSH_MS - 100);
    expect(api.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(sentBody().toothOptions!.plan[0]!.label.en).toBe('Splint');
    noteLibraryChange('toothOptions');
    await vi.advanceTimersByTimeAsync(TEMPLATE_PUSH_MS + 100);
    expect(api.put).toHaveBeenCalledTimes(1);
  });
});
