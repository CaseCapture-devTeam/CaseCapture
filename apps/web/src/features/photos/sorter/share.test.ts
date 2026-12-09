import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SORTER_BATCH_MAX, SORTER_MODEL_REFRESH_DAYS, type PostSorterExamplesBody, type SorterModel } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { closeUserDb, deleteUserDb, kvGet, openUserDb } from '@/storage/db';
import { compact, toB64 } from './embed';
import { QUEUE_MAX, enqueueExample, flushExamples, loadSharedModel, refreshSharedModel, resetShareMemory, sorterShareEnabled, viewOf, type ModelDeps, type ShareDeps } from './share';

const DAY = 86_400_000;
const vec = (seed: number): string => {
  let s = seed * 31 + 7;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  return toB64(compact(Array.from({ length: 1024 }, () => rnd()))!);
};
const ex = (seed = 1, kind: 'face' | 'intra' = 'face') => ({ kind, specialty: 'ortho', vec: vec(seed), source: 'corrected' as const });

let posted: PostSorterExamplesBody[];
let postImpl: (b: PostSorterExamplesBody) => Promise<{ accepted: number; skipped: number }>;
let clock: number;
let online: boolean;
const deps = (): ShareDeps => ({
  post: (b) => {
    posted.push(structuredClone(b));
    return postImpl(b);
  },
  online: () => online,
  enabled: sorterShareEnabled,
  now: () => clock,
});

beforeEach(async () => {
  posted = [];
  postImpl = async (b) => ({ accepted: b.examples.length, skipped: 0 });
  clock = Date.UTC(2026, 9, 20, 12);
  online = true;
  useSettings.setState({ sorterShare: true });
  await openUserDb('sorter-share-u1');
  resetShareMemory();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetShareMemory();
  closeUserDb();
  await deleteUserDb('sorter-share-u1');
});

describe('the switch "Help improve photo sorting"', () => {
  it('is on by default', () => {
    expect(sorterShareEnabled()).toBe(true);
    useSettings.setState({ sorterShare: false });
    expect(sorterShareEnabled()).toBe(false);
  });

  it('OFF: nothing is queued and nothing is sent, and what was waiting is thrown away', async () => {
    expect(await enqueueExample(ex(1), clock)).toBe(true);
    useSettings.setState({ sorterShare: false });
    expect(await enqueueExample(ex(2), clock)).toBe(false);
    expect(await flushExamples(deps())).toBe('skipped');
    expect(posted).toEqual([]);
    expect(await kvGet('sorter.queue', null)).toEqual([]);
    useSettings.setState({ sorterShare: true });
    expect(await flushExamples(deps())).toBe('nothing');
    expect(posted).toEqual([]);
  });
});

describe('what is sent', () => {
  it('exactly a fingerprint, a kind, a specialty and a source: nothing else leaves, whatever was put in', async () => {
    const dirty = { ...ex(1), fileName: 'IMG-ahmed.jpg', name: 'Ahmed', caseId: 'c1' } as never;
    expect(await enqueueExample(dirty, clock)).toBe(false); // the shared format is strict: it never even reaches the queue
    await enqueueExample(ex(1), clock);
    expect(await flushExamples(deps())).toBe('sent');
    expect(posted).toHaveLength(1);
    expect(Object.keys(posted[0]!).sort()).toEqual(['examples', 'v']);
    expect(Object.keys(posted[0]!.examples[0]!).sort()).toEqual(['kind', 'source', 'specialty', 'vec']);
    expect(JSON.stringify(posted)).not.toMatch(/queuedAt|ahmed|IMG-|caseId/);
  });

  it('refuses what is not in the shared format (a bad fingerprint, a kind that says nothing about looks)', async () => {
    expect(await enqueueExample({ ...ex(1), vec: 'abc' }, clock)).toBe(false);
    expect(await enqueueExample({ ...ex(1), kind: 'unused' as never }, clock)).toBe(false);
    expect(await enqueueExample({ ...ex(1), specialty: 'Dr Ahmed Clinic' }, clock)).toBe(false);
    expect(await flushExamples(deps())).toBe('nothing');
  });

  it('is sent in batches of at most 25, oldest first, and the queue is empty afterwards', async () => {
    for (let i = 0; i < 60; i++) await enqueueExample(ex(i + 1), clock + i);
    expect(await flushExamples(deps())).toBe('sent');
    expect(posted.map((b) => b.examples.length)).toEqual([SORTER_BATCH_MAX, SORTER_BATCH_MAX, 10]);
    expect(posted[0]!.examples[0]!.vec).toBe(vec(1));
    expect(await kvGet('sorter.queue', null)).toEqual([]);
  });

  it('keeps at most QUEUE_MAX waiting (the oldest go first) and drops what waited more than a week', async () => {
    online = false;
    for (let i = 0; i < QUEUE_MAX + 5; i++) await enqueueExample(ex(i + 1), clock);
    expect(((await kvGet('sorter.queue', [])) as unknown[]).length).toBe(QUEUE_MAX);
    online = true;
    clock += 8 * DAY;
    expect(await flushExamples(deps())).toBe('nothing');
    expect(posted).toEqual([]);
  });

  it('waits while offline, and a failed send keeps everything for the next time', async () => {
    await enqueueExample(ex(1), clock);
    online = false;
    expect(await flushExamples(deps())).toBe('skipped');
    online = true;
    postImpl = async () => {
      throw Object.assign(new Error('down'), { status: 503 });
    };
    expect(await flushExamples(deps())).toBe('failed');
    expect(((await kvGet('sorter.queue', [])) as unknown[]).length).toBe(1);
    postImpl = async (b) => ({ accepted: b.examples.length, skipped: 0 });
    expect(await flushExamples(deps())).toBe('sent');
  });

  it('a batch the server refuses for good (422) is thrown away so it cannot block the queue', async () => {
    await enqueueExample(ex(1), clock);
    postImpl = async () => {
      throw Object.assign(new Error('refused'), { status: 422 });
    };
    expect(await flushExamples(deps())).toBe('failed');
    expect(await kvGet('sorter.queue', null)).toEqual([]);
  });

  it('one send at a time', async () => {
    await enqueueExample(ex(1), clock);
    const [a, b] = await Promise.all([flushExamples(deps()), flushExamples(deps())]);
    expect(posted).toHaveLength(1);
    expect(a).toBe(b);
  });
});

