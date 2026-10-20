// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applyNote, applyWrites, materialize, refreshWrites, type Write } from './apply';
import { canonicalCase } from './digest';
import { diffCase } from './diff';
import { pathKey, type Note, type Seg } from './model';
import { RecTable } from './table';
import { rng } from './rig';

const f = (name: string): Seg => `.${name}`;
const m = (key: string): Seg => `[${key}]`;
const ORD: Seg = '#';

let counter = 0;
/** A note: clock `l`, device `d`, address `p`, a value (or a removal when `v` is the string 'DEL'). */
function note(l: number, d: string, p: Seg[], v?: unknown, c = 0): Note {
  const n: Note = { n: ++counter, t: { l, c }, d, p };
  if (v === 'DEL') n.x = 1;
  else n.v = v;
  return n;
}

/** Apply notes (in the given order) to a copy of `base` through a fresh table; returns the case. */
function run(base: Record<string, unknown>, notes: readonly Note[]): { doc: Record<string, unknown>; table: RecTable } {
  const doc = structuredClone(base);
  const table = new RecTable();
  for (const n of notes) {
    const writes: Write[] = [];
    applyNote(table, n, writes);
    applyWrites(doc, writes);
  }
  return { doc, table };
}
const shown = (doc: Record<string, unknown>) => JSON.parse(canonicalCase(doc) || '{}') as unknown;

describe('one point: the later note wins', () => {
  const a = note(10, 'A', [f('x')], 'from A');
  const b = note(20, 'B', [f('x')], 'from B');
  it('in either order', () => {
    expect(run({}, [a, b]).doc).toEqual({ x: 'from B' });
    expect(run({}, [b, a]).doc).toEqual({ x: 'from B' });
  });
  it('equal clocks are settled by the device id, the same on every device', () => {
    const x = note(10, 'A', [f('x')], 'A');
    const y = note(10, 'B', [f('x')], 'B');
    expect(run({}, [x, y]).doc).toEqual({ x: 'B' });
    expect(run({}, [y, x]).doc).toEqual({ x: 'B' });
    // and by the counter inside a millisecond
    const p = note(10, 'B', [f('x')], 'first', 0);
    const q = note(10, 'A', [f('x')], 'second', 1);
    expect(run({}, [q, p]).doc).toEqual({ x: 'second' });
  });
  it('the same note twice, or an older one, changes nothing', () => {
    const table = new RecTable();
    const out: Write[] = [];
    expect(applyNote(table, b, out)).toBe(true);
    expect(applyNote(table, b, out)).toBe(false);
    expect(applyNote(table, a, out)).toBe(false);
    expect(out).toHaveLength(1);
  });
});

