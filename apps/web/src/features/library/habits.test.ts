import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIBRARY_HABIT_KEY_TAUGHT_MAX, LIBRARY_HABIT_WEEKS_MAX, librarySchema, type Library, type PrefsAnswer } from '@casecapture/shared';
import { closeUserDb, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useDrive } from '@/features/drive/store';
import { useKeyTaught, KEY_TAUGHT_AT_KV, KEY_TAUGHT_KV } from '@/features/cases/cycle/keyTaught';
import { useWayTaught, WAY_TAUGHT_AT_KV, WAY_TAUGHT_KV } from '@/features/cases/cycle/wayTaught';
import { stampTaught } from '@/features/cases/cycle/taughtAt';
import { resetUsageCache, usageKey } from '@/features/specialties/widgets/teeth/usage';
import { WEEKS_KEY } from '@/features/engagement/weekStreak';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('./api', () => ({ libraryApi: api }));
vi.mock('@/app/crossTab', async (orig) => ({ ...(await orig<typeof import('@/app/crossTab')>()), postAccount: () => undefined }));
vi.mock('@/features/prefs/sync', () => ({ onPrefsAnswer: (_fn: (a: PrefsAnswer) => void) => () => undefined }));
vi.mock('@/features/sync/caseEvents', () => ({ trackToothOptionOwn: vi.fn(async () => undefined), trackFeature: vi.fn(async () => undefined) }));

import { applyHabits, emptyHabits, habitsForSend, mergeHabits, mergeWeeks, readHabits, sameHabits, sanitizeHabits, type Habits } from './habits';
import { buildLibraryPayload, hashLibrary, hashLibraryNews, isEmptyLibrary, newsText } from './payload';
import { startLibrarySync, stopLibrarySync, TEMPLATE_PUSH_MS } from './sync';

const T = 1_790_000_000_000;
const habits = (over: Partial<Habits> = {}): Habits => ({ ...emptyHabits(), ...over });
const file = (h: Habits | null): Library => buildLibraryPayload({ templates: [], learned: [], pairs: [], corrections: [], habits: h })!;

describe('merging habits: the newer choice wins, counts take the higher, weeks are united', () => {
  it('a key-finding choice: the newer one wins whichever side it is on', () => {
    const a = habits({ keyTaught: { 'findings:caries': { v: 'on', at: 100 } } });
    const b = habits({ keyTaught: { 'findings:caries': { v: 'off', at: 200 }, 'perio:calculus': { v: 'on', at: 50 } } });
    const ab = mergeHabits(a, b);
    expect(ab.keyTaught['findings:caries']).toEqual({ v: 'off', at: 200 });
    expect(ab.keyTaught['perio:calculus']).toEqual({ v: 'on', at: 50 });
    expect(sameHabits(ab, mergeHabits(b, a))).toBe(true);
  });

  it('a choice from before times were kept (time 0) loses to a dated one, and two equal times pick the same word on both devices', () => {
    const old = habits({ keyTaught: { 'findings:caries': { v: 'on', at: 0 } }, wayTaught: { crown: { v: 'all', at: 0 } } });
    const dated = habits({ keyTaught: { 'findings:caries': { v: 'off', at: 5 } }, wayTaught: { crown: { v: 'each', at: 5 } } });
    expect(mergeHabits(old, dated).keyTaught['findings:caries']!.v).toBe('off');
    expect(mergeHabits(dated, old).wayTaught.crown!.v).toBe('each');
    const x = habits({ keyTaught: { 'findings:caries': { v: 'on', at: 7 } } });
    const y = habits({ keyTaught: { 'findings:caries': { v: 'off', at: 7 } } });
    expect(mergeHabits(x, y).keyTaught['findings:caries']!.v).toBe('on');
    expect(mergeHabits(y, x).keyTaught['findings:caries']!.v).toBe('on');
  });

  it('option counts: per option the higher of the two', () => {
    const a = habits({ toothUsage: { findings: { caries: 5, missing: 1 }, plan: { crown: 2 } } });
    const b = habits({ toothUsage: { findings: { caries: 3, 'caries.deep': 9 }, plan: { crown: 4 } } });
    const m = mergeHabits(a, b);
    expect(m.toothUsage.findings).toEqual({ caries: 5, 'caries.deep': 9, missing: 1 });
    expect(m.toothUsage.plan).toEqual({ crown: 4 });
    expect(sameHabits(m, mergeHabits(b, a))).toBe(true);
  });

  it('caps: the newest 400 key choices, the most used options, the newest 120 weeks', () => {
    const keyTaught = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`findings:o${i}`, { v: 'on' as const, at: i + 1 }]));
    const m = mergeHabits(habits({ keyTaught }), habits());
    expect(Object.keys(m.keyTaught)).toHaveLength(LIBRARY_HABIT_KEY_TAUGHT_MAX);
    expect(m.keyTaught['findings:o449']).toBeDefined();
    expect(m.keyTaught['findings:o49']).toBeUndefined();
    const counts = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`o${i}`, i + 1]));
    const u = mergeHabits(habits({ toothUsage: { findings: counts, plan: {} } }), habits(), { usageMax: 400 });
    expect(Object.keys(u.toothUsage.findings)).toHaveLength(300);
    const u2 = mergeHabits(habits({ toothUsage: { findings: counts, plan: {} } }), habits(), { usageMax: 100 });
    expect(Object.keys(u2.toothUsage.findings)).toHaveLength(100);
    expect(u2.toothUsage.findings['o299']).toBe(300);
    expect(u2.toothUsage.findings['o0']).toBeUndefined();
    // weeks: 200 consecutive Saturdays up to a fixed "now", the newest 120 stay
    const now = Date.UTC(2027, 5, 1, 12);
    const weeks = Array.from({ length: 140 }, (_, i) => new Date(Date.UTC(2025, 0, 4 + 7 * i)).toISOString().slice(0, 10));
    const merged = mergeWeeks(weeks, [], now);
    expect(merged.length).toBeLessThanOrEqual(LIBRARY_HABIT_WEEKS_MAX);
    expect(merged.at(-1)).toBe(weeks.at(-1));
    expect([...merged].sort()).toEqual(merged);
  });

  it('weeks are the union', () => {
    const now = Date.UTC(2026, 9, 20, 12);
    expect(mergeWeeks(['2026-10-03', '2026-09-26'], ['2026-10-10', '2026-10-03'], now)).toEqual(['2026-09-26', '2026-10-03', '2026-10-10']);
  });
});

