import { useEffect, useId, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { CoverageRow } from '@/features/cases/cycle/coverage';
import { keepRowSteady, planTeeth } from '@/features/cases/cycle/askPlan';
import { FindingsFold } from '@/features/cases/cycle/FindingsFold';
import { OtherProblems } from '@/features/cases/cycle/OtherProblems';
import { ProblemRows, type RowWaiting } from '@/features/cases/cycle/ProblemRows';
import { DotsNote } from '@/features/cases/cycle/DotsNote';
import { dotOrder, stepProblems } from '@/features/cases/cycle/stepLinks';
import { problemWords } from '@/features/cases/cycle/problemWords';
import { showsPlanChart } from '@/features/cases/editor/PlanChartCard';
import { askPlanChart, dropPlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { Card } from '@/ui/primitives';
import { rowChoice } from '../charts/planRows';
import { drName } from '../names';
import { useTeamCharts, type ChartsCtx } from '../view/teamCharts';
import type { PageData } from './ctx';
import { useCaseTeeth } from './PlanSteps';

/** How long the lead's request waits for his case's planning chart to be drawn (the editor loads, the chart's code arrives) before it is dropped. */
const LEAD_ASK_MS = 15_000;

/**
 * "Problems and their treatment" (each problem on a tooth beside the treatment planned for it), read only: the editor's own rows (`ProblemRows`, with no buttons), the
 * problems that are not tied to a tooth as chips, and the coverage line ("3 of 4 problems have a treatment"). The numbers are the page's (`data.cycle`: the lead's shared
 * copy with the approved chart edits, so a tooth a colleague added that still waits for the lead counts as not planned until he answers). Nothing is drawn while no problem
 * was found: the Diagnose chapter says so.
 *
 * Guiding the plan, like the editor: a problem without a treatment gets "Choose a treatment", and every row's tooth badge is a button, for
 *  - a colleague who may edit the charts (`team.canEdit`): they open the page's own planning chart's pop-up on the row's teeth (a request addressed to the team page's
 *    chart, see `planChartAsk.ts`); what he chooses goes out as ONE batch when the pop-up closes, waiting for the lead;
 *  - the lead, when his own case is on this device: they take him to the Plan chapter of that case with the pop-up already open on those teeth;
 *  - everyone else: nothing to press, the rows are for reading.
 * A row whose open teeth carry a colleague's addition says so ("Dr Sara chose Implant · waiting for the lead", with a clock) and does not ask again for those teeth.
 */
export function PlanProblems({ data, team }: { data: PageData; team?: ChartsCtx }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const titleId = useId();
  const tt = useCaseTeeth(data);
  const { lang } = data;
  const words = useMemo(() => problemWords({ t, lang, system: tt.system, dentition: tt.dentition }), [t, lang, tt.system, tt.dentition]);
  const tc = useTeamCharts(data.c.body.widgets, data.c.body.specialty, team);
  // a request that nobody took (the page was left, or the chart is gone) must not open a pop-up the next time the chart is drawn
  useEffect(() => () => dropPlanChartAsk('team'), []);
  const colleague = !!team?.canEdit;
  const href = data.editHref('plan');
  const lead = !colleague && !data.c.sample && !!href && !!data.leadCaseId && showsPlanChart(data.c.specialty, data.c.body.widgets);
  const sep = lang === 'ar' ? '، ' : ', ';

  /** What waits for the lead on a row, in words, and which of its open teeth nobody has chosen for yet. */
  const waitingOf = (row: CoverageRow): RowWaiting | undefined => {
    const choice = rowChoice(row, tc.ovP, tc.tree, lang);
    if (!choice) return undefined;
    const onlyMe = choice.who.every((a) => a.userId === data.viewerId);
    const who = choice.who.map((a) => (a.userId === data.viewerId ? t('team.page.plan.you') : drName(a.name, lang))).join(sep);
    const said = t(choice.remaining.length ? 'team.page.plan.choseFor' : 'team.page.plan.chose', {
      context: onlyMe ? 'you' : undefined,
      who,
      what: choice.treatments.join(sep),
      teeth: words.badge(choice.teeth).text,
      interpolation: { escapeValue: false },
    });
    return { text: `${said} · ${t(data.isLead ? 'team.charts.edit.waitingForLead' : 'team.charts.edit.waitingFor')}`, remaining: choice.remaining };
  };
  /** A button of a row: the colleague's own pop-up opens on the teeth, the lead goes to his case with the pop-up asked for. */
  const ask = (row: CoverageRow, teeth: string[], keyboard: boolean) => {
    if (colleague) {
      keepRowSteady(row.id);
      askPlanChart(teeth, { rowId: row.id, keyboard, target: 'team' });
    } else if (href && data.leadCaseId) {
      askPlanChart(teeth, { rowId: row.id, keyboard, target: 'editor', caseId: data.leadCaseId, ttl: LEAD_ASK_MS });
      nav(href);
    }
  };
  const buttons =
    colleague || lead
      ? {
          onPlan: (row: CoverageRow, keyboard: boolean) => {
            const except = rowChoice(row, tc.ovP, tc.tree, lang)?.teeth ?? [];
            const teeth = planTeeth(row, tt.dentition, except);
            ask(row, teeth.length ? teeth : row.teeth, keyboard);
          },
          onOpenTeeth: (row: CoverageRow, keyboard: boolean) => ask(row, row.teeth, keyboard),
        }
      : {};
  const { rows, planned, toPlan } = data.cycle.coverage;
  const order = useMemo(() => dotOrder(rows, stepProblems(data.chainBody, data.view.journey, rows)), [rows, data.chainBody, data.view.journey]);
  if (rows.length === 0) return null;
  const linked = rows.filter((r) => r.kind === 'problem' && r.status);
  const other = rows.filter((r) => r.kind === 'problem' && !r.status);
  const findings = rows.filter((r) => r.kind === 'finding');
  const total = planned + toPlan;

  const pct = total > 0 ? Math.round((planned / total) * 100) : 0;
  const coverageWords = t('cycle.coverage', { done: planned, total });

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="plan-problems-wrap">
      {/* how far the plan covers the problems, on top: the first thing to know about this chapter */}
      {total > 0 && (
        <Card data-coverage className="flex flex-col gap-2 p-4 sm:px-5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[14.5px] font-bold text-ink tnum">{coverageWords}</span>
            <span className="text-[13.5px] font-semibold text-ink-3 tnum">{pct}%</span>
          </div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={planned} aria-label={coverageWords} className="h-2 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full origin-left rounded-full bg-ok-fill transition-transform duration-200 ease-out motion-reduce:transition-none rtl:origin-right" style={{ transform: `scaleX(${planned / total})` }} />
          </div>
        </Card>
      )}
      {linked.length > 0 && (
        <Card as="section" aria-labelledby={titleId} data-testid="plan-problems" data-problems-treatment className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
          <div>
            <h3 id={titleId} className="text-[16px] font-bold text-ink">
              {t('cycle.problemsTitle')}
            </h3>
            <p className="mt-0.5 text-[13px] text-ink-3">{t('cycle.problemsHint')}</p>
          </div>
          <DotsNote show={order.size > 0} />
          <ProblemRows rows={linked} words={words} waitingOf={waitingOf} say={data.sayDerived} order={order} {...buttons} />
        </Card>
      )}
      {other.length > 0 && <OtherProblems rows={other} say={data.sayDerived} interactive={false} order={order} />}
      {findings.length > 0 && (
        <Card className="px-4 pb-1 sm:px-5">
          <FindingsFold rows={findings} say={data.sayDerived} />
        </Card>
      )}
    </div>
  );
}
