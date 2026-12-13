import type { CaseJourney, PointKinds, PointPhotoRef, PointPhotos, ProblemPlanItem, ProblemPlans } from '@/domain/types';
import { sameChip } from '@/lib/chipAlias';
import { isToothItem, type DiagnosisItem } from './cycle/autoDiagnosis';
import { forKeysOf, replaceForKeys } from './journey';
import { parsePointKinds } from './pointKinds';
import { POINT_PHOTOS_MAX, parsePointPhotos, pointKeyOfItem } from './pointPhotos';
import { parseProblemPlans } from './problemPlans';
import { optionOfRowId, rowIdOfKey, teethOfRowId, type RowRef } from './toothRows';

/**
 * WHEN THE ROWS OF AN OPTION CHANGE, what is linked to them follows. A row of the tooth chart is one option on the teeth chosen together (toothRows.ts); the photos, the finding-or-problem
 * choice and the whole-mouth treatments of a point are stored under the point key of its row. When an option's rows change (an old case whose option on two teeth is now two rows, a
 * tooth added to a row, one taken off, a row split or joined) the links stored under a row that is no longer there are CARRIED to the rows that now hold its teeth. Pure: no React, no
 * storage, no clock (`at` is given). Nothing is ever destroyed: a link with nowhere to go stays stored under its old key, as every passing state does.
 *
 *  - A key that is still a row stays as it is. A key of an older version (`i:teeth|caries.deep`, the option as ONE row) names every tooth of the option; a key with `@` names its teeth;
 *    a key the caller knew as a row a moment ago (`before`) names that row's teeth.
 *  - The rows that hold any of those teeth are where the links go. A photo taken for a tooth goes to the row of that tooth; a photo that names no tooth goes to the only row (or, with
 *    several, to the FIRST one with the mark "Which tooth is this photo?": never guessed, one tap moves it). A photo whose tooth has no row stays where it was.
 *  - The finding-or-problem choice is copied to every one of those rows that has no choice of its own; the treatments are copied to each of them (a tooth treatment only on its own teeth)
 *    and the old key keeps an emptied note, so the move reaches another device (two devices merge per key, see mergeFields.ts).
 *  - A step that was said to be for the old row (`journey.for`) is for every one of those rows from now on.
 */

export interface RowLinks {
  pointPhotos?: PointPhotos;
  pointKinds?: PointKinds;
  problemPlans?: ProblemPlans;
  journey?: CaseJourney;
}

export interface CarryOptions {
  /** When the move is made (the time of the emptied note the old key keeps). */
  at: number;
  /** The rows as they were a moment ago, when the caller knows them: their keys name their teeth exactly. */
  before?: readonly RowRef[];
}

/** The tooth rows of the diagnosis items. */
export const rowRefsOf = (items: readonly DiagnosisItem[]): RowRef[] => items.filter(isToothItem).map((x) => ({ id: x.id, option: x.option, teeth: x.teeth }));

/** The rows (of today) that hold the teeth a row id names: where what was said about that row goes now. `before`: the rows as they were a moment ago (their ids name their teeth exactly). */
export function heirsOf(id: string, rows: readonly RowRef[], before?: ReadonlyMap<string, readonly string[]>): RowRef[] {
  const ofOption = rows.filter((r) => r.option === optionOfRowId(id));
  const named = before?.get(id) ?? teethOfRowId(id) ?? ofOption.flatMap((r) => r.teeth);
  return ofOption.filter((r) => r.teeth.some((f) => named.includes(f)));
}

/** The rows of a moment ago as the `before` map of `heirsOf`. */
export const beforeMapOf = (rows: readonly RowRef[] | undefined): Map<string, readonly string[]> => new Map((rows ?? []).map((r) => [r.id, r.teeth] as const));

const sameItem = (a: ProblemPlanItem, b: ProblemPlanItem): boolean => sameChip(a.row, b.row) && sameChip(a.value, b.value);

