import { ORDER_SEG, cmp, isMemberSeg, isObj, keyOf, memberOf, pathKey, isFieldSeg, fieldOf, safePath, type Note, type Seg } from './model';
import { RecTable, type Rec } from './table';

/**
 * THE RULES THAT MAKE DEVICES AGREE. A note is applied to a case only if it is newer than the newest note this device has seen for the same point (the table, table.ts); everything else follows:
 *
 *  - A single value (a typed text, a tick, a tooth entry): the later clock wins; equal clocks are told apart by the device id, the same on every device.
 *  - A member of a keyed list: added with a value, removed with a removal; the later note for that member wins, so a re-add after a removal brings it back and an old add after a newer removal does not.
 *  - A point written (a value, an object, a list, a removal) replaces every note below it that is older. A note below a point that is newer than that point's note is kept and, when the point is
 *    written again, put back on top of it. A note below a REMOVED point is kept in the table but never written into the case (remove wins while the point is gone).
 *  - A note that is older than a note for a point above it (a whole write or a removal) is of no use: dropped.
 *  - The ORDER of a keyed list is a note of its own (`#`): the members it names come first in that order, then the members of the case that have no note (in the order they have), then the members that
 *    notes added and the order does not name, by clock. So two devices that hold the same notes hold the same order.
 *
 * `applyNote` changes the table and says which writes the case needs (`Write`); `applyWrites` does them on any copy of the case (the stored row, the open editor's copy, its undo history).
 * The same notes in any order, once or many times, leave the same table and so the same case.
 */

export type Write = { k: 'set'; p: Seg[]; v: unknown } | { k: 'del'; p: Seg[] } | { k: 'order'; p: Seg[]; first: string[]; last: string[] };

const clone = <T>(v: T): T => (v === undefined || v === null || typeof v !== 'object' ? v : (structuredClone(v) as T));

/**
 * Is a MEMBER of a list above this point removed? Then there is no place to write it: remove wins until the member is added again. (A removed FIELD above it is not in the way: a newer note
 * inside it makes the field again, as writing a value always does.)
 */
function aboveRemoved(table: RecTable, p: readonly Seg[]): boolean {
  for (let i = 1; i < p.length; i++) {
    if (!isMemberSeg(p[i - 1]!)) continue;
    const r = table.get(pathKey(p.slice(0, i)));
    if (r?.dead) return true;
  }
  return false;
}

/** The writes one record needs, and the lists whose order must be settled afterwards. */
function emit(table: RecTable, rec: Rec, out: Write[], lists: Map<string, Seg[]>): void {
  const p = rec.p;
  if (aboveRemoved(table, p)) return;
  const last = p[p.length - 1]!;
  if (last === ORDER_SEG) {
    const list = p.slice(0, -1);
    lists.set(pathKey(list), list);
    return;
  }
  if (rec.dead) out.push({ k: 'del', p });
  else out.push({ k: 'set', p, v: clone(rec.v) });
  if (isMemberSeg(last)) {
    const list = p.slice(0, -1);
    lists.set(pathKey(list), list);
  }
}

