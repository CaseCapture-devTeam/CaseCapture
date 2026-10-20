import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { parseJourney } from '@/features/cases/journey';
import { phasePair } from '@/features/photos/phase/pairs';

/**
 * Which photos the patient page offers and starts with. Pure, and works on the photo RECORDS (no picture is read): the dialog needs the
 * suggestion before anything is built.
 */

export type PhotoMeta = Pick<PhotoRecord, 'id' | 'category' | 'cover' | 'order'> & Partial<Pick<PhotoRecord, 'phase' | 'composite'>>;

/** The picture a case card shows: the chosen hero photo, else the first photo marked as cover. */
export function coverOf(c: Pick<CaseRecord, 'heroId'>, photos: readonly PhotoMeta[]): PhotoMeta | undefined {
  const sorted = photos.slice().sort((a, b) => a.order - b.order);
  return (c.heroId ? sorted.find((p) => p.id === c.heroId) : undefined) ?? sorted.find((p) => p.cover);
}

/**
 * The before / after pair, picked the way the web page and the story pictures pick it (see `beforeAfterPhotos` in the export context): what the
 * dentist chose on the photos step, else the first face (or intra-oral, or during-treatment) photo as "before" and the first final-result photo as
 * "after". One photo on each side at most.
 */
export function pairOf(c: Pick<CaseRecord, 'beforeIds' | 'afterIds'>, sp: Specialty, photos: readonly PhotoMeta[]): { before: string | null; after: string | null } {
  const sorted = photos.slice().sort((a, b) => a.order - b.order);
  const has = (id: string) => sorted.some((p) => p.id === id);
  const cats = photoCategoriesFor(sp);
  const ofKind = (kind: string) => sorted.filter((p) => cats.find((x) => x.id === p.category)?.kind === kind);
  const chosenBefore = c.beforeIds.find(has);
  // photos placed in a phase: the start records of the lead view and the final photo of the same view
  const phased = phasePair(sorted, cats, sorted.find((p) => p.id === chosenBefore)?.category);
  const autoBefore = phased.before ?? ofKind('face')[0] ?? ofKind('intra')[0] ?? ofKind('during')[0];
  const autoAfter = phased.after ?? ofKind('final')[0];
  return {
    before: chosenBefore ?? autoBefore?.id ?? null,
    after: c.afterIds.find(has) ?? autoAfter?.id ?? null,
  };
}

/** The photos a dentist can put on the page: all of them except those in "Don't use" that nothing names (the export skips those too). */
export function selectablePhotos<P extends PhotoMeta>(c: Pick<CaseRecord, 'heroId' | 'beforeIds' | 'afterIds'>, photos: readonly P[]): P[] {
  const named = new Set<string>([...(c.heroId ? [c.heroId] : []), ...c.beforeIds, ...c.afterIds]);
  return photos.filter((p) => p.category !== 'unused' || p.cover || named.has(p.id)).sort((a, b) => a.order - b.order);
}

/** The ids of the photos on steps that show the step before or after (the ones a new page starts with); the ones taken during a step are not among them. */
export function stepPairIds(c: Pick<CaseRecord, 'journey'>, photos: readonly PhotoMeta[]): string[] {
  const have = new Set(photos.map((p) => p.id));
  return Object.values(parseJourney(c.journey)?.photos ?? {}).flatMap((list) => list.filter((x) => x.r !== 'd' && have.has(x.id)).map((x) => x.id));
}

/** What a NEW page starts with: every photo of the case that the page may show (the ones `selectablePhotos` lists), in the case's photo order. The dentist unticks what the patient should not see. */
export function defaultPhotoIds(c: Pick<CaseRecord, 'heroId' | 'beforeIds' | 'afterIds'>, _sp: Specialty, photos: readonly PhotoMeta[]): string[] {
  return selectablePhotos(c, photos).map((p) => p.id);
}

/** The short list of the photos that matter most: the cover photo, the before / after pair, and the before / after photos of the steps. Used where a LIMIT applies (the team's shared copy), never for the patient page. */
export function suggestedPhotoIds(c: Pick<CaseRecord, 'heroId' | 'beforeIds' | 'afterIds'> & Partial<Pick<CaseRecord, 'journey'>>, sp: Specialty, photos: readonly PhotoMeta[]): string[] {
  const offered = selectablePhotos(c, photos);
  const pair = pairOf(c, sp, offered);
  const ids = [coverOf(c, offered)?.id, pair.before, pair.after, ...stepPairIds(c, offered)].filter((x): x is string => !!x);
  return [...new Set(ids)];
}

/** A face photo can identify the patient without a name, so the dentist is asked before one goes on the page. */
export function hasFacePhoto(ids: readonly string[], sp: Specialty, photos: readonly PhotoMeta[]): boolean {
  // the "Cover / profile photo" group (kind 'profile') is a face picture too
  const face = new Set(photoCategoriesFor(sp).filter((x) => x.kind === 'face' || x.kind === 'profile').map((x) => x.id));
  const chosen = new Set(ids);
  return photos.some((p) => chosen.has(p.id) && face.has(p.category));
}
