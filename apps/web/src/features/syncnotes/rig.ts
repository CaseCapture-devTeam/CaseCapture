import { chipKey } from '@/lib/chipAlias';
import { applyWrites, materialize } from './apply';
import { canonicalCase } from './digest';
import { NotesDevice } from './device';
import { EXCLUDED_FIELDS } from './diff';
import { ORDER_SEG, SEP, cmp, fieldOf, fromWire, isFieldSeg, isMemberSeg, isObj, keyOf, memberOf, pathKey, type Batch, type DeviceMeta, type Note, type Seg } from './model';
import { SEGMENT_WRITE_AFTER_MS, coalesceBatches, neededSegments, segmentsOf, type SegmentEntry, type SegmentFile } from './segments';
import { RecTable, type Rec } from './table';

/**
 * TEST RIG for change notes (not part of the app): a small world of a dentist's devices, each running the real `NotesDevice`, around a simulated live line (frames lost, repeated, late, out of order),
 * a simulated Google Drive (catch-up segments, case-level facts), wrong clocks, a device that is off for a day, devices that are closed in the middle of a save, undo and redo, and an ORACLE that
 * works out what the case must be from all the notes ever made, with a different and much simpler program than the one under test.
 * The stress test (features/drive/syncNotes.stress.test.ts) and the measurement (syncNotes.compare.measure.test.ts) use it.
 */

/* ------------------------------ randomness ------------------------------ */

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------ the dentist's edits ------------------------------ */

type Doc = Record<string, unknown> & {
  steps: Record<string, Array<{ text: string; hl: boolean }>>;
  journey?: { v: 1; marks?: Record<string, { s: string; at: number }>; cleared?: Record<string, number>; added?: Array<{ id: string; specialty: string; title: string; steps: Array<{ text: string; hl: boolean }> }> };
  patient: Record<string, unknown>;
  findings: Array<{ text: string; flag?: boolean }>;
  plan: Array<{ id: string; label: string; values: string[] }>;
  justify: Record<string, string>;
  widgets: Record<string, any>;
  tags: string[];
  beforeIds: string[];
};

const WORDS = ['Review visit', 'Impression', 'Scaling', 'Fluoride', 'Check bite', 'Polish', 'X-ray', 'Consent', 'Whitening', 'Retainer check', 'Anaesthesia', 'Suture removal', 'Photos', 'Cementation', 'Adjust wire', 'Debond'];
const FDI = ['11', '12', '13', '14', '15', '16', '17', '21', '22', '23', '24', '25', '26', '27', '31', '32', '33', '34', '35', '36', '37', '41', '42', '43', '44', '45', '46', '47'];
const STATUS = ['caries.deep', 'missing.extracted', 'malposition.rotated', 'periodontal.pocket45', 'crown.metal'];

export interface EditContext {
  /** The device's wall clock in ms (for the times written into a tick). */
  at: number;
  /** More of the removing edits (a step, a stage, a plan row, a tooth): 1 = the usual mix. */
  removalBias: number;
  /** How many times more of the diagnosis-row edits (groups of teeth chosen together, split rows, photo links carried between keys): 1 = the usual mix. */
  diagnosis?: number;
}