/** The order write of a list: what the order note names, then the members notes added that it does not name (by clock). */
function orderWrite(table: RecTable, list: Seg[]): Write {
  const listKey = pathKey(list);
  const ord = table.get(pathKey([...list, ORDER_SEG]));
  const first = ord && !ord.dead && Array.isArray(ord.v) ? (ord.v as string[]) : [];
  const named = new Set(first);
  const extra: Array<{ key: string; rec: Rec }> = [];
  for (const childKey of table.childKeys(listKey)) {
    const rec = table.get(childKey);
    if (!rec || rec.dead) continue;
    const seg = rec.p[rec.p.length - 1]!;
    if (!isMemberSeg(seg)) continue;
    const key = memberOf(seg);
    if (!named.has(key)) extra.push({ key, rec });
  }
  extra.sort((a, b) => cmp(a.rec, b.rec) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { k: 'order', p: list, first, last: extra.map((e) => e.key) };
}

/**
 * Apply one note to the table. Returns true when the table changed. The writes the case needs are appended to `out` (none when the note lost, or when its point sits inside a removed point).
 * Applying the same note again, or an older one, changes nothing.
 */
export function applyNote(table: RecTable, n: Note, out: Write[]): boolean {
  if (!safePath(n.p)) return false; // (a note that names a field of every object is never applied)
  const key = pathKey(n.p);
  // A note for a point above this one that is newer (a whole write, a removal) makes this note of no use.
  for (let i = 1; i < n.p.length; i++) {
    const above = table.get(pathKey(n.p.slice(0, i)));
    if (above && cmp(above, n) >= 0) return false;
  }
  const mine = table.get(key);
  if (mine && cmp(mine, n) >= 0) return false;

  const isOrder = n.p[n.p.length - 1] === ORDER_SEG;
  // Every write to a point (not an order note) replaces the older notes below it and puts the newer ones back on top of it.
  const whole = !isOrder;
  const rec: Rec = { t: n.t, d: n.d, dead: !!n.x, p: n.p, ...(n.x ? {} : { v: clone(n.v) }) };
  table.set(key, rec);

  const lists = new Map<string, Seg[]>();
  if (whole) {
    // Everything below that is older than this note is replaced by it.
    for (const [k, r] of table.below(key)) if (cmp(r, n) < 0) table.delete(k);
  }
  emit(table, rec, out, lists);
  if (whole) {
    // Notes below that are NEWER than this one are put back on top of it, in clock order.
    const newer = table.below(key).map(([, r]) => r).filter((r) => cmp(r, n) > 0).sort(cmp);
    for (const r of newer) emit(table, r, out, lists);
  }
  for (const list of lists.values()) out.push(orderWrite(table, list));
  return true;
}

/* ------------------------------ writing into a copy of the case ------------------------------ */

const keyAt = (x: unknown): string | null => keyOf(x);

/** Settle the order of the list at `w.p` inside `doc`: named members first, then members without notes (in their current order), then the members added by notes. */
function reorder(list: unknown[], first: readonly string[], last: readonly string[]): void {
  if (list.length < 2) return;
  const byKey = new Map<string, unknown>();
  const keys: Array<string | null> = list.map((x) => keyAt(x));
  keys.forEach((k, i) => {
    if (k !== null && !byKey.has(k)) byKey.set(k, list[i]);
  });
  const used = new Set<string>();
  const head: unknown[] = [];
  for (const k of first) {
    if (byKey.has(k) && !used.has(k)) {
      used.add(k);
      head.push(byKey.get(k));
    }
  }
  const tail: unknown[] = [];
  const tailKeys = new Set(last);
  for (const k of last) {
    if (byKey.has(k) && !used.has(k)) {
      used.add(k);
      tail.push(byKey.get(k));
    }
  }
  const middle: unknown[] = [];
  list.forEach((x, i) => {
    const k = keys[i];
    if (k === null || (!used.has(k) && !tailKeys.has(k))) middle.push(x);
  });
  const next = [...head, ...middle, ...tail];
  for (let i = 0; i < next.length; i++) list[i] = next[i];
}

/** The container a path leads to (the object or list that holds the last part), made on the way when `create`. Null when a member on the way is not there. */
function holder(doc: Record<string, unknown>, p: readonly Seg[], create: boolean): { parent: unknown; seg: Seg } | null {
  let cur: unknown = doc;
  for (let i = 0; i < p.length - 1; i++) {
    const seg = p[i]!;
    if (isFieldSeg(seg)) {
      if (!isObj(cur)) return null;
      const k = fieldOf(seg);
      let next = cur[k];
      if (!isObj(next) && !Array.isArray(next)) {
        if (!create) return null;
        next = isMemberSeg(p[i + 1]!) ? [] : {};
        cur[k] = next;
      }
      cur = next;
    } else {
      if (!Array.isArray(cur)) return null;
      const k = memberOf(seg);
      const at = cur.findIndex((x) => keyAt(x) === k);
      if (at < 0) return null; // the member is not here: nothing inside it can be written
      cur = cur[at];
    }
  }
  return { parent: cur, seg: p[p.length - 1]! };
}

/** The value at a full address (null-ish when something on the way is not there). */
function nodeAt(doc: Record<string, unknown>, p: readonly Seg[]): unknown {
  let cur: unknown = doc;
  for (const seg of p) {
    if (isFieldSeg(seg)) {
      if (!isObj(cur)) return undefined;
      cur = cur[fieldOf(seg)];
    } else {
      if (!Array.isArray(cur)) return undefined;
      const k = memberOf(seg);
      const at = cur.findIndex((x) => keyAt(x) === k);
      if (at < 0) return undefined;
      cur = cur[at];
    }
  }
  return cur;
}

/** Do the writes on a copy of the case (changes it in place). */
export function applyWrites(doc: Record<string, unknown>, writes: readonly Write[]): void {
  for (const w of writes) {
    if (w.k === 'order') {
      const list = nodeAt(doc, w.p);
      if (Array.isArray(list)) reorder(list, w.first, w.last);
      continue;
    }
    const h = holder(doc, w.p, w.k === 'set');
    if (!h) continue;
    const { parent, seg } = h;
    if (isFieldSeg(seg)) {
      if (!isObj(parent)) continue;
      if (w.k === 'del') delete parent[fieldOf(seg)];
      else parent[fieldOf(seg)] = clone(w.v);
    } else if (isMemberSeg(seg)) {
      if (!Array.isArray(parent)) continue;
      const k = memberOf(seg);
      const at = parent.findIndex((x) => keyAt(x) === k);
      if (w.k === 'del') {
        if (at >= 0) parent.splice(at, 1);
      } else if (at >= 0) parent[at] = clone(w.v);
      else parent.push(clone(w.v));
    }
  }
}

/**
 * Lay everything the table knows over a copy of the case, oldest note first. Used to put a case right after the device was closed in the middle of a save (the table is written
 * at once, the case a moment later): the notes the case is missing are written into it again. Points without a note are not touched. Returns how many writes were made.
 */
export function materialize(table: RecTable, doc: Record<string, unknown>): number {
  const recs = [...table.entries()].map(([, r]) => r).sort(cmp);
  const writes: Write[] = [];
  const lists = new Map<string, Seg[]>();
  for (const r of recs) emit(table, r, writes, lists);
  for (const list of lists.values()) writes.push(orderWrite(table, list));
  applyWrites(doc, writes);
  return writes.length;
}

/**
 * The writes the points of `writes` need NOW. A batch is applied to the table at once, and the stored copy of an open case is written a moment later: in between the dentist may have changed one
 * of those points again. What the table holds today is the truth for each point, so that is what is written (a stale write could never take the dentist's newer value back).
 */
export function refreshWrites(table: RecTable, writes: readonly Write[]): Write[] {
  const out: Write[] = [];
  const lists = new Map<string, Seg[]>();
  for (const w of writes) {
    if (w.k === 'order') {
      lists.set(pathKey(w.p), w.p);
      continue;
    }
    const rec = table.get(pathKey(w.p));
    if (rec) emit(table, rec, out, lists);
  }
  for (const list of lists.values()) out.push(orderWrite(table, list));
  return out;
}
