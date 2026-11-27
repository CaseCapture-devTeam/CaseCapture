import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { SectionTitle, cx } from '@/ui/primitives';
import { useCycleView } from '../cycle/useCycleView';
import { ChapterHelp } from './ChapterHelp';
import { readProtoClean } from '@/app/diagnoseProto';

export type Chapter = 'diagnose' | 'plan' | 'track';
const CHAPTERS: readonly Chapter[] = ['diagnose', 'plan', 'track'];

/**
 * The top of a chapter of the connected flow: its title with one "?" at the end of the row (the page's guidance is behind it, no sentence under the title), then the chain of the three
 * chapters. Every chapter starts the same way, so the chain is always in the same place.
 */
export function ChapterHeader({ chapter, children }: { chapter: Chapter; children?: ReactNode }) {
  const { t } = useTranslation();
  // PROTOTYPE (clean): the tab already names the chapter, so no second title and no chain
  if (readProtoClean()) return null;
  return (
    <div data-chapter-header className="flex flex-col gap-1">
      <SectionTitle
        title={t(`cycle.${chapter}`)}
        aside={
          <div className="flex items-center gap-2">
            {children}
            <ChapterHelp chapter={chapter} />
          </div>
        }
      />
      <CycleBar current={chapter} />
    </div>
  );
}

/**
 * The chain across the top of the three chapters of the connected flow:  1 Diagnose · N found  →  2 Plan · N planned · N to plan  →  3 Track · N of N steps.
 * Three cards joined by arrows; the one being worked on is filled with the accent and marked `aria-current`. Each card is a link to its chapter.
 * What still needs a plan is said in words with an icon (never colour alone). The cards are three equal columns of a fixed minimum height, so no number can move
 * anything. On a phone the same chain is smaller: the Plan card then shows only what is still to plan (when something is) and the arrows shrink.
 */
export function CycleBar({ current }: { current: Chapter }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const n = useCycleView()?.chain;
  if (!c || !n) return null;

  return (
    <nav aria-label={t('cycle.barLabel')} data-cycle-bar>
      <ol className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-x-1 sm:gap-x-2">
        {CHAPTERS.flatMap((chapter, i) => {
          const on = chapter === current;
          const toPlan = chapter === 'plan' && n.toPlan > 0;
          const card = (
            <li key={chapter} className="flex min-w-0">
              <Link
                to={`/cases/${c.id}/${chapter}`}
                aria-current={on ? 'step' : undefined}
                data-chapter={chapter}
                data-current={on ? 'true' : undefined}
                className={cx(
                  'flex min-h-[3.75rem] min-w-0 flex-1 flex-col justify-center gap-1 rounded-xl border px-2 py-2 text-start outline-none transition-colors sm:min-h-[4.75rem] sm:px-4',
                  'focus-visible:ring-[3px] focus-visible:ring-accent/50',
                  on ? 'border-accent bg-accent text-on-accent shadow-sm' : 'border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink',
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-bold sm:gap-2.5 sm:text-[15px]">
                  <span
                    aria-hidden
                    className={cx('grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold sm:size-7 sm:text-[13px]', on ? 'bg-white/25 text-on-accent' : 'bg-surface-2 text-ink-3')}
                  >
                    {i + 1}
                  </span>
                  <span className="truncate">{t(`cycle.${chapter}`)}</span>
                </span>
                <span data-chapter-count className={cx('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-medium tnum sm:ps-[2.375rem] sm:text-[13.5px]', on ? 'text-on-accent' : 'text-ink-3')}>
                  {chapter === 'diagnose' && <span>{t('cycle.found', { count: n.found })}</span>}
                  {chapter === 'plan' && (
                    <>
                      {/* on a phone the warning is the key number: "3 planned" gives way to it while something is not planned */}
                      <span className={cx(toPlan && 'max-sm:hidden')}>{t('cycle.planned', { count: n.planned })}</span>
                      {toPlan && (
                        <span data-to-plan className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-1.5 py-0.5 text-[12px] font-semibold text-warn sm:px-2">
                          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                          {t('cycle.toPlan', { count: n.toPlan })}
                        </span>
                      )}
                    </>
                  )}
                  {chapter === 'track' && <span>{t('cycle.stepsOf', { done: n.stepsDone, total: n.stepsTotal })}</span>}
                </span>
              </Link>
            </li>
          );
          return i < CHAPTERS.length - 1
            ? [card, <li key={`${chapter}-to`} aria-hidden className="grid place-items-center">
                <ChevronRight className="size-4 text-ink-3 sm:size-5 rtl:rotate-180" />
              </li>]
            : [card];
        })}
      </ol>
    </nav>
  );
}
