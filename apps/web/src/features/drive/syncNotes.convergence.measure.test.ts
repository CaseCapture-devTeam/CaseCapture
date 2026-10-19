// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import type { CaseRecord } from '@/domain/types';
import { buildSampleCase } from '@/features/sample/build';
import { loadRecipe } from '@/features/sample/recipes';
import { chipKey } from '@/lib/chipAlias';

/**
 * MEASUREMENT / PROOF OF THE MODEL ONLY (docs/change-notes-sync-plan.md). Skipped unless CC_MEASURE=1:
 *   CC_MEASURE=1 CC_MEASURE_OUT=<file.json> npx vitest run src/features/drive/syncNotes.convergence.measure.test.ts
 *
 * A throw-away model of the proposed change notes, run on the REAL shape of a case (a sample case built by the app's own builder), to find out whether the design converges
 * before anyone builds it: a hybrid logical clock per device, one note per changed field ("a register"), keyed sets for chips / rows / ids with a removal that is a note
 * too, remove-wins for a removed element, nothing applied twice, any delivery order, lost / duplicated deliveries repaired by a final catch-up, clocks that are an hour wrong.
 * It is NOT product code and says nothing about the editor, Drive or the live line: it only answers "does this set of rules end in the same case on every device?".
 */

const ON = process.env.CC_MEASURE === '1';
vi.setConfig({ testTimeout: 300_000 });

/* ------------------------------ the model ------------------------------ */

type Seg = string; // '.key' = a field of an object, '[key]' = an element of a keyed list
interface Hlc {
  l: number;
  c: number;
}
interface SNote {
  id: string;
  d: string;
  t: Hlc;
  p: Seg[];
  v?: unknown;
  x?: 1;
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const SKIP = new Set(['.updatedAt', '.chipLog', '.dirty']);

/** Objects that are written as a whole (never half from one device and half from another). */
const ATOMIC: RegExp[] = [/^\.journey\.marks\.[^.]+$/, /^\.widgets\.teeth\.teeth\.[^.]+$/, /^\.widgets\.teethPlan\.teeth\.[^.]+$/];
/** A key for a path in the clock table: the parts are told apart by a character no field name holds, so one path is never mistaken for the start of another. */
const SEP = '';
const pathKey = (p: Seg[]): string => p.join(SEP);
const flat = (p: Seg[]): string => p.join('');
const atomic = (p: Seg[]): boolean => ATOMIC.some((r) => r.test(flat(p)));

const keyOf = (x: unknown): string | null => {
  if (typeof x === 'string' || typeof x === 'number') return String(x);
  if (isObj(x) && typeof x.id === 'string') return x.id;
  if (isObj(x) && typeof x.text === 'string') return chipKey(x.text);
  return null;
};
const keyedList = (a: unknown[], b: unknown[]): boolean => [...a, ...b].length > 0 && [...a, ...b].every((x) => keyOf(x) !== null);
/** An element with an `id` (a plan row) is opened up; a chip or a plain value is one register. */
const opensUp = (x: unknown): boolean => isObj(x) && typeof x.id === 'string';

type RawOp = { p: Seg[]; v?: unknown; x?: 1 };
function diff(p: Seg[], a: unknown, b: unknown, out: RawOp[]): void {
  if (SKIP.has(flat(p)) || same(a, b)) return;
  if (a === undefined) {
    // a new plain object (or list) is not one write: what is inside it is written field by field, so a field another device put there meanwhile is not wiped
    const isElement = p.length > 0 && p[p.length - 1]!.startsWith('[');
    if (isObj(b) && !atomic(p) && !isElement) {
      for (const k of Object.keys(b)) diff([...p, `.${k}`], undefined, b[k], out);
      return;
    }
    if (Array.isArray(b) && !isElement && b.length > 0 && keyedList([], b)) {
      for (const x of b) out.push({ p: [...p, `[${keyOf(x)!}]`], v: x });
      return;
    }
    return void out.push({ p, v: b });
  }
  if (b === undefined) {
    // a removed plain object is not one removal (that would also remove what another device put inside it): its leaves are removed one by one
    if (isObj(a) && !atomic(p)) {
      for (const k of Object.keys(a)) diff([...p, `.${k}`], a[k], undefined, out);
      return;
    }
    return void out.push({ p, x: 1 });
  }
  if (isObj(a) && isObj(b) && !atomic(p)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff([...p, `.${k}`], a[k], b[k], out);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b) && keyedList(a, b)) {
    const am = new Map(a.map((x) => [keyOf(x)!, x]));
    const bm = new Map(b.map((x) => [keyOf(x)!, x]));
    for (const [k, x] of bm) {
      const was = am.get(k);
      if (was === undefined) out.push({ p: [...p, `[${k}]`], v: x });
      else if (!same(was, x)) {
        if (opensUp(x) && opensUp(was)) diff([...p, `[${k}]`], was, x, out);
        else out.push({ p: [...p, `[${k}]`], v: x });
      }
    }
    for (const k of am.keys()) if (!bm.has(k)) out.push({ p: [...p, `[${k}]`], x: 1 });
    return;
  }
  out.push({ p, v: b });
}

