import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CreditCard, FileCheck2, FileOutput, TriangleAlert, UserPlus } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { formatNumber, formatPercent } from '../format';
import { biggestLeak, continueShare, lostAt, ratio, type JourneyStep, type JourneyStepId } from '../insightsLogic';
import { barPercent } from '../ui/BarChart';

export const STEP_ICONS: Record<JourneyStepId, ReactNode> = {
  registered: <UserPlus />,
  created_case: <FileCheck2 />,
  exported: <FileOutput />,
  paid: <CreditCard />,
};

/**
 * The journey as numbered cards, side by side when the box they sit in is 1024 px wide or more (not the screen: the side menu takes room) and stacked below it. Between two cards sits how many went on and how many were
 * lost; the worst connector is marked in red AND says "biggest leak" (colour is never the only signal); the card after it gets a red frame and a warning mark.
 */
export function JourneySteps({ steps, lang }: { steps: JourneyStep[]; lang: string }) {
  const { t } = useTranslation();
  const leak = biggestLeak(steps);
  const top = steps[0]?.count ?? 0;
  const pct = (share: number | null) => (share === null ? '—' : formatPercent(share * 100, lang));
  return (
    <div className="@container">
      <ol aria-hidden="true" data-journey="steps" className="m-0 flex list-none flex-col p-0 @5xl:flex-row @5xl:items-stretch">
        {steps.map((step, i) => {
          const isLeak = i === leak;
          return (
            <li key={step.id} className="contents">
              {i > 0 && (
                <div data-connector={isLeak ? 'leak' : undefined} className="flex flex-col items-center justify-center gap-1 py-2 text-center @5xl:w-[8.5rem] @5xl:shrink-0 @5xl:px-1.5 @5xl:py-0">
                  <span className={cx('inline-flex items-center gap-1 text-[12.5px] font-bold tnum', isLeak ? 'text-danger' : 'text-ink-2')}>
                    <ArrowRight className="size-4 shrink-0 rotate-90 @5xl:rotate-0 @5xl:rtl:rotate-180" aria-hidden />
                    {t('console.insights.journey.continue', { percent: pct(continueShare(steps, i)) })}
                  </span>
                  {/* nothing to say when everybody went on */}
                  {lostAt(steps, i) > 0 && (
                    <span className={cx('rounded-full px-2 py-0.5 text-[11.5px] font-bold tnum', isLeak ? 'bg-danger-soft text-danger' : 'bg-surface-2 text-ink-3')}>
                      {t('console.insights.journey.lost', { n: formatNumber(lostAt(steps, i), lang) })}
                    </span>
                  )}
                  {isLeak && <span className="text-[11.5px] font-bold text-danger">{t('console.insights.journey.leak')}</span>}
                </div>
              )}
              <div data-step={step.id} data-leak={isLeak ? 'true' : undefined} className={cx('flex min-w-0 flex-1 flex-col rounded-[var(--radius)] border bg-surface p-4', isLeak ? 'border-danger' : 'border-line')}>
                <div className="flex items-center gap-2">
                  <span className="grid size-7 place-items-center rounded-full bg-accent text-[12.5px] font-bold text-on-accent">{formatNumber(i + 1, lang)}</span>
                  <span className="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent-text [&>svg]:size-4">{STEP_ICONS[step.id]}</span>
                  {/* The words "biggest leak" sit on the connector just before this card; here the mark alone is enough (and fits a narrow card). */}
                  {isLeak && <TriangleAlert className="ms-auto size-4 text-danger" aria-hidden />}
                </div>
                <div className="mt-3 text-[13.5px] font-semibold text-ink-2">{t(`console.insights.funnel.${step.id}`)}</div>
                <div className="mt-1 text-[30px] font-bold leading-none text-ink tnum">{formatNumber(step.count, lang)}</div>
                <div className="mt-2 text-[12.5px] text-ink-3 tnum">{i === 0 ? t('console.insights.journey.firstSub') : t('console.insights.journey.ofAll', { percent: pct(ratio(step.count, top)) })}</div>
                <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="mt-3 h-1.5 w-full rounded-full rtl:-scale-x-100" focusable="false">
                  <rect width="100" height="6" fill="var(--surface-3)" />
                  <rect width={barPercent(step.count, top)} height="6" fill="var(--chart-1)" />
                </svg>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