/** One random edit of the dentist, done to `d` in place. Returns what kind it was ('noop' when nothing could be done). */
export function randomEdit(d: Doc, r: () => number, ctx: EditContext): string {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const slots = Object.keys(d.steps);
  const slot = pick(slots);
  const list = (d.steps[slot] ??= []);
  const j = (d.journey ??= { v: 1 });
  const bias = ctx.removalBias;
  const weights: Array<[string, number]> = [
    ['tick', 14],
    ['untick', 6],
    ['addStep', 8],
    ['removeStep', 5 * bias],
    ['reorder', 4],
    ['hl', 3],
    ['type', 8],
    ['finding', 5],
    ['flag', 2],
    ['planAddRow', 3],
    ['planRemoveRow', 2 * bias],
    ['planValue', 6],
    ['planRename', 2],
    ['justify', 3],
    ['stageAdd', 2],
    ['stageStep', 4],
    ['stageRemove', 1.5 * bias],
    ['tooth', 5],
    ['toothClear', 2 * bias],
    ['ceph', 3],
    ['tags', 3],
    ['beforeIds', 2],
    ['bigText', 1],
    // the rows of the tooth chart: groups of teeth chosen together, a row split again, photo links carried from the option's row to the tooth rows (fields the whole-case merge has rules for)
    ['chartGroups', 1.5 * (ctx.diagnosis ?? 1)],
    ['rowSplit', 1.5 * (ctx.diagnosis ?? 1)],
    ['photoCarry', 2 * (ctx.diagnosis ?? 1)],
    ['pointKind', 1 * (ctx.diagnosis ?? 1)],
  ];
  const total = weights.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  let kind = weights[0]![0];
  for (const [k, w] of weights) {
    if ((x -= w) < 0) {
      kind = k;
      break;
    }
  }
  const stepKey = (prefix: string, text: string) => `${prefix}|${chipKey(text)}`;
  switch (kind) {
    case 'tick': {
      const stages = j.added ?? [];
      if (stages.length && r() < 0.3) {
        const st = pick(stages);
        if (!st.steps.length) return 'noop';
        const k = stepKey(st.id, pick(st.steps).text);
        (j.marks ??= {})[k] = { s: 'done', at: ctx.at };
        if (j.cleared) delete j.cleared[k];
        return 'tick';
      }
      if (!list.length) return 'noop';
      const k = stepKey(`p:${slot}`, pick(list).text);
      (j.marks ??= {})[k] = { s: 'done', at: ctx.at };
      if (j.cleared) delete j.cleared[k];
      return 'tick';
    }
    case 'untick': {
      const keys = Object.keys(j.marks ?? {});
      if (!keys.length) return 'noop';
      const k = pick(keys);
      delete j.marks![k];
      (j.cleared ??= {})[k] = ctx.at;
      return 'untick';
    }
    case 'addStep': {
      const text = `${pick(WORDS)} ${Math.floor(r() * 6)}`;
      if (list.some((t) => chipKey(t.text) === chipKey(text))) return 'noop';
      // sometimes in the middle (the dentist drags a step between two others)
      if (list.length > 1 && r() < 0.25) list.splice(Math.floor(r() * list.length), 0, { text, hl: false });
      else list.push({ text, hl: false });
      return 'addStep';
    }
    case 'removeStep': {
      if (!list.length) return 'noop';
      const gone = list.splice(Math.floor(r() * list.length), 1)[0]!;
      const k = stepKey(`p:${slot}`, gone.text);
      if (j.marks) delete j.marks[k];
      if (j.cleared) delete j.cleared[k];
      return 'removeStep';
    }
    case 'reorder': {
      if (list.length < 2) return 'noop';
      const i = Math.floor(r() * (list.length - 1));
      [list[i], list[i + 1]] = [list[i + 1]!, list[i]!];
      return 'reorder';
    }
    case 'hl': {
      if (!list.length) return 'noop';
      const i = Math.floor(r() * list.length);
      list[i] = { ...list[i]!, hl: !list[i]!.hl };
      return 'hl';
    }
    case 'type': {
      d.patient[pick(['cc', 'name', 'fileNo'])] = `${pick(WORDS)} ${Math.floor(r() * 50)}`;
      return 'type';
    }
    case 'finding': {
      const text = `${pick(WORDS)} finding ${Math.floor(r() * 5)}`;
      const i = d.findings.findIndex((f) => chipKey(f.text) === chipKey(text));
      if (i >= 0) d.findings.splice(i, 1);
      else d.findings.push({ text, flag: false });
      return 'finding';
    }
    case 'flag': {
      if (!d.findings.length) return 'noop';
      const i = Math.floor(r() * d.findings.length);
      d.findings[i] = { ...d.findings[i]!, flag: !d.findings[i]!.flag };
      return 'flag';
    }
    case 'planAddRow': {
      const id = `r${Math.floor(r() * 1e9)}`;
      d.plan.push({ id, label: `Row ${id}`, values: [pick(WORDS)] });
      return 'planAddRow';
    }
    case 'planRemoveRow': {
      if (!d.plan.length) return 'noop';
      d.plan.splice(Math.floor(r() * d.plan.length), 1);
      return 'planRemoveRow';
    }
    case 'planValue': {
      if (!d.plan.length) return 'noop';
      const row = pick(d.plan);
      const v = `${pick(WORDS)} ${Math.floor(r() * 4)}`;
      const at = row.values.indexOf(v);
      if (at >= 0) row.values.splice(at, 1);
      else if (row.values.length > 1 && r() < 0.3) row.values.splice(Math.floor(r() * row.values.length), 0, v);
      else row.values.push(v);
      return 'planValue';
    }
    case 'planRename': {
      if (!d.plan.length) return 'noop';
      pick(d.plan).label = `${pick(WORDS)} ${Math.floor(r() * 9)}`;
      return 'planRename';
    }
    case 'justify': {
      const k = `why_${pick(WORDS).toLowerCase()}`;
      if (k in d.justify && r() < 0.35) delete d.justify[k];
      else d.justify[k] = `${pick(WORDS)}; ${pick(WORDS)} ${Math.floor(r() * 99)}`;
      return 'justify';
    }
    case 'stageAdd': {
      const id = `x:${Math.floor(r() * 1e9).toString(36)}`;
      (j.added ??= []).push({ id, specialty: 'perio', title: `Stage ${id}`, steps: [{ text: pick(WORDS), hl: false }] });
      return 'stageAdd';
    }
    case 'stageStep': {
      const stages = j.added ?? [];
      if (!stages.length) return 'noop';
      const st = pick(stages);
      const text = `${pick(WORDS)} ${Math.floor(r() * 4)}`;
      const i = st.steps.findIndex((t) => chipKey(t.text) === chipKey(text));
      if (i >= 0) {
        st.steps.splice(i, 1);
        const k = stepKey(st.id, text);
        if (j.marks) delete j.marks[k];
        if (j.cleared) delete j.cleared[k];
      } else st.steps.push({ text, hl: false });
      return 'stageStep';
    }
    case 'stageRemove': {
      const stages = j.added ?? [];
      if (!stages.length) return 'noop';
      const [st] = stages.splice(Math.floor(r() * stages.length), 1);
      for (const field of ['marks', 'cleared'] as const) {
        const m = j[field] as Record<string, unknown> | undefined;
        if (m) for (const k of Object.keys(m)) if (k.startsWith(`${st!.id}|`)) delete m[k];
      }
      if (!stages.length) delete j.added;
      return 'stageRemove';
    }
    case 'tooth': {
      const teeth = ((d.widgets.teeth ??= { formatVersion: 1, teeth: {} }).teeth ??= {});
      const first = pick(STATUS);
      const second = pick(STATUS);
      teeth[pick(FDI)] = { status: r() < 0.4 && second !== first ? [first, second] : [first] };
      return 'tooth';
    }
    case 'toothClear': {
      const teeth = d.widgets.teeth?.teeth;
      const keys = Object.keys(teeth ?? {});
      if (!keys.length) return 'noop';
      delete teeth[pick(keys)];
      return 'toothClear';
    }
    case 'ceph': {
      (d.widgets.ceph ??= {})[pick(['sna', 'snb', 'wits', 'fma'])] = Math.round(r() * 1000) / 10;
      return 'ceph';
    }
    case 'tags': {
      const tag = pick(['a', 'b', 'c', 'd', 'e']);
      const i = d.tags.indexOf(tag);
      if (i >= 0) d.tags.splice(i, 1);
      else d.tags.push(tag);
      return 'tags';
    }
    case 'beforeIds': {
      const id = `ph${Math.floor(r() * 6)}`;
      const i = d.beforeIds.indexOf(id);
      if (i >= 0) d.beforeIds.splice(i, 1);
      else d.beforeIds.push(id);
      return 'beforeIds';
    }
    case 'chartGroups': {
      const t = (d.widgets.teeth ??= { formatVersion: 1, teeth: {} });
      const teeth = Object.keys(t.teeth ?? {});
      if (teeth.length < 2) return 'noop';
      const a = pick(teeth);
      const b = pick(teeth.filter((x) => x !== a));
      t._groups = { [STATUS[0]!]: [[a, b].sort()] };
      return 'chartGroups';
    }
    case 'rowSplit': {
      const t = d.widgets.teeth;
      if (!t?._groups) return 'noop';
      delete t._groups;
      return 'rowSplit';
    }
    case 'photoCarry': {
      const pp = ((d as Record<string, any>).pointPhotos ??= { v: 1, points: {} });
      const from = `i:teeth|${STATUS[0]}`;
      const to = `${from}@${pick(FDI)}`;
      const links = pp.points[from] as Array<{ id: string }> | undefined;
      if (links?.length) {
        const moved = links.shift()!;
        const there = (pp.points[to] ??= []) as Array<{ id: string }>;
        if (!there.some((x) => x.id === moved.id)) there.push(moved);
        if (!links.length) delete pp.points[from];
      } else pp.points[from] = [{ id: `ph${Math.floor(r() * 9)}` }];
      return 'photoCarry';
    }
    case 'pointKind': {
      const pk = ((d as Record<string, any>).pointKinds ??= { v: 1, k: {} });
      pk.k[`i:teeth|${pick(STATUS)}`] = pick(['f', 'p']);
      return 'pointKind';
    }
    default: {
      (d.widgets.notes ??= {}).long = 'x'.repeat(200 + Math.floor(r() * 1800)) + Math.floor(r() * 99);
      return 'bigText';
    }
  }
}

