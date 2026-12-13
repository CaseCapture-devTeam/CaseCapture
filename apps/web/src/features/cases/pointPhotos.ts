import type { CaseRecord, PointPhotoRef, PointPhotos } from '@/domain/types';
import { isValidFdi } from '@/features/specialties/widgets/teeth/numbering';
import { chipKey } from '@/lib/chipAlias';
import type { DiagnosisItem } from './cycle/autoDiagnosis';
import { PHOTO_ID_MAX } from './journey';

/**
 * The photos of the diagnosis points, as pure functions: no React, no storage, no clock, and nothing heavy to import (the case repository, the backup reader and the fingerprint use it).
 * Everything about a point (which photos it holds, which teeth, whether it is a key finding) is read through `diagnosisPoints` (diagnosisPoints.ts); every writer here returns a NEW `PointPhotos`.
 *
 * A POINT KEY says which diagnosis point a photo belongs to, and it never contains a patient's words:
 *   `i:<tool>|<item id>`   a finding the clinical records wrote (`DiagnosisItem`): a tooth-chart finding is `i:teeth|caries.deep` (an option with several rows, one for the teeth chosen together:
 *                          `i:teeth|caries.deep@16,46`, see toothRows.ts), another tool's item `i:<toolId>|<suggestion id>`.
 *                          It is tied to the RECORD, so it survives the chip being rewritten when the teeth change ("Caries · deep: 16" -> "16, 26").
 *   `c:<chipKey(text)>`    a finding or problem the dentist typed himself (no record behind it): tied to its words, the way a step's status is.
 *
 * Like the journey, a case can reach the app through many doors with no upgrade hook (editor open, snapshot restore, Drive restore, backup import, duplicate), so
 * EVERYTHING reads through `parsePointPhotos`, which tolerates a damaged or hand-edited value.
 */

/** The most photos one point holds. */
export const POINT_PHOTOS_MAX = 40;
/** The most points one photo can be on (one X-ray may show several findings). */
export const PHOTO_POINTS_MAX = 8;
/** The most points a case keeps links for (a diagnosis has a few dozen; this only stops a damaged file from growing without end). */
export const POINTS_MAX = 400;
/** The longest point key kept (`c:` + a typed chip's text). */
export const POINT_KEY_MAX = 210;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const validKey = (k: unknown): k is string => typeof k === 'string' && k.length > 2 && k.length <= POINT_KEY_MAX && (k.startsWith('i:') || k.startsWith('c:'));
const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= PHOTO_ID_MAX;
const toothOf = (t: unknown): string | undefined => (isValidFdi(t) ? t : undefined);

/** Is this a point key (`i:` or `c:` plus something)? */
export const isPointKey = validKey;

/* ------------------------------ keys ------------------------------ */

/** The point of a diagnosis item the records wrote. */
export const pointKeyOfItem = (item: Pick<DiagnosisItem, 'tool' | 'id'>): string => `i:${item.tool}|${item.id}`;

/** The point of a finding or problem the dentist typed (case-insensitive; an old wording of a renamed suggestion counts as the new one, see `chipKey`). */
export const pointKeyOfChip = (text: string): string => `c:${chipKey(text)}`.slice(0, POINT_KEY_MAX);

/** Does this point key belong to a record item (not typed words)? */
export const isRecordPoint = (key: string): boolean => key.startsWith('i:');

/* ------------------------------ reading ------------------------------ */

/**
 * A value read from anywhere (the editor, a backup file, Google Drive): what is usable is kept, anything damaged is dropped, and what comes out is always a fresh,
 * well-formed object. Not an object or a different version = undefined. A photo is kept on its first 8 points (in the order they are stored).
 */
export function parsePointPhotos(raw: unknown): PointPhotos | undefined {
  if (!isObj(raw) || raw.v !== 1) return undefined;
  const points: PointPhotos['points'] = {};
  if (isObj(raw.points)) {
    const onPoints = new Map<string, number>();
    for (const [key, v] of Object.entries(raw.points)) {
      if (Object.keys(points).length >= POINTS_MAX) break;
      if (!validKey(key) || !Array.isArray(v)) continue;
      const list: PointPhotoRef[] = [];
      const seen = new Set<string>();
      for (const x of v) {
        if (list.length >= POINT_PHOTOS_MAX) break;
        if (!isObj(x) || !validId(x.id) || seen.has(x.id)) continue;
        if ((onPoints.get(x.id) ?? 0) >= PHOTO_POINTS_MAX) continue;
        seen.add(x.id);
        onPoints.set(x.id, (onPoints.get(x.id) ?? 0) + 1);
        const t = toothOf(x.t);
        list.push({ id: x.id, ...(t ? { t } : {}), ...(x.q === true && !t ? { q: true as const } : {}) });
      }
      if (list.length) points[key] = list;
    }
  }
  return { v: 1, points };
}

