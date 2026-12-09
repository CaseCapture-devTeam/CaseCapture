/**
 * The Records tab's two tooth charts for a colleague the lead allowed to edit them: the EDITOR's own charts (the same pop-up, the same suggestions and pickers),
 * with nothing saved by the chart itself. A tap changes only the session's copy of the chart; when the pop-up closes (Done, Escape, a tap elsewhere, leaving the
 * page) what the colleague chose becomes ONE batch (`charts/session.ts`) that shows at once for the whole team as "waiting for the lead".
 *
 * The charts are given a `ChartHost` (see `specialties/widgets/teeth/host.ts`): the case's numbering, the findings under the plan, the tooth story from the
 * team's view, the waiting marks and the line about where the steps will go. Loaded on demand with the rest of the chart drawing.
 */
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudOff } from 'lucide-react';
import { useSession } from '@/features/auth/session';
import { ToothChart } from '@/features/specialties/widgets/ToothChart';
import { ToothPlanChart } from '@/features/specialties/widgets/ToothPlanChart';
import type { ChartHost } from '@/features/specialties/widgets/teeth/host';
import type { ToothChartData } from '@/features/specialties/widgets/teeth/model';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import type { ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { useCaseWords } from '@/features/cases/useCaseWords';
import { toast } from '@/ui/overlays';
import { batchesToAnswer } from '../charts/overlay';
import { sessionDrafts } from '../charts/session';
import { CHART_LIMITS, type ChartSide } from '../charts/types';
import { presetsFor } from '../presets';
import { WaitingList } from './BatchLines';
import { mouthProgress } from './progress';
import { useChartSession } from './useChartSession';
import { useTeamCharts, type ChartsCtx } from './teamCharts';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS, defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

export default function EditableMouth({ widgets, specialtyId, ctx, side: only, quiet = false }: { widgets: Record<string, unknown> | undefined; specialtyId: string; ctx: ChartsCtx; side?: ChartSide; quiet?: boolean }) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  const { lang, view } = ctx;
  const tc = useTeamCharts(widgets, specialtyId, ctx);
  const { tree } = tc;
  const [pref] = useAccountPref('toothNumbering');
  const latestView = useRef(view);
  latestView.current = view;

  /** The pop-up of a chart closed: what was chosen in it becomes one batch (nothing is sent for a session that changed nothing). */
  const send = useCallback(
    (side: ChartSide, base: ToothChartData | ToothPlanData, final: ToothChartData | ToothPlanData) => {
      const drafts = sessionDrafts({
        side,
        tree,
        base,
        final,
        lang,
        ...(side === 'plan' ? { own: { stages: ctx.myStages, presetsOf: (s) => presetsFor(s, ctx.specialty) } } : {}),
      });
      if (!drafts.length) return;
      // The case holds as many waiting edits as it may (another colleague's came in meanwhile): nothing more is sent, and the colleague is told.
      if (batchesToAnswer(latestView.current).length + drafts.length > CHART_LIMITS.waiting) {
        toast(t('team.charts.err.full', { count: CHART_LIMITS.waiting }), { tone: 'error' });
        return;
      }
      for (const d of drafts) void ctx.writeChart?.(d);
    },
    [tree, lang, ctx, t],
  );

  const sf = useChartSession<ToothChartData>(tc.ovF.chart, (b, f) => send('findings', b, f));
  const sp = useChartSession<ToothPlanData>(tc.ovP.chart, (b, f) => send('plan', b, f));
  const vF = sf.value;
  const vP = sp.value;

  // The widgets as the colleague sees them right now: the lead's, with both charts as they will look (plus the open session's choices).
  const shown = useMemo<Record<string, unknown>>(() => ({ ...(widgets ?? {}), teeth: vF, teethPlan: vP }), [widgets, vF, vP]);
  // the story of a tooth prints the steps in the language in use (the dictionary is of the lead's real case, not of the session's copy of the charts)
  const { say } = useCaseWords(ctx.body);
  const prog = useMemo(() => mouthProgress({ widgets: shown, specialty: ctx.body.specialty }, view.journey, tree, say), [shown, ctx.body.specialty, view.journey, tree, say]);
  const planCtx = useMemo(() => planChartContext(shown, vP, pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), 'permanent', tree), [shown, vP, tree, pref]);
  const progress = useMemo(() => {
    const out = new Map<string, 'done' | 'now'>();
    for (const [fdi, e] of prog.byFdi) if (e.state === 'done' || e.state === 'now') out.set(fdi, e.state);
    return out;
  }, [prog]);
  const story = useCallback((fdi: string) => prog.byFdi.get(fdi) ?? null, [prog]);

  const stageLine =
    ctx.myStages.length === 0 ? t('team.charts.edit.stageNone') : ctx.myStages.length === 1 ? t('team.charts.edit.stageOne', { stage: ctx.myStages[0]!.title, interpolation: { escapeValue: false } }) : t('team.charts.edit.stageSome');

  const hostF = useMemo<ChartHost>(
    () => ({ system: vF.system, dentition: vF.dentition, lang, story, waiting: tc.hostF, words: tc.words, onPopup: sf.onPopup }),
    [vF.system, vF.dentition, lang, story, tc.hostF, tc.words, sf.onPopup],
  );
  const hostP = useMemo<ChartHost>(
    () => ({ system: planCtx.system, dentition: planCtx.dentition, lang, widgets: shown, progress, story, waiting: tc.hostP, words: tc.words, onPopup: sp.onPopup, footnote: stageLine }),
    [planCtx.system, planCtx.dentition, lang, shown, progress, story, tc.hostP, tc.words, sp.onPopup, stageLine],
  );

  const findingsTitle = t('team.page.records.findingsChart');
  const planTitle = t('team.page.records.planChart');
  const sys = planCtx.system;

  return (
    <div className="flex flex-col gap-6" data-testid="tooth-charts" data-editable>
      <p className="text-[13.5px] leading-snug text-ink-2" data-testid="charts-intro">
        {t('team.charts.edit.intro')}
      </p>
      {only !== 'plan' && (
        <section className="flex flex-col gap-3" data-testid="chart-findings" aria-label={findingsTitle}>
          <h3 className={quiet ? 'sr-only' : 'text-[14px] font-bold text-ink'}>{findingsTitle}</h3>
          <ToothChart value={vF} onChange={sf.onChange as (v: unknown) => void} specialty={specialtyId} host={hostF} />
          <WaitingList side="findings" batches={tc.waiting} tree={tree} system={sys} lang={lang} isLead={ctx.isLead} viewerId={ctx.viewerId} />
        </section>
      )}
      {only !== 'findings' && (
        <section className="flex flex-col gap-3" data-testid="chart-plan" aria-label={planTitle}>
          <h3 className={quiet ? 'sr-only' : 'text-[14px] font-bold text-ink'}>{planTitle}</h3>
          <ToothPlanChart value={vP} onChange={sp.onChange as (v: unknown) => void} specialty={specialtyId} host={hostP} />
          <WaitingList side="plan" batches={tc.waiting} tree={tree} system={sys} lang={lang} isLead={ctx.isLead} viewerId={ctx.viewerId} />
        </section>
      )}
      {/* below the charts, so a change of connection never moves them */}
      {!online && (
        <p className="flex items-start gap-2 text-[13px] leading-snug text-warn" role="status" data-testid="charts-offline">
          <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('team.charts.edit.offline')}
        </p>
      )}
    </div>
  );
}