/** A case of about 80 KB, built on purpose (the sample cases are 8 to 22 KB). */
export function heavyCase(base: Record<string, unknown>): Record<string, unknown> {
  const d = structuredClone(base) as Doc;
  const r = rng(7);
  for (let s = 0; s < 4; s++) {
    const slot = String(s);
    const list = (d.steps[slot] ??= []);
    for (let i = 0; i < 40; i++) list.push({ text: `Step ${s}.${i} ${WORDS[i % WORDS.length]} with a longer description of the work`, hl: false });
  }
  for (let i = 0; i < 60; i++) d.findings.push({ text: `Finding ${i} with some detail about it`, flag: i % 7 === 0 });
  for (let i = 0; i < 25; i++) d.plan.push({ id: `row${i}`, label: `Plan row ${i}`, values: Array.from({ length: 6 }, (_, k) => `Value ${i}.${k} ${WORDS[(i + k) % WORDS.length]}`) });
  for (let i = 0; i < 80; i++) d.justify[`why_${i}`] = `Because ${WORDS[i % WORDS.length]} is the right thing here, as explained at length in the reasoning for this treatment, number ${i}. `.repeat(2);
  const teeth = ((d.widgets.teeth ??= { formatVersion: 1, teeth: {} }).teeth ??= {});
  for (const f of FDI) teeth[f] = { status: [...new Set([STATUS[Math.floor(r() * STATUS.length)]!, STATUS[Math.floor(r() * STATUS.length)]!])] };
  d.widgets.notes = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`n${i}`, `Note ${i}: ${'lorem ipsum dolor sit amet '.repeat(12)}`]));
  d.widgets.bigNotes = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`b${i}`, `Long note ${i}: ${'the patient reported sensitivity on cold drinks in the lower right quadrant '.repeat(9)}`]));
  const j = (d.journey ??= { v: 1 });
  j.added = Array.from({ length: 5 }, (_, i) => ({ id: `x:h${i}`, specialty: 'perio', title: `Added stage ${i}`, steps: Array.from({ length: 12 }, (_, k) => ({ text: `Added ${i}.${k} ${WORDS[k % WORDS.length]}`, hl: false })) }));
  j.marks ??= {};
  for (let i = 0; i < 5; i++) for (let k = 0; k < 12; k += 2) j.marks[`x:h${i}|added ${i}.${k} ${chipKey(WORDS[k % WORDS.length]!)}`] = { s: 'done', at: 1_700_000_000_000 };
  return d;
}

/* ------------------------------ the oracle ------------------------------ */

/**
 * What a case must be after all these notes: the notes of every device, in the order of their clocks, one after the other, each simply written ("set" or "remove") into a plain copy of the
 * base case. A different and simpler program than the one under test: no table, no "newer than", no re-applying; the clock order does it all.
 */