describe('a member of a list', () => {
  const base = { steps: [{ text: 'Scaling' }, { text: 'Polish' }] };
  const add = (l: number) => note(l, 'A', [f('steps'), m('fluoride')], { text: 'Fluoride' });
  const del = (l: number) => note(l, 'B', [f('steps'), m('polish')], 'DEL');
  it('is added once, in any order, and removed for good unless added again later', () => {
    expect(shown(run(base, [add(10), del(11)]).doc)).toEqual({ steps: [{ text: 'Scaling' }, { text: 'Fluoride' }] });
    expect(shown(run(base, [del(11), add(10)]).doc)).toEqual({ steps: [{ text: 'Scaling' }, { text: 'Fluoride' }] });
    // removed, then added again later: it is back; an old add after a newer removal is not
    const readd = note(30, 'A', [f('steps'), m('polish')], { text: 'Polish' });
    expect((run(base, [del(11), readd]).doc.steps as unknown[]).length).toBe(2);
    expect((run(base, [readd, del(11)]).doc.steps as unknown[]).length).toBe(2);
    const oldAdd = note(5, 'A', [f('steps'), m('polish')], { text: 'Polish' });
    expect((run(base, [del(11), oldAdd]).doc.steps as unknown[]).length).toBe(1);
  });
  it('a note inside a removed member is kept but never written; the member comes back with its newer inner notes on top', () => {
    const row = (l: number) => note(l, 'A', [f('plan'), m('r1')], { id: 'r1', label: 'Appliance', values: ['MBT'] });
    const gone = note(20, 'B', [f('plan'), m('r1')], 'DEL');
    const inner = note(25, 'A', [f('plan'), m('r1'), f('values'), m('Damon')], 'Damon');
    // inner after the removal: nothing is written (there is no row), in either order
    for (const order of [[row(10), gone, inner], [inner, gone, row(10)], [gone, inner, row(10)]]) {
      const r = run({ plan: [] }, order);
      expect(r.doc.plan).toEqual([]);
    }
    // the row is added again, older than the inner note: the inner note is on top of it
    const again = row(22);
    for (const order of [[gone, inner, again], [again, inner, gone], [inner, again, gone], [gone, again, inner]]) {
      const r = run({ plan: [] }, order);
      expect(shown(r.doc)).toEqual({ plan: [{ id: 'r1', label: 'Appliance', values: ['MBT', 'Damon'] }] });
    }
    // the row is added again AFTER the inner note: the inner note was about the row that is gone
    const later = row(30);
    for (const order of [[gone, inner, later], [later, inner, gone], [inner, later, gone]]) {
      expect(shown(run({ plan: [] }, order).doc)).toEqual({ plan: [{ id: 'r1', label: 'Appliance', values: ['MBT'] }] });
    }
  });
});

describe('a note can not reach the prototype of every object', () => {
  it('is not applied, not stored and not read', () => {
    const bad = note(10, 'A', ['.__proto__', '.polluted'], 'yes');
    const r = run({}, [bad]);
    expect(r.doc).toEqual({});
    expect(r.table.size).toBe(0);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    for (const field of ['constructor', 'prototype']) expect(run({}, [note(10, 'A', [f(field), f('x')], 1)]).table.size).toBe(0);
  });
});

describe('a whole write and the notes below it', () => {
  it('an older note below is replaced, a newer one is put back on top, a newer one above wins over all', () => {
    const whole = note(20, 'A', [f('a')], { x: 1, y: 2 });
    const oldInner = note(10, 'B', [f('a'), f('x')], 100);
    const newInner = note(30, 'B', [f('a'), f('y')], 200);
    for (const order of [[whole, oldInner, newInner], [newInner, whole, oldInner], [oldInner, newInner, whole], [newInner, oldInner, whole]]) {
      expect(run({}, order).doc).toEqual({ a: { x: 1, y: 200 } });
    }
    const removal = note(40, 'A', [f('a')], 'DEL');
    for (const order of [[whole, newInner, removal], [removal, newInner, whole], [newInner, removal, whole]]) expect(run({}, order).doc).toEqual({});
  });
  it('a removed FIELD does not stand in the way of a newer note inside it: the field is made again', () => {
    const gone = note(10, 'A', [f('journey'), f('added')], 'DEL');
    const back = note(20, 'B', [f('journey'), f('added'), m('x1')], { id: 'x1', title: 'Stage' });
    for (const order of [[gone, back], [back, gone]]) {
      expect(run({ journey: { v: 1, added: [{ id: 'old' }] } }, order).doc).toEqual({ journey: { v: 1, added: [{ id: 'x1', title: 'Stage' }] } });
    }
  });
  it('a scalar written over a record keeps the newer notes below it', () => {
    const scalar = note(20, 'A', [f('a')], 'text');
    const inner = note(30, 'B', [f('a'), f('b')], 1);
    for (const order of [[scalar, inner], [inner, scalar]]) expect(run({}, order).doc).toEqual({ a: { b: 1 } });
  });
});

