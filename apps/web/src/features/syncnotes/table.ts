import { SEP, pathKey, type Hlc, type Seg } from './model';

/**
 * The clock table of one case: for every point a note has touched, the NEWEST note this device has seen for it (its clock, who made it, whether it removed the point, and the value).
 * It is what makes two devices agree whatever order the notes arrive in: a note is applied only if it is newer than what the table holds for its point.
 * Points are indexed by their parent so the notes below a point can be found without reading the whole table.
 *
 * Changes can be tried and taken back (`begin` / `rollback` / `commit`): a batch that could not be written to the device's storage must leave the table as it was.
 */

export interface Rec {
  t: Hlc;
  d: string;
  /** The point was removed (a removal is a note too, and a later removal beats an earlier add). */
  dead: boolean;
  p: Seg[];
  v?: unknown;
}

export class RecTable {
  private readonly recs = new Map<string, Rec>();
  /** parent key -> keys of the points directly below it (also points that have no note of their own, so a deep point can be reached from its top). */
  private readonly kids = new Map<string, Set<string>>();
  private journal: Array<[string, Rec | undefined, boolean]> | null = null;
  /** Keys changed since the last `takeDelta` (to write them to storage). */
  private readonly changed = new Set<string>();

  static fromRows(rows: Iterable<{ k: string; rec: Rec }>): RecTable {
    const table = new RecTable();
    for (const { k, rec } of rows) table.insert(k, rec);
    return table;
  }

  get size(): number {
    return this.recs.size;
  }

  get(key: string): Rec | undefined {
    return this.recs.get(key);
  }

  entries(): IterableIterator<[string, Rec]> {
    return this.recs.entries();
  }

  private insert(key: string, rec: Rec): void {
    this.recs.set(key, rec);
    // Link the point to its parents, up to the first parent that is linked already.
    let child = key;
    let at = rec.p.length;
    while (at > 1) {
      const parent = pathKey(rec.p.slice(0, at - 1));
      let set = this.kids.get(parent);
      if (!set) this.kids.set(parent, (set = new Set()));
      if (set.has(child)) break;
      set.add(child);
      child = parent;
      at--;
    }
    if (at === 1) {
      // top-level points hang below the root ('')
      let set = this.kids.get('');
      if (!set) this.kids.set('', (set = new Set()));
      set.add(child);
    }
  }

  set(key: string, rec: Rec): void {
    if (this.journal) this.journal.push([key, this.recs.get(key), this.changed.has(key)]);
    this.changed.add(key);
    this.insert(key, rec);
  }

  delete(key: string): void {
    const was = this.recs.get(key);
    if (!was) return;
    if (this.journal) this.journal.push([key, was, this.changed.has(key)]);
    this.changed.add(key);
    this.recs.delete(key);
  }

  /** The keys of the points directly below `key` ('' = the top of the case), whether or not they have a note of their own. */
  childKeys(key: string): Iterable<string> {
    return this.kids.get(key) ?? [];
  }

  /** Every note record below `key` (any depth). */
  below(key: string): Array<[string, Rec]> {
    const out: Array<[string, Rec]> = [];
    const stack = [...(this.kids.get(key) ?? [])];
    while (stack.length) {
      const k = stack.pop()!;
      const rec = this.recs.get(k);
      if (rec) out.push([k, rec]);
      const more = this.kids.get(k);
      if (more) for (const m of more) stack.push(m);
    }
    return out;
  }

  /** Does anything with a note of its own sit below `key`? (Cheap answer for the common case: no.) */
  hasBelow(key: string): boolean {
    const more = this.kids.get(key);
    if (!more || more.size === 0) return false;
    return this.below(key).length > 0;
  }

  begin(): void {
    this.journal = [];
  }

  commit(): void {
    this.journal = null;
  }

  rollback(): void {
    const journal = this.journal;
    this.journal = null;
    if (!journal) return;
    for (let i = journal.length - 1; i >= 0; i--) {
      const [key, was, wasChanged] = journal[i]!;
      if (was) this.recs.set(key, was);
      else this.recs.delete(key);
      if (!wasChanged) this.changed.delete(key);
    }
  }

  /** What changed since the last call, as rows to write / keys to delete; the list is then empty. */
  takeDelta(): { put: Array<{ k: string; rec: Rec }>; del: string[] } {
    const put: Array<{ k: string; rec: Rec }> = [];
    const del: string[] = [];
    for (const k of this.changed) {
      const rec = this.recs.get(k);
      if (rec) put.push({ k, rec });
      else del.push(k);
    }
    this.changed.clear();
    return { put, del };
  }

  /** Forget notes whose clock is older than `before` (ms): the retention window. Returns how many. */
  prune(before: number): number {
    let n = 0;
    for (const [k, rec] of [...this.recs]) {
      if (rec.t.l < before) {
        this.delete(k);
        n++;
      }
    }
    return n;
  }
}

export { SEP };