export function oracle(base: Record<string, unknown>, batches: readonly Batch[], code: string): Record<string, unknown> {
  const notes: Note[] = [];
  for (const b of batches) if (b.c === code) for (const w of b.n) notes.push(fromWire(w, b.d));
  notes.sort(cmp);
  const doc = structuredClone(base);
  // The order of a list is kept under the address of the order note (list + '#'), a member under its own address; `counts` says how many of them sit below an address, so that a plain write
  // (which has nothing below it) costs nothing.
  const ords = new Map<string, string[]>();
  const members = new Map<string, Note>();
  const counts = new Map<string, number>();
  const segsOf = new Map<string, Seg[]>();
  const bump = (segs: readonly Seg[], by: number) => {
    for (let i = 1; i < segs.length; i++) {
      const k = pathKey(segs.slice(0, i));
      counts.set(k, (counts.get(k) ?? 0) + by);
    }
  };
  const put = <T,>(store: Map<string, T>, segs: readonly Seg[], value: T) => {
    const key = pathKey(segs);
    if (!store.has(key)) {
      bump(segs, 1);
      segsOf.set(key, [...segs]);
    }
    store.set(key, value);
  };
  const drop = (store: Map<string, unknown>, key: string) => {
    if (store.delete(key)) {
      bump(segsOf.get(key)!, -1);
      segsOf.delete(key);
    }
  };
  const clearBelow = (p: readonly Seg[]) => {
    if ((counts.get(pathKey(p)) ?? 0) <= 0) return;
    const prefix = pathKey(p) + SEP;
    for (const k of [...ords.keys()]) if (k.startsWith(prefix)) drop(ords, k);
    for (const k of [...members.keys()]) if (k.startsWith(prefix)) drop(members, k);
  };
  const walk = (p: readonly Seg[], create: boolean): { parent: any; seg: Seg } | null => {
    let cur: any = doc;
    for (let i = 0; i < p.length - 1; i++) {
      const seg = p[i]!;
      if (isFieldSeg(seg)) {
        if (!isObj(cur)) return null;
        let next = cur[fieldOf(seg)];
        if (typeof next !== 'object' || next === null) {
          if (!create) return null;
          next = isMemberSeg(p[i + 1]!) ? [] : {};
          cur[fieldOf(seg)] = next;
        }
        cur = next;
      } else {
        if (!Array.isArray(cur)) return null;
        const found = cur.find((x: unknown) => keyOf(x) === memberOf(seg));
        if (found === undefined) return null;
        cur = found;
      }
    }
    return { parent: cur, seg: p[p.length - 1]! };
  };
  for (const n of notes) {
    const last = n.p[n.p.length - 1]!;
    if (last === ORDER_SEG) {
      put(ords, n.p, n.v as string[]);
      continue;
    }
    clearBelow(n.p);
    const at = walk(n.p, !n.x);
    if (isMemberSeg(last)) {
      if (n.x) drop(members, pathKey(n.p));
      else put(members, n.p, n);
    }
    if (!at) continue;
    const { parent, seg } = at;
    if (isFieldSeg(seg)) {
      if (!isObj(parent)) continue;
      if (n.x) delete parent[fieldOf(seg)];
      else parent[fieldOf(seg)] = structuredClone(n.v);
    } else if (Array.isArray(parent)) {
      const i = parent.findIndex((x: unknown) => keyOf(x) === memberOf(seg));
      if (n.x) {
        if (i >= 0) parent.splice(i, 1);
      } else if (i >= 0) parent[i] = structuredClone(n.v);
      else parent.push(structuredClone(n.v));
    }
  }
  // The order of every list that has an order note or members added by notes.
  const lists = new Set<string>();
  for (const k of ords.keys()) lists.add(k.slice(0, k.length - SEP.length - ORDER_SEG.length));
  for (const k of members.keys()) lists.add(k.slice(0, k.lastIndexOf(SEP)));
  for (const lk of lists) {
    const segs = lk.split(SEP);
    let cur: any = doc;
    for (const seg of segs) {
      if (cur === undefined) break;
      cur = isFieldSeg(seg) ? (isObj(cur) ? cur[fieldOf(seg)] : undefined) : Array.isArray(cur) ? cur.find((x: unknown) => keyOf(x) === memberOf(seg)) : undefined;
    }
    if (!Array.isArray(cur)) continue;
    const first = ords.get(lk + SEP + ORDER_SEG) ?? [];
    const named = new Set(first);
    const extra = [...members.entries()]
      .filter(([k]) => k.startsWith(lk + SEP) && !k.slice(lk.length + 1).includes(SEP))
      .map(([k, n]) => ({ key: memberOf(k.slice(lk.length + 1)), n }))
      .filter((e) => !named.has(e.key))
      .sort((a, b) => cmp(a.n, b.n) || (a.key < b.key ? -1 : 1));
    const byKey = new Map<string, unknown>();
    for (const x of cur) byKey.set(keyOf(x) ?? '\u0000', x);
    const head = first.filter((k) => byKey.has(k)).map((k) => byKey.get(k));
    const tail = extra.filter((e) => byKey.has(e.key) && !first.includes(e.key)).map((e) => byKey.get(e.key));
    const used = new Set([...first, ...extra.map((e) => e.key)]);
    const middle = cur.filter((x: unknown) => {
      const k = keyOf(x);
      return k === null || !used.has(k);
    });
    const next = [...head, ...middle, ...tail];
    for (let i = 0; i < next.length; i++) cur[i] = next[i];
  }
  return doc;
}

/* ------------------------------ the world ------------------------------ */

export interface WorldOptions {
  seed: number;
  devices: number;
  /** Edits in all (spread over the devices). */
  edits: number;
  /** Share of live messages that never arrive (0 to 1). */
  lose: number;
  /** Share that arrive twice. */
  dup: number;
  /** Latency of a live message in ms (random from 20 to this): large values reorder messages. */
  maxLatencyMs: number;
  /** Clock error of each device in ms (default: none). */
  skewMs: number[];
  /** One device is off between these edit numbers; `days` simulated days pass meanwhile. */
  offline?: { device: number; from: number; to: number; days: number };
  /** Share of edits after which the device is closed before the case was saved (and before it sent). */
  crash: number;
  /** Share of received batches that were applied in memory when the device was closed (before they were written down). */
  crashOnReceive: number;
  /** Share of edits that two devices make on the same field at the same moment. */
  sameMs: number;
  /** Share of actions that are undo / redo. */
  undo: number;
  /** Share of actions that put the whole case in the trash or bring it back. */
  trash: number;
  /** The case is deleted for good by a device at this edit number. */
  deleteAt?: number;
  /** The base of the case is the 80 KB one. */
  heavy: boolean;
  /** More removing edits. */
  removalBias: number;
  /** Share of edits that are diagnosis-row edits (chart groups, split rows, photo carries): they travel the whole-case way. */
  diagnosis?: number;
  /** Share of edits that follow the previous one so closely that they go out in the same message. */
  coalesce: number;
  /** A second case that only the first two devices hold. */
  secondCase: boolean;
  /** Share of Drive requests (segment write / listing / read) that fail. */
  driveFail: number;
  /** At the end everything is delivered and every device catches up (false: the judge is shown what happens WITHOUT that, to prove it can fail). */
  repair: boolean;
}

export const defaultOptions = (over: Partial<WorldOptions> = {}): WorldOptions => ({
  seed: 1,
  devices: 3,
  edits: 300,
  lose: 0,
  dup: 0,
  maxLatencyMs: 300,
  skewMs: [],
  crash: 0,
  crashOnReceive: 0,
  sameMs: 0,
  undo: 0,
  trash: 0,
  heavy: false,
  removalBias: 1,
  coalesce: 0,
  secondCase: false,
  driveFail: 0,
  repair: true,
  ...over,
});

interface Slot {
  code: string;
  doc: Doc;
  row: Doc;
  past: Doc[];
  future: Doc[];
  lastAt: number;
  trash: { at: number; on: boolean; d: string } | null;
}

interface Flight {
  at: number;
  to: number;
  batch?: Batch;
  signal?: { code: string; trash?: { at: number; on: boolean; d: string }; deleted?: true };
}

class SimDev {
  slots = new Map<string, Slot>();
  disk: { meta: DeviceMeta; tables: Map<string, Map<string, Rec>>; segmentedUpTo: number } = { meta: { seq: 0, hlc: { l: 0, c: 0 }, vv: {} }, tables: new Map(), segmentedUpTo: 0 };
  online = true;
  hold: Batch[] = [];
  unsent: Batch[] = [];
  unsegmented: Batch[] = [];
  ownLog: Batch[] = [];
  madeAt = new Map<number, number>();
  needCatchUp = false;
  lastCatchUp = 0;
  deletedKnown = new Set<string>();
  crashes = 0;
  constructor(
    readonly idx: number,
    readonly id: string,
    readonly skew: number,
    public dev: NotesDevice,
  ) {}
}

