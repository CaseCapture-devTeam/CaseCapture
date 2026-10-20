import { applyNote, applyWrites, type Write } from './apply';
import { digestOf } from './digest';
import { diffCase, excludedChanged } from './diff';
import { QUARANTINE_AHEAD_MS, fromWire, toWire, type Batch, type DeviceMeta, type Hlc, type Note } from './model';
import { RecTable, type Rec } from './table';

/**
 * ONE DEVICE'S SIDE OF THE CHANGE NOTES, with nothing around it: no database, no network, no editor (the glue is in engine.ts, and the stress test drives this very class with a simulated
 * network). It owns the device's clock, its note counter, what it has applied from every device (the vector) and the clock table of every case it has touched.
 *
 *  - `record` turns the dentist's edit (the case before and after) into a batch of notes and takes them into the table.
 *  - `receive` takes another device's batch: applies what is newer, tells which writes the case needs, checks the fingerprint, and says whether it noticed a gap.
 *
 * Applying is idempotent and order-free (see apply.ts), so a batch delivered twice, late, or out of order, or read from a catch-up file after it already came live, does no harm.
 */

export interface ReceiveResult {
  status: 'applied' | 'duplicate' | 'unknownCase' | 'quarantined';
  /** The batch started beyond what this device had applied from the sender: something between was missed (catch-up is needed). */
  gap: boolean;
  /** The writes the case needs (they have already been done on `doc` when one was given). */
  writes: Write[];
  /** Fingerprint check: 'ok', 'mismatch' (the cases should be equal and are not: ask for the whole case), or 'unchecked' (the two devices hold different notes, so they may differ). */
  check: 'ok' | 'mismatch' | 'unchecked';
  /** The largest clock reading in the batch (for the case's version stamp). */
  maxT: number;
}

export interface RecordResult {
  batch: Batch | null;
  /** A field notes never carry changed too: the whole-case copy must still be sent. */
  uncovered: boolean;
}

export interface NotesCounters {
  made: number;
  received: number;
  applied: number;
  duplicates: number;
  gaps: number;
  unknownCase: number;
  quarantined: number;
  checked: number;
  mismatches: number;
  unchecked: number;
}

export const newCounters = (): NotesCounters => ({ made: 0, received: 0, applied: 0, duplicates: 0, gaps: 0, unknownCase: 0, quarantined: 0, checked: 0, mismatches: 0, unchecked: 0 });

export interface DeviceState {
  meta: DeviceMeta;
  tables: Record<string, Array<{ k: string; rec: Rec }>>;
}

export class NotesDevice {
  meta: DeviceMeta;
  readonly tables = new Map<string, RecTable>();
  /** Ranges applied beyond a gap, per device: part of the device's saved state (see `DeviceMeta.ahead`). */
  private get ahead(): Record<string, Array<[number, number]>> {
    return (this.meta.ahead ??= {});
  }
  counters = newCounters();

  constructor(
    readonly id: string,
    private readonly wall: () => number,
    meta?: DeviceMeta,
  ) {
    this.meta = meta ?? { seq: 0, hlc: { l: 0, c: 0 }, vv: {} };
    this.meta.vv[id] = this.meta.seq;
  }

  /** The clock table of a case (made empty the first time). */
  table(code: string): RecTable {
    let t = this.tables.get(code);
    if (!t) this.tables.set(code, (t = new RecTable()));
    return t;
  }

  /** Install a table read from storage. */
  setTable(code: string, table: RecTable): void {
    this.tables.set(code, table);
  }

  /** The next reading of this device's clock: never behind anything it has seen, never equal to an earlier reading. */
  tick(): Hlc {
    const l = Math.max(this.meta.hlc.l, this.wall());
    const c = l === this.meta.hlc.l ? this.meta.hlc.c + 1 : 0;
    this.meta.hlc = { l, c };
    return { l, c };
  }

  /** Take another device's reading into this device's clock, so what this device does next is dated after it. */
  observe(t: Hlc): void {
    const h = this.meta.hlc;
    const l = Math.max(h.l, t.l, this.wall());
    let c = 0;
    if (l === h.l && l === t.l) c = Math.max(h.c, t.c) + 1;
    else if (l === h.l) c = h.c + 1;
    else if (l === t.l) c = t.c + 1;
    this.meta.hlc = { l, c };
  }

  /* ------------------------------ making notes ------------------------------ */

  /**
   * The dentist changed the case `code` from `before` to `after`. The notes of the change are made, taken into this device's table and returned as a batch (null when no point the notes carry
   * changed). `at` is the case's new version stamp. The device's own case already holds the change: nothing is written to it.
   */
  record(code: string, before: unknown, after: unknown, at: number): RecordResult {
    const ops = diffCase(before, after);
    const uncovered = excludedChanged(before, after);
    if (ops.length === 0) return { batch: null, uncovered };
    const table = this.table(code);
    table.begin();
    const notes: Note[] = [];
    const scratch: Write[] = [];
    try {
      for (const op of ops) {
        const t = this.tick();
        const note: Note = { n: ++this.meta.seq, t, d: this.id, p: op.p, ...(op.x ? { x: 1 as const } : { v: op.v }) };
        applyNote(table, note, scratch);
        notes.push(note);
      }
      table.commit();
    } catch (e) {
      table.rollback();
      this.meta.seq -= notes.length;
      throw e;
    }
    this.meta.vv[this.id] = this.meta.seq;
    this.counters.made += notes.length;
    const batch: Batch = {
      v: 1,
      d: this.id,
      c: code,
      at,
      first: notes[0]!.n,
      last: notes[notes.length - 1]!.n,
      // (Only a device with no gap in what it has applied can say "I hold exactly this": otherwise the vector is left out and the receiver does not compare.)
      vv: this.hasHoles() ? {} : { ...this.meta.vv },
      dg: digestOf(after),
      n: notes.map(toWire),
    };
    return { batch, uncovered };
  }

