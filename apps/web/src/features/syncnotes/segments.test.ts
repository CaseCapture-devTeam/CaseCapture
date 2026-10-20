// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NotesDevice } from './device';
import {
  SEGMENT_MAX_NOTES,
  SEGMENT_RETENTION_MS,
  coalesceBatches,
  expiredSegments,
  makeSegment,
  mergeBatches,
  thinNotes,
  neededSegments,
  parseBatch,
  parseSegment,
  parseSegmentName,
  segmentName,
  segmentsOf,
} from './segments';
import type { Batch } from './model';

function batches(count: number, code = 'c1', alternate = false): Batch[] {
  const dev = new NotesDevice('A', () => 1_800_000_000_000);
  let cur: Record<string, unknown> = { patient: { cc: '0' } };
  const out: Batch[] = [];
  for (let i = 1; i <= count; i++) {
    const next = { patient: { cc: String(i) } };
    out.push(dev.record(alternate ? (i % 2 ? 'c1' : 'c2') : code, cur, next, i).batch!);
    cur = next;
  }
  return out;
}

describe('catch-up segments', () => {
  it('a name says whose notes and which numbers; anything else is not a segment', () => {
    expect(segmentName('devA', 3, 9)).toBe('devA-3-9.ccn');
    expect(parseSegmentName('devA-3-9.ccn')).toEqual({ d: 'devA', first: 3, last: 9 });
    for (const bad of ['devA-9-3.ccn', 'devA-0-3.ccn', 'devA-3-9.json', 'case.json', '-3-9.ccn', 'a b-1-2.ccn']) expect(parseSegmentName(bad), bad).toBeNull();
  });

  it('holds the batches of one device, in order, and reads back the same', () => {
    const bs = batches(5);
    const seg = makeSegment('A', bs, 99)!;
    expect(seg).toMatchObject({ v: 1, d: 'A', first: 1, last: 5, at: 99 });
    const back = parseSegment(JSON.parse(JSON.stringify(seg)))!;
    expect(back.batches).toEqual(bs);
    expect(makeSegment('A', [], 1)).toBeNull();
    expect(makeSegment('B', bs, 1)).toBeNull();
  });

  it('is cut into files of a bounded size, never in the middle of a batch', () => {
    const bs = batches(SEGMENT_MAX_NOTES + 50, 'c1', true); // (two cases in turn, so no batch joins another)
    const files = segmentsOf('A', bs, 1);
    expect(files.length).toBe(2);
    expect(files[0]!.last - files[0]!.first + 1).toBeLessThanOrEqual(SEGMENT_MAX_NOTES);
    expect(files[1]!.first).toBe(files[0]!.last + 1);
    expect(files.flatMap((f) => f.batches)).toHaveLength(bs.length); // (no batch was cut or lost)
  });

  it('a damaged file or batch is skipped, not trusted', () => {
    const good = batches(2);
    expect(parseBatch({ ...good[0]!, n: [] })).toBeNull();
    expect(parseBatch({ ...good[0]!, first: 0 })).toBeNull();
    expect(parseBatch({ ...good[0]!, n: [{ n: 99, t: [1, 1], p: ['.x'], v: 1 }] })).toBeNull();
    expect(parseBatch({ ...good[0]!, n: [{ n: 1, t: [1], p: ['.x'], v: 1 }] })).toBeNull();
    expect(parseBatch({ ...good[0]!, v: 2 })).toBeNull();
    expect(parseBatch({ ...good[0]!, n: [{ n: 1, t: [1, 0], p: ['.__proto__', '.x'], v: 1 }] })).toBeNull();
    expect(parseBatch('text')).toBeNull();
    const seg = parseSegment({ v: 1, d: 'A', at: 1, batches: [good[0], { junk: true }, { ...good[1]!, d: 'B' }] });
    expect(seg?.batches).toHaveLength(1);
    expect(parseSegment({ v: 1, d: 'A', batches: 'no' })).toBeNull();
    expect(parseSegment(null)).toBeNull();
  });

  it('a device reads only the segments that hold notes it has not applied, of devices it knows, never its own', () => {
    const entries = [
      { d: 'A', first: 1, last: 5, fileId: 'a1', at: 1 },
      { d: 'A', first: 6, last: 9, fileId: 'a2', at: 2 },
      { d: 'B', first: 1, last: 3, fileId: 'b1', at: 3 },
      { d: 'C', first: 1, last: 4, fileId: 'c1', at: 4 },
      { d: 'ME', first: 1, last: 7, fileId: 'me', at: 5 },
    ];
    // it has applied A up to 5 and B up to 3, never heard of C
    expect(neededSegments({ A: 5, B: 3, ME: 0 }, entries, 'ME').map((e) => e.fileId)).toEqual(['a2']);
    expect(neededSegments({ A: 0, B: 0 }, entries, 'ME').map((e) => e.fileId)).toEqual(['a1', 'a2', 'b1']);
    expect(neededSegments({}, entries, 'ME')).toEqual([]);
  });

  it('a device removes its own segments after the retention window, and no one else\'s', () => {
    const now = 10 * SEGMENT_RETENTION_MS;
    const entries = [
      { d: 'ME', first: 1, last: 2, fileId: 'old', at: now - SEGMENT_RETENTION_MS - 1 },
      { d: 'ME', first: 3, last: 4, fileId: 'new', at: now - 1000 },
      { d: 'OTHER', first: 1, last: 2, fileId: 'theirs', at: 0 },
    ];
    expect(expiredSegments(entries, 'ME', now).map((e) => e.fileId)).toEqual(['old']);
  });

  it('a note that a newer note of the same batch replaces is left out; the others stay, in order', () => {
    const w = (n: number, p: string[], v?: unknown) => ({ n, t: [n, 0] as [number, number], p, v });
    const thin = thinNotes([w(1, ['.a']), w(2, ['.b']), w(3, ['.a']), w(4, ['.c', '.d']), w(5, ['.b'])]);
    expect(thin.map((x) => x.n)).toEqual([3, 4, 5]);
    expect(thinNotes([])).toEqual([]);
    // a segment is smaller for it, and reads back the same
    const bs = batches(40);
    const [file] = segmentsOf('A', bs, 1);
    expect(file!.batches).toHaveLength(1);
    expect(file!.batches[0]).toMatchObject({ first: 1, last: 40 });
    expect(file!.batches[0]!.n.map((n) => n.n)).toEqual([40]);
    expect(parseSegment(JSON.parse(JSON.stringify(file)))!.batches[0]!.last).toBe(40);
  });

  it('batches that follow each other on one case go out as one message', () => {
    const bs = batches(3);
    const joined = mergeBatches(bs[0]!, bs[1]!)!;
    // (both wrote the same field: only the newer note of it is kept, the numbers still cover both)
    expect(joined).toMatchObject({ first: 1, last: 2, vv: bs[1]!.vv, dg: bs[1]!.dg });
    expect(joined.n.map((n) => n.n)).toEqual([2]);
    expect(parseBatch(JSON.parse(JSON.stringify(joined)))).not.toBeNull();
    expect(mergeBatches(bs[0]!, bs[2]!)).toBeNull();
    expect(mergeBatches(bs[0]!, { ...bs[1]!, c: 'other' })).toBeNull();
    expect(coalesceBatches(bs).map((b) => [b.first, b.last])).toEqual([[1, 3]]);
    expect(coalesceBatches([bs[0]!, { ...bs[1]!, c: 'other' }, bs[2]!]).length).toBe(3);
  });
});
