import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Library, PrefsAnswer } from '@casecapture/shared';
import { closeUserDb, db, deleteUserDb, kvGet, openUserDb } from '@/storage/db';
import type { CustomTemplate, LearnedItem, PairItem, PhotoCorrection } from '@/storage/db';
import { useSpecialties } from '@/app/stores';
import { useLearning } from '@/features/learning/engine';
import { useDrive } from '@/features/drive/store';
import { ApiError } from '@/features/auth/api';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('./api', () => ({ libraryApi: api }));

const posted = vi.hoisted(() => [] as string[]);
vi.mock('@/app/crossTab', async (orig) => ({ ...(await orig<typeof import('@/app/crossTab')>()), postAccount: (t: string) => void posted.push(t) }));

const listeners = vi.hoisted(() => ({ answer: null as null | ((a: PrefsAnswer) => void) }));
vi.mock('@/features/prefs/sync', () => ({
  onPrefsAnswer: (fn: (a: PrefsAnswer) => void) => {
    listeners.answer = fn;
    return () => {
      listeners.answer = null;
    };
  },
}));

import { LAZY_PUSH_MS, LEARNING_PUSH_MS, RETRY_MS, STATE_KEY, TEMPLATE_PUSH_MS, libraryRunningFor, pullLibraryNow, startLibrarySync, stopLibrarySync, type LibraryState } from './sync';
import { noteLibraryChange } from './changes';
import { buildLibraryPayload, hashLibrary, type LibraryRows } from './payload';

const SHA1 = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
const SHA3 = 'c'.repeat(64);

const tpl = (id: string, over: Partial<CustomTemplate> = {}): CustomTemplate => ({
  id,
  name: id,
  nameAr: id,
  icon: 'smile',
  desc: '',
  descAr: '',
  titles: { problem: 'P', steps: 'S', plan: 'Pl' },
  problem: [],
  steps: [],
  plan: [],
  findings: ['Crowding'],
  cc: [],
  caseTypes: [],
  photoCats: [],
  shots: [],
  widgets: [],
  builtIn: false,
  baseId: id,
  updatedAt: 10,
  ...over,
});
const lrn = (field: string, value: string, over: Partial<LearnedItem> = {}): LearnedItem => ({ id: `${field}::${value.toLowerCase()}`, field, value, count: 2, lastUsed: 50, custom: false, pinned: false, hidden: false, ...over });
const prs = (a: string, b: string, count = 2): PairItem => ({ id: `${a}||${b}`, a, b, count });
const cor = (over: Partial<PhotoCorrection> = {}): PhotoCorrection => ({ specialty: 'ortho', features: [0.1], nameHint: '', from: 'a', to: 'b', at: 7, ...over });

const file = (rows: Partial<LibraryRows>): Library => buildLibraryPayload({ templates: [], learned: [], pairs: [], corrections: [], ...rows })!;
const served = (library: Library, sha256 = SHA1) => ({ kind: 'file' as const, library, sha256 });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `library-sync-${++n}`;
  await openUserDb(userId);
  posted.length = 0;
  listeners.answer = null;
  useDrive.setState({ status: 'idle' });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  api.get.mockReset().mockResolvedValue({ kind: 'none' });
  api.put.mockReset().mockResolvedValue({ sha256: SHA2, size: 10, at: 1 });
});
afterEach(async () => {
  stopLibrarySync();
  vi.useRealTimers();
  closeUserDb();
  await deleteUserDb(userId);
});

const state = () => kvGet<LibraryState | null>(STATE_KEY, null);
const sentBody = (call = 0) => api.put.mock.calls[call]![0] as Library;
const quiet = (ms = 40) => new Promise((r) => setTimeout(r, ms));