describe('what may be sent', () => {
  it('drops every entry that is not an id / fixed word / number, instead of repairing it', () => {
    const dirty = {
      keyTaught: { 'findings:caries': { v: 'on', at: 5 }, 'Ahmed Ali has pain': { v: 'on', at: 5 }, 'findings:x y': { v: 'on', at: 1 }, 'findings:bad': { v: 'maybe', at: 1 } },
      wayTaught: { crown: { v: 'each', at: 5 }, 'two words': { v: 'all', at: 1 } },
      toothUsage: { findings: { caries: 3, 'Mona Ahmed': 9, missing: -2, plan: 'x' }, plan: { crown: 1.5 } },
      weeks: ['2026-10-03', 'last tuesday'],
    };
    const clean = sanitizeHabits(dirty);
    expect(Object.keys(clean.keyTaught)).toEqual(['findings:caries']);
    expect(Object.keys(clean.wayTaught)).toEqual(['crown']);
    expect(clean.toothUsage.findings).toEqual({ caries: 3 });
    expect(clean.toothUsage.plan).toEqual({ crown: 1 });
    expect(clean.weeks).toEqual(['2026-10-03']);
    expect(JSON.stringify(habitsForSend(clean))).not.toMatch(/Ahmed|Mona|tuesday|two words/);
  });

  it('a payload with habits is valid for the shared format; one without them is the same file as before and has no section', () => {
    const lib = file(habits({ keyTaught: { 'findings:caries': { v: 'on', at: T } }, weeks: ['2026-10-03'] }));
    expect(librarySchema.safeParse(lib).success).toBe(true);
    expect(lib.habits).toEqual({ keyTaught: { 'findings:caries': { v: 'on', at: T } }, weeks: ['2026-10-03'] });
    expect(file(habits()).habits).toBeUndefined();
    expect(file(null).habits).toBeUndefined();
    expect(isEmptyLibrary(file(habits()))).toBe(true);
    expect(isEmptyLibrary(lib)).toBe(false);
  });

  it('only the choices and the weeks are news: a count that moved alone is not', async () => {
    const base = habits({ keyTaught: { 'findings:caries': { v: 'on', at: T } }, toothUsage: { findings: { caries: 1 }, plan: {} } });
    const moreUsed = habits({ ...base, toothUsage: { findings: { caries: 50 }, plan: {} } });
    expect(await hashLibraryNews(file(base))).toBe(await hashLibraryNews(file(moreUsed)));
    expect(await hashLibrary(file(base))).not.toBe(await hashLibrary(file(moreUsed)));
    const starred = habits({ ...base, keyTaught: { ...base.keyTaught, 'findings:missing': { v: 'on', at: T } } });
    expect(await hashLibraryNews(file(base))).not.toBe(await hashLibraryNews(file(starred)));
    expect(newsText(file(habits({ weeks: ['2026-10-03'] })))).toContain('2026-10-03');
  });

  it('an old file (no habits) and a file from a newer app with extra fields: the old app\'s rules still hold', () => {
    expect(librarySchema.safeParse({ v: 1, templates: [], learned: [], pairs: [], corrections: [] }).success).toBe(true);
    // a future field inside habits is refused by the strict schema; the app never builds one, so it is left out of what is sent
    expect(sanitizeHabits({ keyTaught: {}, future: { x: 1 } })).toEqual(emptyHabits());
  });
});

