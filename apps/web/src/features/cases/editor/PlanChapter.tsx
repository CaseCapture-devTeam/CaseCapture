import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, CircleCheck, ClipboardList, TriangleAlert } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS, toothText } from '@/features/specialties/widgets/teeth/numbering';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import type { CoverageRow } from '../cycle/coverage';
import { useCycleView } from '../cycle/useCycleView';
import { CycleBar } from './CycleBar';
import { JustifyStep } from './JustifyStep';
import { showsPlanChart } from './PlanChartCard';
import { PlanStep } from './PlanStep';

/**
 * The second chapter of the connected flow: what is going to be done. Under the bar of the three chapters: the problems that were found and the treatment planned
 * for each (a problem whose teeth are not all planned is a warning with a button), then the treatment plan as it always was, then "Why this plan" (the reasons,
 * folded away while there are none).
 */
export function PlanChapter() {
  return (
    <div className="flex flex-col gap-6">
      <CycleBar current="plan" />
      <ProblemsAndTreatment />
      <PlanStep />
      <WhyThisPlan />
    </div>
  );
}

/** Scroll to the planning chart (opening it when it is folded away). The chart's own selection cannot be reached from here, so the row says which teeth to tap. */
function goToPlanChart(): void {
  document.querySelector<HTMLElement>('[data-plan-chart="collapsed"] button')?.click();
  window.setTimeout(() => {
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector<HTMLElement>('[data-plan-chart]')?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, 60);
}

function ProblemsAndTreatment() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const view = useCycleView();
  const [pref] = useAccountPref('toothNumbering');
  const [asked, setAsked] = useState<string | null>(null);
  const titleId = useId();
  if (!view) return null;
  const system = planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan), pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI').system;
  const numbered = (teeth: readonly string[]) => `⁦${teeth.map((f) => toothText(f, system)).join(', ')}⁩`;
  const chart = showsPlanChart(sp, c.widgets);
  const { rows } = view.coverage;

  return (
    <Card as="section" aria-labelledby={titleId} data-problems-treatment className="flex flex-col gap-3 p-4 sm:p-5">
      <div>
        <h3 id={titleId} className="text-[16px] font-bold text-ink">
          {t('cycle.problemsTitle')}
        </h3>
        <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.problemsHint')}</p>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={<ClipboardList className="size-6" />} title={t('cycle.problemsEmpty')} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <ProblemRow key={row.id} row={row} numbered={numbered} chart={chart} asked={asked === row.id} onAsk={() => { setAsked(row.id); goToPlanChart(); }} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function ProblemRow({ row, numbered, chart, asked, onAsk }: { row: CoverageRow; numbered: (teeth: readonly string[]) => string; chart: boolean; asked: boolean; onAsk: () => void }) {
  const { t } = useTranslation();
  const open = row.status === 'none' || row.status === 'partly';
  return (
    <li data-problem-row={row.id} data-status={row.status ?? 'no-teeth'} className={cx('flex flex-col gap-1.5 rounded-xl border p-3', open ? 'border-warn/40 bg-warn-soft' : 'border-line bg-surface')}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 break-words text-[14px] font-semibold text-ink">{row.text}</span>
        {row.column && <span className="text-[12px] text-ink-3">{row.column}</span>}
      </div>
      {row.status === 'planned' && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-ink-2">
          <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />
          <span>{row.treatments.join(' · ')}</span>
          <span className="text-ink-3">{t('cycle.stepsCount', { count: row.steps })}</span>
        </p>
      )}
      {open && (
        <div className="flex flex-col gap-1.5">
          <p className="flex flex-wrap items-center gap-x-2 text-[13px] font-semibold text-warn">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            <span>{row.status === 'partly' ? t('cycle.partlyPlanned', { teeth: numbered(row.unplannedTeeth) }) : t('cycle.notPlanned')}</span>
          </p>
          {row.treatments.length > 0 && <p className="text-[13px] text-ink-2">{row.treatments.join(' · ')}</p>}
          {row.suggested && <p className="text-[12.5px] text-ink-3">{t('cycle.usualChoice', { treatment: row.suggested.label })}</p>}
          {chart && (
            <div>
              <Button variant="secondary" size="sm" className="min-h-11" data-plan-it onClick={onAsk}>
                {t('cycle.planIt')}
              </Button>
            </div>
          )}
          {asked && (
            <p role="status" className="text-[12.5px] font-medium text-ink-2">
              {t('cycle.planItHint', { teeth: numbered(row.unplannedTeeth) })}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** "Why this plan": the reasons for each part of the plan (today's Justification step). Folded away while there are none. */
function WhyThisPlan() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const filled = Object.values(c.justify).some((x) => x.trim());
  const [open, setOpen] = useState(filled);
  const id = useId();
  return (
    <Card as="section" data-why-plan className="p-4 sm:p-5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-start outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50"
      >
        <span className="min-w-0">
          <span className="block text-[16px] font-bold text-ink">{t('cycle.why')}</span>
          <span className="block text-[13px] text-ink-3">{t('cycle.whyHint')}</span>
        </span>
        <ChevronDown aria-hidden className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150', open && 'rotate-180')} />
      </button>
      <div id={id} hidden={!open} className="mt-4">
        {open && <JustifyStep embedded />}
      </div>
    </Card>
  );
}
