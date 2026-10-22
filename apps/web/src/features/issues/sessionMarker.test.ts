import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEAT_MS, MARKER_PREFIX, STALE_MS, noteImport, startSessionMarker, stopSessionMarker, takeLostSessions, type MarkerDeps } from './sessionMarker';
import { sessionLostReport } from './collect';

class MemStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

let storage: MemStorage;
let clock: number;
let visible: boolean;
let enabled: boolean;
let heap: number | null;
const deps = (): Partial<MarkerDeps> => ({
  storage,
  now: () => clock,
  enabled: () => enabled,
  screen: () => '/cases/:id',
  isVisible: () => visible,
  heap: () => heap,
  memory: () => 4,
});
const keys = () => Array.from({ length: storage.length }, (_, i) => storage.key(i)!);

beforeEach(() => {
  vi.useFakeTimers();
  storage = new MemStorage();
  clock = 1_000_000;
  visible = true;
  enabled = true;
  heap = 120;
});
afterEach(() => {
  stopSessionMarker();
  vi.useRealTimers();
});

describe('the session note', () => {
  it('is written while the page runs, kept fresh, and taken away when the page goes quietly (hidden, closed)', () => {
    const { lost } = startSessionMarker(() => enabled, deps());
    expect(lost).toBeNull();
    expect(keys()).toHaveLength(1);
    expect(keys()[0]!.startsWith(MARKER_PREFIX)).toBe(true);

    clock += BEAT_MS;
    heap = 180;
    vi.advanceTimersByTime(BEAT_MS);
    const note = JSON.parse(storage.getItem(keys()[0]!)!);
    expect(note.beat).toBe(clock);
    expect(note.heapMb).toBe(180);
    expect(note.peakHeapMb).toBe(180);

    visible = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(keys()).toHaveLength(0);
    visible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(keys()).toHaveLength(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(keys()).toHaveLength(0);
  });

  it('a note left behind by a page nobody keeps fresh is a session that did not end: found at the next start, once, then gone', () => {
    startSessionMarker(() => enabled, deps());
    noteImport(true, 12);
    clock += 30_000;
    vi.advanceTimersByTime(30_000);
    // the page is killed here: no pagehide, no cleanup. A new page starts later.
    const killedKey = keys()[0]!;
    const killedNote = storage.getItem(killedKey)!;
    stopSessionMarker();
    storage.setItem(killedKey, killedNote);
    clock += STALE_MS + 5_000;

    const { lost } = startSessionMarker(() => enabled, deps());
    expect(lost).toMatchObject({ importing: true, importCount: 12, screen: '/cases/:id', deviceMemoryGb: 4, heapMb: 120 });
    expect(lost!.ranSec).toBeGreaterThanOrEqual(0);
    expect(lost!.quietSec).toBeGreaterThanOrEqual(STALE_MS / 1000);
    expect(keys()).not.toContain(killedKey);

    stopSessionMarker();
    expect(startSessionMarker(() => enabled, deps()).lost).toBeNull();
  });

  it('another tab that is still alive (fresh note) is not a lost session', () => {
    startSessionMarker(() => enabled, deps());
    const other = keys()[0]!;
    const note = storage.getItem(other)!;
    stopSessionMarker();
    storage.setItem(other, note);
    clock += 10_000;
    expect(takeLostSessions({ ...(deps() as MarkerDeps) }, null)).toBeNull();
    expect(keys()).toContain(other);
  });

  it('the import flag is in the note', () => {
    startSessionMarker(() => enabled, deps());
    noteImport(true, 7);
    expect(JSON.parse(storage.getItem(keys()[0]!)!)).toMatchObject({ importing: true, importCount: 7 });
    noteImport(false);
    expect(JSON.parse(storage.getItem(keys()[0]!)!)).toMatchObject({ importing: false, importCount: 0 });
  });

  it('writes nothing when problem reports are switched off', () => {
    enabled = false;
    expect(startSessionMarker(() => enabled, deps()).lost).toBeNull();
    expect(keys()).toHaveLength(0);
  });

  it('damaged notes are cleaned away and do not make a report', () => {
    storage.setItem(MARKER_PREFIX + 'junk', '{not json');
    storage.setItem(MARKER_PREFIX + 'odd', JSON.stringify({ id: 5 }));
    expect(startSessionMarker(() => enabled, deps()).lost).toBeNull();
    expect(keys()).toHaveLength(1);
  });
});

describe('the report of a session that did not end', () => {
  it('is an app error grouped as tab_reloaded, with numbers and yes/no only', () => {
    const r = sessionLostReport({ ranSec: 600, quietSec: 90, importing: true, importCount: 14, heapMb: 310, peakHeapMb: 420, screen: '/cases/ab12cd34ef56/edit', deviceMemoryGb: 4 });
    expect(r.kind).toBe('app_error');
    expect(r.signature).toBe('app.error:tab_reloaded');
    expect(r.facts).toMatchObject({ importing: true, importCount: 14, deviceMemoryGb: 4, heapMb: 310, peakHeapMb: 420, ranSec: 600, screen: '/cases/:id/edit' });
    // nothing but numbers, booleans and short fixed words
    for (const v of Object.values(r.facts)) expect(['number', 'boolean', 'string', 'object']).toContain(typeof v);
    expect(JSON.stringify(r.facts)).not.toMatch(/ab12cd34ef56/);
  });
});