describe('on this device', () => {
  let userId: string;
  let n = 0;
  beforeEach(async () => {
    userId = `habits-${++n}`;
    await openUserDb(userId);
    resetUsageCache();
    useKeyTaught.setState({ taught: {}, loaded: false });
    useWayTaught.setState({ taught: {}, loaded: false });
    useDrive.setState({ status: 'idle' });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    api.get.mockReset().mockResolvedValue({ kind: 'none' });
    api.put.mockReset().mockResolvedValue({ sha256: 'b'.repeat(64), size: 10, at: 1 });
  });
  afterEach(async () => {
    stopLibrarySync();
    vi.useRealTimers();
    resetUsageCache();
    closeUserDb();
    await deleteUserDb(userId);
  });

  it('reads the maps with their times; an entry taught before times were kept reads as time 0', async () => {
    await kvSet(KEY_TAUGHT_KV, { 'findings:caries': 'on', 'findings:missing': 'off' });
    await kvSet(KEY_TAUGHT_AT_KV, { 'findings:caries': 500 });
    await kvSet(WAY_TAUGHT_KV, { crown: 'each' });
    await kvSet(usageKey('findings'), { caries: 3 });
    await kvSet(WEEKS_KEY, ['2026-10-10', '2026-10-03']);
    const h = await readHabits();
    expect(h.keyTaught).toEqual({ 'findings:missing': { v: 'off', at: 0 }, 'findings:caries': { v: 'on', at: 500 } });
    expect(h.wayTaught).toEqual({ crown: { v: 'each', at: 0 } });
    expect(h.toothUsage.findings).toEqual({ caries: 3 });
    expect(h.weeks).toEqual(['2026-10-03', '2026-10-10']);
  });

  it('teaching a habit stamps its time beside the map (the map keeps its old shape)', async () => {
    useKeyTaught.getState().teach('findings:caries', 'on');
    await vi.waitFor(async () => expect(((await kvGet<Record<string, number>>(KEY_TAUGHT_AT_KV, {}))['findings:caries'] ?? 0) > 0).toBe(true));
    expect(await kvGet(KEY_TAUGHT_KV, {})).toEqual({ 'findings:caries': 'on' });
    useWayTaught.getState().teach('crown', 'each');
    await vi.waitFor(async () => expect(((await kvGet<Record<string, number>>(WAY_TAUGHT_AT_KV, {}))['crown'] ?? 0) > 0).toBe(true));
    // the stamp drops times of habits that are gone
    stampTaught(KEY_TAUGHT_AT_KV, 'findings:other', 9, ['findings:other']);
    await vi.waitFor(async () => expect(Object.keys(await kvGet(KEY_TAUGHT_AT_KV, {}))).toEqual(['findings:other']));
  });

  it('applying a file merges into the rows and the open stores, and never loses a newer local choice', async () => {
    await kvSet(KEY_TAUGHT_KV, { 'findings:caries': 'off' });
    await kvSet(KEY_TAUGHT_AT_KV, { 'findings:caries': 900 });
    await kvSet(usageKey('plan'), { crown: 7 });
    await kvSet(WEEKS_KEY, ['2026-10-03']);
    useKeyTaught.setState({ taught: { 'findings:caries': 'off' }, loaded: true });
    const changed = await applyHabits({
      keyTaught: { 'findings:caries': { v: 'on', at: 100 }, 'findings:missing': { v: 'on', at: 300 } },
      wayTaught: { crown: { v: 'all', at: 50 } },
      toothUsage: { plan: { crown: 3, bridge: 4 } },
      weeks: ['2026-10-10'],
    });
    expect(changed).toBe(true);
    // older "on" lost against the local newer "off"; the new key came in
    expect(await kvGet(KEY_TAUGHT_KV, {})).toEqual({ 'findings:missing': 'on', 'findings:caries': 'off' });
    expect(useKeyTaught.getState().taught).toEqual({ 'findings:missing': 'on', 'findings:caries': 'off' });
    expect(await kvGet(WAY_TAUGHT_KV, {})).toEqual({ crown: 'all' });
    expect(useWayTaught.getState().taught).toEqual({ crown: 'all' });
    expect(await kvGet(usageKey('plan'), {})).toEqual({ bridge: 4, crown: 7 });
    expect(await kvGet(WEEKS_KEY, [])).toEqual(['2026-10-03', '2026-10-10']);
    // the same file again changes nothing
    expect(await applyHabits({ keyTaught: { 'findings:caries': { v: 'on', at: 100 } }, weeks: ['2026-10-10'] })).toBe(false);
  });
});