describe('reading the account file', () => {
  it('an account without a file is seeded with what this device has (no If-Match: there is nothing to protect)', async () => {
    await db.templates.put(tpl('ortho'));
    await db.learned.put(lrn('ortho|findings', 'Crowding'));
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.get).toHaveBeenCalledWith(null);
    expect(api.put.mock.calls[0]![1]).toBeNull();
    expect(sentBody().templates.map((t) => t.id)).toEqual(['ortho']);
    expect(sentBody().learned.map((l) => l.value)).toEqual(['Crowding']);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA2 }));
  });

  it('nothing here and nothing there: nothing is sent', async () => {
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    await quiet();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('merges the file into the database, refreshes the stores, tells the other tabs, and sends what the file lacked once', async () => {
    await db.templates.put(tpl('ortho'));
    api.get.mockResolvedValue(served(file({ templates: [tpl('endo')], learned: [lrn('endo|findings', 'Calcified canal')] }), SHA1));
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect((await db.templates.toArray()).map((t) => t.id).sort()).toEqual(['endo', 'ortho']);
    expect((await db.learned.toArray()).map((l) => l.value)).toEqual(['Calcified canal']);
    await vi.waitFor(() => expect(useSpecialties.getState().custom.map((t) => t.id).sort()).toEqual(['endo', 'ortho']));
    await vi.waitFor(() => expect(useLearning.getState().items.size).toBe(1));
    expect(posted).toContain('library');
    // The save carries the fingerprint it was merged into.
    expect(api.put.mock.calls[0]![1]).toBe(SHA1);
    expect(sentBody().templates.map((t) => t.id)).toEqual(['endo', 'ortho']);
  });

  it('a file this device already holds exactly (same content): nothing to merge, nothing to send, and the fingerprint is remembered', async () => {
    await db.templates.put(tpl('ortho'));
    api.get.mockResolvedValue(served(file({ templates: [tpl('ortho')] }), SHA3));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA3 }));
    await quiet();
    expect(api.put).not.toHaveBeenCalled();
    expect(posted).not.toContain('library');
    expect((await state())!.sentHash).toBeTypeOf('string');
  });

  it('"nothing new" (304) after a restart: nothing is sent, because the file is the one last sent', async () => {
    await db.templates.put(tpl('ortho'));
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA2 }));
    stopLibrarySync();
    api.get.mockResolvedValue({ kind: 'unchanged' });
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenLastCalledWith(SHA2));
    await quiet();
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('a change made while the app was closed (never sent) goes out at the next start', async () => {
    await db.templates.put(tpl('ortho'));
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA2 }));
    stopLibrarySync();
    await db.templates.put(tpl('ortho', { updatedAt: 99, name: 'Renamed' }));
    api.get.mockResolvedValue({ kind: 'unchanged' });
    api.put.mockResolvedValue({ sha256: SHA3, size: 10, at: 2 });
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    expect(api.put.mock.calls[1]![1]).toBe(SHA2);
    expect(sentBody(1).templates[0]!.name).toBe('Renamed');
  });

  it('a value the dentist typed (custom) that is in the account file is not taken in', async () => {
    const lib = file({ learned: [lrn('ortho|findings', 'Crowding')] });
    lib.learned.push({ ...lib.learned[0]!, id: 'ortho|findings::typed word', value: 'Typed word', custom: true });
    api.get.mockResolvedValue(served(lib, SHA1));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA1 }));
    expect((await db.learned.toArray()).map((l) => l.value)).toEqual(['Crowding']);
  });

  it('merge rules are the Google Drive ones: the newer template wins, a learned row that exists here stays, the higher pair count wins, corrections are not repeated', async () => {
    await db.templates.put(tpl('ortho', { updatedAt: 100, name: 'Mine (newer)' }));
    await db.learned.put(lrn('ortho|findings', 'Crowding', { count: 9 }));
    await db.pairs.put(prs('ortho|findings=crowding', 'ortho|findings=spacing', 3));
    await db.corrections.add(cor({ id: undefined }));
    await db.learned.put(lrn('ortho|findings', 'Spacing'));
    const theirs = file({
      templates: [tpl('ortho', { updatedAt: 50, name: 'Theirs (older)' })],
      learned: [lrn('ortho|findings', 'Crowding', { count: 1 }), lrn('ortho|findings', 'Spacing')],
      pairs: [prs('ortho|findings=crowding', 'ortho|findings=spacing', 8)],
      corrections: [cor(), cor({ at: 8 })],
    });
    api.get.mockResolvedValue(served(theirs));
    startLibrarySync(userId);
    // what the file lacked (our newer template, the higher count) is sent back once
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(sentBody().templates[0]!.name).toBe('Mine (newer)');
    expect((await db.templates.get('ortho'))!.name).toBe('Mine (newer)');
    expect((await db.learned.get('ortho|findings::crowding'))!.count).toBe(9);
    expect((await db.pairs.get('ortho|findings=crowding||ortho|findings=spacing'))!.count).toBe(8);
    expect(await db.corrections.count()).toBe(2);
  });

  it('a template deleted here comes back from the account file (a plain delete leaves no note, exactly as with the Google Drive library)', async () => {
    api.get.mockResolvedValue(served(file({ templates: [tpl('ortho')] })));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect(await db.templates.get('ortho')).toBeTruthy());
  });
});

