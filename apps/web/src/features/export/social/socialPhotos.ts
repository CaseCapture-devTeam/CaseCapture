import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { photoCategoriesFor, type PhotoCategory, type Specialty } from '@/features/specialties/catalog';
import { beforeAfterPhotos, buildPreviewContext } from '../context';

/**
 * Which two photos the picture for social media shows. The case's own before / after pair when it has one (the pair the deck, the web page and the story
 * pictures show: the photos the dentist picked, else the first face / mouth photo and the first final result); otherwise the dentist picks two.
 */

export interface SocialPair {
  beforeId: string | null;
  afterId: string | null;
}

/** The pair the case already has (the same rule as the exports, see `beforeAfterPhotos`). */
export function casePair(c: CaseRecord, sp: Specialty, photos: PhotoRecord[]): SocialPair {
  const ba = beforeAfterPhotos(buildPreviewContext(c, sp, photos));
  return { beforeId: ba.before[0]?.id ?? null, afterId: ba.after[0]?.id ?? null };
}

/** The photos that can be picked (a photo in "Don't use" is not offered, as in every picker). */
export function pickablePhotos(photos: readonly PhotoRecord[], cats: readonly PhotoCategory[]): PhotoRecord[] {
  const known = new Set(cats.filter((c) => c.id !== 'unused').map((c) => c.id));
  return photos.filter((p) => known.has(p.category));
}

/** What is chosen: the dentist's own pick for a place, else the case's pair, and only photos that still exist. */
export function chosenPair(pair: SocialPair, picks: { before?: string; after?: string }, photos: readonly Pick<PhotoRecord, 'id'>[]): SocialPair {
  const has = (id: string | null | undefined): id is string => !!id && photos.some((p) => p.id === id);
  const before = has(picks.before) ? picks.before : has(pair.beforeId) ? pair.beforeId : null;
  const after = has(picks.after) ? picks.after : has(pair.afterId) ? pair.afterId : null;
  return { beforeId: before, afterId: after };
}

/** Why the picture cannot be made yet. `none` = it can. */
export type SocialNeed = 'none' | 'photos' | 'pick' | 'same';

/** `photos`: the case holds fewer than two photos to use; `pick`: a place has no photo; `same`: both places hold the same photo. */
export function socialNeed(pair: SocialPair, pickable: number): SocialNeed {
  if (pickable < 2) return 'photos';
  if (!pair.beforeId || !pair.afterId) return 'pick';
  if (pair.beforeId === pair.afterId) return 'same';
  return 'none';
}

/** Does either photo show the patient's face? The categories the share link checks (the face photos), and the cover / profile portrait as well. */
export function showsFace(ids: readonly (string | null)[], photos: readonly Pick<PhotoRecord, 'id' | 'category'>[], sp: Specialty): boolean {
  const faces = new Set(photoCategoriesFor(sp).filter((c) => c.kind === 'face' || c.kind === 'profile').map((c) => c.id));
  return ids.some((id) => !!id && photos.some((p) => p.id === id && faces.has(p.category)));
}
