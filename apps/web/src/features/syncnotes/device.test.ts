// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NotesDevice } from './device';
import { canonicalCase, digestOf } from './digest';
import { QUARANTINE_AHEAD_MS, type Batch } from './model';

const base = () => ({
  patient: { cc: 'x', name: 'n' },
  steps: { '0': [{ text: 'Scaling', hl: false }, { text: 'Polish', hl: false }] },
  journey: { v: 1 } as Record<string, unknown>,
  findings: [] as Array<{ text: string }>,
});
type Doc = ReturnType<typeof base>;
const tick = (d: Doc, key: string): Doc => {
  const next = structuredClone(d);
  next.journey.marks = { ...((next.journey.marks as object) ?? {}), [key]: { s: 'done', at: 1 } };
  return next;
};

function pair() {
  let wall = 1_800_000_000_000;
  const a = new NotesDevice('A', () => wall);
  const b = new NotesDevice('B', () => wall);
  a.meta.vv.B = 0;
  b.meta.vv.A = 0;
  return { a, b, wall: (ms = 0) => (wall += ms) };
}

describe('making notes', () => {
  it('numbers them from 1 across all cases, and a batch says what its sender holds', () => {
    const { a } = pair();
    const r1 = a.record('c1', base(), tick(base(), 'p:0|scaling'), 100);
    expect(r1.batch).toMatchObject({ v: 1, d: 'A', c: 'c1', at: 100, first: 1, last: 1, vv: { A: 1, B: 0 } });
    const doc2 = { ...base(), patient: { cc: 'y', name: 'z' } };
    const r2 = a.record('c2', base(), doc2, 200);
    expect(r2.batch).toMatchObject({ c: 'c2', first: 2, last: 3, vv: { A: 3, B: 0 } });
    expect(r2.batch!.n.map((n) => n.n)).toEqual([2, 3]);
  });

  it('no change a note can carry: no batch; a change it cannot carry is reported as uncovered', () => {
    const { a } = pair();
    expect(a.record('c1', base(), base(), 1)).toEqual({ batch: null, uncovered: false });
    const paid = { ...base(), teamCharge: { x: 1 } };
    expect(a.record('c1', base(), paid, 1)).toEqual({ batch: null, uncovered: true });
    const both = { ...paid, patient: { cc: 'q', name: 'n' } };
    const r = a.record('c1', base(), both, 1);
    expect(r.batch).not.toBeNull();
    expect(r.uncovered).toBe(true);
  });

  it('the clock never goes back, whatever the wall clock does', () => {
    let wall = 1000;
    const a = new NotesDevice('A', () => wall);
    const t1 = a.tick();
    wall = 500;
    const t2 = a.tick();
    expect(t2.l).toBeGreaterThanOrEqual(t1.l);
    expect(t2.l === t1.l ? t2.c > t1.c : true).toBe(true);
    a.observe({ l: 5000, c: 3 });
    const t3 = a.tick();
    expect(t3.l).toBe(5000);
    expect(t3.c).toBeGreaterThan(3);
  });

  it('a device keeps its state across being closed', () => {
    const { a, wall } = pair();
    a.record('c1', base(), tick(base(), 'p:0|scaling'), 100);
    const state = a.exportState();
    const back = NotesDevice.fromState('A', wall, JSON.parse(JSON.stringify(state)));
    expect(back.meta.seq).toBe(1);
    expect(back.table('c1').size).toBe(1);
    const next = back.record('c1', tick(base(), 'p:0|scaling'), tick(tick(base(), 'p:0|scaling'), 'p:0|polish'), 200);
    expect(next.batch!.first).toBe(2);
  });
});