export interface WorldResult {
  ok: boolean;
  problems: string[];
  stats: Record<string, number>;
  /** Kinds of edit that were made, by count. */
  kinds: Record<string, number>;
}

export class World {
  now = 1_800_000_000_000;
  readonly r: () => number;
  readonly devs: SimDev[] = [];
  readonly drive: { segments: Array<{ entry: SegmentEntry; file: SegmentFile }>; segmentById: Map<string, { entry: SegmentEntry; file: SegmentFile }>; meta: Map<string, { at: number; on: boolean; d: string }>; deleted: Set<string> } = { segments: [], segmentById: new Map(), meta: new Map(), deleted: new Set() };
  readonly inflight: Flight[] = [];
  readonly allBatches: Batch[] = [];
  readonly bases = new Map<string, Record<string, unknown>>();
  readonly stats: Record<string, number> = {};
  readonly kinds: Record<string, number> = {};
  readonly problems: string[] = [];
  private editNo = 0;

  constructor(
    base: Record<string, unknown>,
    readonly o: WorldOptions,
  ) {
    this.r = rng(o.seed);
    const root = o.heavy ? heavyCase(base) : structuredClone(base);
    for (const k of EXCLUDED_FIELDS) if (k !== 'id') delete root[k];
    this.bases.set('C', root);
    if (o.secondCase) this.bases.set('D', structuredClone(root));
    for (let i = 0; i < o.devices; i++) {
      const id = `dev${String.fromCharCode(65 + i)}${i}`;
      const skew = o.skewMs[i] ?? 0;
      const dev = new NotesDevice(id, () => this.now + skew);
      const sim = new SimDev(i, id, skew, dev);
      for (const [code, doc] of this.bases) {
        if (code === 'D' && i > 1) continue;
        sim.slots.set(code, { code, doc: structuredClone(doc) as Doc, row: structuredClone(doc) as Doc, past: [], future: [], lastAt: 0, trash: null });
      }
      this.devs.push(sim);
    }
    // The devices have met before: each knows where the others are (their first note is number 1).
    for (const a of this.devs) for (const b of this.devs) if (a !== b) a.dev.meta.vv[b.id] = 0;
    for (const d of this.devs) this.persist(d);
  }

  private bump(name: string, by = 1): void {
    this.stats[name] = (this.stats[name] ?? 0) + by;
  }

  private wall(d: SimDev): number {
    return this.now + d.skew;
  }

  /* ---- what is written down on the device ---- */

  private persist(d: SimDev): void {
    d.disk.meta = structuredClone(d.dev.meta);
    for (const [code, table] of d.dev.tables) {
      const delta = table.takeDelta();
      let m = d.disk.tables.get(code);
      if (!m) d.disk.tables.set(code, (m = new Map()));
      for (const { k, rec } of delta.put) m.set(k, structuredClone(rec));
      for (const k of delta.del) m.delete(k);
    }
  }

  /** The device was closed: everything in memory is gone; what was written down is read back, and the case is put right from the notes. */
  private crash(d: SimDev): void {
    d.crashes++;
    this.bump('crashes');
    const dev = new NotesDevice(d.id, () => this.now + d.skew, structuredClone(d.disk.meta));
    for (const [code, rows] of d.disk.tables) dev.setTable(code, RecTable.fromRows([...rows].map(([k, rec]) => ({ k, rec: structuredClone(rec) }))));
    d.dev = dev;
    for (const slot of d.slots.values()) {
      const doc = structuredClone(slot.row);
      materialize(dev.table(slot.code), doc);
      slot.doc = doc;
      slot.row = structuredClone(doc);
      slot.past = [];
      slot.future = [];
    }
    d.hold = [];
    // What was not yet in a segment is sent again (the notes are in the device's log).
    d.unsegmented = d.ownLog.filter((b) => b.last > d.disk.segmentedUpTo);
    d.unsent = [...d.unsegmented];
  }

  /* ---- the live line ---- */

  private send(from: SimDev, frames: Batch[]): void {
    for (const frame of frames) {
      this.bump('framesSent');
      this.bump('bytesLive', JSON.stringify(frame).length);
      for (const to of this.devs) {
        if (to === from) continue;
        if (!from.online || !to.online) continue;
        if (this.r() < this.o.lose) {
          this.bump('framesLost');
          continue;
        }
        this.inflight.push({ at: this.now + 20 + Math.floor(this.r() * this.o.maxLatencyMs), to: to.idx, batch: frame });
        if (this.r() < this.o.dup) {
          this.bump('framesRepeated');
          this.inflight.push({ at: this.now + 20 + Math.floor(this.r() * this.o.maxLatencyMs * 3), to: to.idx, batch: frame });
        }
      }
    }
  }

  private flushHold(d: SimDev): void {
    if (d.hold.length === 0) return;
    const frames = coalesceBatches(d.hold);
    d.hold = [];
    if (d.online) {
      this.send(d, frames);
      d.unsent = [];
    }
  }

  private sendSignal(from: SimDev, code: string, extra: { trash?: Slot['trash']; deleted?: true }): void {
    for (const to of this.devs) {
      if (to === from || !from.online || !to.online) continue;
      if (this.r() < this.o.lose) continue;
      this.inflight.push({ at: this.now + 20 + Math.floor(this.r() * this.o.maxLatencyMs), to: to.idx, signal: { code, ...(extra.trash ? { trash: extra.trash } : {}), ...(extra.deleted ? { deleted: true as const } : {}) } });
    }
  }

  private deliver(to: SimDev, f: Flight): void {
    if (!to.online) return;
    if (f.signal) {
      this.learnCaseFact(to, f.signal.code, f.signal.trash, f.signal.deleted === true);
      return;
    }
    const batch = f.batch!;
    const slot = to.slots.get(batch.c);
    const crashAfter = this.o.crashOnReceive > 0 && this.r() < this.o.crashOnReceive;
    const res = to.dev.receive(batch, slot?.doc);
    this.bump(`receive.${res.status}`);
    if (res.status === 'applied' && slot && !crashAfter) {
      applyWrites(slot.row, res.writes);
      for (const s of slot.past) applyWrites(s, res.writes);
      for (const s of slot.future) applyWrites(s, res.writes);
    }
    if (res.gap) {
      to.needCatchUp = true;
      this.bump('gapsSeen');
    }
    if (res.check === 'mismatch') {
      this.bump('digestMismatch');
      this.problems.push(`digest mismatch on ${to.id} for batch ${batch.d}:${batch.first}-${batch.last}`);
    }
    if (res.check === 'ok') this.bump('digestOk');
    if (crashAfter) {
      this.crash(to);
      return;
    }
    this.persist(to);
  }

