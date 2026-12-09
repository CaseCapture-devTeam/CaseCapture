/**
 * The story of ONE tooth as a small block: what was found, what is planned, the steps about it (each with its tick or circle) and where the tooth stands.
 * It holds no data of its own: the caller gives it the tooth's entry (`toothJourney`). The editor's chart pop-up reads the entry from the open case and
 * keeps the box the same height while the dentist taps (`keep`); the team page reads it from the shared case and adds the name of the stage under each step (`showStage`).
 */
import { useTranslation } from 'react-i18next';
import { Check, Circle, ClipboardList, Clock, ListChecks, Search } from 'lucide-react';
import type { ToothJourneyEntry } from '@/features/cases/toothJourney';
import { Badge } from '@/ui/primitives';
import { pick, type Lang } from '../schema';

/**
 * `keep`: the box of the editor's pop-up. The row of this chart (Found on the findings chart, Planned on the planning chart) is always there, quietly saying
 * that nothing is recorded yet, and the planning chart's state has a row of its own that is always there too, so a tap that adds the first option changes
 * words and never the number of rows (nothing under the finger moves).
 *
 * `oneLineSteps` (the planning chart of the connected flow, where choosing a treatment makes its step at once): the steps are ONE quiet line that is always there
 * ("Steps: none yet", then the count and the names, cut short on one line), so the step a tap makes never adds height above the choices. The step and its stage are
 * told in the block under the choices.
 */
export function ToothStoryView({
  entry,
  lang,
  keep,
  showStage = false,
  className,
  waiting,
  oneLineSteps = false,
  compact = false,
}: {
  /** PROTOTYPE (simpler pop-up): only what was found and what is planned; the steps and the state are told under the choices. */
  compact?: boolean;
  entry: ToothJourneyEntry;
  lang: Lang;
  keep?: 'found' | 'plan';
  showStage?: boolean;
  className?: string;
  /**
   * The team page: what waits for the lead's approval on this tooth. The row is always there (quietly saying nothing waits), so a change never adds a row under
   * the finger.
   */
  waiting?: { title: string; none: string; text?: string };
  oneLineSteps?: boolean;
}) {
  const { t } = useTranslation();
  const fdi = entry.fdi;
  const text = (list: ToothJourneyEntry['findings']) => list.map((e) => (e.id === 'other' && e.note ? e.note : pick(e.path, lang))).join(lang === 'ar' ? '، ' : ', ');
  const done = entry.steps.filter((s) => s.status === 'done').length;
  const row = 'flex items-start gap-2';
  const mark = 'mt-0.5 size-4 shrink-0 text-ink-3';
  return (
    <div className={className ?? 'flex flex-col gap-1.5 rounded-lg bg-surface-2 p-2.5 text-[13px] text-ink'} data-tooth-story={fdi}>
      {(entry.findings.length > 0 || keep === 'found') && (
        <p className={row}>
          <Search className={mark} aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">{t('widgets.teeth.story.found')}: </span>
            {entry.findings.length ? text(entry.findings) : <span className="text-ink-3">{t('widgets.teeth.story.noneFound')}</span>}
          </span>
        </p>
      )}
      {(entry.plan.length > 0 || keep === 'plan') && (
        <p className={row}>
          <ClipboardList className={mark} aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">{t('widgets.teeth.story.planned')}: </span>
            {entry.plan.length ? text(entry.plan) : <span className="text-ink-3">{t('widgets.teeth.story.nonePlanned')}</span>}
          </span>
        </p>
      )}
      {waiting && (
        <p className={row} data-story-waiting={waiting.text ? '' : undefined}>
          <Clock className={mark} aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">{waiting.title}: </span>
            {waiting.text ? waiting.text : <span className="text-ink-3">{waiting.none}</span>}
          </span>
        </p>
      )}
      {oneLineSteps && !compact && (
        <p className={row} data-story-steps-line>
          <ListChecks className={mark} aria-hidden />
          <span className="min-w-0 flex-1 truncate" title={entry.steps.map((s) => s.stepText).join(', ')}>
            {entry.steps.length ? (
              <>
                <span className="font-semibold">{t('widgets.teeth.story.steps', { done, total: entry.steps.length })}</span> · {entry.steps.map((s) => s.stepText).join(', ')}
              </>
            ) : (
              <span className="text-ink-3">{t('cycle.decide.storyNoSteps')}</span>
            )}
          </span>
        </p>
      )}
      {!oneLineSteps && entry.steps.length > 0 && (
        <div className={row}>
          <ListChecks className={mark} aria-hidden />
          <div className="min-w-0">
            <p className="font-semibold">{t('widgets.teeth.story.steps', { done, total: entry.steps.length })}</p>
            <ul className="mt-1 flex flex-col gap-1">
              {entry.steps.map((s) => (
                <li key={`${s.stageId}|${s.stepKey}`} className="flex items-start gap-1.5 text-ink-2" data-story-step={s.stepKey} data-story-status={s.status}>
                  {s.status === 'done' ? <Check className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden /> : <Circle className="mt-0.5 size-3.5 shrink-0 text-ink-3" aria-hidden />}
                  <span className="sr-only">{t(s.status === 'done' ? 'widgets.teeth.story.stepDone' : 'widgets.teeth.story.stepTodo')}: </span>
                  <span className="min-w-0 break-words">
                    {s.stepText}
                    {showStage && s.stageTitle && <span className="ms-1.5 text-[12px] text-ink-3" data-story-stage>{s.stageTitle}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {!compact && (entry.state !== 'none' || keep === 'plan') && (
        <div className="flex min-h-6 flex-wrap items-center gap-2 pt-0.5" data-story-state={entry.state}>
          <Badge tone={entry.state === 'done' ? 'ok' : entry.state === 'now' ? 'accent' : 'neutral'}>{t(`widgets.teeth.story.state.${entry.state}`)}</Badge>
        </div>
      )}
    </div>
  );
}
