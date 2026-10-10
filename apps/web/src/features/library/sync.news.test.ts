import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Library } from '@casecapture/shared';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import type { CustomTemplate, LearnedItem, PairItem, PhotoCorrection } from '@/storage/db';
import { useDrive } from '@/features/drive/store';
import { ApiError } from '@/features/auth/api';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('./api', () => ({ libraryApi: api }));
vi.mock('@/app/crossTab', async (orig) => ({ ...(await orig<typeof import('@/app/crossTab')>()), postAccount: () => undefined }));
vi.mock('@/features/prefs/sync', () => ({ onPrefsAnswer: () => () => undefined }));

import { LAZY_PUSH_MS, LEARNING_PUSH_MS, STATE_KEY, TEMPLATE_PUSH_MS, startLibrarySync, stopLibrarySync, type LibraryState } from './sync';
import { noteLibraryChange } from './changes';
import { buildLibraryPayload, hashLibrary, hashLibraryNews, type LibraryRows } from './payload';

/**
 * The library file is sent only when there is NEWS (a template or tooth options changed, a learned value or a correction the server's file
 * does not have). Usage numbers (counts, last-used times, pairs) travel at most every LAZY_PUSH_MS. The clock is faked (timers AND Date).
 */

const MIN = 60_000;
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
const F = 'ortho|findings';
const lrn = (value: string, over: Partial<LearnedItem> = {}): LearnedItem => ({ id: `${F}::${value.toLowerCase()}`, field: F, value, count: 2, lastUsed: 50, custom: false, pinned: false, hidden: false, ...over });
const side = (value: string) => `${F}=${value.toLowerCase()}`;
const prs = (a: string, b: string, count = 2): PairItem => ({ id: `${side(a)}||${side(b)}`, a: side(a), b: side(b), count });
const cor = (over: Partial<PhotoCorrection> = {}): PhotoCorrection => ({ specialty: 'ortho', features: [0.1], nameHint: '', from: 'a', to: 'b', at: 7, ...over });
const file = (rows: Partial<LibraryRows>): Library => buildLibraryPayload({ templates: [], learned: [], pairs: [], corrections: [], ...rows })!;

const hex = (n: number) => n.toString(16).padStart(64, '0');
/** A server that holds one file, like the real one: a read answers "nothing new" for the fingerprint it holds; a save needs the fingerprint it holds (else 412). */
function fakeServer(initial: Library | null = null) {
  const s = { lib: initial, ver: initial ? 1 : 0, puts: 0 };
  api.get.mockImplementation(async (known: string | null) => {
    if (!s.lib) return { kind: 'none' };
    if (known === hex(s.ver)) return { kind: 'unchanged' };
    return { kind: 'file', library: structuredClone(s.lib), sha256: hex(s.ver) };
  });
  api.put.mockImplementation(async (lib: Library, ifMatch: string | null) => {
    if (s.lib && ifMatch !== hex(s.ver)) throw new ApiError(412, 'library_changed');
    s.puts++;
    s.lib = structuredClone(lib);
    s.ver++;
    return { sha256: hex(s.ver), size: 10, at: s.ver };
  });
  return s;
}