  private learnCaseFact(d: SimDev, code: string, trash: Slot['trash'] | undefined, deleted: boolean): void {
    if (deleted) {
      d.deletedKnown.add(code);
      d.slots.delete(code);
      d.dev.forgetCase(code);
      return;
    }
    const slot = d.slots.get(code);
    if (slot && trash && (!slot.trash || trash.at > slot.trash.at || (trash.at === slot.trash.at && trash.d > slot.trash.d))) slot.trash = { ...trash };
  }

  /* ---- Google Drive ---- */

  private writeSegments(d: SimDev): void {
    if (!d.online || d.unsegmented.length === 0) return;
    const oldest = d.unsegmented[0]!;
    const madeAt = d.madeAt.get(oldest.first) ?? this.now;
    if (this.now - madeAt < SEGMENT_WRITE_AFTER_MS && !this.flushing) return;
    if (this.r() < this.o.driveFail) {
      this.bump('driveFailed');
      return;
    }
    for (const file of segmentsOf(d.id, d.unsegmented, this.now)) {
      const entry: SegmentEntry = { d: d.id, first: file.first, last: file.last, fileId: `${d.id}-${file.first}`, at: this.now };
      if (!this.drive.segmentById.has(entry.fileId)) {
        const stored = { entry, file: structuredClone(file) };
        this.drive.segments.push(stored);
        this.drive.segmentById.set(entry.fileId, stored);
        this.bump('segmentsWritten');
        this.bump('bytesSegments', JSON.stringify(file).length);
      }
      d.disk.segmentedUpTo = Math.max(d.disk.segmentedUpTo, file.last);
    }
    d.unsegmented = [];
  }

  private flushing = false;

  private catchUp(d: SimDev): void {
    if (!d.online) return;
    if (this.r() < this.o.driveFail) {
      this.bump('driveFailed');
      return;
    }
    d.lastCatchUp = this.now;
    // The facts about the whole case (the trash, a deletion) are in Drive too.
    for (const [code, t] of this.drive.meta) this.learnCaseFact(d, code, t, false);
    for (const code of this.drive.deleted) if (!d.deletedKnown.has(code)) this.learnCaseFact(d, code, undefined, true);
    const need = neededSegments(d.dev.meta.vv, this.drive.segments.map((s) => s.entry), d.id);
    this.bump('catchUps');
    for (const e of need) {
      if (this.r() < this.o.driveFail) {
        this.bump('driveFailed');
        return; // the rest is read on a later try
      }
      const file = this.drive.segmentById.get(e.fileId)!.file;
      this.bump('segmentsRead');
      for (const b of file.batches) {
        if (d.dev.covered(b.d, b.first, b.last)) continue;
        this.bump('batchesFromDrive');
        this.deliver(d, { at: this.now, to: d.idx, batch: b });
      }
    }
    d.needCatchUp = false;
  }

  /* ---- what the dentists do ---- */

  private localEdit(d: SimDev, forceKind?: { code: string; edit: (doc: Doc) => string }): void {
    const codes = [...d.slots.keys()];
    if (codes.length === 0) return;
    const code = forceKind?.code ?? (codes.length > 1 && this.r() < 0.15 ? 'D' : 'C');
    const slot = d.slots.get(code);
    if (!slot) return;
    const after = structuredClone(slot.doc);
    const kind = forceKind ? forceKind.edit(after) : randomEdit(after, this.r, { at: this.wall(d), removalBias: this.o.removalBias, diagnosis: this.o.diagnosis });
    this.record(d, slot, after, kind);
  }

  private record(d: SimDev, slot: Slot, after: Doc, kind: string): void {
    if (kind === 'noop') return;
    const before = slot.doc;
    const at = Math.max(this.wall(d), slot.lastAt + 1);
    const res = d.dev.record(slot.code, before, after, at);
    if (res.uncovered) this.bump('uncoveredEdits');
    slot.doc = after;
    slot.lastAt = at;
    slot.past.push(before);
    if (slot.past.length > 25) slot.past.shift();
    slot.future = [];
    this.kinds[kind] = (this.kinds[kind] ?? 0) + 1;
    if (!res.batch) return;
    this.persist(d);
    this.allBatches.push(res.batch);
    d.ownLog.push(res.batch);
    d.unsent.push(res.batch);
    d.unsegmented.push(res.batch);
    d.madeAt.set(res.batch.first, this.now);
    d.hold.push(res.batch);
    this.bump('notesMade', res.batch.n.length);
    this.bump('batchesMade');
    if (this.r() >= this.o.coalesce) this.flushHold(d);
    if (this.r() < 0.5) slot.row = structuredClone(slot.doc);
  }

  private undoRedo(d: SimDev): void {
    const slot = d.slots.get('C');
    if (!slot) return;
    if (slot.past.length && (this.r() < 0.7 || !slot.future.length)) {
      const target = slot.past.pop()!;
      const cur = slot.doc;
      const res = d.dev.record(slot.code, cur, target, Math.max(this.wall(d), slot.lastAt + 1));
      slot.future.push(cur);
      slot.doc = structuredClone(target);
      this.afterHistoryMove(d, slot, res.batch, 'undo');
    } else if (slot.future.length) {
      const target = slot.future.pop()!;
      const cur = slot.doc;
      const res = d.dev.record(slot.code, cur, target, Math.max(this.wall(d), slot.lastAt + 1));
      slot.past.push(cur);
      slot.doc = structuredClone(target);
      this.afterHistoryMove(d, slot, res.batch, 'redo');
    }
  }

  private afterHistoryMove(d: SimDev, slot: Slot, batch: Batch | null, kind: string): void {
    this.kinds[kind] = (this.kinds[kind] ?? 0) + 1;
    slot.lastAt = Math.max(slot.lastAt + 1, this.wall(d));
    if (!batch) return;
    this.persist(d);
    this.allBatches.push(batch);
    d.ownLog.push(batch);
    d.unsent.push(batch);
    d.unsegmented.push(batch);
    d.madeAt.set(batch.first, this.now);
    d.hold.push(batch);
    this.bump('notesMade', batch.n.length);
    this.bump('batchesMade');
    this.flushHold(d);
  }

