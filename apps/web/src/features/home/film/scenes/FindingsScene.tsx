import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag, ScanSearch } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { MouthChart } from '@/features/specialties/widgets/teeth/MouthChart';
import { mv, PANEL, popFrom, rise, type SceneProps } from './common';

const FIRST_AT = 0;
const SPREAD = 1700;
const CHIPS_AT = 0;
const CHIP_STEP = 260;
const PROBLEMS_AT = 1100;

const NONE: readonly string[] = [];

/** The chart is drawn again only when what it shows changes (a tooth gets its findings), not on every tick of the film's clock. */
const Chart = memo(MouthChart);

/**
 * "The tooth chart fills and the key findings appear": the sample case's own findings are put on its teeth one after another (the app's real read-only chart),
 * then its key findings drop in as chips beside it. A specialty with no tooth chart shows its problem list filling instead.
 */
export function FindingsScene({ set, t, still, gentle, rtl }: SceneProps) {
  const { t: tr } = useTranslation();
  const { findings, keyFindings, problem, dentition } = set.data;
  const teeth = useMemo(() => Object.keys(findings), [findings]);
  const hasChart = teeth.length > 0;
  // each tooth gets its findings at its own moment, in a steady order
  const at = useMemo(() => {
    const m = new Map<string, number>();
    const step = Math.min(160, SPREAD / Math.max(1, teeth.length));
    teeth.forEach((fdi, i) => m.set(fdi, FIRST_AT + i * step));
    return m;
  }, [teeth]);
  // How many teeth have their findings by now. The chart is only asked to draw again when this changes, not on every tick of the clock.
  const shown = teeth.reduce((n, fdi) => n + ((at.get(fdi) ?? Infinity) <= t ? 1 : 0), 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` stands for what `t` changes here
  const statusOf = useCallback((fdi: string): readonly string[] => ((at.get(fdi) ?? Infinity) <= t ? (findings[fdi] ?? NONE) : NONE), [at, findings, shown]);
  const planOf = useCallback(() => NONE, []);
  const chips = keyFindings.slice(0, 4);
  const rows = problem.slice(0, 3);

  const chipList = (
    <div className={cx('flex flex-wrap gap-1.5', hasChart && 'flex-col items-start')}>
      {chips.map((k, i) => {
        const on = t >= CHIPS_AT + i * CHIP_STEP;
        return (
          <span
            key={k.text}
            className={cx('inline-flex max-w-full items-center gap-1 rounded-xl px-2.5 py-1.5 text-[12.5px] font-bold leading-tight', k.flag ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent-text')}
            style={{ ...mv(still, 400, gentle), opacity: on ? 1 : 0, transform: on ? 'scale(1)' : `scale(${popFrom(gentle, 0.6)})` }}
          >
            {k.flag && <Flag className="size-3 shrink-0" aria-hidden />}
            <span className="min-w-0">{k.text}</span>
          </span>
        );
      })}
    </div>
  );

  return (
    <div className={cx(PANEL, 'flex flex-col')} data-scene="findings" dir={rtl ? 'rtl' : 'ltr'}>
      <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-bold text-ink">
        <span className="grid size-6 place-items-center rounded-lg bg-accent-soft text-accent-text">
          <ScanSearch className="size-3.5" aria-hidden />
        </span>
        {tr('home.film.scene.findings')}
      </div>
      {hasChart ? (
        <div className="flex min-h-0 flex-1 items-center gap-3">
          <div className="w-[216px] shrink-0" style={{ direction: 'ltr' }}>
            <Chart readOnly dentition={dentition} system="FDI" statusOf={statusOf} planOf={planOf} summaryLabel={tr('home.film.scene.chartLabel')} className="mx-auto block w-full" />
          </div>
          <div className="min-w-0 flex-1 self-start pt-4">
            <p className="mb-1.5 text-[11.5px] font-bold text-ink-3">{tr('home.film.scene.keyFindings')}</p>
            {chipList}
            <div className="mt-2.5 flex flex-col gap-1" data-part="problem-lines">
              {rows.slice(0, 2).map((r, i) => {
                const on = t >= PROBLEMS_AT + i * 350;
                return (
                  <p key={r.label} className="line-clamp-2 text-[11.5px] font-semibold leading-snug text-ink-2" style={{ ...mv(still, 400, gentle), opacity: on ? 1 : 0, transform: on ? 'none' : `translateY(${rise(gentle, 8)}px)` }}>
                    <span className="text-ink-3">{r.label}: </span>
                    {r.chips[0]}
                  </p>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {rows.map((r, i) => (
              <div key={r.label} className="rounded-xl bg-surface-2 p-2" style={{ ...mv(still, 450, gentle), opacity: t >= FIRST_AT + i * 600 ? 1 : 0, transform: t >= FIRST_AT + i * 600 ? 'none' : `translateY(${rise(gentle, 10)}px)` }}>
                <p className="text-[11px] font-bold text-ink-3">{r.label}</p>
                <p className="mt-0.5 line-clamp-2 text-[12.5px] font-semibold text-ink">{r.chips.join(' · ')}</p>
              </div>
            ))}
          </div>
          <div className="mt-auto">
            <p className="mb-1.5 text-[11.5px] font-bold text-ink-3">{tr('home.film.scene.keyFindings')}</p>
            {chipList}
          </div>
        </>
      )}
    </div>
  );
}