const dbs: string[] = [];
let n = 0;
const newDevice = () => `library-news-${++n}`;
async function switchDevice(name: string) {
  stopLibrarySync();
  closeUserDb();
  if (!dbs.includes(name)) dbs.push(name);
  await openUserDb(name);
}
/** Let every step that is due (and the database and hashing work behind it) finish. The fake clock does not move; real time does (the database and WebCrypto are real). */
async function flush(ms = 60) {
  await vi.advanceTimersByTimeAsync(0);
  const end = performance.now() + ms;
  while (performance.now() < end) await new Promise<void>((r) => setImmediate(r));
}
async function startDevice(name: string) {
  await switchDevice(name);
  startLibrarySync(name);
  await flush();
}
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
};
const state = () => kvGet<LibraryState | null>(STATE_KEY, null);
const sentBody = (call = 0) => api.put.mock.calls[call]![0] as Library;
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
  if (hidden) document.dispatchEvent(new Event('visibilitychange'));
};
/** What the notes of a device look like after it saved `lib` five minutes ago. */
const notesFor = async (lib: Library, over: Partial<LibraryState> = {}): Promise<LibraryState> => ({
  sha: hex(1),
  sentHash: await hashLibrary(lib),
  newsHash: await hashLibraryNews(lib),
  putAt: Date.now() - 5 * MIN,
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-10-10T12:00:00Z'));
  useDrive.setState({ status: 'idle' });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  setHidden(false);
  api.get.mockReset().mockResolvedValue({ kind: 'none' });
  api.put.mockReset();
  dbs.length = 0;
});
afterEach(async () => {
  stopLibrarySync();
  vi.useRealTimers();
  closeUserDb();
  for (const name of dbs) await deleteUserDb(name);
});

describe('usage numbers alone are not sent', () => {
  it('ten minutes of repeat chip use: no save; then a NEW learned value: exactly one save about a minute later', async () => {
    const server = fakeServer();
    const me = newDevice();
    await switchDevice(me);
    await db.templates.put(tpl('ortho'));
    await db.learned.bulkPut([lrn('Crowding'), lrn('Spacing')]);
    startLibrarySync(me);
    await vi.waitFor(() => expect(server.puts).toBe(1)); // the account had no file: seeded once
    for (let i = 1; i <= 120; i++) {
      await db.learned.put(lrn(i % 2 ? 'Crowding' : 'Spacing', { count: 2 + i, lastUsed: 100 + i }));
      await db.pairs.put(prs('Crowding', 'Spacing', 2 + i));
      noteLibraryChange('learning');
      await vi.advanceTimersByTimeAsync(5_000);
    }
    await flush();
    expect(server.puts).toBe(1);
    await advance(LEARNING_PUSH_MS + 1_000); // the last waiting look (usage only) is over
    expect(server.puts).toBe(1);

    await db.learned.put(lrn('Open bite'));
    noteLibraryChange('learning');
    await advance(LEARNING_PUSH_MS - 1_000);
    expect(server.puts).toBe(1);
    await advance(2_000);
    expect(server.puts).toBe(2);
    expect(sentBody(1).learned.map((l) => l.value)).toContain('Open bite');
    // it carried the waiting usage numbers too
    expect(sentBody(1).learned.find((l) => l.value === 'Crowding')!.count).toBeGreaterThan(100);
  });

  it('a usage-only change waits for the 30 minutes since the last save: no save before, exactly one after, and none after that by itself', async () => {
    const server = fakeServer();
    const me = newDevice();
    await switchDevice(me);
    await db.learned.put(lrn('Crowding'));
    startLibrarySync(me);
    await vi.waitFor(() => expect(server.puts).toBe(1));
    const savedAt = Date.now();
    await db.learned.put(lrn('Crowding', { count: 9, lastUsed: 999 }));
    noteLibraryChange('learning');
    await advance(LEARNING_PUSH_MS + 1_000);
    expect(server.puts).toBe(1);
    await advance(savedAt + LAZY_PUSH_MS - Date.now() - 1_000);
    expect(server.puts).toBe(1);
    await advance(2_000);
    expect(server.puts).toBe(2);
    expect(sentBody(1).learned[0]!.count).toBe(9);
    await advance(3 * 60 * MIN);
    expect(server.puts).toBe(2);
    const putAt = (await state())!.putAt!;
    expect(putAt).toBeGreaterThanOrEqual(savedAt + LAZY_PUSH_MS);
    expect(putAt).toBeLessThan(savedAt + LAZY_PUSH_MS + 5_000);
  });

  it('a waiting usage change goes along with the next file that has news, whatever starts it', async () => {
    const server = fakeServer();
    const me = newDevice();
    await switchDevice(me);
    await db.learned.put(lrn('Crowding'));
    startLibrarySync(me);
    await vi.waitFor(() => expect(server.puts).toBe(1));
    await db.learned.put(lrn('Crowding', { count: 30 }));
    noteLibraryChange('learning');
    await advance(LEARNING_PUSH_MS + 1_000);
    expect(server.puts).toBe(1);
    await db.templates.put(tpl('ortho'));
    noteLibraryChange('template');
    await advance(TEMPLATE_PUSH_MS - 100);
    expect(server.puts).toBe(1);
    await advance(200); // templates and tooth options still go after 5 seconds
    expect(server.puts).toBe(2);
    expect(sentBody(1).templates.map((t) => t.id)).toEqual(['ortho']);
    expect(sentBody(1).learned[0]!.count).toBe(30);
  });

  it('the waiting change needs one timer, not many: a minute of learning notes over a long wait sets one lazy save', async () => {
    const server = fakeServer();
    const me = newDevice();
    await switchDevice(me);
    await db.learned.put(lrn('Crowding'));
    startLibrarySync(me);
    await vi.waitFor(() => expect(server.puts).toBe(1));
    for (let i = 0; i < 25; i++) {
      await db.learned.put(lrn('Crowding', { count: 3 + i }));
      noteLibraryChange('learning');
      await advance(MIN);
    }
    expect(server.puts).toBe(1); // 25 minutes in
    await advance(6 * MIN);
    expect(server.puts).toBe(2);
    await advance(10 * MIN);
    expect(server.puts).toBe(2);
  });
});