/** Nothing linked (so the case keeps NO `pointPhotos`, and older exports do not go stale). */
export function isEmptyPointPhotos(pp: PointPhotos | undefined | null): boolean {
  return !pp || Object.keys(pp.points ?? {}).length === 0;
}

/** Set the field on a case draft, or remove it when nothing is linked. */
export function writePointPhotos(d: Pick<CaseRecord, 'pointPhotos'>, pp: PointPhotos | undefined): void {
  if (isEmptyPointPhotos(pp)) delete d.pointPhotos;
  else d.pointPhotos = pp;
}

/** The photos linked to a point, as stored (every link, even to a photo that is gone), in the order they were added. */
export const photosOfPoint = (pp: PointPhotos | undefined, key: string): PointPhotoRef[] => (parsePointPhotos(pp)?.points[key] ?? []).map((x) => ({ ...x }));

/** The points a photo is on, as stored, in the order the points are stored. */
export function pointsOfPhoto(pp: PointPhotos | undefined, id: string): string[] {
  return Object.entries(parsePointPhotos(pp)?.points ?? {})
    .filter(([, list]) => list.some((x) => x.id === id))
    .map(([key]) => key);
}

/** Does any point of the case carry a photo link? */
export const hasPointPhotos = (c: Pick<CaseRecord, 'pointPhotos'>): boolean => !isEmptyPointPhotos(parsePointPhotos(c.pointPhotos));

/* ------------------------------ writing: every function returns a NEW value ------------------------------ */

/** A copy that is safe to change (and always a well-formed v1 value). */
function draft(pp: PointPhotos | undefined): PointPhotos {
  return parsePointPhotos(pp) ?? { v: 1, points: {} };
}

/** Would linking this photo to this point work? A photo already on the point is always fine; otherwise the point or the photo may be full. */
export function pointPhotoRoom(pp: PointPhotos | undefined, key: string, id: string): 'ok' | 'pointFull' | 'photoFull' {
  const d = draft(pp);
  if (d.points[key]?.some((x) => x.id === id)) return 'ok';
  if ((d.points[key]?.length ?? 0) >= POINT_PHOTOS_MAX) return 'pointFull';
  if (pointsOfPhoto(d, id).length >= PHOTO_POINTS_MAX) return 'photoFull';
  return 'ok';
}

/**
 * Put a photo on a point (`t`: the tooth it was taken for, when there is one). A photo already on the point keeps its place and only gets the tooth (a tooth given
 * wins; none given keeps what it had). Refused quietly (the value comes back unchanged) when the point already holds 40 photos or the photo is already on 8 points.
 */
export function addPointPhoto(pp: PointPhotos | undefined, key: string, id: string, t?: string): PointPhotos {
  const d = draft(pp);
  if (!validKey(key) || !validId(id)) return d;
  const list = d.points[key] ?? [];
  const tooth = toothOf(t);
  const at = list.findIndex((x) => x.id === id);
  if (at >= 0) {
    if (tooth && list[at]!.t !== tooth) d.points[key] = list.map((x, i) => (i === at ? { id, t: tooth } : x));
    return d;
  }
  if (!d.points[key] && Object.keys(d.points).length >= POINTS_MAX) return d;
  if (pointPhotoRoom(d, key, id) !== 'ok') return d;
  d.points[key] = [...list, { id, ...(tooth ? { t: tooth } : {}) }];
  return d;
}

/** Take a photo off one point (the photo itself stays in the case). */
export function removePointPhoto(pp: PointPhotos | undefined, key: string, id: string): PointPhotos {
  const d = draft(pp);
  const kept = (d.points[key] ?? []).filter((x) => x.id !== id);
  if (kept.length) d.points[key] = kept;
  else delete d.points[key];
  return d;
}

/** "Neither": the question "Which tooth is this photo?" is answered without a tooth; the photo stays on the point and is not asked about again. */
export function clearPhotoAsk(pp: PointPhotos | undefined, key: string, id: string): PointPhotos {
  const d = draft(pp);
  if (d.points[key]?.some((x) => x.id === id && x.q)) d.points[key] = d.points[key]!.map((x) => (x.id === id ? { id: x.id, ...(x.t ? { t: x.t } : {}) } : x));
  return d;
}

/** Take a photo off every point it is on (the photo was deleted, or moved to "Don't use"). */
export function unlinkPointPhoto(pp: PointPhotos | undefined, id: string): PointPhotos {
  const d = draft(pp);
  const points: PointPhotos['points'] = {};
  for (const [key, list] of Object.entries(d.points)) {
    const kept = list.filter((x) => x.id !== id);
    if (kept.length) points[key] = kept;
  }
  d.points = points;
  return d;
}

