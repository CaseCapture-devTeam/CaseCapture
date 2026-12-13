import type { CaseRecord, PointKinds } from '@/domain/types';
import { isPointKey, isRecordPoint, POINTS_MAX, POINT_KEY_MAX, pointKeyOfChip } from './pointPhotos';

/**
 * The dentist's own flips of a diagnosis point between FINDING and PROBLEM, as pure functions: no React, no storage, no clock (the case repository, the backup reader, the
 * two-device merge and the fingerprint use it). The app's own guess (`defaultKind`, cycle/pointKind.ts) is never stored; only what the dentist chose is, so a better guess
 * later still helps every point he did not touch.
 *
 * Keyed by the point keys of pointPhotos.ts (`i:<tool>|<item id>`, `c:<chipKey(text)>`). A flip always writes an explicit value and never deletes it, so two devices
 * merge by key. Like every optional field of a case it is read tolerantly: a damaged or hand-edited value loses only what is damaged.
 */

export type PointKindValue = 'f' | 'p';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A value read from anywhere (the editor, a backup file, Google Drive): what is usable is kept, the rest dropped. Not an object or another version = undefined. */
export function parsePointKinds(raw: unknown): PointKinds | undefined {
  if (!isObj(raw) || raw.v !== 1) return undefined;
  const k: PointKinds['k'] = {};
  if (isObj(raw.k)) {
    for (const [key, v] of Object.entries(raw.k)) {
      if (Object.keys(k).length >= POINTS_MAX) break;
      if (!isPointKey(key) || key.length > POINT_KEY_MAX || (v !== 'f' && v !== 'p')) continue;
      k[key] = v;
    }
  }
  return { v: 1, k };
}

/** Nothing flipped (so the case keeps NO `pointKinds`, and an untouched case keeps its fingerprint). */
export const isEmptyPointKinds = (pk: PointKinds | undefined | null): boolean => !pk || !isObj(pk.k) || Object.keys(pk.k).length === 0;

/** Set the field on a case draft, or remove it when nothing was flipped. */
export function writePointKinds(d: Pick<CaseRecord, 'pointKinds'>, pk: PointKinds | undefined): void {
  if (isEmptyPointKinds(pk)) delete d.pointKinds;
  else d.pointKinds = pk;
}

/** The dentist's choice for a point, or undefined (he never flipped it). */
export const kindChosen = (pk: PointKinds | undefined, key: string): PointKindValue | undefined => parsePointKinds(pk)?.k[key];

/** Does the case hold any flip? */
export const hasPointKinds = (c: Pick<CaseRecord, 'pointKinds'>): boolean => !isEmptyPointKinds(parsePointKinds(c.pointKinds));

/** A new value with this point set to `value` (a point that cannot be keyed, or a case already holding the most points, is left as it was). */
export function setPointKind(pk: PointKinds | undefined, key: string, value: PointKindValue): PointKinds {
  const d = parsePointKinds(pk) ?? { v: 1 as const, k: {} };
  if (!isPointKey(key) || key.length > POINT_KEY_MAX) return d;
  if (!(key in d.k) && Object.keys(d.k).length >= POINTS_MAX) return d;
  d.k[key] = value;
  return d;
}

/**
 * Two copies of a case flipped points: the other copy's entries first, the winner's on top (so a point both flipped keeps the winner's choice, and a point only one copy
 * flipped keeps that flip). Always a fresh, well-formed value (or undefined when neither has any).
 */
export function mergePointKinds(winner: unknown, loser: unknown): PointKinds | undefined {
  const w = parsePointKinds(winner);
  const l = parsePointKinds(loser);
  const k: PointKinds['k'] = { ...(l?.k ?? {}), ...(w?.k ?? {}) };
  const out: PointKinds = { v: 1, k };
  return isEmptyPointKinds(out) ? undefined : out;
}

/**
 * A typed finding or problem was renamed: the choice made for the old words follows to the new ones (`c:` points only; a point of a record follows the record).
 * When the new words already have a choice of their own, that one stays.
 */
export function carryKindRename(pk: PointKinds | undefined, oldText: string, newText: string): PointKinds | undefined {
  const d = parsePointKinds(pk);
  if (!d) return undefined;
  const from = pointKeyOfChip(oldText);
  const to = pointKeyOfChip(newText);
  if (from === to || !(from in d.k)) return d;
  if (!(to in d.k)) d.k[to] = d.k[from]!;
  delete d.k[from];
  return d;
}

/** "Change specialty": the records are cleared, so the choices for what they wrote (`i:`) go; the choices for typed words (`c:`) stay. */
export function pointKindsForNewSpecialty(pk: PointKinds | undefined): PointKinds | undefined {
  const d = parsePointKinds(pk);
  if (!d) return undefined;
  d.k = Object.fromEntries(Object.entries(d.k).filter(([key]) => !isRecordPoint(key)));
  return isEmptyPointKinds(d) ? undefined : d;
}
