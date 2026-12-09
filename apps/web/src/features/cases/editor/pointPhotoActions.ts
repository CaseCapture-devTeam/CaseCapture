import { useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { sameChip } from '@/lib/chipAlias';
import { replaceForKeys, writeJourney } from '../journey';
import { carryKindRename, writePointKinds } from '../pointKinds';
import { trackPointPhotoAdd, trackPointPhotoPick } from '@/features/sync/caseEvents';
import {
  addPointPhoto,
  carryPointRename,
  pointKeyOfChip,
  clearPhotoAsk,
  pointPhotoRoom,
  removePointPhoto,
  setPhotoPoints,
  setPointPhotos,
  unlinkPointPhoto,
  writePointPhotos,
} from '../pointPhotos';

/**
 * What the Diagnose chapter, the tooth pop-up and the Photos step do to the photos of the diagnosis points in the case open in the editor. Every change goes
 * through the editor store's `update` (so it is saved, can be undone, and reaches Drive like any other edit) and through the pure functions of `pointPhotos.ts`.
 * The usage events carry the specialty id only.
 */

const editor = () => useEditor.getState();
const current = (): CaseRecord => editor().c!;

export interface LinkResult {
  /** Photos now on the point that were not before. */
  added: number;
  /** Photos that did not fit: the point was full, or the photo was already on the most points it can be on. */
  refused: number;
}

/** Put photos on a point (`t`: the tooth they were taken for). They are counted as taken (`how: 'add'`, Camera or files) or as picked from the case (`'pick'`). */
export function linkPointPhotos(key: string, ids: readonly string[], t?: string, how?: 'add' | 'pick'): LinkResult {
  const c = current();
  let added = 0;
  let refused = 0;
  let next = c.pointPhotos;
  for (const id of ids) {
    const was = next?.points[key]?.some((x) => x.id === id) ?? false;
    if (!was && pointPhotoRoom(next, key, id) !== 'ok') {
      refused++;
      continue;
    }
    next = addPointPhoto(next, key, id, t);
    if (!was) added++;
  }
  if (ids.length) editor().update((d) => writePointPhotos(d, next));
  if (added && how === 'add') void trackPointPhotoAdd(c);
  if (added && how === 'pick') void trackPointPhotoPick(c);
  return { added, refused };
}

/** The picker's "Done": these are now the photos of the point (the ticked ones are on it, the unticked ones are off). One editor update. */
export function setPointPhotoIds(key: string, ids: readonly string[], t?: string): LinkResult {
  const c = current();
  const before = new Set(c.pointPhotos?.points[key]?.map((x) => x.id) ?? []);
  const next = setPointPhotos(c.pointPhotos, key, ids, t);
  const after = new Set(next.points[key]?.map((x) => x.id) ?? []);
  const added = [...after].filter((id) => !before.has(id)).length;
  const refused = ids.filter((id) => !after.has(id)).length;
  editor().update((d) => writePointPhotos(d, next));
  if (added) void trackPointPhotoPick(c);
  return { added, refused };
}

/** Take a photo off ONE point (it stays in the case, and on its other points). */
export function unlinkFromPoint(key: string, id: string): void {
  editor().update((d) => writePointPhotos(d, removePointPhoto(d.pointPhotos, key, id)));
}

/**
 * "Which tooth is this photo?" answered. With a tooth, the photo is on the row of that tooth (`toKey`) with the tooth, and off the row it was asked on; without one ("Neither") it stays
 * where it is and is not asked about again. One editor update. Returns false when the photo could not move (the other row already holds the most photos): nothing changed.
 */
export function answerPhotoTooth(fromKey: string, id: string, tooth: string | null, toKey?: string): boolean {
  const c = current();
  let pp = c.pointPhotos;
  if (!tooth) pp = clearPhotoAsk(pp, fromKey, id);
  else if (toKey && toKey !== fromKey) {
    const off = removePointPhoto(pp, fromKey, id);
    if (pointPhotoRoom(off, toKey, id) !== 'ok') return false;
    pp = addPointPhoto(off, toKey, id, tooth);
  } else pp = addPointPhoto(pp, fromKey, id, tooth);
  editor().update((d) => writePointPhotos(d, pp));
  return true;
}

/** The photo's own "Link to a finding…": these are now the points it is on. */
export function setPointsOfPhoto(id: string, keys: readonly string[]): void {
  const c = current();
  const was = new Set(Object.entries(c.pointPhotos?.points ?? {}).filter(([, list]) => list.some((x) => x.id === id)).map(([key]) => key));
  editor().update((d) => writePointPhotos(d, setPhotoPoints(d.pointPhotos, id, keys)));
  if (keys.some((k) => !was.has(k))) void trackPointPhotoPick(c);
}

/** On a case draft: take a photo off every point (it was deleted, or moved to "Don't use"). */
export function dropPointLinksOnDraft(d: CaseRecord, id: string): void {
  if (d.pointPhotos) writePointPhotos(d, unlinkPointPhoto(d.pointPhotos, id));
}

/** The photo was moved to "Don't use": it is not shown anywhere in the diagnosis, so its links go (one editor update). */
export function dropPointLinks(id: string): void {
  if (!current().pointPhotos) return;
  editor().update((d) => dropPointLinksOnDraft(d, id));
}

/**
 * On a case draft, after a list of typed chips changed: a chip that was renamed (`from` -> `to`) takes its photos along, unless the old words are still said by another
 * chip of the case (the same words in the key findings and in the problem list are one point, and the other one still needs them).
 */
export function carryRenameOnDraft(d: CaseRecord, from: string, to: string): void {
  if (!d.pointPhotos && !d.pointKinds && !d.journey?.for) return;
  const still = d.findings.some((f) => sameChip(f.text, from)) || Object.values(d.problem).some((list) => list.some((tag) => sameChip(tag.text, from)));
  if (still) return;
  if (d.pointPhotos) writePointPhotos(d, carryPointRename(d.pointPhotos, from, to));
  // the choice of finding or problem belongs to the words too
  if (d.pointKinds) writePointKinds(d, carryKindRename(d.pointKinds, from, to));
  // ...and so does what a step is for
  if (d.journey?.for) writeJourney(d, replaceForKeys(d.journey, new Map([[pointKeyOfChip(from), [pointKeyOfChip(to)]]])));
}