describe("a dentist's own template that was deleted", () => {
  const own = (over: Partial<CustomTemplate> = {}) => tpl('t_abcdefghijkl', { name: 'Smile lab', ...over });
  // real times: a note of a deletion older than half a year is no longer kept or sent
  const T = Date.now();

  it('is not brought back by the account file when it was deleted here: the note of the deletion is newer and is sent to the file', async () => {
    await db.templates.put(own({ updatedAt: T - 1000, deletedAt: T - 1000 }));
    api.get.mockResolvedValue(served(file({ templates: [own({ updatedAt: T - 5000 })] })));
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect((await db.templates.get('t_abcdefghijkl'))!.deletedAt).toBe(T - 1000);
    expect(sentBody().templates.find((t) => t.id === 't_abcdefghijkl')).toMatchObject({ deletedAt: T - 1000, updatedAt: T - 1000 });
  });

  it('reaches this device from the account file (it was deleted on another one): the template is gone from the lists, and the note stays so it is not sent back as alive', async () => {
    await db.templates.put(own({ updatedAt: T - 5000 }));
    await useSpecialties.getState().load();
    api.get.mockResolvedValue(served(file({ templates: [own({ updatedAt: T - 100, deletedAt: T - 100 })] })));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect((await db.templates.get('t_abcdefghijkl'))!.deletedAt).toBe(T - 100));
    await quiet(60);
    expect(api.put).not.toHaveBeenCalled(); // the file already says it
    expect(useSpecialties.getState().custom.find((c) => c.id === 't_abcdefghijkl')?.deletedAt).toBe(T - 100);
  });

  it('hidden travels too, and the newer change wins either way', async () => {
    await db.templates.put(own({ updatedAt: T - 5000 }));
    api.get.mockResolvedValue(served(file({ templates: [own({ updatedAt: T - 100, hidden: true })] })));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect((await db.templates.get('t_abcdefghijkl'))!.hidden).toBe(true));
  });
});

describe('sending a change', () => {
  it('a template saved: sent about 5 seconds later with the fingerprint merged into; the same file is never sent twice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockResolvedValue(served(file({}), SHA1));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA1 }));
    await db.templates.put(tpl('ortho'));
    noteLibraryChange('template');
    await vi.advanceTimersByTimeAsync(TEMPLATE_PUSH_MS - 100);
    expect(api.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0]![1]).toBe(SHA1);
    // nothing changed, a change is "noted" anyway (a template re-saved identically): not sent
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA2 }));
    noteLibraryChange('template');
    await vi.advanceTimersByTimeAsync(TEMPLATE_PUSH_MS + 100);
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('several quick template changes become one request', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    await db.templates.put(tpl('ortho'));
    noteLibraryChange('template');
    await vi.advanceTimersByTimeAsync(3000);
    await db.templates.put(tpl('endo'));
    noteLibraryChange('template');
    await vi.advanceTimersByTimeAsync(3000);
    expect(api.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(sentBody().templates.map((t) => t.id)).toEqual(['endo', 'ortho']);
  });

  it('a new learned value is sent about a minute later (not extended by further use), with the latest numbers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    await db.learned.put(lrn('ortho|findings', 'Crowding'));
    noteLibraryChange('learning');
    await vi.advanceTimersByTimeAsync(40_000);
    await db.learned.put(lrn('ortho|findings', 'Crowding', { count: 3 }));
    noteLibraryChange('learning');
    await vi.advanceTimersByTimeAsync(LEARNING_PUSH_MS - 40_000 + 100);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(sentBody().learned[0]!.count).toBe(3);
  });

  it('a change that is waiting goes out at once when the tab is hidden', async () => {
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    await db.templates.put(tpl('ortho'));
    noteLibraryChange('template');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  });

  it('another device saved in between (412): the new file is read and merged, and the save is tried once more', async () => {
    api.get.mockResolvedValueOnce(served(file({}), SHA1));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA1 }));
    await db.templates.put(tpl('ortho'));
    api.put.mockRejectedValueOnce(new ApiError(412, 'library_changed')).mockResolvedValueOnce({ sha256: SHA3, size: 10, at: 3 });
    api.get.mockResolvedValueOnce(served(file({ templates: [tpl('endo')] }), SHA2));
    noteLibraryChange('template');
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(2), { timeout: 8000 });
    expect(api.put.mock.calls[0]![1]).toBe(SHA1);
    expect(api.put.mock.calls[1]![1]).toBe(SHA2);
    expect(sentBody(1).templates.map((t) => t.id)).toEqual(['endo', 'ortho']);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA3 }));
  }, 12000);

  it('a second refusal is not retried in a loop (the change waits for the next chance)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockResolvedValue(served(file({}), SHA1));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA1 }));
    await db.templates.put(tpl('ortho'));
    api.put.mockRejectedValue(new ApiError(412, 'library_changed'));
    noteLibraryChange('template');
    await vi.advanceTimersByTimeAsync(TEMPLATE_PUSH_MS + 200);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.put).toHaveBeenCalledTimes(2);
    // and the retry timer tries again a minute later
    api.put.mockResolvedValue({ sha256: SHA3, size: 10, at: 4 });
    await vi.advanceTimersByTimeAsync(RETRY_MS + 200);
    await vi.waitFor(() => expect(api.put.mock.calls.length).toBeGreaterThanOrEqual(3));
    warn.mockRestore();
  });

  it('a server error keeps the wish and tries again after a minute', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    await db.templates.put(tpl('ortho'));
    api.put.mockRejectedValueOnce(new ApiError(429, 'rate_limited'));
    noteLibraryChange('template');
    await vi.advanceTimersByTimeAsync(TEMPLATE_PUSH_MS + 200);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(RETRY_MS + 200);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    warn.mockRestore();
  });
});