describe('the order of a list', () => {
  const base = { s: [{ text: 'A' }, { text: 'B' }, { text: 'C' }] };
  it('the members an order note names come first, in its order', () => {
    expect(shown(run(base, [note(10, 'A', [f('s'), ORD], ['c', 'a', 'b'])]).doc)).toEqual({ s: [{ text: 'C' }, { text: 'A' }, { text: 'B' }] });
  });
  it('two devices that each added a member and each wrote the order get the same list, whichever arrives first', () => {
    const addX = note(10, 'A', [f('s'), m('x')], { text: 'X' }, 0);
    const ordX = note(10, 'A', [f('s'), ORD], ['a', 'b', 'c', 'x'], 1);
    const addY = note(11, 'B', [f('s'), m('y')], { text: 'Y' }, 0);
    const ordY = note(11, 'B', [f('s'), ORD], ['a', 'b', 'c', 'y'], 1);
    const orders = [[addX, ordX, addY, ordY], [addY, ordY, addX, ordX], [ordY, ordX, addX, addY], [addX, addY, ordX, ordY], [ordX, addY, ordY, addX]];
    const results = orders.map((o) => JSON.stringify(shown(run(base, o).doc)));
    expect(new Set(results).size).toBe(1);
    // the later order note decides; the member it does not name follows
    expect(JSON.parse(results[0]!)).toEqual({ s: [{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'Y' }, { text: 'X' }] });
  });
  it('a member changed in place keeps its place, because the edit names the order again', () => {
    const edit = note(10, 'A', [f('s'), m('b')], { text: 'B', hl: true });
    const again = note(10, 'A', [f('s'), ORD], ['a', 'b', 'c'], 1);
    expect((run(base, [edit, again]).doc.s as Array<{ text: string }>).map((x) => x.text)).toEqual(['A', 'B', 'C']);
    expect((run(base, [again, edit]).doc.s as Array<{ text: string }>).map((x) => x.text)).toEqual(['A', 'B', 'C']);
  });
  it('a member with a note of its own that no order names is placed after the others, by clock (never in the middle by chance)', () => {
    const edit = note(10, 'A', [f('s'), m('b')], { text: 'B', hl: true });
    expect((run(base, [edit]).doc.s as Array<{ text: string }>).map((x) => x.text)).toEqual(['A', 'C', 'B']);
  });
});

describe('the same notes in any order always make the same case (a small proof)', () => {
  it('300 random three-device histories, each delivered in six random orders', () => {
    const base = {
      patient: { cc: 'x', name: 'n' },
      steps: { '0': [{ text: 'Scaling' }, { text: 'Polish' }], '1': [] as Array<{ text: string }> },
      journey: { v: 1 },
      plan: [{ id: 'r1', label: 'A', values: ['MBT'] }],
      findings: [] as Array<{ text: string }>,
    };
    const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'eps'];
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
      // each of three devices makes edits on its own copy of the base; their notes are collected
      const all: Note[] = [];
      for (const [di, d] of ['A', 'B', 'C'].entries()) {
        let cur = structuredClone(base) as Record<string, any>;
        let tick = 0;
        for (let i = 0; i < 12; i++) {
          const next = structuredClone(cur);
          const slot = pick(['0', '1']);
          const list = next.steps[slot] as Array<{ text: string }>;
          switch (Math.floor(r() * 7)) {
            case 0:
              next.patient.cc = pick(WORDS);
              break;
            case 1:
              {
                const text = pick(WORDS);
                if (!list.some((t) => t.text === text)) list.push({ text });
              }
              break;
            case 2:
              if (list.length) list.splice(Math.floor(r() * list.length), 1);
              break;
            case 3:
              next.journey.marks = { ...(next.journey.marks ?? {}), [`p:${slot}|${pick(WORDS)}`]: { s: 'done', at: i } };
              break;
            case 4:
              if (list.length > 1) [list[0], list[1]] = [list[1]!, list[0]!];
              break;
            case 5:
              next.plan[0].values = next.plan[0].values.includes('W') ? next.plan[0].values.filter((v: string) => v !== 'W') : [...next.plan[0].values, 'W'];
              break;
            default:
              next.findings = next.findings.some((x: { text: string }) => x.text === 'F') ? [] : [{ text: 'F' }];
          }
          let n = 0;
          for (const op of diffCase(cur, next)) {
            all.push({ n: ++n + i * 10, t: { l: 1000 + Math.floor(r() * 50) * 10 + di, c: tick++ }, d, p: op.p, ...(op.x ? { x: 1 as const } : { v: op.v }) });
          }
          cur = next;
        }
      }
      const shuffle = <T,>(xs: T[]): T[] => xs.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
      const results = new Set<string>();
      for (let k = 0; k < 6; k++) {
        const order = shuffle(all);
        // (a note delivered twice changes nothing)
        const doubled = k % 2 ? [...order, ...shuffle(all)] : order;
        results.add(canonicalCase(run(base, doubled).doc));
      }
      expect(results.size, `seed ${seed}`).toBe(1);
    }
  });
});

