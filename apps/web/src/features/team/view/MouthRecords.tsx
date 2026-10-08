/**
 * The lead's two tooth charts (what is found, and what is planned) as a colleague reads them: the editor's top-view mouth chart and its summary list, both
 * in their read-only form (nothing to press, select or clear). Loaded on demand (the chart drawing is part of the tooth chart's own download).
 *
 * The shared body comes from another device, so it is never trusted: the data goes through the same tolerant readers the editor uses (`parseToothChart`,
 * `parseToothPlan`, `planChartContext`), which turn anything (nothing, an old shape, garbage) into a clean chart and never throw. A chart that holds no
 * tooth is left out; an unexpected failure while drawing leaves a calm line instead of an empty page.
 */
import { Component, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import type { MarkContext } from '@/features/specialties/widgets/teeth/marks';
import { ChartSummary, splitName, type SummaryRow } from '@/features/specialties/widgets/teeth/ChartSummary';
import { MouthChart } from '@/features/specialties/widgets/teeth/MouthChart';
import { parseToothChart, recordedTeeth, summarize, teethChips } from '@/features/specialties/widgets/teeth/model';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan, planTeethChips, summarizePlan } from '@/features/specialties/widgets/teeth/planModel';

const toLang = (l: string): 'en' | 'ar' => (l.startsWith('ar') ? 'ar' : 'en');

class Calm extends Component<{ children: ReactNode; note: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="flex items-center gap-2 text-[13.5px] text-ink-3" role="status">
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        {this.props.note}
      </p>
    ) : (
      this.props.children
    );
  }
}

function ChartBlock({ title, map, summary, testId }: { title: string; map: ReactNode; summary: ReactNode; testId: string }) {
  return (
    <section className="flex flex-col gap-3" data-testid={testId} aria-label={title}>
      <h3 className="text-[14px] font-bold text-ink">{title}</h3>
      <div className="grid gap-4 md:grid-cols-[minmax(0,420px)_minmax(0,1fr)] md:items-start md:gap-6">
        <div className="mx-auto w-full max-w-[460px] rounded-xl border border-line bg-surface-2 p-2 sm:p-3 md:mx-0">{map}</div>
        <div className="min-w-0">{summary}</div>
      </div>
    </section>
  );
}

export default function MouthRecords({ widgets, specialtyId }: { widgets: Record<string, unknown> | undefined; specialtyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const tree = useToothTree(specialtyId);
  const sep = lang === 'ar' ? '، ' : ', ';

  const findings = useMemo(() => parseToothChart(widgets?.teeth, tree), [widgets, tree]);
  const plan = useMemo(() => parseToothPlan(widgets?.teethPlan, tree), [widgets, tree]);
  const ctx = useMemo(() => planChartContext(widgets, plan, 'FDI', 'permanent', tree), [widgets, plan, tree]);

  const found = useMemo(() => summarize(findings, tree), [findings, tree]);
  const foundRows = useMemo<SummaryRow[]>(() => found.map((x) => ({ id: x.status, ...splitName(tree.findings, findings.labels, x.status, lang), teeth: x.teeth, chips: teethChips(findings, x) })), [found, tree, findings, lang]);
  const planned = useMemo(() => summarizePlan(plan, tree), [plan, tree]);
  const plannedRows = useMemo<SummaryRow[]>(
    () => planned.map((x) => ({ id: x.item, ...splitName(tree.plan, plan.labels, x.item, lang), teeth: x.teeth, chips: planTeethChips(plan, x, ctx.system) })),
    [planned, tree, plan, ctx.system, lang],
  );
  const findingMarks = useMemo<MarkContext>(() => ({ tree, labels: findings.labels }), [tree, findings.labels]);
  const planMarks = useMemo<MarkContext>(() => ({ tree, labels: plan.labels }), [tree, plan.labels]);
  const ctxFindingMarks = useMemo<MarkContext>(() => ({ tree, labels: ctx.findings?.labels }), [tree, ctx.findings?.labels]);

  const showFindings = recordedTeeth(findings).length > 0;
  const showPlan = Object.keys(plan.teeth).length > 0;
  if (!showFindings && !showPlan) return null;

  const words = (title: string, rows: readonly SummaryRow[]) => `${title}: ${rows.map((r) => `${r.sub ? `${r.root} · ${r.sub}` : r.root}: ${r.chips.join(sep)}`).join('. ')}`;
  const findingsTitle = t('team.page.records.findingsChart');
  const planTitle = t('team.page.records.planChart');

  return (
    <Calm note={t('team.page.records.chartsFailed')}>
      <div className="flex flex-col gap-6" data-testid="tooth-charts">
        {showFindings && (
          <ChartBlock
            title={findingsTitle}
            testId="chart-findings"
            map={<MouthChart readOnly dentition={findings.dentition} system={findings.system} statusOf={(f) => findings.teeth[f]?.status ?? []} marks={findingMarks} summaryLabel={words(findingsTitle, foundRows)} />}
            summary={<ChartSummary readOnly side="findings" heading={t('widgets.teeth.summary')} rows={foundRows} marks={findingMarks} rowAttr="data-status" />}
          />
        )}
        {showPlan && (
          <ChartBlock
            title={planTitle}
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
                summaryLabel={words(planTitle, plannedRows)}
              />
            }
            summary={<ChartSummary readOnly side="plan" heading={t('toothPlan.summary')} rows={plannedRows} marks={planMarks} rowAttr="data-plan-summary-item" listAttr="data-plan-summary" />}
          />
        )}
      </div>
    </Calm>
  );
}