describe('privacy of the request', () => {
  it('nothing typed by the dentist, no chief-complaint word, no file-name hint and no case or photo field is ever in the body', async () => {
    await db.templates.put(tpl('ortho'));
    await db.learned.bulkPut([
      lrn('ortho|findings', 'Crowding'),
      lrn('ortho|plan.appliance', 'Braces'),
      lrn('ortho|findings', 'Hanan Mahmoud 0100', { custom: true }),
      lrn('ortho|cc', 'pain in tooth 36', { custom: false }),
      lrn('ortho|cc', 'Mrs Mona wants whiter teeth', { custom: true }),
    ]);
    await db.pairs.bulkPut([
      prs('ortho|findings=crowding', 'ortho|plan.appliance=braces', 4),
      prs('ortho|findings=hanan mahmoud 0100', 'ortho|plan.appliance=braces', 9),
      prs('ortho|cc=pain in tooth 36', 'ortho|plan.appliance=braces', 9),
    ]);
    await db.corrections.add(cor({ nameHint: 'ahmed ali front', id: undefined }));
    await db.cases.put({ id: 'c1', patientName: 'Secret Patient', title: 'Secret case' } as never);
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const text = JSON.stringify(sentBody());
    for (const bad of ['Hanan', 'Mona', 'pain in tooth', 'whiter', 'ahmed', 'Secret', 'patientName', 'ortho|cc']) expect(text).not.toContain(bad);
    expect(sentBody().pairs).toHaveLength(1);
    expect(sentBody().corrections.every((c) => c.nameHint === '')).toBe(true);
    expect(text).toContain('Crowding');
  });
});

describe('when it must wait', () => {
  it('does nothing while a Google Drive restore runs, and carries on when it ends (also sending what the restore brought in)', async () => {
    useDrive.setState({ status: 'restoring' });
    await db.templates.put(tpl('ortho'));
    startLibrarySync(userId);
    await quiet();
    expect(api.get).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
    useDrive.setState({ status: 'idle' });
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  });

  it('does nothing offline and goes when the internet is back', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await db.templates.put(tpl('ortho'));
    startLibrarySync(userId);
    await quiet();
    expect(api.get).not.toHaveBeenCalled();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  });
});

describe('the account says the file changed', () => {
  it('a preferences answer with a different library fingerprint reads the file; the same one does not', async () => {
    api.get.mockResolvedValue(served(file({}), SHA1));
    startLibrarySync(userId);
    await vi.waitFor(async () => expect(await state()).toMatchObject({ sha: SHA1 }));
    await quiet();
    api.get.mockClear();
    const answer = (sha256: string) => ({ library: { sha256, size: 1, at: 1 } }) as unknown as PrefsAnswer;
    listeners.answer!(answer(SHA1));
    await quiet();
    expect(api.get).not.toHaveBeenCalled();
    api.get.mockResolvedValue(served(file({ templates: [tpl('endo')] }), SHA3));
    listeners.answer!(answer(SHA3));
    await vi.waitFor(async () => expect(await db.templates.get('endo')).toBeTruthy());
  });

  it('pullLibraryNow reads the file now, and does nothing when the engine is not running', async () => {
    await pullLibraryNow();
    expect(api.get).not.toHaveBeenCalled();
    startLibrarySync(userId);
    expect(libraryRunningFor()).toBe(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    api.get.mockResolvedValue(served(file({ templates: [tpl('endo')] }), SHA3));
    await pullLibraryNow();
    expect(await db.templates.get('endo')).toBeTruthy();
  });

  it('stopping forgets the dentist: a later change sends nothing', async () => {
    startLibrarySync(userId);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    stopLibrarySync();
    expect(libraryRunningFor()).toBeNull();
    await db.templates.put(tpl('ortho'));
    noteLibraryChange('template');
    await quiet(60);
    expect(api.put).not.toHaveBeenCalled();
  });
});

describe('the fingerprint rule', () => {
  it('uses one stable fingerprint for the same content', async () => {
    const a = file({ templates: [tpl('ortho')] });
    const b = file({ templates: [tpl('ortho')] });
    expect(await hashLibrary(a)).toBe(await hashLibrary(b));
    expect(TEMPLATE_PUSH_MS).toBe(5000);
    expect(LEARNING_PUSH_MS).toBe(60_000);
    expect(LAZY_PUSH_MS).toBe(30 * 60_000);
  });
});