describe('the tab going hidden', () => {
  it('news goes at once; usage numbers only when 30 minutes have passed', async () => {
    const server = fakeServer();
    const me = newDevice();
    await switchDevice(me);
    await db.learned.put(lrn('Crowding'));
    startLibrarySync(me);
    await vi.waitFor(() => expect(server.puts).toBe(1));

    // news: at once, without waiting for the minute
    await db.learned.put(lrn('Spacing'));
    noteLibraryChange('learning');
    setHidden(true);
    await flush();
    expect(server.puts).toBe(2);
    setHidden(false);

    // usage only, inside the window: nothing
    await db.learned.put(lrn('Spacing', { count: 8 }));
    noteLibraryChange('learning');
    setHidden(true);
    await flush();
    expect(server.puts).toBe(2);
    setHidden(false);

    // usage only, 30 minutes after the last save (the clock jumps, e.g. a sleeping laptop): at once
    vi.setSystemTime(Date.now() + LAZY_PUSH_MS + MIN);
    setHidden(true);
    await flush();
    expect(server.puts).toBe(3);
    expect(sentBody(2).learned.find((l) => l.value === 'Spacing')!.count).toBe(8);
  });
});

describe('start', () => {
  it('an unchanged file and a usage-only difference inside the window: no save now; the lazy save comes when the window ends', async () => {
    const lib = file({ learned: [lrn('Crowding')] });
    const server = fakeServer(lib);
    const me = newDevice();
    await switchDevice(me);
    await kvSet(STATE_KEY, await notesFor(lib)); // saved 5 minutes ago
    await db.learned.put(lrn('Crowding', { count: 9 }));
    startLibrarySync(me);
    await flush();
    expect(server.puts).toBe(0);
    await advance(LAZY_PUSH_MS - 5 * MIN - 1_000);
    expect(server.puts).toBe(0);
    await advance(2_000);
    expect(server.puts).toBe(1);
    await advance(2 * 60 * MIN);
    expect(server.puts).toBe(1);
  });

  it('notes from the older app version (no news fingerprint): one save, then none', async () => {
    const lib = file({ learned: [lrn('Crowding')] });
    const server = fakeServer(lib);
    const me = newDevice();
    await switchDevice(me);
    await kvSet(STATE_KEY, { sha: hex(1), sentHash: await hashLibrary(lib) });
    await db.learned.put(lrn('Crowding', { count: 9 }));
    startLibrarySync(me);
    await flush();
    expect(server.puts).toBe(1);
    expect(await state()).toMatchObject({ newsHash: expect.any(String), putAt: expect.any(Number) });
    stopLibrarySync();
    await db.learned.put(lrn('Crowding', { count: 12 }));
    startLibrarySync(me);
    await advance(2 * MIN);
    expect(server.puts).toBe(1); // usage only, saved a moment ago
  });

  it('notes from the older app version and nothing different: no save, and the news fingerprint is filled in', async () => {
    const lib = file({ learned: [lrn('Crowding')] });
    const server = fakeServer(lib);
    const me = newDevice();
    await switchDevice(me);
    await kvSet(STATE_KEY, { sha: hex(1), sentHash: await hashLibrary(lib) });
    await db.learned.put(lrn('Crowding'));
    startLibrarySync(me);
    await flush();
    expect(server.puts).toBe(0);
    expect(await state()).toMatchObject({ newsHash: await hashLibraryNews(lib) });
  });

  it('a device that never saved sends a usage-only difference once (there is no 30-minute window to protect)', async () => {
    const lib = file({ learned: [lrn('Crowding')] });
    const server = fakeServer(lib);
    const me = newDevice();
    await switchDevice(me);
    await db.learned.put(lrn('Crowding', { count: 9 }));
    startLibrarySync(me);
    await flush();
    expect(server.puts).toBe(1);
  });
});

