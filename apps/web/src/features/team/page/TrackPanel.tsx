import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CheckCircle2, Route } from 'lucide-react';
import type { JourneyView } from '@/features/cases/journey';
import { hasPlanChart } from '../view/toothData';
import { ChapterEmpty, ChapterTop } from './Chain';
import type { PageData } from './ctx';
import { YourPartCard } from './NextStep';
import { MouthFold } from './Overview';
import { TeethBadge, stepNameOnly, useCaseTeeth } from './PlanSteps';
import { StageList } from './StageCard';
import { XL_QUERY, useWide } from './useWide';

/**
 * "Next <teeth> <step>" for everyone who has no "Your part" card of their own (the lead, a viewer, a colleague whose stages are done or not this one): the first step still to do in the case, with
 * the teeth it is about as the small badge, and the stage it belongs to. When every step is done, or there are none yet, it says that instead.
 */
function NextLine({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const j: JourneyView = data.view.journey;
  const tt = useCaseTeeth(data);
  const next = j.next;
  const step = next ? j.stages.find((s) => s.id === next.stageId)?.steps.find((s) => s.text === next.text) : undefined;
  // what is printed is the name in the language in use, without the teeth (the badge says them); the step is still found by its stored text
  const name = next ? stepNameOnly(data.say(next.text), step?.teeth ?? [], tt.system) : '';
  const line = next ? name : j.complete ? t('cycle.allDone') : t('team.page.track.noSteps');
  return (
    <div data-next-strip data-testid="track-next" className="flex min-h-[4.5rem] items-center gap-3 rounded-[var(--radius)] border border-accent/40 bg-accent-soft/40 p-3 sm:px-5">
      {j.complete ? <CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden /> : <ArrowRight className="size-5 shrink-0 text-accent-text rtl:rotate-180" aria-hidden />}
      <div className="min-w-0" aria-live="polite">
        {next && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-bold uppercase tracking-wide text-accent-text rtl:normal-case rtl:tracking-normal">
            {t('cycle.nextLabel')}
            {step && step.teeth.length > 0 && <TeethBadge teeth={step.teeth} tt={tt} lang={data.lang} />}
          </div>
        )}
        <div data-next-line className="break-words text-[15px] font-bold text-ink">
          {line}
        </div>
        {next && <div className="mt-0.5 break-words text-[12.5px] text-ink-3">{t('team.page.track.inStage', { stage: next.stageTitle })}</div>}
      </div>
    </div>
  );
}

/** All the steps as one bar: "N of N steps" and the share done. */
function StepsBar({ journey }: { journey: JourneyView }) {
  const { t } = useTranslation();
  if (journey.stepsTotal === 0) return null;
  const pct = journey.stepsDone / journey.stepsTotal;
  const words = t('cycle.stepsBar', { done: journey.stepsDone, total: journey.stepsTotal });
  return (
    <div data-steps-bar>
      <div className="mb-1 flex items-baseline justify-between text-[13.5px] font-semibold text-ink-2 tnum">
        <span>{words}</span>
        <span className="text-ink-3">{Math.round(pct * 100)}%</span>
      </div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={journey.stepsTotal} aria-valuenow={journey.stepsDone} aria-label={words} className="h-2 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full origin-left rounded-full bg-accent transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${pct})` }} />
      </div>
    </div>
  );
}

/**
 * Track, the third chapter: following the treatment. "Your part" (for a colleague who owns stages: the next step with Mark done; for the lead: what waits for him), else what is next for everyone, the
 * bar of all the steps, then every stage as a fold: the stage the work is in is open, a finished one is a single line with its bar. Exactly the permissions the page always had. On a wide PC screen the
 * mouth ("Progress in the mouth") sits beside the stages, as in the case editor.
 */
export function TrackPanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { view, myStages } = data;
  const mineIds = useMemo(() => new Set(myStages.map((s) => s.id)), [myStages]);
  const stages = view.journey.stages;
  const next = view.journey.next;
  // a colleague's own card already says the next step when it is in one of their stages: it is not said twice
  const stripSaysIt = view.viewerRole === 'contributor' && myStages.length > 0 && !!next && mineIds.has(next.stageId);
  const none = view.journey.stepsTotal === 0;
  const xl = useWide(XL_QUERY);
  const beside = xl && (hasPlanChart(data.c.body.widgets) || stages.some((s) => s.teethSteps > 0));
  return (
    <div className="flex flex-col gap-5" data-testid="track-panel">
      <ChapterTop data={data} chapter="track" />
      {none ? (
        <ChapterEmpty testId="track-empty" icon={<Route className="size-7" aria-hidden />} title={t('team.page.track.empty')} body={t('team.page.track.emptyBody')} />
      ) : (
        <div data-track-layout className={beside ? 'grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-start gap-6' : 'flex flex-col gap-5'}>
          <div className="flex min-w-0 flex-col gap-4">
            <YourPartCard data={data} tour={false} />
            <div className="flex flex-col gap-3" data-track-head>
              {!stripSaysIt && <NextLine data={data} />}
              <StepsBar journey={view.journey} />
            </div>
            <StageList data={data} stages={stages} mineIds={mineIds} />
          </div>
          {beside && (
            <div className="min-w-0 xl:sticky xl:top-20">
              <MouthFold data={data} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
