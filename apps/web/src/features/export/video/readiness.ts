import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { hasFacePhoto, pairOf, selectablePhotos, type PhotoMeta } from '@/features/patientPage/photos';
import type { VideoMissing } from './types';

/**
 * What a case can make a video of, worked out WITHOUT reading any picture (the video card needs it the moment the export page opens): the before and the after
 * photos (what the dentist chose on the photos step, else the first face / intra-oral / during photo and the first final-result photo), what is missing, and
 * whether a face photo might be in the film (the consent reminder). Small and free of the film's engine on purpose: the export page loads this one, the engine is
 * loaded only when a video is made.
 */

/** The most before photos (and the most after photos) the film takes. */
export const MAX_PAIR_PHOTOS = 6;

/** What is missing for the film: it needs at least one before photo and one after photo. `null` = nothing is missing. */
export function videoMissing(hasBefore: boolean, hasAfter: boolean): VideoMissing | null {
  if (hasBefore && hasAfter) return null;
  return !hasBefore && !hasAfter ? 'both' : hasBefore ? 'after' : 'before';
}

export interface VideoReadiness {
  before: string[];
  after: string[];
  missing: VideoMissing | null;
  /** Every photo the film MAY show (any photo of the case that is not in "Don't use"): a face among them asks for the consent reminder. */
  candidates: string[];
  hasFace: boolean;
}

export function videoReadiness(c: Pick<CaseRecord, 'beforeIds' | 'afterIds' | 'heroId'>, sp: Specialty, photos: readonly PhotoMeta[]): VideoReadiness {
  const offered = selectablePhotos(c, photos);
  const have = new Set(offered.map((p) => p.id));
  const pair = pairOf(c, sp, offered);
  const pick = (chosen: readonly string[], auto: string | null): string[] => {
    const own = [...new Set(chosen.filter((id) => have.has(id)))].slice(0, MAX_PAIR_PHOTOS);
    return own.length ? own : auto ? [auto] : [];
  };
  const before = pick(c.beforeIds, pair.before);
  const after = pick(c.afterIds, pair.after);
  const candidates = offered.map((p) => p.id);
  return { before, after, missing: videoMissing(before.length > 0, after.length > 0), candidates, hasFace: hasFacePhoto(candidates, sp, offered) };
}
