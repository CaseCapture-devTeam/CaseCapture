import { moveItem } from '@/ui/chipReorder';

interface Ordered {
  id: string;
  category: string;
  order: number;
}

/**
 * The new order of ALL the photos of a case after one photo is moved inside its category.
 * `from` and `to` are positions among the photos of `category` (in gallery order). The photos of the category keep the same
 * places among all the photos, only which of them sits in which place changes, so every other category keeps its order.
 * Returns the photo ids in the new gallery order (what `reorderPhotos` takes).
 */
export function reorderWithinCategory(photos: readonly Ordered[], category: string, from: number, to: number): string[] {
  const sorted = [...photos].sort((a, b) => a.order - b.order);
  const places: number[] = [];
  const members: string[] = [];
  sorted.forEach((p, i) => {
    if (p.category !== category) return;
    places.push(i);
    members.push(p.id);
  });
  const moved = moveItem(members, from, to);
  const ids = sorted.map((p) => p.id);
  places.forEach((place, k) => {
    ids[place] = moved[k]!;
  });
  return ids;
}

/**
 * The new order of ALL the photos of a case after the photo `id` is moved into category `to`, at position `slot` among that
 * category's photos (0 = first; a `slot` past the end, or an empty category, means last).
 * Every other photo keeps its place, and so does the moved one as far as it can: it is put at the place nearest to where it stood
 * that still has the right neighbours inside `to`, so a move shifts as few photos as possible (only photos that really changed
 * place get a new stamp when the order is saved). Returns the photo ids in gallery order (what `reorderPhotos` takes).
 */
export function moveToCategory(photos: readonly Ordered[], id: string, to: string, slot: number): string[] {
  const sorted = [...photos].sort((a, b) => a.order - b.order);
  const from = sorted.findIndex((p) => p.id === id);
  if (from < 0) return sorted.map((p) => p.id);
  const rest = sorted.filter((p) => p.id !== id);
  const members: number[] = [];
  rest.forEach((p, i) => {
    if (p.category === to) members.push(i);
  });
  const k = Math.max(0, Math.min(members.length, Math.trunc(slot) || 0));
  // The photo is inserted before rest[at]: after the member that will precede it, before the one that will follow it.
  const lo = k === 0 ? 0 : members[k - 1]! + 1;
  const hi = k === members.length ? rest.length : members[k]!;
  const at = Math.max(lo, Math.min(hi, from));
  const ids = rest.map((p) => p.id);
  ids.splice(at, 0, id);
  return ids;
}