/**
 * Replace the photos of ONE point with `ids` (in that order). A photo that stays keeps its tooth; a new one gets `t`. What does not fit (more than 40, or a photo
 * already on 8 other points) is left out.
 */
export function setPointPhotos(pp: PointPhotos | undefined, key: string, ids: readonly string[], t?: string): PointPhotos {
  const d = draft(pp);
  if (!validKey(key)) return d;
  const had = new Map((d.points[key] ?? []).map((x) => [x.id, x]));
  const tooth = toothOf(t);
  const list: PointPhotoRef[] = [];
  for (const id of ids) {
    if (list.length >= POINT_PHOTOS_MAX) break;
    if (!validId(id) || list.some((x) => x.id === id)) continue;
    const old = had.get(id);
    if (!old && pointsOfPhoto(d, id).length >= PHOTO_POINTS_MAX) continue;
    list.push(old ? { ...old } : { id, ...(tooth ? { t: tooth } : {}) });
  }
  if (list.length) {
    if (!d.points[key] && Object.keys(d.points).length >= POINTS_MAX) return d;
    d.points[key] = list;
  } else delete d.points[key];
  return d;
}

/**
 * Replace the points ONE photo is on with `keys` (at most 8, in that order). On a point it already was on it keeps its tooth; on a new one it gets `t`. A point that
 * already holds 40 photos is skipped.
 */
export function setPhotoPoints(pp: PointPhotos | undefined, id: string, keys: readonly string[], t?: string): PointPhotos {
  const want = [...new Set(keys.filter(validKey))].slice(0, PHOTO_POINTS_MAX);
  let d = unlinkKeeping(draft(pp), id, want);
  if (!validId(id)) return d;
  const tooth = toothOf(t);
  for (const key of want) if (!d.points[key]?.some((x) => x.id === id)) d = addPointPhoto(d, key, id, tooth);
  return d;
}

/** Take the photo off every point that is NOT in `keep`. */
function unlinkKeeping(d: PointPhotos, id: string, keep: readonly string[]): PointPhotos {
  const keepSet = new Set(keep);
  const points: PointPhotos['points'] = {};
  for (const [key, list] of Object.entries(d.points)) {
    const kept = keepSet.has(key) ? list : list.filter((x) => x.id !== id);
    if (kept.length) points[key] = kept;
  }
  return { v: 1, points };
}

/**
 * A typed finding or problem was renamed: its photos now belong to the new words (`c:` points only; a point of a record follows the record, not the words).
 * When the new words already have photos, the old ones are added after them (at most 40, no duplicates).
 */
export function carryPointRename(pp: PointPhotos | undefined, oldText: string, newText: string): PointPhotos {
  const d = draft(pp);
  const from = pointKeyOfChip(oldText);
  const to = pointKeyOfChip(newText);
  if (from === to || !d.points[from]) return d;
  const merged: PointPhotoRef[] = [...(d.points[to] ?? [])];
  for (const x of d.points[from]!) if (!merged.some((m) => m.id === x.id)) merged.push(x);
  delete d.points[from];
  d.points[to] = merged.slice(0, POINT_PHOTOS_MAX);
  return d;
}

/* ------------------------------ the other doors ------------------------------ */

/**
 * "Change specialty": the records are cleared (the tooth chart and every tool), so the links to what the records wrote (`i:`) have nothing to point at and go.
 * The links of typed words (`c:`) stay: they are the dentist's own words, which he may type again.
 */
export function pointPhotosForNewSpecialty(pp: PointPhotos | undefined): PointPhotos | undefined {
  const d = parsePointPhotos(pp);
  if (!d) return undefined;
  d.points = Object.fromEntries(Object.entries(d.points).filter(([key]) => !isRecordPoint(key)));
  return isEmptyPointPhotos(d) ? undefined : d;
}

/**
 * A duplicate copies the photos with new ids (`idMap`: old id to new id), so the copy's points link to the COPIES. A link to a photo that was not copied is dropped.
 * "Use as template" copies no photos and keeps no links (the caller deletes the field).
 */
export function remapPointPhotos(src: PointPhotos | undefined, idMap: ReadonlyMap<string, string>): PointPhotos | undefined {
  const d = parsePointPhotos(src);
  if (!d) return undefined;
  const points: PointPhotos['points'] = {};
  for (const [key, list] of Object.entries(d.points)) {
    const mapped = list.flatMap((x) => (idMap.has(x.id) ? [{ ...x, id: idMap.get(x.id)! }] : []));
    if (mapped.length) points[key] = mapped;
  }
  const out: PointPhotos = { v: 1, points };
  return isEmptyPointPhotos(out) ? undefined : out;
}
