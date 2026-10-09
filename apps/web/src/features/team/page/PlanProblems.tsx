import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ProblemRows } from '@/features/cases/cycle/ProblemRows';
import { problemWords } from '@/features/cases/cycle/problemWords';
import { Card } from '@/ui/primitives';
import type { PageData } from './ctx';
import { useCaseTeeth } from './PlanSteps';

/**
 * "Problems and their treatment" (each problem on a tooth beside the treatment planned for it), read only: the editor's own rows (`ProblemRows`, with no buttons), the
 * problems that are not tied to a tooth as chips, and the coverage line ("3 of 4 problems have a treatment"). The numbers are the page's (`data.cycle`: the lead's shared
 * copy with the approved chart edits, so a tooth a colleague added that still waits for the lead counts as not planned until he answers). Nothing is drawn while no problem
 * was found: the Diagnose chapter says so.
 */
export function PlanProblems({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const titleId = useId();
  const tt = useCaseTeeth(data);
  const { lang } = data;
  const words = useMemo(() => problemWords({ t, lang, system: tt.system, dentition: tt.dentition }), [t, lang, tt.system, tt.dentition]);
  const { rows, planned, toPlan } = data.cycle.coverage;
  if (rows.length === 0) return null;
  const linked = rows.filter((r) => r.status);
  const other = rows.filter((r) => !r.status);
  const total = planned + toPlan;

  return (
    <Card as="section" aria-labelledby={titleId} data-testid="plan-problems" data-problems-treatment className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
      <div>
        <h3 id={titleId} className="text-[16px] font-bold text-ink">
          {t('cycle.problemsTitle')}
        </h3>
        <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.problemsHint')}</p>
      </div>
      {linked.length > 0 && <ProblemRows rows={linked} words={words} />}
      {other.length > 0 && (
        <div data-other-problems className="flex flex-col gap-1.5">
          <h4 className="text-[12.5px] font-semibold text-ink-3">{t('cycle.otherProblems')}</h4>
          <ul className="flex flex-wrap gap-1.5">
            {other.map((row) => (
              <li key={row.id} data-problem-row={row.id} data-status="no-teeth" className="rounded-full bg-surface-2 px-3 py-1 text-[13px] font-medium text-ink-2">
                {row.text}
              </li>
            ))}
          </ul>
          <p className="text-[12px] text-ink-3">{t('cycle.otherProblemsHint')}</p>
        </div>
      )}
      {total > 0 && (
        <div data-coverage className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-3">
          <span className="text-[13.5px] font-semibold text-ink-2 tnum">{t('cycle.coverage', { done: planned, total })}</span>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={planned}
            aria-label={t('cycle.coverage', { done: planned, total })}
            className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-surface-3"
          >
            <div className="h-full origin-left rounded-full bg-accent transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${planned / total})` }} />
          </div>
        </div>
      )}
    </Card>
  );
}