describe('two devices on one server', () => {
  it('A sends a new value; B takes it in and sends nothing back; B sends what the file lacks; no ping-pong over an hour', async () => {
    const server = fakeServer();
    const A = newDevice();
    const B = newDevice();

    // A seeds the account
    await switchDevice(A);
    await db.templates.put(tpl('ortho'));
    await db.learned.bulkPut([lrn('Crowding'), lrn('Spacing')]);
    await db.pairs.put(prs('Crowding', 'Spacing', 3));
    startLibrarySync(A);
    await vi.waitFor(() => expect(server.puts).toBe(1));
    await flush();

    // B is new: it takes the file in and has nothing to add
    await startDevice(B);
    expect((await db.learned.toArray()).map((l) => l.value).sort()).toEqual(['Crowding', 'Spacing']);
    expect(server.puts).toBe(1);

    // A learns a new value
    await startDevice(A);
    await db.learned.put(lrn('Open bite'));
    noteLibraryChange('learning');
    await advance(LEARNING_PUSH_MS + 1_000);
    expect(server.puts).toBe(2);

    // B merges it and sends nothing back (it has nothing new), however often it looks
    await startDevice(B);
    expect((await db.learned.toArray()).map((l) => l.value)).toContain('Open bite');
    await advance(5 * MIN);
    expect(server.puts).toBe(2);

    // B holds a learned value and a template the file lacks: it sends them (news)
    await db.learned.put(lrn('Deep bite'));
    await db.templates.put(tpl('endo'));
    noteLibraryChange('template');
    await advance(TEMPLATE_PUSH_MS + 1_000);
    expect(server.puts).toBe(3);
    expect(sentBody(2).learned.map((l) => l.value)).toContain('Deep bite');

    // A merges them and sends nothing back
    await startDevice(A);
    expect((await db.learned.toArray()).map((l) => l.value)).toContain('Deep bite');
    expect((await db.templates.toArray()).map((t) => t.id).sort()).toEqual(['endo', 'ortho']);
    await advance(5 * MIN);
    expect(server.puts).toBe(3);

    // an hour of work on both (usage numbers only), the dentist switching device every 5 minutes: only the lazy saves, never a ping-pong
    const before = server.puts;
    for (let i = 0; i < 12; i++) {
      await startDevice(i % 2 ? B : A);
      await db.learned.put(lrn('Crowding', { count: 10 + i }));
      await db.pairs.put(prs('Crowding', 'Spacing', 10 + i));
      noteLibraryChange('learning');
      await advance(5 * MIN);
    }
    console.info(`PUTs in the simulated hour (usage numbers only, 12 switches): ${server.puts - before}`);
    expect(server.puts - before).toBeLessThanOrEqual(4);
  });

  it('a pair count that differs after a merge does not cause an immediate save', async () => {
    const lib = file({ learned: [lrn('Crowding'), lrn('Spacing')], pairs: [prs('Crowding', 'Spacing', 3)] });
    const server = fakeServer(lib);
    server.ver = 4; // the file is a newer one than this device has merged
    const me = newDevice();
    await switchDevice(me);
    await kvSet(STATE_KEY, { sha: hex(1), sentHash: 'old', newsHash: 'old', putAt: Date.now() - 2 * MIN });
    await db.learned.bulkPut([lrn('Crowding'), lrn('Spacing')]);
    await db.pairs.put(prs('Crowding', 'Spacing', 9)); // ours is higher: kept after the merge
    startLibrarySync(me);
    await flush();
    expect((await db.pairs.toArray())[0]!.count).toBe(9);
    expect(server.puts).toBe(0);
    await advance(10 * MIN);
    expect(server.puts).toBe(0);
    await advance(LAZY_PUSH_MS);
    expect(server.puts).toBe(1);
    expect(sentBody().pairs[0]!.count).toBe(9);
  });

  it('a correction the file lacks is news; a correction both have is not', async () => {
    const lib = file({ corrections: [cor()] });
    const server = fakeServer(lib);
    const me = newDevice();
    await switchDevice(me);
    await kvSet(STATE_KEY, await notesFor(lib));
    await db.corrections.add(cor({ id: undefined }));
    startLibrarySync(me);
    await flush();
    expect(server.puts).toBe(0);
    await db.corrections.add(cor({ at: 8, id: undefined }));
    noteLibraryChange('learning');
    await advance(LEARNING_PUSH_MS + 1_000);
    expect(server.puts).toBe(1);
    expect(sentBody().corrections).toHaveLength(2);
  });
});