  /* ------------------------------ taking notes ------------------------------ */

  /** Has everything in `first`..`last` of device `d` been applied (without a gap, or beyond one)? */
  covered(d: string, first: number, last: number): boolean {
    if (last <= (this.meta.vv[d] ?? 0) && this.meta.vv[d] !== undefined) return true;
    return (this.ahead[d] ?? []).some(([a, b]) => a <= first && last <= b);
  }

  private markApplied(d: string, first: number, last: number): void {
    const vv = this.meta.vv;
    const have = vv[d];
    if (have === undefined) {
      // First time this device hears from `d`: whatever it did before is in the whole case files this device started from, so nothing is "missing".
      vv[d] = last;
      return;
    }
    if (first <= have + 1) {
      vv[d] = Math.max(have, last);
      const ranges = this.ahead[d];
      if (ranges) {
        let moved = true;
        while (moved) {
          moved = false;
          for (let i = 0; i < ranges.length; i++) {
            const [a, b] = ranges[i]!;
            if (a <= vv[d]! + 1) {
              vv[d] = Math.max(vv[d]!, b);
              ranges.splice(i, 1);
              moved = true;
              break;
            }
          }
        }
        if (ranges.length === 0) delete this.ahead[d];
      }
      return;
    }
    (this.ahead[d] ??= []).push([first, last]);
  }

  /**
   * Another device's batch. `doc` is this device's copy of the case (changed in place when notes win), or undefined when this device does not hold the case. Never throws for a damaged
   * batch (the caller parses it first); a batch that cannot be placed is reported, never half applied.
   */
  receive(batch: Batch, doc: Record<string, unknown> | undefined): ReceiveResult {
    this.counters.received++;
    const none: Write[] = [];
    if (batch.d === this.id) return { status: 'duplicate', gap: false, writes: none, check: 'unchecked', maxT: 0 };
    if (this.covered(batch.d, batch.first, batch.last)) {
      this.counters.duplicates++;
      return { status: 'duplicate', gap: false, writes: none, check: 'unchecked', maxT: 0 };
    }
    const have = this.meta.vv[batch.d];
    const gap = have !== undefined && batch.first > have + 1;
    if (gap) this.counters.gaps++;
    // A clock far ahead of this device's own must not win every conflict for good: such a batch is held back (and not counted as applied).
    const now = this.wall();
    let maxT = 0;
    for (const w of batch.n) maxT = Math.max(maxT, w.t[0]);
    if (maxT > now + QUARANTINE_AHEAD_MS) {
      this.counters.quarantined++;
      return { status: 'quarantined', gap, writes: none, check: 'unchecked', maxT };
    }
    if (!doc) {
      this.counters.unknownCase++;
      for (const w of batch.n) this.observe({ l: w.t[0], c: w.t[1] });
      this.markApplied(batch.d, batch.first, batch.last);
      return { status: 'unknownCase', gap, writes: none, check: 'unchecked', maxT };
    }
    const table = this.table(batch.c);
    const writes: Write[] = [];
    table.begin();
    try {
      for (const w of batch.n) {
        const note = fromWire(w, batch.d);
        this.observe(note.t);
        applyNote(table, note, writes);
      }
      table.commit();
    } catch (e) {
      table.rollback();
      throw e;
    }
    applyWrites(doc, writes);
    this.markApplied(batch.d, batch.first, batch.last);
    this.counters.applied++;
    let check: ReceiveResult['check'] = 'unchecked';
    if (Object.keys(batch.vv).length > 0 && !this.hasHoles() && this.sameVector(batch.vv)) {
      this.counters.checked++;
      if (digestOf(doc) === batch.dg) check = 'ok';
      else {
        check = 'mismatch';
        this.counters.mismatches++;
      }
    } else {
      this.counters.unchecked++;
    }
    return { status: 'applied', gap, writes, check, maxT };
  }

  /** Has this device applied something beyond a gap (so its vector does not tell everything it holds)? */
  hasHoles(): boolean {
    return Object.keys(this.ahead).length > 0;
  }

  /** Has this device applied exactly what the sender had (the same highest number from every device)? */
  sameVector(other: Readonly<Record<string, number>>): boolean {
    const mine = this.meta.vv;
    for (const k of new Set([...Object.keys(mine), ...Object.keys(other)])) if ((mine[k] ?? 0) !== (other[k] ?? 0)) return false;
    return true;
  }

  /* ------------------------------ keeping the state ------------------------------ */

  /** Everything that must survive the app closing (the engine keeps it in the database; the stress test keeps it in memory). */
  exportState(): DeviceState {
    const tables: DeviceState['tables'] = {};
    for (const [code, table] of this.tables) tables[code] = [...table.entries()].map(([k, rec]) => ({ k, rec: structuredClone(rec) }));
    return { meta: structuredClone(this.meta), tables };
  }

  static fromState(id: string, wall: () => number, state: DeviceState): NotesDevice {
    const device = new NotesDevice(id, wall, structuredClone(state.meta));
    for (const [code, rows] of Object.entries(state.tables)) device.setTable(code, RecTable.fromRows(structuredClone(rows)));
    return device;
  }

  /** Forget the notes of a case (it was deleted for good). */
  forgetCase(code: string): void {
    this.tables.delete(code);
  }
}