const cmp = (a: { t: Hlc; d: string }, b: { t: Hlc; d: string }): number => a.t.l - b.t.l || a.t.c - b.t.c || (a.d < b.d ? -1 : a.d > b.d ? 1 : 0);

interface Rec {
  t: Hlc;
  d: string;
  dead: boolean;
  p: Seg[];
  v?: unknown;
}
class Replica {
  doc: Record<string, unknown>;
  recs = new Map<string, Rec>();
  seen = new Set<string>();
  hlc: Hlc = { l: 0, c: 0 };
  seq = 0;
  constructor(
    readonly id: string,
    base: Record<string, unknown>,
    private readonly skew: number,
  ) {
    this.doc = structuredClone(base);
  }
  now(wall: number): Hlc {
    const l = Math.max(this.hlc.l, wall + this.skew);
    this.hlc = { l, c: l === this.hlc.l ? this.hlc.c + 1 : 0 };
    return { ...this.hlc };
  }
  /** The dentist changed the case: the notes that say how. */
  local(before: Record<string, unknown>, wall: number): SNote[] {
    const ops: RawOp[] = [];
    diff([], before, this.doc, ops);
    const t = this.now(wall);
    const notes = ops.map((o, i) => ({ id: `${this.id}:${++this.seq}`, d: this.id, t: { l: t.l, c: t.c + i }, p: o.p, ...(o.x ? { x: 1 as const } : { v: o.v }) }));
    if (notes.length) this.hlc = { ...notes[notes.length - 1]!.t };
    // (a note applied here is recorded like a received one, so that a later older note from elsewhere loses against it)
    const mine = structuredClone(this.doc);
    this.doc = structuredClone(before);
    for (const n of notes) this.apply(n, wall, true);
    expect(canon(this.doc)).toEqual(canon(mine));
    return notes;
  }
  receive(n: SNote, wall: number): void {
    this.apply(n, wall, false);
  }
  private apply(n: SNote, wall: number, own: boolean): void {
    if (this.seen.has(n.id)) return; // the same note twice does nothing
    this.seen.add(n.id);
    if (!own) {
      const l = Math.max(this.hlc.l, n.t.l, wall + this.skew);
      let c = 0;
      if (l === this.hlc.l && l === n.t.l) c = Math.max(this.hlc.c, n.t.c) + 1;
      else if (l === this.hlc.l) c = this.hlc.c + 1;
      else if (l === n.t.l) c = n.t.c + 1;
      this.hlc = { l, c };
    }
    // dominated by an ancestor? (a newer ancestor note, or an ancestor that is removed: remove wins)
    for (let i = 1; i < n.p.length; i++) {
      const r = this.recs.get(pathKey(n.p.slice(0, i)));
      if (r && (r.dead || cmp(r, n) > 0)) return;
    }
    const key = pathKey(n.p);
    const mine = this.recs.get(key);
    if (mine && cmp(mine, n) >= 0) return; // the newer note for this field wins
    this.recs.set(key, { t: n.t, d: n.d, dead: !!n.x, p: n.p, ...(n.x ? {} : { v: n.v }) });
    // this note replaces everything inside it that is older
    if (n.x || isObj(n.v) || Array.isArray(n.v)) {
      const prefix = key + SEP;
      for (const [k, r] of this.recs) if (k.startsWith(prefix) && cmp(r, n) < 0) this.recs.delete(k);
    }
    this.write(n);
    // a whole element that arrives after newer notes for fields inside it: those newer notes are put back on top of it
    if (isObj(n.v) || Array.isArray(n.v)) {
      const prefix = key + SEP;
      const newer = [...this.recs].filter(([k, r]) => k.startsWith(prefix) && cmp(r, n) > 0).map(([, r]) => r).sort(cmp);
      for (const r of newer) this.write({ id: '', d: r.d, t: r.t, p: r.p, ...(r.dead ? { x: 1 as const } : { v: r.v }) });
    }
  }
  private write(n: SNote): void {
    let cur: unknown = this.doc;
    for (let i = 0; i < n.p.length; i++) {
      const seg = n.p[i]!;
      const last = i === n.p.length - 1;
      if (seg.startsWith('.')) {
        const k = seg.slice(1);
        const o = cur as Record<string, unknown>;
        if (last) {
          if (n.x) delete o[k];
          else o[k] = structuredClone(n.v);
          return;
        }
        const nextIsList = n.p[i + 1]!.startsWith('[');
        if (!isObj(o[k]) && !Array.isArray(o[k])) o[k] = nextIsList ? [] : {};
        cur = o[k];
      } else {
        const k = seg.slice(1, -1);
        const arr = cur as unknown[];
        const at = arr.findIndex((x) => keyOf(x) === k);
        if (last) {
          if (n.x) {
            if (at >= 0) arr.splice(at, 1);
          } else if (at >= 0) arr[at] = structuredClone(n.v);
          else arr.push(structuredClone(n.v));
          return;
        }
        if (at < 0) return; // the element is not here (removed): nothing inside it can be written
        cur = arr[at];
      }
    }
  }
}

