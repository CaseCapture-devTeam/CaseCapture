import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { CaseCaptureDB } from '@/storage/db';
import { resetPauseCredit } from '@/lib/timeLimit';
import { beginSpan, inSpan, kindsBetween, resetStorageSpans, setStorageClock, spansBetween, tableGroupOf } from './storageTiming';
import { addTiming, resetTimings, timingOfEntry, timingsBetween, unionMs } from './resourceTimings';
import { createPauseWatch, type WatchSink } from './pauseWatch';
import { hiddenSoFar, markStart, resetStartup, setStartupClock, startMark, watchHiddenSinceStart } from './startup';
import { installDuring, noteInstallStart, noteInstallState, resetSwWatch, setSwClock } from './swWatch';
import { describeBrowser, sizeText } from './deviceInfo';

describe('this device’s storage, timed at one doorway', () => {
  let t = 0;
  beforeEach(() => {
    t = 0;
    resetStorageSpans();
    setStorageClock(() => t);
  });
  afterEach(() => setStorageClock(null));

  it('a span is a kind of work and its time; one still running counts up to now', () => {
    const end = beginSpan('health');
    t = 3_000;
    expect(spansBetween(0, 3_000)).toEqual([{ kind: 'health', start: 0, end: null }]);
    expect(kindsBetween(0, 3_000)).toEqual(['health']);
    end();
    t = 4_000;
    expect(spansBetween(0, 4_000)).toEqual([{ kind: 'health', start: 0, end: 3_000 }]);
    expect(spansBetween(3_500, 4_000)).toEqual([]);
  });

  it('a span can say which table it was for; the tables are grouped in plain words', () => {
    const end = beginSpan('cases', 'photoTiny');
    t = 10;
    end();
    expect(spansBetween(0, 10)).toEqual([{ kind: 'cases', table: 'photoTiny', start: 0, end: 10 }]);
    expect(['cases', 'photos', 'kv', 'photoTiny', 'photoSync', 'snapshots', 'tombstones'].map(tableGroupOf)).toEqual(['cases', 'photos', 'kv', 'photoTiny', 'photoSync', 'other', 'other']);
  });

  it('inSpan ends the span even when the work fails', async () => {
    await expect(
      inSpan('writing', async () => {
        t = 50;
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(spansBetween(0, 100)).toEqual([{ kind: 'writing', start: 0, end: 50 }]);
  });

  it('every request to the real database goes through the doorway, by kind: cases, pictures, settings, writing', async () => {
    const real = new CaseCaptureDB('diag-doorway');
    try {
      setStorageClock(null);
      resetStorageSpans();
      await real.kv.put({ key: 'a', value: 1 });
      await real.kv.get('a');
      await real.cases.toArray();
      await real.photos.count();
      const kinds = new Set(spansBetween(0, Number.MAX_SAFE_INTEGER).map((s) => s.kind));
      expect(kinds).toEqual(new Set(['writing', 'settings', 'cases', 'pictures']));
      // (nothing but the kind, the NAME of the table and the time is kept: never a row or a key)
      for (const s of spansBetween(0, Number.MAX_SAFE_INTEGER)) expect(Object.keys(s).sort()).toEqual(['end', 'kind', 'start', 'table']);
      // ...and it says which table each request was for.
      expect(new Set(spansBetween(0, Number.MAX_SAFE_INTEGER).map((s) => s.table))).toEqual(new Set(['kv', 'cases', 'photos']));
    } finally {
      real.close();
      await Dexie.delete('diag-doorway');
    }
  });
});

describe('overlapping time counted once', () => {
  it('the union of intervals, clipped to the step', () => {
    expect(unionMs([[0, 10], [5, 20], [30, 40]], 0, 100)).toBe(30);
    expect(unionMs([[0, 10], [5, 20]], 8, 12)).toBe(4);
    expect(unionMs([], 0, 10)).toBe(0);
    expect(unionMs([[5, 5]], 0, 10)).toBe(0);
  });
});

describe('what the browser says about a request', () => {
  const entry = (over: Partial<PerformanceResourceTiming> & { name: string }): PerformanceResourceTiming =>
    ({ startTime: 1_000, duration: 60_000, responseEnd: 61_000, workerStart: 0, fetchStart: 1_000, domainLookupStart: 0, connectEnd: 0, requestStart: 0, responseStart: 0, ...over }) as PerformanceResourceTiming;

  it('our own server gives the full breakdown: before it left, making a connection, the service worker, the wait for the answer', () => {
    const t = timingOfEntry(entry({ name: 'https://casecapture.pro/v1/drive/token', workerStart: 1_000, fetchStart: 3_000, domainLookupStart: 5_000, connectEnd: 45_000, requestStart: 56_000, responseStart: 58_000, responseEnd: 58_500 }), 'https://casecapture.pro')!;
    expect(t).toMatchObject({ ours: true, beforeMs: 55_000, connectMs: 40_000, workerMs: 2_000, answerMs: 2_000 });
  });

  it('Google gives totals only (no breakdown) and is recognised; anything else is ignored', () => {
    const g = timingOfEntry(entry({ name: 'https://www.googleapis.com/drive/v3/files?q=x' }), 'https://casecapture.pro')!;
    expect(g).toMatchObject({ ours: false, beforeMs: null, connectMs: null });
    expect(timingOfEntry(entry({ name: 'https://casecapture.pro/assets/app.js' }), 'https://casecapture.pro')).toBeNull();
    expect(timingOfEntry(entry({ name: 'https://example.com/v1/x' }), 'https://casecapture.pro')).toBeNull();
  });

  it('never keeps an address', () => {
    const t = timingOfEntry(entry({ name: 'https://www.googleapis.com/drive/v3/files?q=secret-name' }), 'https://casecapture.pro')!;
    expect(JSON.stringify(t)).not.toContain('secret');
    expect(JSON.stringify(t)).not.toContain('googleapis');
  });

  it('is asked for by moment', () => {
    resetTimings();
    addTiming({ ours: true, start: 10, end: 20, beforeMs: 1, connectMs: null, workerMs: null, answerMs: 2 });
    addTiming({ ours: true, start: 500, end: 600, beforeMs: 1, connectMs: null, workerMs: null, answerMs: 2 });
    expect(timingsBetween(0, 100)).toHaveLength(1);
    expect(timingsBetween(0, 1_000)).toHaveLength(2);
    resetTimings();
  });
});

describe('the heartbeat that notices a paused page', () => {
  function rig(docState: 'visible' | 'hidden' = 'visible') {
    let perf = 0;
    let wall = 0;
    let tick: (() => void) | null = null;
    let cleared = false;
    const listeners = new Map<string, () => void>();
    const doc = {
      visibilityState: docState,
      addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
      removeEventListener: (type: string) => void listeners.delete(type),
    };
    const events: string[] = [];
    const sink: WatchSink = { paused: (ms) => void events.push(`paused ${ms}`), hidden: (is) => void events.push(`hidden ${is}`), froze: () => void events.push('froze') };
    const watch = createPauseWatch({
      perf: () => perf,
      wall: () => wall,
      setTick: (fn) => {
        tick = fn;
        cleared = false;
        return 1;
      },
      clearTick: () => void (cleared = true),
      doc: doc as never,
    });
    return {
      watch,
      sink,
      events,
      listeners,
      doc,
      isRunning: () => tick !== null && !cleared,
      advance: (perfMs: number, wallMs = perfMs) => {
        perf += perfMs;
        wall += wallMs;
        tick?.();
      },
    };
  }

  beforeEach(() => resetPauseCredit());

  it('a tick on time is nothing; a tick 5 s or more late is a pause (about as long as it was late)', () => {
    const r = rig();
    r.watch.start(r.sink);
    r.advance(1_000);
    r.advance(1_000);
    expect(r.events).toEqual(['hidden false']);
    r.advance(58_000);
    expect(r.events).toEqual(['hidden false', 'paused 57000']);
  });

  it('a device that sleeps stops one clock and not the other: the larger gap counts', () => {
    const r = rig();
    r.watch.start(r.sink);
    r.advance(1_000, 31_000);
    expect(r.events).toContain('paused 30000');
  });

  it('tells hidden and visible, and when the browser froze the page; stop ends all of it', () => {
    const r = rig('hidden');
    r.watch.start(r.sink);
    expect(r.events).toEqual(['hidden true']);
    r.doc.visibilityState = 'visible';
    r.listeners.get('visibilitychange')!();
    r.listeners.get('freeze')!();
    expect(r.events).toEqual(['hidden true', 'hidden false', 'froze']);
    expect(r.isRunning()).toBe(true);
    r.watch.stop();
    expect(r.isRunning()).toBe(false);
    expect(r.listeners.size).toBe(0);
  });
});

describe('the first minutes of the app', () => {
  let t = 0;
  beforeEach(() => {
    t = 0;
    resetStartup();
    setStartupClock(() => t);
  });
  afterEach(() => setStartupClock(null));

  it('each stage is marked once, in milliseconds since the page loaded', () => {
    t = 3_100.4;
    markStart('signedIn');
    t = 9_000;
    markStart('signedIn');
    markStart('engineStarted');
    expect(startMark('signedIn')).toBe(3_100);
    expect(startMark('engineStarted')).toBe(9_000);
    expect(startMark('firstPass')).toBeNull();
  });

  it('counts the time the tab was hidden', () => {
    watchHiddenSinceStart();
    t = 1_000;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    t = 6_000;
    expect(hiddenSoFar()).toBe(5_000);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    t = 20_000;
    expect(hiddenSoFar()).toBe(5_000);
  });
});

describe('the service worker install', () => {
  let t = 0;
  beforeEach(() => {
    t = 0;
    resetSwWatch();
    setSwClock(() => t);
  });
  afterEach(() => setSwClock(null));

  it('says how long an install ran during a window of time, and how it ended', () => {
    t = 10_000;
    const rec = noteInstallStart();
    t = 51_000;
    noteInstallState(rec, 'installed');
    expect(installDuring(0, 100_000)).toEqual({ ms: 41_000, state: 'installed' });
    expect(installDuring(0, 20_000)).toEqual({ ms: 10_000, state: 'installed' });
    expect(installDuring(60_000, 70_000)).toEqual({ ms: 0, state: null });
  });

  it('an install that is still running counts up to the end of the window', () => {
    t = 5_000;
    noteInstallStart();
    expect(installDuring(0, 30_000)).toEqual({ ms: 25_000, state: 'installing' });
  });
});

describe('the browser and system in safe words', () => {
  it('family and major version only; never the model or the full string', () => {
    const huawei = 'Mozilla/5.0 (Linux; Android 12; AGS3-W09 Build/HUAWEIAGS3-W09; HMSCore 6.12.0.302) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.54 Safari/537.36';
    const text = describeBrowser(huawei);
    expect(text).toBe('Chrome 141 on Android 12');
    expect(text).not.toMatch(/AGS3|HUAWEI|HMSCore/);
    expect(describeBrowser(`${huawei.replace('Android 12;', 'Android 12; HarmonyOS;')}`)).toBe('Chrome 141 on Android 12; HarmonyOS');
    expect(describeBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0')).toBe('Edge 141 on Windows 10 or 11');
    expect(describeBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1')).toBe('Safari 17 on iOS 17');
    expect(describeBrowser('curl/8')).toBe('unknown browser');
  });

  it('sizes are rounded', () => {
    expect(sizeText(12 * 1024 * 1024 + 300)).toBe('12 MB');
    expect(sizeText(4.2 * 1024 * 1024 * 1024)).toBe('4.2 GB');
    expect(sizeText(512)).toBe('1 KB');
  });
});