  private trashOp(d: SimDev): void {
    const slot = d.slots.get('C');
    if (!slot) return;
    const t = { at: this.wall(d), on: !(slot.trash?.on ?? false), d: d.id };
    slot.trash = t;
    this.kinds[t.on ? 'trash' : 'restore'] = (this.kinds[t.on ? 'trash' : 'restore'] ?? 0) + 1;
    if (d.online) {
      const prev = this.drive.meta.get('C');
      if (!prev || t.at > prev.at || (t.at === prev.at && t.d > prev.d)) this.drive.meta.set('C', t);
    }
    this.sendSignal(d, 'C', { trash: t });
  }

  private deleteOp(d: SimDev): void {
    if (!d.slots.has('C')) return;
    d.slots.delete('C');
    d.dev.forgetCase('C');
    d.deletedKnown.add('C');
    this.kinds.delete = (this.kinds.delete ?? 0) + 1;
    if (d.online) this.drive.deleted.add('C');
    else this.pendingDelete = d;
    this.sendSignal(d, 'C', { deleted: true });
  }

  private pendingDelete: SimDev | null = null;

  /* ---- time ---- */

  private advance(): void {
    const x = this.r();
    this.now += x < 0.7 ? 50 + Math.floor(this.r() * 3000) : x < 0.95 ? 3000 + Math.floor(this.r() * 57_000) : 60_000 + Math.floor(this.r() * 600_000);
    this.dueDeliveries();
  }

  private dueDeliveries(): void {
    const due = this.inflight.filter((f) => f.at <= this.now);
    if (due.length === 0) return;
    for (const f of due) this.inflight.splice(this.inflight.indexOf(f), 1);
    due.sort((a, b) => a.at - b.at || this.r() - 0.5);
    for (const f of due) this.deliver(this.devs[f.to]!, f);
  }

  private housekeeping(): void {
    for (const d of this.devs) {
      if (!d.online) continue;
      this.writeSegments(d);
      if (d.needCatchUp || this.now - d.lastCatchUp > 120_000) this.catchUp(d);
    }
  }

  /** Run the whole scenario and judge it. */
  run(): WorldResult {
    const o = this.o;
    for (this.editNo = 0; this.editNo < o.edits; this.editNo++) {
      this.advance();
      this.housekeeping();
      if (o.offline) {
        const off = this.devs[o.offline.device]!;
        if (this.editNo === o.offline.from) {
          off.online = false;
          this.kinds.wentOffline = 1;
        }
        if (this.editNo === Math.floor((o.offline.from + o.offline.to) / 2)) this.now += o.offline.days * 86_400_000;
        if (this.editNo === o.offline.to) this.comeOnline(off);
      }
      if (o.deleteAt !== undefined && this.editNo === o.deleteAt) {
        const d = this.devs[Math.floor(this.r() * this.devs.length)]!;
        this.deleteOp(d);
        continue;
      }
      const d = this.devs[Math.floor(this.r() * this.devs.length)]!;
      const x = this.r();
      if (x < o.crash) {
        // closed after the notes were written down and before the case was saved or the message sent
        this.localEdit(d);
        this.crash(d);
        continue;
      }
      if (x < o.crash + o.undo) {
        this.undoRedo(d);
        continue;
      }
      if (x < o.crash + o.undo + o.trash) {
        this.trashOp(d);
        continue;
      }
      if (this.r() < o.sameMs && this.devs.length > 1) {
        this.duel(d);
        continue;
      }
      this.localEdit(d);
    }
    return this.finish();
  }

  private comeOnline(d: SimDev): void {
    d.online = true;
    d.needCatchUp = true;
    this.bump('cameBack');
    // What it made meanwhile goes out now (its notes are in its log), and what it did to the whole case is told to Drive.
    this.flushHold(d);
    if (d.unsent.length) {
      this.send(d, coalesceBatches(d.unsent));
      d.unsent = [];
    }
    const slot = d.slots.get('C');
    if (slot?.trash) {
      const prev = this.drive.meta.get('C');
      if (!prev || slot.trash.at > prev.at) this.drive.meta.set('C', slot.trash);
    }
    if (this.pendingDelete === d) {
      this.drive.deleted.add('C');
      this.pendingDelete = null;
    }
  }

  /** Two devices change the same point at the same moment, before either has heard of the other. */
  private duel(a: SimDev): void {
    const others = this.devs.filter((x) => x !== a && x.slots.has('C'));
    const b = others[Math.floor(this.r() * others.length)];
    if (!b || !a.slots.has('C')) return;
    const which = Math.floor(this.r() * 3);
    const edit = (tag: string) => (doc: Doc): string => {
      if (which === 0) doc.patient.cc = `duel ${tag}`;
      else if (which === 1) {
        const keys = Object.keys(doc.steps);
        const list = doc.steps[keys[0]!]!;
        if (!list.length) return 'noop';
        ((doc.journey ??= { v: 1 }).marks ??= {})[`p:${keys[0]}|${chipKey(list[0]!.text)}`] = { s: tag === a.id ? 'done' : 'skipped', at: this.now };
      } else (doc.widgets.ceph ??= {}).sna = tag === a.id ? 1 : 2;
      return 'duel';
    };
    // (no time passes and nothing is delivered between the two: they are concurrent and, with equal clocks, equal in time)
    this.localEdit(a, { code: 'C', edit: edit(a.id) });
    this.localEdit(b, { code: 'C', edit: edit(b.id) });
    this.bump('duels');
    const ta = a.dev.meta.hlc;
    const tb = b.dev.meta.hlc;
    if (ta.l === tb.l && ta.c === tb.c) this.bump('duelsEqualClock');
  }

  /* ---- the end: everything is delivered, everyone catches up, and the result is judged ---- */

