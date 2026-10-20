import { isObj, pathKey, safePath, type Batch, type WireNote } from './model';

/**
 * CATCH-UP SEGMENTS. A device that was off (or whose live line dropped) gets what it missed from small files in the dentist's own Google Drive: every device writes the notes it made into
 * immutable SEGMENT files, `<device>-<first>-<last>.ccn`, each holding the batches that carry notes `first`..`last` of that device (all cases together). A segment is never rewritten: a
 * device that writes one again (a retry) makes the same file, a device that reads one twice does the same as reading it once.
 *
 * Which segments to read needs no server and no list of case changes: the file names say the numbers, and a device knows how far it has applied each other device (its vector).
 */

/** A segment holds at most this many batches / notes (a long edit session makes several). */
export const SEGMENT_MAX_NOTES = 400;
/** A device writes a segment once its newest unwritten batch is this old (the files stay few and small), or at once when the page is hidden. */
export const SEGMENT_WRITE_AFTER_MS = 15_000;
/** Segments older than this are removed by the device that wrote them; a device that was off longer than this uses the whole case file. */
export const SEGMENT_RETENTION_MS = 14 * 24 * 3_600_000;

export interface SegmentFile {
  v: 1;
  d: string;
  first: number;
  last: number;
  /** When the segment was written (ms, the writing device's clock). */
  at: number;
  batches: Batch[];
}

/** One segment as a listing shows it (the numbers come from the file's tags or its name; the content is not read). */
export interface SegmentEntry {
  d: string;
  first: number;
  last: number;
  /** The provider's own id of the file (opaque). */
  fileId: string;
  /** When the file was written (ms), as the provider says. */
  at: number;
}

export const SEGMENT_NAME = /^([A-Za-z0-9_-]{1,64})-(\d{1,15})-(\d{1,15})\.ccn$/;
export const segmentName = (d: string, first: number, last: number): string => `${d}-${first}-${last}.ccn`;

export function parseSegmentName(name: string): { d: string; first: number; last: number } | null {
  const m = SEGMENT_NAME.exec(name);
  if (!m) return null;
  const first = Number(m[2]);
  const last = Number(m[3]);
  return first >= 1 && last >= first ? { d: m[1]!, first, last } : null;
}

/** Make a segment from the batches (in order, of one device). Null when there are none. */
export function makeSegment(d: string, batches: readonly Batch[], at: number): SegmentFile | null {
  const mine = batches.filter((b) => b.d === d);
  if (mine.length === 0) return null;
  return { v: 1, d, first: mine[0]!.first, last: mine[mine.length - 1]!.last, at, batches: mine };
}

/** Split batches into segments of at most `SEGMENT_MAX_NOTES` notes (a batch is never cut). */
export function segmentsOf(d: string, batches: readonly Batch[], at: number): SegmentFile[] {
  const out: SegmentFile[] = [];
  let run: Batch[] = [];
  let notes = 0;
  // (Batches that follow each other on one case are one: a typed word is not kept letter by letter.)
  for (const b of coalesceBatches(batches)) {
    const size = b.last - b.first + 1;
    if (run.length > 0 && notes + size > SEGMENT_MAX_NOTES) {
      out.push(makeSegment(d, run, at)!);
      run = [];
      notes = 0;
    }
    run.push(b);
    notes += size;
  }
  if (run.length > 0) out.push(makeSegment(d, run, at)!);
  return out;
}

const isWireNote = (x: unknown): x is WireNote =>
  isObj(x) && typeof x.n === 'number' && Array.isArray(x.t) && x.t.length === 2 && typeof x.t[0] === 'number' && typeof x.t[1] === 'number' && Array.isArray(x.p) && x.p.length > 0 && x.p.every((s) => typeof s === 'string');

/** A batch read from anywhere (the live line, a segment): only a well-formed one comes out. */
export function parseBatch(raw: unknown): Batch | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const { d, c, at, first, last, vv, dg, n } = raw;
  if (typeof d !== 'string' || typeof c !== 'string' || typeof at !== 'number' || typeof first !== 'number' || typeof last !== 'number' || typeof dg !== 'number') return null;
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || !isObj(vv) || !Array.isArray(n) || !n.every(isWireNote)) return null;
  // (A batch may hold fewer notes than its range: a note that a newer note of the same batch replaces is left out, see `thinNotes`.)
  if (n.length < 1 || n.length > last - first + 1) return null;
  let prev = first - 1;
  for (const w of n) {
    if (w.n <= prev || w.n > last || !safePath(w.p)) return null;
    prev = w.n;
  }
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(vv)) if (typeof v === 'number' && Number.isInteger(v) && v >= 0) clean[k] = v;
  return { v: 1, d, c, at, first, last, vv: clean, dg, n: n as WireNote[] };
}

/** A segment read from anywhere: only well-formed batches are kept. Null when it is not a segment at all. */
export function parseSegment(raw: unknown): SegmentFile | null {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.d !== 'string' || !Array.isArray(raw.batches)) return null;
  const batches: Batch[] = [];
  for (const b of raw.batches) {
    const parsed = parseBatch(b);
    if (parsed && parsed.d === raw.d) batches.push(parsed);
  }
  if (batches.length === 0) return null;
  return { v: 1, d: raw.d, first: batches[0]!.first, last: batches[batches.length - 1]!.last, at: typeof raw.at === 'number' ? raw.at : 0, batches };
}

/**
 * Of a listing, the segments this device needs: those of other devices that hold notes beyond what it has applied. A device it has never heard from has no entry in its vector: nothing is
 * read for it (the whole case files carry what it did before this device started looking; see NotesDevice.baseline). Oldest first.
 */
export function neededSegments(vv: Readonly<Record<string, number>>, entries: readonly SegmentEntry[], self: string): SegmentEntry[] {
  return entries
    .filter((e) => e.d !== self && vv[e.d] !== undefined && e.last > vv[e.d]!)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.first - b.first));
}

/** Segments of this device that are past the retention window (to remove). */
export function expiredSegments(entries: readonly SegmentEntry[], self: string, now: number): SegmentEntry[] {
  return entries.filter((e) => e.d === self && now - e.at > SEGMENT_RETENTION_MS);
}

/**
 * The notes of one batch without those a newer note of the same batch replaces (the same point written again: a word typed letter by letter is one note about the field, the last one). What a
 * receiver ends with is the same (the newer note wins anyway), the message and the file are smaller. The numbers are kept: a batch may hold fewer notes than its range.
 */
export function thinNotes(notes: readonly WireNote[]): WireNote[] {
  const newest = new Map<string, number>();
  notes.forEach((w, i) => newest.set(pathKey(w.p), i));
  return notes.filter((w, i) => newest.get(pathKey(w.p)) === i);
}

/** Two batches of one device and one case that follow each other (the second starts where the first ended) as ONE batch, or null when they do not fit. */
export function mergeBatches(a: Batch, b: Batch): Batch | null {
  if (a.d !== b.d || a.c !== b.c || a.last + 1 !== b.first) return null;
  return { ...b, first: a.first, at: Math.max(a.at, b.at), n: thinNotes([...a.n, ...b.n]) };
}

/** A run of batches in the order they were made, joined where they follow each other on the same case (what goes out in one message). */
export function coalesceBatches(list: readonly Batch[]): Batch[] {
  const out: Batch[] = [];
  for (const b of list) {
    const last = out[out.length - 1];
    const joined = last ? mergeBatches(last, b) : null;
    if (joined) out[out.length - 1] = joined;
    else out.push(b);
  }
  return out;
}
