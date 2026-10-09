import { Suspense, lazy } from 'react';
import { useTranslation } from 'react-i18next';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { ColumnsStep } from './ColumnsStep';
import { ChapterHeader } from './CycleBar';
import { JourneyStep } from './JourneyStep';
import { MissingStepsNote } from './MissingSteps';

// the mouth picture (the tooth chart drawing) is fetched when the chapter opens, not with the editor
const ProgressInMouth = lazy(() => import('./ProgressInMouth'));

function MouthLoading() {
  const { t } = useTranslation();
  return (
    <div data-progress-loading role="status" aria-live="polite" className="flex min-h-40 items-center justify-center gap-3 rounded-2xl border border-line bg-surface text-[13px] text-ink-3">
      <span className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
      {t('common.loading')}
    </div>
  );
}

/**
 * The third chapter of the connected flow: following the treatment. From the `xl` width the mouth ("Progress in the mouth") is on the left and the journey on the right (what is next,
 * with one tap to tick it, then the stages with their steps ticked off); below that it is one column, the journey first. With the owner's journey switch off it is the plain list of phases.
 */
export function TrackStep() {
  const { t } = useTranslation();
  const journeyOn = useGlobalFeatures().journey;
  return (
    <div className="flex flex-col gap-5">
      <ChapterHeader chapter="track" subtitle={t('cycle.trackSub')} />
      <MissingStepsNote />
      {journeyOn ? (
        <div data-track-layout className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] xl:items-start xl:gap-6">
          {/* what to tick comes first (on a phone it is what matters); from the xl width the mouth sits on the left of it */}
          <div className="min-w-0 xl:col-start-2 xl:row-start-1">
            <JourneyStep mode="track" />
          </div>
          <div className="min-w-0 xl:sticky xl:top-20 xl:col-start-1 xl:row-start-1">
            <Suspense fallback={<MouthLoading />}>
              <ProgressInMouth />
            </Suspense>
          </div>
        </div>
      ) : (
        <ColumnsStep kind="steps" />
      )}
    </div>
  );
}