describe('taking notes', () => {
  it('a batch is applied once; the same batch again is a duplicate', () => {
    const { a, b } = pair();
    const mine = tick(base(), 'p:0|scaling');
    const { batch } = a.record('c1', base(), mine, 100);
    const copy = base();
    const first = b.receive(batch!, copy);
    expect(first.status).toBe('applied');
    expect(canonicalCase(copy)).toBe(canonicalCase(mine));
    expect(b.receive(batch!, copy).status).toBe('duplicate');
    expect(b.meta.vv.A).toBe(1);
    expect(b.counters).toMatchObject({ received: 2, applied: 1, duplicates: 1 });
  });

  it('a case this device does not hold is skipped, but the number still counts', () => {
    const { a, b } = pair();
    const { batch } = a.record('c1', base(), tick(base(), 'p:0|scaling'), 100);
    const r = b.receive(batch!, undefined);
    expect(r.status).toBe('unknownCase');
    expect(b.meta.vv.A).toBe(1);
  });

  it('knows when it missed something, and catches it when the missing batch comes in any order', () => {
    const { a, b } = pair();
    let d = base();
    const batches: Batch[] = [];
    for (const key of ['p:0|scaling', 'p:0|polish', 'p:0|fluoride']) {
      const next = tick(d, key);
      batches.push(a.record('c1', d, next, 100)!.batch!);
      d = next;
    }
    const copy = base();
    const r3 = b.receive(batches[2]!, copy);
    expect(r3).toMatchObject({ status: 'applied', gap: true, check: 'unchecked' });
    expect(b.meta.vv.A).toBe(0);
    expect(b.hasHoles()).toBe(true);
    expect(b.covered('A', 3, 3)).toBe(true);
    expect(b.receive(batches[2]!, copy).status).toBe('duplicate');
    b.receive(batches[0]!, copy);
    expect(b.meta.vv.A).toBe(1);
    b.receive(batches[1]!, copy);
    expect(b.meta.vv.A).toBe(3);
    expect(b.hasHoles()).toBe(false);
    expect(canonicalCase(copy)).toBe(canonicalCase(d));
  });

  it('a device it has never heard from is not "missing" anything on first contact (the whole case files started it)', () => {
    const { a, wall } = pair();
    const fresh = new NotesDevice('C', wall);
    let d = base();
    for (let i = 0; i < 4; i++) {
      const next = tick(d, `k${i}`);
      const { batch } = a.record('c1', d, next, 100);
      d = next;
      if (i === 3) expect(fresh.receive(batch!, structuredClone(d)).gap).toBe(false);
    }
    expect(fresh.meta.vv.A).toBe(4);
  });

  it('holds back a batch dated more than a day ahead of its own clock', () => {
    const { a, b, wall } = pair();
    const far = new NotesDevice('F', () => wall(0) + QUARANTINE_AHEAD_MS + 3_600_000);
    far.meta.vv.B = 0;
    b.meta.vv.F = 0;
    const { batch } = far.record('c1', base(), tick(base(), 'p:0|scaling'), 1);
    const copy = base();
    const r = b.receive(batch!, copy);
    expect(r.status).toBe('quarantined');
    expect(copy.journey.marks).toBeUndefined();
    expect(b.meta.vv.F).toBe(0);
    void a;
  });

  it('a clock an hour wrong does not change who wins on a point that was written after the other was seen', () => {
    let wall = 1_800_000_000_000;
    const a = new NotesDevice('A', () => wall);
    const b = new NotesDevice('B', () => wall + 3_600_000); // an hour ahead
    a.meta.vv.B = 0;
    b.meta.vv.A = 0;
    const doc = base();
    const later = structuredClone(doc);
    later.patient.cc = 'from B (fast clock)';
    const nb = b.record('c1', doc, later, 1).batch!;
    const docA = structuredClone(doc);
    a.receive(nb, docA);
    wall += 60_000; // A edits a minute later, after seeing B's note
    const mine = structuredClone(docA);
    mine.patient.cc = 'from A, later';
    const na = a.record('c1', docA, mine, 2).batch!;
    const docB = structuredClone(later);
    b.receive(na, docB);
    expect(docB.patient.cc).toBe('from A, later');
  });
});

describe('the fingerprint check', () => {
  it('equal when both devices hold the same notes and so the same case; different when something got lost', () => {
    const { a, b } = pair();
    const mine = tick(base(), 'p:0|scaling');
    const { batch } = a.record('c1', base(), mine, 100);
    const good = base();
    expect(b.receive(batch!, good).check).toBe('ok');
    expect(b.counters.mismatches).toBe(0);
    // a copy that is not what the sender's was (something else changed it): the check says so
    const { a: a2, b: b2 } = pair();
    const { batch: b1 } = a2.record('c1', base(), mine, 100);
    const wrong = base();
    wrong.patient.cc = 'changed behind our back';
    const r = b2.receive(b1!, wrong);
    expect(r.check).toBe('mismatch');
    expect(b2.counters.mismatches).toBe(1);
  });

  it('is not made when the two devices hold different notes (they may differ), or when there is a gap', () => {
    const { a, b } = pair();
    // B has made a note A has not seen
    const bd = base();
    const bn = structuredClone(bd);
    bn.patient.name = 'b';
    b.record('c1', bd, bn, 1);
    const { batch } = a.record('c1', base(), tick(base(), 'p:0|scaling'), 100);
    expect(b.receive(batch!, structuredClone(bn)).check).toBe('unchecked');
    // a sender with a gap sends no vector
    const { a: a3, b: b3, wall } = pair();
    const c = new NotesDevice('C', wall);
    c.meta.vv.A = 0;
    a3.meta.vv.C = 0;
    let d = base();
    const bs: Batch[] = [];
    for (let i = 0; i < 3; i++) {
      const next = tick(d, `k${i}`);
      bs.push(c.record('c1', d, next, 1).batch!);
      d = next;
    }
    a3.receive(bs[2]!, structuredClone(d)); // beyond a gap
    expect(a3.hasHoles()).toBe(true);
    const mine = structuredClone(d);
    mine.patient.cc = 'z';
    const out = a3.record('c1', d, mine, 5).batch!;
    expect(out.vv).toEqual({});
    b3.meta.vv.C = 0;
    expect(b3.receive(out, structuredClone(d)).check).toBe('unchecked');
  });

  it('the fingerprint ignores what notes do not carry and an empty thing equals no thing', () => {
    const x = { patient: { cc: 'a' }, updatedAt: 1, chipLog: { v: 1 }, journey: { cleared: {} }, tags: [] };
    const y = { patient: { cc: 'a' }, updatedAt: 99, team: { id: 1 } };
    expect(digestOf(x)).toBe(digestOf(y));
    expect(digestOf({ patient: { cc: 'b' } })).not.toBe(digestOf(y));
  });
});