describe('another device saved in between (412)', () => {
  it('news: the file is read and merged, and the save is tried once more (two saves at most)', async () => {
    const lib = file({ learned: [lrn('Crowding')] });
    const server = fakeServer(lib);
    const me = newDevice();
    await switchDevice(me);
    await kvSet(STATE_KEY, await notesFor(lib));
    await db.learned.put(lrn('Crowding'));
    startLibrarySync(me);
    await flush();
    // another device saves a template while this one has a new learned value
    server.lib = file({ learned: [lrn('Crowding')], templates: [tpl('endo')] });
    server.ver = 2;
    await db.learned.put(lrn('Spacing'));
    noteLibraryChange('learning');
    await advance(LEARNING_PUSH_MS + 1_000);
    expect(api.put).toHaveBeenCalledTimes(2); // the refused one and the one after merging
    expect(server.puts).toBe(1);
    expect(sentBody(1).templates.map((t) => t.id)).toEqual(['endo']);
    expect(sentBody(1).learned.map((l) => l.value).sort()).toEqual(['Crowding', 'Spacing']);
    await advance(2 * 60 * MIN);
    expect(api.put).toHaveBeenCalledTimes(2);
  });

  it('usage only, the lazy save is refused: it merges and decides again with the same rule (at most one more save)', async () => {
    const lib = file({ learned: [lrn('Crowding')] });
    const server = fakeServer(lib);
    const me = newDevice();
    await switchDevice(me);
    await kvSet(STATE_KEY, await notesFor(lib));
    await db.learned.put(lrn('Crowding', { count: 9 }));
    startLibrarySync(me);
    await flush();
    expect(api.put).not.toHaveBeenCalled();
    // another device saved a usage-only difference meanwhile
    server.lib = file({ learned: [lrn('Crowding', { count: 3 })] });
    server.ver = 2;
    await advance(LAZY_PUSH_MS);
    expect(api.put).toHaveBeenCalledTimes(2);
    expect(server.puts).toBe(1);
    await advance(2 * 60 * MIN);
    expect(api.put).toHaveBeenCalledTimes(2);
  });
});