  private finish(): WorldResult {
    const o = this.o;
    this.flushing = true;
    // Everybody is online and Drive works.
    if (!o.repair) {
      this.judge();
      return { ok: this.problems.length === 0, problems: this.problems, stats: { ...this.stats, devices: this.devs.length, edits: o.edits }, kinds: this.kinds };
    }
    this.now += 3_600_000;
    (this.o as WorldOptions).driveFail = 0;
    (this.o as WorldOptions).lose = 0;
    for (const d of this.devs) if (!d.online) this.comeOnline(d);
    for (const d of this.devs) {
      this.flushHold(d);
      if (d.unsent.length) {
        this.send(d, coalesceBatches(d.unsent));
        d.unsent = [];
      }
      this.writeSegments(d);
    }
    this.now += 3_600_000;
    this.dueDeliveries();
    for (let round = 0; round < 3; round++) {
      for (const d of this.devs) {
        this.writeSegments(d);
        this.catchUp(d);
      }
      this.now += 60_000;
      this.dueDeliveries();
    }
    for (const row of this.devs) for (const slot of row.slots.values()) slot.row = structuredClone(slot.doc);
    this.judge();
    return { ok: this.problems.length === 0, problems: this.problems, stats: { ...this.stats, devices: this.devs.length, edits: o.edits }, kinds: this.kinds };
  }

  private judge(): void {
    const fail = (m: string) => this.problems.push(m);
    // notes never carry the fields the whole-case merge has its own rules for
    const OWNED = ['.pointPhotos', '.pointKinds', '.problemPlans', '.orthoGrowth', '.patientPage', '.team', '.charge'];
    for (const b of this.allBatches) for (const w of b.n) if (OWNED.includes(w.p[0]!) || (w.p[0] === '.widgets' && (w.p[1] === '.teeth' || w.p[1] === '.teethPlan'))) fail(`a note was made for a point the whole-case merge owns: ${w.p.join('')}`);
    for (const [code, base] of this.bases) {
      const holders = this.devs.filter((d) => d.slots.has(code));
      if (this.drive.deleted.has(code)) {
        if (holders.length) fail(`case ${code} was deleted for good but ${holders.map((d) => d.id).join(', ')} still hold it`);
        continue;
      }
      const want = canonicalCase(oracle(base, this.allBatches, code));
      for (const d of holders) {
        const got = canonicalCase(d.slots.get(code)!.doc);
        if (got !== want) fail(`${d.id} differs from the oracle on case ${code}: ${firstDifference(got, want)}`);
      }
      // the trash: the later action wins, the same on every device
      const trashes = holders.map((d) => d.slots.get(code)!.trash);
      const t0 = JSON.stringify(trashes[0] ?? null);
      for (const t of trashes) if (JSON.stringify(t ?? null) !== t0) fail(`the trash differs between devices on case ${code}: ${JSON.stringify(trashes)}`);
      // each device holds every other device's notes
      for (const d of holders) {
        for (const e of this.devs) {
          if (e === d) continue;
          const maxMade = this.allBatches.filter((b) => b.d === e.id).reduce((m, b) => Math.max(m, b.last), 0);
          const have = d.dev.meta.vv[e.id] ?? 0;
          if (have !== maxMade) fail(`${d.id} has applied notes of ${e.id} only up to ${have} of ${maxMade}`);
        }
      }
      this.judgeNotes(code, holders);
    }
  }

  /** Independent checks, straight from the notes: no tick lost, nothing removed comes back, no member twice. */
  private judgeNotes(code: string, holders: SimDev[]): void {
    const notes: Note[] = [];
    for (const b of this.allBatches) if (b.c === code) for (const w of b.n) notes.push(fromWire(w, b.d));
    const newest = new Map<string, Note>();
    for (const n of notes) {
      const k = pathKey(n.p);
      const have = newest.get(k);
      if (!have || cmp(n, have) > 0) newest.set(k, n);
    }
    const above = (n: Note): boolean => {
      for (let i = 1; i < n.p.length; i++) {
        const a = newest.get(pathKey(n.p.slice(0, i)));
        if (a && cmp(a, n) > 0) return true;
      }
      return false;
    };
    let ticks = 0;
    let removals = 0;
    for (const n of newest.values()) {
      if (n.p[n.p.length - 1] === ORDER_SEG || above(n)) continue;
      const isMark = n.p.length === 3 && n.p[0] === '.journey' && n.p[1] === '.marks';
      const isRemovedMember = n.x && isMemberSeg(n.p[n.p.length - 1]!);
      for (const d of holders) {
        const doc = d.slots.get(code)!.doc;
        if (isMark && !n.x) {
          ticks++;
          const got = (doc.journey?.marks ?? {})[fieldOf(n.p[2]!)];
          if (JSON.stringify(got) !== JSON.stringify(n.v)) this.problems.push(`${d.id}: the newest mark ${fieldOf(n.p[2]!)} was ${JSON.stringify(n.v)} and the case has ${JSON.stringify(got)}`);
        }
        if (isRemovedMember) {
          removals++;
          if (existsAt(doc, n.p)) this.problems.push(`${d.id}: a removed point came back: ${n.p.join('')}`);
        }
      }
    }
    this.bump('tickChecks', ticks);
    this.bump('removalChecks', removals);
    for (const d of holders) {
      const dup = duplicateMembers(d.slots.get(code)!.doc);
      if (dup) this.problems.push(`${d.id}: a list holds one member twice: ${dup}`);
    }
  }
}

function existsAt(doc: unknown, p: readonly Seg[]): boolean {
  let cur: any = doc;
  for (const seg of p) {
    if (isFieldSeg(seg)) {
      if (!isObj(cur)) return false;
      cur = cur[fieldOf(seg)];
    } else {
      if (!Array.isArray(cur)) return false;
      cur = cur.find((x: unknown) => keyOf(x) === memberOf(seg));
    }
    if (cur === undefined) return false;
  }
  return true;
}

function duplicateMembers(x: unknown, path = ''): string | null {
  if (Array.isArray(x)) {
    const keys = x.map(keyOf);
    if (keys.every((k) => k !== null)) {
      const seen = new Set<string>();
      for (const k of keys as string[]) {
        if (seen.has(k)) return `${path}[${k}]`;
        seen.add(k);
      }
    }
    for (let i = 0; i < x.length; i++) {
      const r = duplicateMembers(x[i], `${path}[${i}]`);
      if (r) return r;
    }
  } else if (isObj(x)) {
    for (const [k, v] of Object.entries(x)) {
      const r = duplicateMembers(v, `${path}.${k}`);
      if (r) return r;
    }
  }
  return null;
}

function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at ${i}: "${a.slice(Math.max(0, i - 60), i + 80)}" vs "${b.slice(Math.max(0, i - 60), i + 80)}"`;
}