/** The case in a form that can be compared: object keys sorted, keyed lists sorted by key (the ORDER of a list is not carried by this model; see the doc). */
function canon(x: unknown): unknown {
  if (Array.isArray(x)) {
    const items = x.map(canon);
    return items.every((i) => keyOf(i) !== null) ? items.sort((a, b) => (keyOf(a)! < keyOf(b)! ? -1 : 1)) : items;
  }
  if (isObj(x)) return Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])]));
  return x;
}
/** The same, but only the SET of list members (order of anything is ignored): to tell "different content" from "different order". */
const orderOf = (x: unknown): string => JSON.stringify(x, (_k, v) => (isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));

/* ------------------------------ the dentist's edits (on the case JSON) ------------------------------ */

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const WORDS = ['Review visit', 'Impression', 'Scaling', 'Fluoride', 'Check bite', 'Polish', 'X-ray', 'Consent', 'Whitening', 'Retainer check', 'Anaesthesia', 'Suture removal'];

type Doc = Record<string, unknown> & {
  steps: Record<string, Array<{ text: string; hl: boolean }>>;
  journey?: { v: 1; marks?: Record<string, { s: string; at: number }>; cleared?: Record<string, number> };
  patient: Record<string, unknown>;
  findings: Array<{ text: string; flag?: boolean }>;
  plan: Array<{ id: string; label: string; values: string[] }>;
};