describe('the shared model on the device', () => {
  const model = (version: number): SorterModel => ({ version, ev: 1, builtAt: 1, kinds: { face: { protos: [vec(1), vec(2)], n: 40 }, intra: { protos: [vec(3)], n: 30 }, final: { protos: [vec(4)], n: 5 } } });
  let fetched: number;
  let answer: SorterModel;
  const mdeps = (): ModelDeps => ({
    get: async () => {
      fetched++;
      return answer;
    },
    online: () => online,
    enabled: sorterShareEnabled,
    now: () => clock,
  });
  beforeEach(() => {
    fetched = 0;
    answer = model(1);
  });

  it('is downloaded, kept, and used (only the kinds about looks: not "final")', async () => {
    const view = await (async () => {
      await refreshSharedModel(mdeps());
      return loadSharedModel(mdeps());
    })();
    expect(fetched).toBe(1);
    expect(view!.version).toBe(1);
    expect(Object.keys(view!.protos).sort()).toEqual(['face', 'intra']);
    expect(view!.protos['face']).toHaveLength(2);
  });

  it('is asked for again only after the refresh time (a day: the brain is trained every night), and an older model never replaces a newer one', async () => {
    await refreshSharedModel(mdeps());
    clock += SORTER_MODEL_REFRESH_DAYS * DAY - 3_600_000;
    await refreshSharedModel(mdeps());
    expect(fetched).toBe(1);
    clock += 2 * DAY;
    answer = model(0);
    await refreshSharedModel(mdeps());
    expect(fetched).toBe(2);
    resetShareMemory();
    expect((await loadSharedModel({ ...mdeps(), online: () => false }))!.version).toBe(1);
    clock += 8 * DAY;
    answer = model(2);
    await refreshSharedModel(mdeps());
    resetShareMemory();
    expect((await loadSharedModel({ ...mdeps(), online: () => false }))!.version).toBe(2);
  });

  it('works offline from the saved copy, and when there is none the sorter simply has no shared part', async () => {
    online = false;
    expect(await loadSharedModel(mdeps())).toBeNull();
    expect(fetched).toBe(0);
  });

  it('a download that fails or is not in the shared format changes nothing', async () => {
    await refreshSharedModel(mdeps());
    clock += 8 * DAY;
    answer = { version: 5, ev: 1, builtAt: 1, kinds: { face: { protos: ['junk'], n: 1 } } } as never;
    await refreshSharedModel(mdeps());
    resetShareMemory();
    expect((await loadSharedModel({ ...mdeps(), online: () => false }))!.version).toBe(1);
    clock += 8 * DAY;
    await refreshSharedModel({ ...mdeps(), get: async () => Promise.reject(new Error('offline')) });
    expect((await loadSharedModel({ ...mdeps(), online: () => false }))!.version).toBe(1);
  });

  it('with the switch off nothing is downloaded either', async () => {
    useSettings.setState({ sorterShare: false });
    await refreshSharedModel(mdeps());
    expect(fetched).toBe(0);
  });

  it('turns prototypes into fingerprints', () => {
    expect(Object.keys(viewOf(model(3)).protos)).toEqual(['face', 'intra']);
  });
});

describe('an older server that does not know the extra numbers', () => {
  it('refuses them (422): the same examples are sent again without them, and the queue empties', async () => {
    const bodies: PostSorterExamplesBody[] = [];
    postImpl = async (b) => {
      bodies.push(b);
      if (b.xv) throw Object.assign(new Error('refused'), { status: 422 });
      return { accepted: b.examples.length, skipped: 0 };
    };
    await enqueueExample({ ...ex(1), x: new Array(21).fill(0) }, clock);
    expect(await flushExamples(deps())).toBe('sent');
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.xv).toBeUndefined();
    expect(bodies[1]!.examples[0]).not.toHaveProperty('x');
    expect(await kvGet('sorter.queue', null)).toEqual([]);
  });
});
