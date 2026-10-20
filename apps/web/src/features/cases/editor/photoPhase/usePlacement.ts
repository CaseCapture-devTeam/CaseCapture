import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { placePhotos } from '@/features/photos/service';
import { newVisit, visitsOf, type Place, type VisitInfo } from '@/features/photos/phase/phases';
import { stepDays } from '@/features/photos/phase/stepNames';
import { uid } from '@/lib/text';
import { toast } from '@/ui/overlays';
import { usePhaseWords } from './words';

/** The name of a place, in the words of the app. */
export type PlaceNamer = (place: Place, visits: readonly VisitInfo[]) => string;

/**
 * Where photos can be placed in the open case: its visits (with the default name of each, the step ticked that day), and the moves. A move writes the photos (with new stamps, so it travels
 * to the dentist's other devices) and reads them again; "New visit" makes the visit in the case first, dated the day of the photo (else today).
 */
export function usePlacement() {
  const { t } = useTranslation();
  const words = usePhaseWords();
  const c = useEditor((s) => s.c)!;
  const photos = useEditor((s) => s.photos);
  const days = useMemo(() => stepDays(c, getSpecialty(c.specialty)), [c]);
  const visits = useMemo(() => visitsOf(c, photos, days.names), [c, photos, days.names]);

  const nameOf: PlaceNamer = (place, list) =>
    place.phase === 's' ? t('photoPhase.startRecords') : place.phase === 'f' ? t('photoPhase.finalRecords') : words.visitTitle(list.find((v) => v.id === place.visit) ?? { n: list.length + 2, label: '' });

  /** Move photos to a place and tell the dentist. */
  const move = async (list: readonly PhotoRecord[], place: Place, opts: { quiet?: boolean } = {}): Promise<void> => {
    await placePhotos(list.map((p) => ({ id: p.id, place })));
    await useEditor.getState().refreshPhotos();
    if (!opts.quiet) {
      const fresh = visitsOf(useEditor.getState().c!, useEditor.getState().photos, days.names);
      toast(list.length === 1 ? t('photoPhase.moved', { place: nameOf(place, fresh) }) : t('photoPhase.placed', { count: list.length, place: nameOf(place, fresh) }));
    }
  };

  /** Make a visit and move the photos into it. */
  const moveToNewVisit = async (list: readonly PhotoRecord[], opts: { quiet?: boolean } = {}): Promise<void> => {
    const visit = newVisit(uid(), list.map((p) => p.takenAt).find((x): x is number => typeof x === 'number'), Date.now());
    useEditor.getState().update((d) => {
      d.visits = [...(d.visits ?? []), visit];
    });
    await move(list, { phase: 'd', visit: visit.id }, opts);
  };

  return { visits, move, moveToNewVisit, nameOf, days };
}