function randomEdit(doc: Doc, r: () => number, at: number): string {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const slots = Object.keys(doc.steps);
  const slot = pick(slots);
  const list = (doc.steps[slot] ??= []);
  const j = (doc.journey ??= { v: 1 });
  const kind = Math.floor(r() * 10);
  switch (kind) {
    case 0:
    case 1: {
      // tick
      if (!list.length) break;
      const k = `p:${slot}|${chipKey(pick(list).text)}`;
      (j.marks ??= {})[k] = { s: 'done', at };
      if (j.cleared) delete j.cleared[k];
      return 'tick';
    }
    case 2: {
      // un-tick
      const keys = Object.keys(j.marks ?? {});
      if (!keys.length) break;
      const k = pick(keys);
      delete j.marks![k];
      (j.cleared ??= {})[k] = at;
      return 'untick';
    }
    case 3:
    case 4: {
      // add a step
      const text = `${pick(WORDS)} ${Math.floor(r() * 6)}`;
      if (list.some((t) => chipKey(t.text) === chipKey(text))) break;
      list.push({ text, hl: false });
      return 'add step';
    }
    case 5: {
      // remove a step (its tick and un-tick memory go with it)
      if (!list.length) break;
      const gone = list.splice(Math.floor(r() * list.length), 1)[0]!;
      const k = `p:${slot}|${chipKey(gone.text)}`;
      if (j.marks) delete j.marks[k];
      if (j.cleared) delete j.cleared[k];
      return 'remove step';
    }
    case 6:
      doc.patient.cc = `${pick(WORDS)} ${Math.floor(r() * 50)}`;
      return 'type';
    case 7: {
      const text = `${pick(WORDS)} finding ${Math.floor(r() * 5)}`;
      const i = doc.findings.findIndex((f) => chipKey(f.text) === chipKey(text));
      if (i >= 0) doc.findings.splice(i, 1);
      else doc.findings.push({ text, flag: false });
      return 'toggle finding';
    }
    case 8: {
      if (!doc.plan.length || r() < 0.25) {
        const id = `r${Math.floor(r() * 1e6)}`;
        doc.plan.push({ id, label: `Row ${id}`, values: [pick(WORDS)] });
        return 'add plan row';
      }
      const row = pick(doc.plan);
      if (r() < 0.2) {
        doc.plan.splice(doc.plan.indexOf(row), 1);
        return 'remove plan row';
      }
      const v = `${pick(WORDS)} ${Math.floor(r() * 4)}`;
      const at2 = row.values.indexOf(v);
      if (at2 >= 0) row.values.splice(at2, 1);
      else row.values.push(v);
      return 'toggle plan value';
    }
    default: {
      // a note in the case file's notes area: a second typed field
      (doc as Record<string, unknown>).tags = [pick(['a', 'b', 'c', 'd'])];
      return 'tags';
    }
  }
  doc.patient.cc = `${pick(WORDS)} ${Math.floor(r() * 50)}`;
  return 'type';
}

/* ------------------------------ the run ------------------------------ */

