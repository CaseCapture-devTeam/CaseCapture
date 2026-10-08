/**
 * The story of ONE tooth as a small block: what was found, what is planned, the steps about it (each with its tick or circle) and where the tooth stands.
 * It holds no data of its own: the caller gives it the tooth's entry (`toothJourney`). The editor's chart pop-up reads the entry from the open case and
 * adds a "Mark finished" control (`stateExtra`); the team page reads it from the shared case and adds the name of the stage under each step (`showStage`).
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Circle, ClipboardList, ListChecks, Search } from 'lucide-react';
import type { ToothJourneyEntry } from '@/features/cases/toothJourney';
import { Badge } from '@/ui/primitives';
import { pick, type Lang } from '../schema';

export function ToothStoryView({ entry, lang, stateExtra, showStage = false, className }: { entry: ToothJourneyEntry; lang: Lang; stateExtra?: (fdi: string) => ReactNode; showStage?: boolean; className?: string }) {
  const { t } = useTranslation();
  const fdi = entry.fdi;
  const text = (list: ToothJourneyEntry['findings']) => list.map((e) => (e.id === 'other' && e.note ? e.note : pick(e.path, lang))).join(lang === 'ar' ? '، ' : ', ');
  const done = entry.steps.filter((s) => s.status === 'done').length;
  const row = 'flex items-start gap-2';
  const mark = 'mt-0.5 size-4 shrink-0 text-ink-3';
  return (
    <div className={className ?? 'flex flex-col gap-1.5 rounded-lg bg-surface-2 p-2.5 text-[13px] text-ink'} data-tooth-story={fdi}>
      {entry.findings.length > 0 && (
        <p className={row}>
          <Search className={mark} aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">{t('widgets.teeth.story.found')}: </span>
            {text(entry.findings)}
          </span>
        </p>
      )}
      {entry.plan.length > 0 && (
        <p className={row}>
          <ClipboardList className={mark} aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold">{t('widgets.teeth.story.planned')}: </span>
            {text(entry.plan)}
          </span>
        </p>
      )}
      {entry.steps.length > 0 && (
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
      {entry.state !== 'none' && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5" data-story-state={entry.state}>
          <Badge tone={entry.state === 'done' ? 'ok' : entry.state === 'now' ? 'accent' : 'neutral'}>{t(`widgets.teeth.story.state.${entry.state}`)}</Badge>
          {stateExtra?.(fdi)}
        </div>
      )}
    </div>
  );
}
