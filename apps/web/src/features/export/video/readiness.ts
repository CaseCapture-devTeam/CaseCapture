import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { hasFacePhoto, pairOf, selectablePhotos, type PhotoMeta } from '@/features/patientPage/photos';
import { parseJourney } from '@/features/cases/journey';
import { videoMissing } from './storyboard';
import type { VideoMissing } from './types';

/**
 * What a case can make a video of, worked out WITHOUT reading any picture (the video card needs it the moment the export page opens): the before and the after
 * photos (what the dentist chose on the photos step, else the first face / intra-oral / during photo and the first final-result photo), what is missing, and
 * whether a face photo might be in the film (the consent reminder). Small and free of the film's engine on purpose: the export page loads this one, the engine is
 * loaded only when a video is made.
 */
export interface VideoReadiness {
  before: string[];
  after: string[];
  missing: VideoMissing | null;
  /** Every photo the film MAY show (before, after and the step photos): a face among them asks for the consent reminder. */
  candidates: string[];
  hasFace: boolean;
}

export function videoReadiness(c: Pick<CaseRecord, 'beforeIds' | 'afterIds' | 'heroId' | 'journey'>, sp: Specialty, photos: readonly PhotoMeta[]): VideoReadiness {
  const offered = selectablePhotos(c, photos);
  const have = new Set(offered.map((p) => p.id));
  const pair = pairOf(c, sp, offered);
  const pickTwo = (chosen: readonly string[], auto: string | null): string[] => {
    const own = chosen.filter((id) => have.has(id)).slice(0, 2);
    return own.length ? own : auto ? [auto] : [];
  };
  const before = pickTwo(c.beforeIds, pair.before);
  const after = pickTwo(c.afterIds, pair.after);
  const stepIds = Object.values(parseJourney(c.journey)?.photos ?? {}).flatMap((list) => list.filter((x) => have.has(x.id)).map((x) => x.id));
  const candidates = [...new Set([...before, ...after, ...stepIds])];
  return { before, after, missing: videoMissing(before.length > 0, after.length > 0), candidates, hasFace: hasFacePhoto(candidates, sp, offered) };
}