interface Run {
  seed: number;
  devices: number;
  actions: number;
}
function simulate(base: Record<string, unknown>, { seed, devices, actions }: Run) {
  const r = rng(seed);
  const ids = ['devA', 'devB', 'devC'].slice(0, devices);
  const skews = [0, 3_600_000, -1_800_000];
  const reps = ids.map((id, i) => new Replica(id, base, skews[i]!));
  const wall0 = 1_800_000_000_000;
  let wall = wall0;
  const inflight: Array<{ to: number; n: SNote; at: number }> = [];
  const all: SNote[] = [];
  let kinds: Record<string, number> = {};
  for (let step = 0; step < actions; step++) {
    wall += Math.floor(r() * 30_000);
    // deliveries that are due
    for (let i = inflight.length - 1; i >= 0; i--) {
      if (inflight[i]!.at <= wall) {
        const d = inflight.splice(i, 1)[0]!;
        reps[d.to]!.receive(d.n, wall);
      }
    }
    const who = Math.floor(r() * devices);
    const rep = reps[who]!;
    const before = structuredClone(rep.doc);
    const kind = randomEdit(rep.doc as Doc, r, wall);
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    // (the edit above changed rep.doc in place; `local` replays the notes on the earlier state and checks they give the same case)
    const after = structuredClone(rep.doc);
    rep.doc = structuredClone(before);
    rep.doc = structuredClone(after);
    const notes = rep.local(before, wall);
    for (const n of notes) {
      all.push(n);
      for (let to = 0; to < devices; to++) {
        if (to === who) continue;
        if (r() < 0.15) continue; // lost on the way: the catch-up brings it
        inflight.push({ to, n, at: wall + Math.floor(r() * 120_000) });
        if (r() < 0.2) inflight.push({ to, n, at: wall + Math.floor(r() * 300_000) }); // delivered twice
      }
    }
  }
  // the rest in any order (late deliveries), then the catch-up: every device gets every note it does not have yet
  const rest = inflight.sort(() => r() - 0.5);
  for (const d of rest) reps[d.to]!.receive(d.n, wall);
  for (const rep of reps) for (const n of [...all].sort(() => r() - 0.5)) rep.receive(n, wall);
  // delivering everything again changes nothing
  const snap = reps.map((x) => orderOf(canon(x.doc)));
  for (const rep of reps) for (const n of all) rep.receive(n, wall);
  const again = reps.map((x) => orderOf(canon(x.doc)));
  // the oracle: all notes in clock order, applied one after the other to a fresh replica
  const oracle = new Replica('oracle', base, 0);
  for (const n of [...all].sort(cmp)) oracle.receive(n, wall0 + 10 ** 9);
  const o = orderOf(canon(oracle.doc));
  kinds = { ...kinds };
  return { converged: snap.every((s) => s === snap[0]), idempotent: snap.every((s, i) => s === again[i]), matchesOracle: snap.every((s) => s === o), notes: all.length, kinds, docs: reps.map((x) => canon(x.doc)), oracle: canon(oracle.doc) };
}

describe.skipIf(!ON)('MEASURE: does the change-note model converge on a real case?', () => {
  it('runs many random histories', { timeout: 590_000 }, async () => {
    const recipe = (await loadRecipe('ortho'))!;
    const c: CaseRecord = await buildSampleCase(recipe, { lang: 'en', now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` });
    delete c.sample;
    const base = JSON.parse(JSON.stringify(c)) as Record<string, unknown>;
    delete base.updatedAt;
    delete base.chipLog;

    const out: Record<string, unknown> = {};
    for (const [devices, actions, runs] of [[2, 40, 300], [3, 60, 300], [3, 150, 100]] as const) {
      let converged = 0;
      let idem = 0;
      let oracle = 0;
      let notes = 0;
      let firstBad: unknown = null;
      for (let seed = 1; seed <= runs; seed++) {
        const res = simulate(base, { seed, devices, actions });
        if (res.converged) converged++;
        if (res.idempotent) idem++;
        if (res.matchesOracle) oracle++;
        notes += res.notes;
        if ((!res.converged || !res.matchesOracle) && !firstBad) {
          const a = JSON.stringify(res.docs[0]);
          const b = JSON.stringify(res.docs[1]);
          let i = 0;
          while (i < a.length && a[i] === b[i]) i++;
          firstBad = { seed, devices, actions, firstDifference: { a: a.slice(Math.max(0, i - 80), i + 120), b: b.slice(Math.max(0, i - 80), i + 120) } };
        }
      }
      out[`${devices} devices, ${actions} edits each history, ${runs} histories`] = { converged, idempotent: idem, sameAsOracle: oracle, notesPerHistory: Math.round(notes / runs), firstCounterExample: firstBad };
    }
    const text = JSON.stringify(out, null, 2);
    if (process.env.CC_MEASURE_OUT) writeFileSync(process.env.CC_MEASURE_OUT, text);
    console.log(text);
    expect(true).toBe(true);
  });
});
