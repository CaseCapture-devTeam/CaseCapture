import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CheckCircle2, Route } from 'lucide-react';
import type { JourneyView } from '@/features/cases/journey';
import { ChapterEmpty, ChapterTop } from './Chain';
import type { PageData } from './ctx';
import { NextStepStrip } from './NextStep';
import { nameSaysTeeth, teethWords, useCaseTeeth } from './PlanSteps';
import { StageList } from './StageCard';

/**
 * "Next: <step> · tooth 16" for everyone (the editor's Track strip, read-only): the first step still to do in the case, with the teeth it is about when its name does not
 * already say them, and the stage it belongs to. When every step is done, or there are none yet, it says that instead.
 */
function NextLine({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const j: JourneyView = data.view.journey;
  const tt = useCaseTeeth(data);
  const next = j.next;
  const step = next ? j.stages.find((s) => s.id === next.stageId)?.steps.find((s) => s.text === next.text) : undefined;
  // a step made from the plan already has its teeth in its name ("Extraction: 16"): they are not said twice
  // what is printed is the name in the language in use; the step is still found by its stored text
  const name = next ? data.say(next.text) : '';
  const teeth = step?.teeth.length && !nameSaysTeeth(name, step.teeth, tt.system) ? teethWords(step.teeth, { ...tt, lang: data.lang }) : null;
  const line = next ? (teeth ? (teeth.group ? t('cycle.nextLineGroup', { step: name, group: teeth.text }) : t(step!.teeth.length > 1 ? 'cycle.nextLineMany' : 'cycle.nextLine', { step: name, teeth: `⁦${teeth.text}⁩` })) : name) : j.complete ? t('cycle.allDone') : t('team.page.track.noSteps');
  return (
    <div data-next-strip data-testid="track-next" className="flex min-h-[4.5rem] items-center gap-3 rounded-2xl border border-accent/40 bg-accent-soft/50 p-3 sm:px-4">
      {j.complete ? <CheckCircle2 className="size-5 shrink-0 text-ok" aria-hidden /> : <ArrowRight className="size-5 shrink-0 text-accent-text rtl:rotate-180" aria-hidden />}
      <div className="min-w-0" aria-live="polite">
        {next && <div className="text-[11.5px] font-bold uppercase tracking-wide text-accent-text">{t('cycle.nextLabel')}</div>}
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
 * Track, the third chapter: following the treatment. What is next (and, for a colleague who owns stages, their own "Your next step · Mark done"), the bar of all the
 * steps, then every stage as a card: its steps to tick (for those who may), the stage's pictures, comments and suggestions. Exactly the permissions the page always had.
 */
export function TrackPanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { view, myStages } = data;
  const mineIds = useMemo(() => new Set(myStages.map((s) => s.id)), [myStages]);
  const stages = view.journey.stages;
  const next = view.journey.next;
  // a colleague's own strip already says the next step when it is in one of their stages: it is not said twice
  const stripSaysIt = view.viewerRole === 'contributor' && myStages.length > 0 && !!next && mineIds.has(next.stageId);
  const none = view.journey.stepsTotal === 0;
  return (
    <div className="flex flex-col gap-5" data-testid="track-panel">
      <ChapterTop data={data} chapter="track" />
      {none ? (
        <ChapterEmpty testId="track-empty" icon={<Route className="size-7" aria-hidden />} title={t('team.page.track.empty')} body={t('team.page.track.emptyBody')} />
      ) : (
        <div className="flex flex-col gap-3" data-track-head>
          {view.viewerRole === 'contributor' && <NextStepStrip data={data} tour={false} />}
          {!stripSaysIt && <NextLine data={data} />}
          <StepsBar journey={view.journey} />
        </div>
      )}
      <StageList data={data} stages={stages} mineIds={mineIds} />
    </div>
  );
}