describe('through the account\'s library file', () => {
  let userId: string;
  let n = 0;
  const served = (library: Library, sha256 = 'a'.repeat(64)) => ({ kind: 'file' as const, library, sha256 });
  const sentBody = (call = 0) => api.put.mock.calls[call]![0] as Library;
  const waitFor = <R,>(fn: () => R | Promise<R>) => vi.waitFor(fn, { timeout: 6000, interval: 25 });
  beforeEach(async () => {
    userId = `habits-sync-${++n}`;
    await openUserDb(userId);
    resetUsageCache();
    useKeyTaught.setState({ taught: {}, loaded: false });
    useWayTaught.setState({ taught: {}, loaded: false });
    useDrive.setState({ status: 'idle' });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    api.get.mockReset().mockResolvedValue({ kind: 'none' });
    api.put.mockReset().mockResolvedValue({ sha256: 'b'.repeat(64), size: 10, at: 1 });
  });
  afterEach(async () => {
    stopLibrarySync();
    vi.useRealTimers();
    resetUsageCache();
    closeUserDb();
    await deleteUserDb(userId);
  });

  it('a device with habits seeds an empty account, in the shared format', async () => {
    await kvSet(KEY_TAUGHT_KV, { 'findings:caries': 'on' });
    await kvSet(KEY_TAUGHT_AT_KV, { 'findings:caries': T });
    await kvSet(WEEKS_KEY, ['2026-10-03']);
    startLibrarySync(userId);
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const body = sentBody();
    expect(librarySchema.safeParse(body).success).toBe(true);
    expect(body.habits?.keyTaught).toEqual({ 'findings:caries': { v: 'on', at: T } });
    expect(body.habits?.weeks).toEqual(['2026-10-03']);
  });

  it('a second device takes the account\'s habits, keeps its own newer one, and sends the union', async () => {
    await kvSet(KEY_TAUGHT_KV, { 'findings:caries': 'off' });
    await kvSet(KEY_TAUGHT_AT_KV, { 'findings:caries': T + 5000 });
    await kvSet(WEEKS_KEY, ['2026-10-10']);
    const account = file(
      habits({ keyTaught: { 'findings:caries': { v: 'on', at: T }, 'findings:missing': { v: 'on', at: T } }, wayTaught: { crown: { v: 'each', at: T } }, toothUsage: { findings: { caries: 6 }, plan: {} }, weeks: ['2026-10-03'] }),
    );
    api.get.mockResolvedValue(served(account));
    startLibrarySync(userId);
    await waitFor(async () => expect(await kvGet(WAY_TAUGHT_KV, {})).toEqual({ crown: 'each' }));
    expect(await kvGet(KEY_TAUGHT_KV, {})).toEqual({ 'findings:missing': 'on', 'findings:caries': 'off' });
    expect(await kvGet(usageKey('findings'), {})).toEqual({ caries: 6 });
    expect(await kvGet(WEEKS_KEY, [])).toEqual(['2026-10-03', '2026-10-10']);
    // this device had news the account lacks (its newer "off" and a later week): it sends the merged file
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(sentBody().habits?.keyTaught?.['findings:caries']).toEqual({ v: 'off', at: T + 5000 });
    expect(sentBody().habits?.weeks).toEqual(['2026-10-03', '2026-10-10']);
  });

  it('teaching a habit tells the library (it is sent about a minute later, as news)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.get.mockResolvedValue(served(file(habits({ keyTaught: { 'findings:caries': { v: 'on', at: T } } }))));
    startLibrarySync(userId);
    await vi.advanceTimersByTimeAsync(50);
    api.put.mockClear();
    useKeyTaught.getState().teach('findings:missing', 'on');
    await vi.advanceTimersByTimeAsync(TEMPLATE_PUSH_MS);
    expect(api.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(Object.keys(sentBody().habits!.keyTaught!).sort()).toEqual(['findings:caries', 'findings:missing']);
  });
});
