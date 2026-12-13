import { useTranslation } from 'react-i18next';
import { formatNumber } from '../format';
import { per100, type JourneyStep } from '../insightsLogic';

/** One shade per step reached: the stronger the colour, the further the dentist got. The first (signed up only) is neutral. */
export const HUNDRED_SHADES = ['var(--surface-3)', 'color-mix(in oklab, var(--chart-1) 35%, var(--surface))', 'color-mix(in oklab, var(--chart-1) 65%, var(--surface))', 'var(--chart-1)'] as const;

/** The furthest step (0..3) the dentist in square `index` (0..99) reached: the squares are filled from the first one, paid first. */
export function furthestStep(index: number, perHundred: number[]): number {
  for (let step = perHundred.length - 1; step > 0; step--) if (index < (perHundred[step] ?? 0)) return step;
  return 0;
}

/**
 * "Out of every 100 dentists who sign up...": a hundred squares (20 to a row) coloured by the furthest step each one reached, beside the
 * four steps with the number out of 100 big and the real count small.
 */
export function JourneyHundred({ steps, lang }: { steps: JourneyStep[]; lang: string }) {
  const { t } = useTranslation();
  const hundred = per100(steps);
  return (
    <div data-journey="hundred" aria-hidden="true" className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-center">
      <div>
        <p className="m-0 mb-2 text-[13.5px] font-semibold text-ink-2">{t('console.insights.journey.hundredIntro')}</p>
        <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(20, minmax(0, 1fr))' }}>
          {Array.from({ length: 100 }, (_, i) => {
            const level = furthestStep(i, hundred);
            return <span key={i} data-level={level} className="aspect-square rounded-[3px]" style={{ background: HUNDRED_SHADES[level] }} />;
          })}
        </div>
      </div>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {steps.map((step, i) => (
          <li key={step.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
            <span className="size-4 shrink-0 rounded-[3px] border border-line" style={{ background: HUNDRED_SHADES[i] }} />
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-[11.5px] font-bold text-ink-2">{formatNumber(i + 1, lang)}</span>
            <span className="min-w-0 flex-1 text-[13.5px] font-semibold text-ink-2">{t(`console.insights.funnel.${step.id}`)}</span>
            <span className="text-[20px] font-bold leading-none text-ink tnum">{formatNumber(hundred[i] ?? 0, lang)}</span>
            <span className="min-w-[5.5rem] text-end text-[12px] text-ink-3 tnum">{t('console.insights.journey.real', { text: t('console.insights.unit.dentists', { count: step.count, n: formatNumber(step.count, lang) }) })}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
