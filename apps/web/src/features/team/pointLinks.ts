import type { PointPhotos } from '@/domain/types';
import { chipKey } from '@/lib/chipAlias';
import { isRecordPoint, parsePointPhotos, pointKeyOfChip, POINT_PHOTOS_MAX } from '@/features/cases/pointPhotos';
import { carryRowLinks } from '@/features/cases/rowLinks';
import type { RowRef } from '@/features/cases/toothRows';

/**
 * The photos of the diagnosis points, as they travel inside the sealed shared copy. Pure: no storage, no network, no clock, nothing heavy to import.
 *
 * WHAT TRAVELS is the case's own `PointPhotos` shape (`{ v: 1, points }`) with three differences, all made on the lead's device:
 *  - every key is the point's WORDS (`c:<chipKey(words)>`), never `i:<tool>|<id>`: a colleague has no clinical records to derive the lead's diagnosis from, but he
 *    has the key findings and the problem chips, and a chip is found by its words. A record point is translated to the words the lead's Diagnose screen shows for it.
 *  - a point that has no chip with those words in the shared copy is not sent (a colleague could not show it, and its words would reach him from nowhere else);
 *  - every photo id is the opaque id of the shared manifest (never the lead's local id), and a link to a photo that is not in the manifest is dropped.
 *
 * WHAT IS READ (untrusted: any member holds the key, an older or newer app may have written the body): the same tolerant `parsePointPhotos` clamps (40 photos on a point,
 * 8 points on a photo, 400 points, key length), then only `c:` keys, only photos that are in the manifest, re-clamped, and nothing when nothing is left.
 */

/** The words of each diagnosis point of the lead's case (`DiagnosisPoint.key` to its text), as worked out on the lead's device (`lead/pointWords.ts`). */
export type PointWords = ReadonlyMap<string, string>;

/**
 * The tooth rows of the lead's diagnosis behind a `PointWords`, kept beside it (set by `lead/pointWords.ts`): the links stored under a row that is gone (an option that used to be one row) are
 * carried to the rows that hold its teeth before the words are looked up, so the photos of an older case reach colleagues row by row. A plain map (a test) has none.
 */
const rowsOfWords = new WeakMap<PointWords, readonly RowRef[]>();
export const withRows = (words: PointWords, rows: readonly RowRef[]): PointWords => (rowsOfWords.set(words, rows), words);
function carried(pp: PointPhotos | undefined, words: PointWords): PointPhotos | undefined {
  const rows = rowsOfWords.get(words);
  return (rows && carryRowLinks({ pointPhotos: pp }, rows, { at: 0 })?.pointPhotos) || pp;
}

/** The links of the case that can reach colleagues: the points the lead's diagnosis lists (`words` has them). Local photo ids, in the order of the links. */
export function linkedLocalIds(pp: PointPhotos | undefined, words: PointWords | undefined): string[] {
  const parsed = parsePointPhotos(words ? carried(pp, words) : pp);
  if (!parsed || !words) return [];
  const out = new Set<string>();
  for (const [key, list] of Object.entries(parsed.points)) if (words.has(key)) for (const x of list) out.add(x.id);
  return [...out];
}

/**
 * The links for the shared copy (see the header). `idOf`: the lead's local photo id to the manifest's opaque id (only photos that are in the manifest);
 * `bodyWords`: the `chipKey` of every key finding and problem chip of the shared copy. Undefined when nothing is left to share.
 */
export function sharedPointPhotos(pp: PointPhotos | undefined, words: PointWords | undefined, idOf: ReadonlyMap<string, string>, bodyWords: ReadonlySet<string>): PointPhotos | undefined {
  const parsed = parsePointPhotos(words ? carried(pp, words) : pp);
  if (!parsed || !words) return undefined;
  const merged: Record<string, Array<{ id: string; t?: string }>> = {};
  for (const [key, list] of Object.entries(parsed.points)) {
    const text = words.get(key);
    if (text === undefined || !bodyWords.has(chipKey(text))) continue;
    const to = pointKeyOfChip(text);
    const into = (merged[to] ??= []);
    for (const x of list) {
      const id = idOf.get(x.id);
      if (!id || into.some((m) => m.id === id) || into.length >= POINT_PHOTOS_MAX) continue;
      into.push({ id, ...(x.t ? { t: x.t } : {}) });
    }
    if (!into.length) delete merged[to];
  }
  // One more pass through the reader: the same limits (8 points on a photo, 400 points) hold for what is written as for what is read.
  const out = parsePointPhotos({ v: 1, points: merged });
  return out && Object.keys(out.points).length ? out : undefined;
}

/** The links read from a shared copy: clamped, only the points of words, only photos of the manifest (`ids`). Undefined when nothing usable is left. */
export function readPointPhotos(raw: unknown, ids: ReadonlySet<string>): PointPhotos | undefined {
  const parsed = parsePointPhotos(raw);
  if (!parsed) return undefined;
  const points: PointPhotos['points'] = {};
  for (const [key, list] of Object.entries(parsed.points)) {
    if (isRecordPoint(key)) continue;
    const kept = list.filter((x) => ids.has(x.id));
    if (kept.length) points[key] = kept;
  }
  const out = parsePointPhotos({ v: 1, points });
  return out && Object.keys(out.points).length ? out : undefined;
}