/** The links of `c` that name a tooth row that is no longer there, carried to the rows that hold their teeth. The fields that changed (fresh values), or null when nothing moves. */
export function carryRowLinks(c: RowLinks, rows: readonly RowRef[], opts: CarryOptions): RowLinks | null {
  if (!rows.length) return null;
  // (a quick look at the raw keys first: most cases have nothing stored under a tooth row, and this runs on every read of the diagnosis)
  const forKeys = forKeysOf(c.journey);
  const rawKeys = [...Object.keys(c.pointPhotos?.points ?? {}), ...Object.keys(c.pointKinds?.k ?? {}), ...Object.keys(c.problemPlans ?? {}), ...forKeys].filter((k) => rowIdOfKey(k) !== null);
  const ids = new Set(rows.map((r) => r.id));
  if (rawKeys.every((k) => ids.has(rowIdOfKey(k)!))) return null;
  const photos = parsePointPhotos(c.pointPhotos);
  const kinds = parsePointKinds(c.pointKinds);
  const plans = parseProblemPlans(c.problemPlans);
  const stored = new Set<string>();
  for (const k of [...Object.keys(photos?.points ?? {}), ...Object.keys(kinds?.k ?? {}), ...Object.keys(plans ?? {}), ...forKeys]) if (rowIdOfKey(k) !== null) stored.add(k);
  if (!stored.size) return null;

  const beforeTeeth = beforeMapOf(opts.before);
  const keyOf = (r: RowRef) => pointKeyOfItem({ tool: 'teeth', id: r.id });
  let nextPhotos: PointPhotos | undefined;
  let nextKinds: PointKinds | undefined;
  let nextPlans: ProblemPlans | undefined;
  const stepHeirs = new Map<string, string[]>();

  for (const key of [...stored].sort()) {
    const id = rowIdOfKey(key)!;
    if (ids.has(id)) continue;
    const heirs = heirsOf(id, rows, beforeTeeth);
    if (!heirs.length) continue;
    // the steps that were for this row are for the rows that hold its teeth
    if (forKeys.includes(key)) stepHeirs.set(key, heirs.map(keyOf));

    // the photos
    const list = (nextPhotos ?? photos)?.points[key];
    if (list?.length) {
      nextPhotos ??= photos ? { v: 1, points: Object.fromEntries(Object.entries(photos.points).map(([k, v]) => [k, v.map((x) => ({ ...x }))])) } : { v: 1, points: {} };
      const kept: PointPhotoRef[] = [];
      for (const x of list) {
        const heir = x.t ? heirs.find((r) => r.teeth.includes(x.t!)) : heirs[0];
        if (!heir) {
          kept.push(x);
          continue;
        }
        const to = keyOf(heir);
        const into = nextPhotos.points[to] ?? [];
        if (!into.some((y) => y.id === x.id) && into.length < POINT_PHOTOS_MAX) {
          const ask = !x.t && (x.q === true || heirs.length > 1);
          into.push({ id: x.id, ...(x.t ? { t: x.t } : {}), ...(ask ? { q: true as const } : {}) });
          nextPhotos.points[to] = into;
        } else if (!into.some((y) => y.id === x.id)) kept.push(x);
      }
      if (kept.length) nextPhotos.points[key] = kept;
      else delete nextPhotos.points[key];
    }

    // the finding-or-problem choice
    const kind = (nextKinds ?? kinds)?.k[key];
    if (kind) {
      nextKinds ??= { v: 1, k: { ...(kinds?.k ?? {}) } };
      for (const r of heirs) if (!(keyOf(r) in nextKinds.k)) nextKinds.k[keyOf(r)] = kind;
      delete nextKinds.k[key];
    }

    // the treatments of the problem (a whole-mouth treatment chosen from the tooth's pop-up)
    const plan = (nextPlans ?? plans)?.[key];
    if (plan?.items.length) {
      nextPlans ??= { ...(plans ?? {}) };
      for (const r of heirs) {
        const to = keyOf(r);
        const have = nextPlans[to];
        const items = [...(have?.items ?? [])];
        for (const i of plan.items) {
          const mine: ProblemPlanItem | null = i.item && i.teeth ? (i.teeth.some((f) => r.teeth.includes(f)) ? { ...i, teeth: i.teeth.filter((f) => r.teeth.includes(f)) } : null) : { ...i };
          if (mine && !items.some((x) => sameItem(x, mine))) items.push(mine);
        }
        nextPlans[to] = { items, at: Math.max(have?.at ?? 0, plan.at), ...((have?.label ?? plan.label) ? { label: (have?.label ?? plan.label)! } : {}), ...((have?.group ?? plan.group) ? { group: (have?.group ?? plan.group)! } : {}) };
      }
      nextPlans[key] = { items: [], at: opts.at };
    } else if (plan?.skip) {
      // "Not treating this" was said for the row as it was: it holds for the rows that hold its teeth
      nextPlans ??= { ...(plans ?? {}) };
      for (const r of heirs) {
        const to = keyOf(r);
        const have = nextPlans[to];
        if (!have) nextPlans[to] = { items: [], at: plan.at, skip: true };
      }
      nextPlans[key] = { items: [], at: opts.at };
    }
  }

  // (a photo that had nowhere to go leaves the value as it was: nothing to save)
  if (nextPhotos && JSON.stringify(nextPhotos) === JSON.stringify(photos)) nextPhotos = undefined;
  const nextJourney = stepHeirs.size ? replaceForKeys(c.journey, stepHeirs) : undefined;
  if (!nextPhotos && !nextKinds && !nextPlans && !nextJourney) return null;
  const out: RowLinks = {};
  if (nextJourney) out.journey = nextJourney;
  if (nextPhotos) out.pointPhotos = nextPhotos;
  if (nextKinds) out.pointKinds = nextKinds;
  if (nextPlans) out.problemPlans = nextPlans;
  return out;
}

/** The case's links as `carryRowLinks` would carry them, for a reader that does not save (the same objects when nothing moves). `at` is the time of the notes of a move that is never stored. */
export function withRowLinks<T extends RowLinks>(c: T, items: readonly DiagnosisItem[]): T {
  const moved = carryRowLinks(c, rowRefsOf(items), { at: 0 });
  if (!moved) return c;
  return { ...c, ...(moved.pointPhotos ? { pointPhotos: moved.pointPhotos } : {}), ...(moved.pointKinds ? { pointKinds: moved.pointKinds } : {}), ...(moved.problemPlans ? { problemPlans: moved.problemPlans } : {}), ...(moved.journey ? { journey: moved.journey } : {}) } as T;
}