describe('putting a case right from the table', () => {
  it('materialize writes the newest note of every point into a stale copy', () => {
    const notes = [note(10, 'A', [f('x')], 1), note(20, 'B', [f('x')], 2), note(15, 'A', [f('l'), m('a')], 'a'), note(16, 'A', [f('l'), m('b')], 'b'), note(17, 'A', [f('l'), ORD], ['b', 'a']), note(18, 'A', [f('gone')], 'DEL')];
    const { doc, table } = run({ gone: 1 }, notes);
    const stale: Record<string, unknown> = { x: 0, gone: 1, l: [] };
    expect(materialize(table, stale)).toBeGreaterThan(0);
    expect(canonicalCase(stale)).toBe(canonicalCase(doc));
  });

  it('refreshWrites gives what the table holds NOW, so a stale write cannot take a newer value back', () => {
    const table = new RecTable();
    const writes: Write[] = [];
    applyNote(table, note(10, 'B', [f('x')], 'remote'), writes);
    expect(writes).toEqual([{ k: 'set', p: [f('x')], v: 'remote' }]);
    // the dentist changes the point again before the stored copy is written
    applyNote(table, note(20, 'A', [f('x')], 'mine'), []);
    const doc: Record<string, unknown> = {};
    applyWrites(doc, refreshWrites(table, writes));
    expect(doc).toEqual({ x: 'mine' });
  });
});

describe('the clock table', () => {
  it('finds what is below a point, even when the points between have no note', () => {
    const t = new RecTable();
    const mk = (p: Seg[]) => ({ t: { l: 1, c: 0 }, d: 'A', dead: false, p, v: 1 });
    t.set(pathKey([f('a'), f('b'), f('c')]), mk([f('a'), f('b'), f('c')]));
    t.set(pathKey([f('a'), f('d')]), mk([f('a'), f('d')]));
    expect(t.below(pathKey([f('a')])).length).toBe(2);
    expect(t.hasBelow(pathKey([f('a'), f('b')]))).toBe(true);
    expect(t.hasBelow(pathKey([f('z')]))).toBe(false);
  });
  it('a try can be taken back; changes are handed out once; old notes are forgotten', () => {
    const t = new RecTable();
    const mk = (l: number) => ({ t: { l, c: 0 }, d: 'A', dead: false, p: [f('a')], v: l });
    t.set('k', mk(1));
    t.begin();
    t.set('k', mk(2));
    t.set('j', mk(3));
    t.rollback();
    expect(t.get('k')?.t.l).toBe(1);
    expect(t.get('j')).toBeUndefined();
    expect(t.takeDelta().put.map((x) => x.k)).toEqual(['k']);
    expect(t.takeDelta()).toEqual({ put: [], del: [] });
    t.set('old', mk(5));
    expect(t.prune(3)).toBe(1);
    expect(t.size).toBe(1);
  });
});
