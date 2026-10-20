import { chipKey } from '@/lib/chipAlias';

/**
 * CHANGE NOTES: the small facts a case is made of (docs/change-notes-sync-plan.md). A NOTE says "at this moment, on this device, this one point of this case became this" (or "was removed").
 * This file holds the vocabulary every other file of the feature shares: a point's address (`Seg[]`), the clock, the note, the batch of notes one edit makes, and the tiny helpers that
 * tell what a "member" of a list is. It touches no database, no network, no editor: everything here is a pure function.
 */

/**
 * One step of a point's address inside the case. `.name` = a field of an object; `[key]` = the member of a list that has this key (a chip's key, a plan row's id, a plain value);
 * `#` = the ORDER of the list that sits at the address before it (its value is the list of member keys in order). An address is always a LIST of these, never joined text, so that
 * `extraction: 1` is never taken for the start of `extraction: 14`.
 */
export type Seg = string;

/** The separator of the address parts when an address is used as a map key (a character no field name holds). */
export const SEP = '\u0001';
export const ORDER_SEG = '#';
export const fieldSeg = (name: string): Seg => `.${name}`;
export const memberSeg = (key: string): Seg => `[${key}]`;
export const isFieldSeg = (s: Seg): boolean => s.startsWith('.');
export const isMemberSeg = (s: Seg): boolean => s.startsWith('[') && s.endsWith(']');
export const fieldOf = (s: Seg): string => s.slice(1);
export const memberOf = (s: Seg): string => s.slice(1, -1);

/** Field names that must never be written by a note (they would reach the prototype of every object). */
export const FORBIDDEN_FIELDS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
export const safePath = (p: readonly Seg[]): boolean => p.length > 0 && p.every((s) => !(s.startsWith('.') && FORBIDDEN_FIELDS.has(s.slice(1))));

export const pathKey = (p: readonly Seg[]): string => p.join(SEP);

/** A hybrid logical clock reading: wall milliseconds `l` (never behind anything the device has seen) and a counter `c` for the same millisecond. */
export interface Hlc {
  l: number;
  c: number;
}

/** A note, in memory. `d` is the device that made it (breaks ties between equal clocks, the same on every device). */
export interface Note {
  /** The sending device's own number of this note (1, 2, 3 ...). */
  n: number;
  t: Hlc;
  d: string;
  p: Seg[];
  /** The point was removed. */
  x?: 1;
  /** The new value (absent for a removal). For an order note (`p` ends with `#`): the member keys in order. */
  v?: unknown;
}

/** A note on the wire / in a Drive file: the batch holds the device, so a note does not repeat it. */
export interface WireNote {
  n: number;
  t: [number, number];
  p: Seg[];
  x?: 1;
  v?: unknown;
}

/**
 * The notes one edit (or some edits within a moment) made on one case, with what a receiver needs to check them.
 *  - `first`..`last`: the numbers of its notes (a device numbers all its notes 1, 2, 3 ... whatever the case).
 *  - `at`: the case's new `updatedAt` on the sending device (the version Google Drive will show for it).
 *  - `vv`: what the sending device had applied from every device (itself included) after this batch: when the receiver has applied exactly the same, the two cases must be identical.
 *    Empty when the sending device had a gap in what it applied (then it cannot say what it holds, and the receiver does not compare).
 *  - `dg`: a short fingerprint of the case on the sending device after this batch (see digest.ts).
 */
export interface Batch {
  v: 1;
  d: string;
  c: string;
  at: number;
  first: number;
  last: number;
  vv: Record<string, number>;
  dg: number;
  n: WireNote[];
}

export const toWire = (n: Note): WireNote => ({ n: n.n, t: [n.t.l, n.t.c], p: n.p, ...(n.x ? { x: 1 as const } : { v: n.v }) });
export const fromWire = (w: WireNote, d: string): Note => ({ n: w.n, t: { l: w.t[0], c: w.t[1] }, d, p: w.p, ...(w.x ? { x: 1 as const } : { v: w.v }) });

/** The order of two clock readings: -1, 0, 1. Equal readings are told apart by the device id (the same answer on every device). */
export function cmp(a: { t: Hlc; d: string }, b: { t: Hlc; d: string }): number {
  return a.t.l - b.t.l || a.t.c - b.t.c || (a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
}

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const sameJson = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The key of a list member, or null when it has none: a text is its own key (a number is not: lists of numbers are positions, and are written whole), an object with an `id` is that id, a chip-like object with `text` is `chipKey(text)`.
 * A list whose members do not all have a distinct key is not a "keyed list": it is written whole (see diff.ts).
 */
export function keyOf(x: unknown): string | null {
  if (typeof x === 'string') return x === '' ? null : x;
  if (isObj(x) && typeof x.id === 'string' && x.id !== '') return x.id;
  if (isObj(x) && typeof x.text === 'string') {
    const k = chipKey(x.text);
    return k === '' ? null : k;
  }
  return null;
}

/** A list in which every member has a key and no two members share one. */
export function keysOf(list: readonly unknown[]): string[] | null {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    const k = keyOf(x);
    if (k === null || seen.has(k)) return null;
    seen.add(k);
    keys.push(k);
  }
  return keys;
}

/** A device's own note counter and clock, as they are kept on the device. */
export interface DeviceMeta {
  /** The number of the last note this device made. */
  seq: number;
  hlc: Hlc;
  /** The highest note number applied WITHOUT A GAP from every device (this one included). */
  vv: Record<string, number>;
  /** Ranges applied BEYOND a gap, per device (so a repeat of them is known, and the device knows its vector does not tell everything it holds). */
  ahead?: Record<string, Array<[number, number]>>;
}

/** Notes dated more than this far ahead of the receiving device's own clock are not applied (a wrong clock must not win every conflict for good). */
export const QUARANTINE_AHEAD_MS = 24 * 3_600_000;
