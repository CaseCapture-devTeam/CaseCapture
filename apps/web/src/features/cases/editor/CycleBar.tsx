import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { cx } from '@/ui/primitives';
import { useCycleView } from '../cycle/useCycleView';

export type Chapter = 'diagnose' | 'plan' | 'track';
const CHAPTERS: readonly Chapter[] = ['diagnose', 'plan', 'track'];

/**
 * The line across the top of the three chapters of the connected flow:  1 Diagnose · N found  →  2 Plan · N planned · N to plan  →  3 Track · Steps N of N.
 * Each segment is a link to its chapter; the one being worked on is marked `aria-current`. What still needs a plan is said in words with an icon (never colour alone).
 */
export function CycleBar({ current }: { current: Chapter }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const n = useCycleView()?.chain;
  if (!c || !n) return null;

  return (
    <nav aria-label={t('cycle.barLabel')} data-cycle-bar className="-mt-1">
      <ol className="flex flex-wrap items-stretch gap-x-1 gap-y-2">
        {CHAPTERS.map((chapter, i) => {
          const on = chapter === current;
          const name = t(`cycle.${chapter}`);
          return (
            <li key={chapter} className="flex min-w-0 items-center gap-1 max-sm:w-full sm:flex-1">
              <Link
                to={`/cases/${c.id}/${chapter}`}
                aria-current={on ? 'step' : undefined}
                data-chapter={chapter}
                className={cx(
                  'flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-xl border px-3 py-1.5 text-start outline-none transition-colors',
                  'focus-visible:ring-[3px] focus-visible:ring-accent/50',
                  on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink',
                )}
              >
                <span className="flex items-center gap-2 text-[14px] font-bold">
                  <span aria-hidden className={cx('grid size-5 shrink-0 place-items-center rounded-full text-[11.5px] font-bold', on ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-3')}>
                    {i + 1}
                  </span>
                  <span className="truncate">{name}</span>
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 ps-7 text-[12.5px] font-medium text-ink-3 tnum">
                  {chapter === 'diagnose' && <span>{t('cycle.found', { count: n.found })}</span>}
                  {chapter === 'plan' && (
                    <>
                      <span>{t('cycle.planned', { count: n.planned })}</span>
                      {n.toPlan > 0 && (
                        <span data-to-plan className="inline-flex items-center gap-1 font-semibold text-warn">
                          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                          {t('cycle.toPlan', { count: n.toPlan })}
                        </span>
                      )}
                    </>
                  )}
                  {chapter === 'track' && <span>{t('cycle.stepsOf', { done: n.stepsDone, total: n.stepsTotal })}</span>}
                </span>
              </Link>
              {i < CHAPTERS.length - 1 && <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3 max-sm:hidden rtl:rotate-180" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
