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
