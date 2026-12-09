/**
 * The lead's two tooth charts (what is found, and what is planned) as a colleague reads them: the editor's top-view mouth chart and its summary list, both
 * in their read-only form (nothing to press, select or clear). Loaded on demand (the chart drawing is part of the tooth chart's own download).
 *
 * The shared body comes from another device, so it is never trusted: the data goes through the same tolerant readers the editor uses (`parseToothChart`,
 * `parseToothPlan`, `planChartContext`), which turn anything (nothing, an old shape, garbage) into a clean chart and never throw. A chart that holds no
 * tooth is left out; an unexpected failure while drawing leaves a calm line instead of an empty page.
 */
import { lazy, Suspense, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { MarkContext } from '@/features/specialties/widgets/teeth/marks';
import { ChartSummary, splitName, type SummaryRow } from '@/features/specialties/widgets/teeth/ChartSummary';
import { MouthChart } from '@/features/specialties/widgets/teeth/MouthChart';
import { hostBadge, rowWaiting, type ChartHost } from '@/features/specialties/widgets/teeth/host';
import { recordedTeeth, summarize, teethChips } from '@/features/specialties/widgets/teeth/model';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { planTeethChips, summarizePlan } from '@/features/specialties/widgets/teeth/planModel';
import { groupTextOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { Calm } from './Calm';
import { CHART_LIMITS, type ChartSide } from '../charts/types';
import { WaitingList } from './BatchLines';
import { useTeamCharts, type ChartsCtx } from './teamCharts';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS, defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

// The editable charts (a colleague the lead allowed) bring the editor's pop-up with them: they load only for that colleague.
const EditableMouth = lazy(() => import('./EditableMouth'));

const toLang = (l: string): 'en' | 'ar' => (l.startsWith('ar') ? 'ar' : 'en');

function ChartBlock({ title, map, summary, testId, extra, quiet }: { title: string; map: ReactNode; summary: ReactNode; testId: string; extra?: ReactNode; quiet?: boolean }) {
  return (
    <section className="flex flex-col gap-3" data-testid={testId} aria-label={title}>
      <h3 className={quiet ? 'sr-only' : 'text-[14px] font-bold text-ink'}>{title}</h3>
      <div className="grid gap-4 md:grid-cols-[minmax(0,420px)_minmax(0,1fr)] md:items-start md:gap-6 xl:[.chart-stacked_&]:grid-cols-1">
        <div className="mx-auto w-full max-w-[460px] rounded-xl border border-line bg-surface-2 p-2 sm:p-3 md:mx-0">{map}</div>
        <div className="min-w-0">{summary}</div>
      </div>
      {extra}
    </section>
  );
}

export interface MouthRecordsProps {
  widgets: Record<string, unknown> | undefined;
  specialtyId: string;
  /** The team page's view of the case: the edits waiting for the lead are drawn (marked), and a colleague who may edit gets the editable charts. */
  team?: ChartsCtx;
  /** Only this chart (the Diagnose chapter draws the findings, the Plan chapter the planned treatment). Both when left out. */
  side?: ChartSide;
  /** The chart sits in a fold that already has its title: the chart's own title is only for screen readers. */
  quiet?: boolean;
}

export default function MouthRecords(props: MouthRecordsProps) {
  const { t } = useTranslation();
  if (props.team?.canEdit)
    return (
      <Suspense fallback={<div role="status" aria-busy aria-label={t('common.loading')} className="h-48 animate-pulse rounded-xl bg-surface-2 motion-reduce:animate-none" />}>
        <EditableMouth widgets={props.widgets} specialtyId={props.specialtyId} ctx={props.team} {...(props.side ? { side: props.side } : {})} {...(props.quiet ? { quiet: true } : {})} />
      </Suspense>
    );
  return <ReadMouth {...props} />;
}

/** The lead's two tooth charts to LOOK at; the edits waiting for the lead (when `team` says so) are drawn as they will look if approved, each marked. */
function ReadMouth({ widgets, specialtyId, team, side, quiet }: MouthRecordsProps) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const tc = useTeamCharts(widgets, specialtyId, team);
  const { tree } = tc;
  const [pref] = useAccountPref('toothNumbering');
  const sep = lang === 'ar' ? '، ' : ', ';

  // Nothing waiting: these are the lead's charts themselves, so the drawing is exactly what it was without a team view.
  const findings = tc.ovF.chart;
  const plan = tc.ovP.chart;
  const shown = useMemo(() => (tc.batches.length ? { ...(widgets ?? {}), teeth: findings, teethPlan: plan } : widgets), [widgets, tc.batches.length, findings, plan]);
  const ctx = useMemo(() => planChartContext(shown, plan, pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), 'permanent', tree), [shown, plan, tree, pref]);
  const hostFor = (waiting: ChartHost['waiting']): ChartHost => ({ system: ctx.system, dentition: ctx.dentition, lang, waiting, words: tc.words });
  const hostF = useMemo(() => hostFor(tc.hostF), [tc.hostF, ctx.system, ctx.dentition, lang, tc.words]); // eslint-disable-line react-hooks/exhaustive-deps -- `hostFor` is made from these
  const hostP = useMemo(() => hostFor(tc.hostP), [tc.hostP, ctx.system, ctx.dentition, lang, tc.words]); // eslint-disable-line react-hooks/exhaustive-deps

  const found = useMemo(() => summarize(findings, tree), [findings, tree]);
  const foundRows = useMemo<SummaryRow[]>(
    () =>
      found.map((x) => {
        const waiting = rowWaiting(hostF, x.status, x.teeth);
        // a whole mouth, an arch or a quarter is said by its name, not tooth by tooth (the same as the editor's chart)
        const group = x.status === 'other' ? null : groupTextOf(x.teeth, findings.dentition, lang);
        return { id: x.status, ...splitName(tree.findings, findings.labels, x.status, lang, true), teeth: x.teeth, chips: teethChips(findings, x), ...(group ? { group } : {}), ...(waiting ? { waiting } : {}) };
      }),
    [found, tree, findings, lang, hostF],
  );
  const planned = useMemo(() => summarizePlan(plan, tree), [plan, tree]);
  const plannedRows = useMemo<SummaryRow[]>(
    () =>
      planned.map((x) => {
        const waiting = rowWaiting(hostP, x.item, x.teeth);
        const group = x.item === 'other' ? null : groupTextOf(x.teeth, ctx.dentition, lang);
        return { id: x.item, ...splitName(tree.plan, plan.labels, x.item, lang), teeth: x.teeth, chips: planTeethChips(plan, x, ctx.system), ...(group ? { group } : {}), ...(waiting ? { waiting } : {}) };
      }),
    [planned, tree, plan, ctx.system, ctx.dentition, lang, hostP],
  );
  const findingMarks = useMemo<MarkContext>(() => ({ tree, labels: findings.labels }), [tree, findings.labels]);
  const planMarks = useMemo<MarkContext>(() => ({ tree, labels: plan.labels }), [tree, plan.labels]);
  const ctxFindingMarks = useMemo<MarkContext>(() => ({ tree, labels: ctx.findings?.labels }), [tree, ctx.findings?.labels]);

  const showFindings = side !== 'plan' && recordedTeeth(findings).length > 0;
  const showPlan = side !== 'findings' && Object.keys(plan.teeth).length > 0;
  if (!showFindings && !showPlan) return null;

  const words = (title: string, rows: readonly SummaryRow[], waiting: ChartHost['waiting']) => {
    const base = `${title}: ${rows.map((r) => `${r.sub ? `${r.root} · ${r.sub}` : r.root}: ${r.group ?? r.chips.join(sep)}`).join('. ')}`;
    const lines = Object.values(waiting ?? {}).map((w) => w.line);
    return lines.length ? `${base}. ${tc.words.waitingTitle}: ${lines.join('. ')}` : base;
  };
  const findingsTitle = t('team.page.records.findingsChart');
  const planTitle = t('team.page.records.planChart');

  return (
    <Calm note={t('team.page.records.chartsFailed')}>
      <div className="flex flex-col gap-6" data-testid="tooth-charts">
        {showFindings && (
          <ChartBlock
            title={findingsTitle}
            quiet={quiet}
            testId="chart-findings"
            map={<MouthChart readOnly dentition={findings.dentition} system={findings.system} statusOf={(f) => findings.teeth[f]?.status ?? []} marks={findingMarks} badgeOf={hostBadge(hostF)} summaryLabel={words(findingsTitle, foundRows, tc.hostF)} />}
            summary={<ChartSummary readOnly side="findings" heading={t('widgets.teeth.summary')} rows={foundRows} marks={findingMarks} rowAttr="data-status" />}
            extra={team && <WaitingList side="findings" batches={tc.waiting} tree={tree} system={findings.system} lang={lang} isLead={team.isLead} viewerId={team.viewerId} />}
          />
        )}
        {showPlan && (
          <ChartBlock
            title={planTitle}
            quiet={quiet}
            testId="chart-plan"
            map={
              <MouthChart
                readOnly
                dentition={ctx.dentition}
                system={ctx.system}
                statusOf={(f) => ctx.findings?.teeth[f]?.status ?? []}
                marks={ctxFindingMarks}
                faded
                planOf={(f) => plan.teeth[f]?.plan ?? []}
                planMarks={planMarks}
                badgeOf={hostBadge(hostP)}
                summaryLabel={words(planTitle, plannedRows, tc.hostP)}
              />
            }
            summary={<ChartSummary readOnly side="plan" heading={t('toothPlan.summary')} rows={plannedRows} marks={planMarks} rowAttr="data-plan-summary-item" listAttr="data-plan-summary" />}
            extra={team && <WaitingList side="plan" batches={tc.waiting} tree={tree} system={ctx.system} lang={lang} isLead={team.isLead} viewerId={team.viewerId} />}
          />
        )}
        {/* the colleague may edit, but the lead has as many edits to answer as the case holds: the charts are for looking until he answers some */}
        {team && team.view.canEditCharts && !team.canEdit && (
          <p className="text-[13px] leading-snug text-ink-3" role="status" data-testid="charts-full">
            {t('team.charts.err.fullNow', { count: CHART_LIMITS.waiting })}
          </p>
        )}
      </div>
    </Calm>
  );
}
