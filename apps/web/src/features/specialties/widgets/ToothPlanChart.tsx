/**
 * The planned-treatment tooth chart (`teethPlan`), inside the Treatment plan step: the same mouth seen from above as the findings chart, with
 * today's findings faded underneath and the plan drawn on top. Tap a tooth and a pop-up opens at once with the treatments to plan (see
 * teeth/ToothPopup.tsx); Shift / Ctrl + click, "Add more teeth", a drag, the quarter buttons and Whole mouth / Upper / Lower select several.
 *
 * Numbering and dentition are not stored here: they follow the tooth chart of the same case (or the dentist's saved numbering
 * preference when the case has none). Every change goes into the case through `commitPlanChart`, which also keeps the plan chips
 * this chart added to the Treatment plan in step with it, in one undoable update (see teeth/planSuggest.ts).
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, X } from 'lucide-react';
import { rootOf } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { trackClinicalWidget } from '@/features/sync/caseEvents';
import { Button, Segmented, cx } from '@/ui/primitives';
import { confirmDialog } from '@/ui/overlays';
import type { WidgetEditorProps } from './tool';
import { pick, type Lang } from './schema';
import { useNumberingPreference } from './ToothChart';
import { type ChartPanelProps } from './teeth/ChartPanel';
import { ToothStateControl } from '@/features/cases/editor/ToothStateControl';
import { toothJourney } from '@/features/cases/toothJourney';
import { useJourneyView } from '@/features/cases/useJourneyView';
import { QuickSelect, scopeOf } from './teeth/QuickSelect';
import { PrimsSvg } from './teeth/ToothSvg';
import { MouthChart } from './teeth/MouthChart';
import { ToothPopup } from './teeth/ToothPopup';
import { useChartPopup } from './teeth/useChartPopup';
import { mouthRows } from './teeth/mouthMap';
import type { MarkContext } from './teeth/marks';
import { pathOf } from './teeth/model';
import { DENTITIONS, toothText, type Dentition } from './teeth/numbering';
import { useToothTree } from './teeth/options.store';
import { PLAN_SCREEN, planLegendPrims } from './teeth/planArt';
import { planChartContext } from './teeth/planContext';
import {
  clearPlanChart,
  FINDING_TO_PLAN,
  PLAN_NOTE_MAX,
  applyPlanItem,
  clearPlanTooth,
  hasPlanData,
  parseToothPlan,
  planIdForFinding,
  planItemsFor,
  planPathOf,
  planTeethText,
  setPlanNote,
  summarizePlan,
  teethWithFinding,
  type ToothPlanData,
} from './teeth/planModel';
import { applyPlanChip, commitPlanChart, placePlanChip, planSuggestions, removePlanChip } from './teeth/planSuggest';
import { SuggestionStrip } from './SuggestionStrip';

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

/** A small picture of one planned option for pickers and legends. */
function PlanSwatch({ item, marks, className }: { item: string; marks?: MarkContext; className?: string }) {
  const prims = useMemo(() => planLegendPrims(item, PLAN_SCREEN, marks), [item, marks]);
  return <PrimsSvg prims={prims} className={className} />;
}

/** Beside a tooth's state in the panel: the dentist's own word on whether the tooth is finished (it draws nothing when no case is open). */
const finishedControl = (fdi: string) => <ToothStateControl fdi={fdi} />;

export function ToothPlanChart({ value, onChange, specialty, stateExtra }: WidgetEditorProps<unknown> & Pick<ChartPanelProps, 'stateExtra'>) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const [pref] = useNumberingPreference();
  const widgets = useEditor((s) => s.c?.widgets);
  const caseLang: Lang = useEditor((s) => (s.c?.output?.lang === 'ar' ? 'ar' : 'en'));

  const tree = useToothTree(specialty);
  const plan = useMemo(() => parseToothPlan(value, tree), [value, tree]);
  // Without a tooth chart in the case the dentist picks the dentition here (not stored: it only decides which teeth are drawn).
  const [ownDentition, setOwnDentition] = useState<Dentition>(specialty === 'pedo' ? 'mixed' : 'permanent');
  const hasFindingsChart = !!widgets?.teeth && typeof widgets.teeth === 'object';
  const ctx = useMemo(() => planChartContext(widgets, plan, pref, ownDentition, tree), [widgets, plan, pref, ownDentition, tree]);
  const { findings, system, dentition } = ctx;

  const rows = useMemo(() => mouthRows(dentition), [dentition]);
  const root = useRef<HTMLDivElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const ui = useChartPopup(rows, root);
  const sel = ui.sel;
  /** The treatment planned last in this session (not kept): the pop-up offers it as "Same as last". */
  const [lastApplied, setLastApplied] = useState<string | null>(null);

  const commit = useCallback(
    (next: ToothPlanData, coalesce?: string) => {
      const c = useEditor.getState().c;
      if (!c) {
        onChange(next); // no case open in the editor (a stand-alone form): just hand the data back
        return;
      }
      if (!hasPlanData(plan) && hasPlanData(next)) void trackClinicalWidget(c, 'teethPlan');
      commitPlanChart(next, { lang: caseLang, system, specialtyId: specialty, tree }, coalesce);
    },
    [onChange, plan, caseLang, system, specialty, tree],
  );

  // Where each tooth stands in the treatment (finished / in progress), from the journey of the open case: drawn as a small mark on the tooth.
  const openCase = useEditor((s) => s.c);
  const journeyView = useJourneyView(openCase);
  const progress = useMemo(() => {
    const out = new Map<string, 'done' | 'now'>();
    if (!openCase) return out;
    for (const x of toothJourney(openCase, journeyView ?? { stages: [] }, tree).teeth) if (x.state === 'done' || x.state === 'now') out.set(x.fdi, x.state);
    return out;
  }, [openCase, journeyView, tree]);
  const badgeOf = useCallback((fdi: string) => progress.get(fdi), [progress]);

  const toothLabel = useCallback(
    (fdi: string) => {
      const n = system === 'FDI' ? fdi : `${toothText(fdi, system)} (FDI ${fdi})`;
      const sep = lang === 'ar' ? '، ' : ', ';
      const list = (plan.teeth[fdi]?.plan ?? []).map((i) => pick(planPathOf(tree, plan.labels, i), lang).toLocaleLowerCase(lang)).join(sep);
      const found = (findings?.teeth[fdi]?.status ?? []).map((s) => pick(pathOf(tree, findings?.labels, s), lang).toLocaleLowerCase(lang)).join(sep);
      const state = progress.get(fdi);
      // A finished or in-progress tooth says so after its description (the same words as the state chip of the panel).
      const where = state ? `${sep}${t(`widgets.teeth.story.state.${state}`).toLocaleLowerCase(lang)}` : '';
      if (list && found) return t('toothPlan.toothAriaBoth', { n, found, list }) + where;
      if (list) return t('toothPlan.toothAriaWith', { n, list }) + where;
      if (found) return t('toothPlan.toothAriaFinding', { n, found }) + where;
      return t('toothPlan.toothAria', { n }) + where;
    },
    [system, plan, findings, tree, lang, t, progress],
  );

  const targets = sel.list;
  /** A tap on a treatment: plan it on every selected tooth, or take it off them all when they all have it. */
  const applyToSelected = (item: string) => {
    if (!targets.length) return;
    const everyHas = targets.every((f) => plan.teeth[f]?.plan.includes(item));
    commit(applyPlanItem(plan, targets, item, !everyHas, tree));
    if (!everyHas) setLastApplied(item);
  };
  /** The treatments EVERY selected tooth has planned (for one tooth: its own). */
  const heldByAll = useMemo(() => {
    if (!targets.length) return [];
    return (plan.teeth[targets[0]]?.plan ?? []).filter((id) => targets.every((f) => plan.teeth[f]?.plan.includes(id)));
  }, [targets, plan]);
  const clearSelected = () => {
    commit(targets.reduce((acc, f) => clearPlanTooth(acc, f), plan));
  };
  const one = targets.length === 1 ? targets[0] : null;
  const editNote = (text: string) => {
    if (!one) return;
    commit(setPlanNote(plan, one, text), 'note');
  };

  const summary = useMemo(() => summarizePlan(plan, tree), [plan, tree]);
  const anyData = summary.length > 0;
  const planMarks = useMemo<MarkContext>(() => ({ tree, labels: plan.labels }), [tree, plan.labels]);
  const findingMarks = useMemo<MarkContext>(() => ({ tree, labels: findings?.labels }), [tree, findings?.labels]);
  const { main: mainItems, more: moreItems } = useMemo(() => planItemsFor(specialty, tree), [specialty, tree]);

  // Teeth of the findings chart marked "Extraction planned" (any kind) that are not planned as extractions yet.
  const toCopy = useMemo(() => teethWithFinding(findings, 'extraction').filter((f) => !plan.teeth[f]?.plan.some((p) => rootOf(p) === rootOf(FINDING_TO_PLAN.extraction!))), [findings, plan]);

  const clearAll = async () => {
    const ok = await confirmDialog({ title: t('toothPlan.clearConfirmTitle'), body: t('toothPlan.clearConfirmBody'), confirmLabel: t('toothPlan.clearChart'), danger: true });
    if (ok) {
      ui.clear();
      commit(clearPlanChart(plan));
    }
  };

  const suggested = useMemo(() => planSuggestions(plan, system, caseLang, specialty, tree), [plan, system, caseLang, specialty, tree]);
  const apply = useCallback((_p: unknown, s: (typeof suggested)[number], sp2: Parameters<typeof applyPlanChip>[1]) => applyPlanChip(s, sp2, { lang: caseLang, system, tree }), [caseLang, system, tree]);

  /** Whether the chart shows any faded finding (the legend then explains the faded marks, and only then). */
  const fadedShown = useMemo(() => Object.values(findings?.teeth ?? {}).some((e) => e.status.length > 0), [findings]);
  const scope = scopeOf(rows, sel.selected);
  const pickerSpec = useMemo<ChartPanelProps['picker']>(
    () => ({
      nodes: tree.plan,
      labels: plan.labels,
      main: mainItems,
      more: moreItems,
      last: 'other',
      moreLabel: t('toothPlan.more'),
      fewerLabel: t('toothPlan.fewer'),
      dataAttr: 'data-plan-item',
      swatch: (id) => <PlanSwatch item={id} marks={planMarks} className="h-8 w-5 shrink-0" />,
    }),
    [tree, plan.labels, mainItems, moreItems, planMarks, t],
  );

  const lastOption = lastApplied ? { id: lastApplied, label: pick(planPathOf(tree, plan.labels, lastApplied), lang) } : undefined;

  return (
    <div
      ref={root}
      className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,484px)_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-4"
      data-tooth-plan
    >
      {/* controls (the end column from `lg` on) */}
      <div className="flex flex-col gap-4 lg:col-start-2 lg:row-start-1">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          {!hasFindingsChart && (
            <div className="flex flex-col gap-1">
              <span className="text-[12.5px] font-semibold text-ink-3">{t('toothPlan.dentition')}</span>
              <Segmented size="sm" value={dentition} onChange={setOwnDentition} options={DENTITIONS.map((d) => ({ value: d, label: t(`toothPlan.dentitions.${d}`) }))} />
            </div>
          )}
          <QuickSelect rows={rows} selected={sel.selected} onSelect={ui.select} onClear={ui.clear} />
        </div>
        {toCopy.length > 0 && (
          <div>
            <Button
              variant="secondary"
              size="sm"
              icon={<Copy className="size-4" />}
              data-copy-extraction
              onClick={() => {
                // each tooth gets the plan option of its finding: the same branch when the plan tree has it, else the root
                commit(
                  toCopy.reduce((acc, f) => {
                    const ids = (findings?.teeth[f]?.status ?? []).filter((x) => rootOf(x) === rootOf(FINDING_TO_PLAN.extraction!));
                    return ids.reduce((a, id) => applyPlanItem(a, [f], planIdForFinding(id, tree) ?? FINDING_TO_PLAN.extraction!, true, tree), acc);
                  }, plan),
                );
              }}
            >
              {t('toothPlan.copyExtraction', { teeth: toCopy.map((f) => toothText(f, system)).join(', ') })}
            </Button>
          </div>
        )}
      </div>

      {/* the map: the mouth seen from above (the pop-up opens next to it) */}
      <div ref={mapBox} className="mx-auto w-full max-w-[508px] rounded-xl border border-line bg-surface-2 p-2 sm:p-3 lg:col-start-1 lg:row-span-3 lg:row-start-1 lg:mx-0" data-tooth-chart>
        <MouthChart
          dentition={dentition}
          system={system}
          statusOf={(f) => findings?.teeth[f]?.status ?? []}
          marks={findingMarks}
          faded
          planOf={(f) => plan.teeth[f]?.plan ?? []}
          planMarks={planMarks}
          badgeOf={badgeOf}
          selected={sel.selected}
          label={toothLabel}
          onPick={ui.onPick}
          onExtend={sel.extend}
          onRange={ui.onRange}
          quadrants={{ onSelect: ui.select }}
          groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
        />
      </div>

      {/* the pop-up: the story of one tooth, and the treatments to plan on the selected teeth */}
      <ToothPopup
        panel={{
          kind: 'plan',
          teeth: targets,
          lang,
          tree,
          picker: pickerSpec,
          last: lastOption,
          held: heldByAll,
          onToggle: applyToSelected,
          note: one ? { value: plan.teeth[one]?.note ?? '', max: PLAN_NOTE_MAX, onChange: editNote } : undefined,
          canClear: targets.some((f) => !!plan.teeth[f]),
          onClear: clearSelected,
          stateExtra: stateExtra ?? finishedControl,
        }}
        system={system}
        scope={scope}
        rows={rows}
        open={ui.open}
        adding={ui.adding}
        keyboard={ui.keyboard}
        phone={ui.phone}
        anchor={mapBox}
        onClose={ui.close}
        onGo={ui.go}
        onAddMore={ui.startAdding}
        onDoneAdding={ui.doneAdding}
        returnFocus={ui.focusTooth}
      />

      {/* legend and summary */}
      {(summary.length > 0 || fadedShown) && (
        <div className={cx('grid gap-4 lg:col-start-2 lg:row-start-2 lg:grid-cols-1', summary.length > 0 && 'sm:grid-cols-2')}>
          <div>
            <h4 className="mb-2 text-[13px] font-bold text-ink-2">{t('toothPlan.legend')}</h4>
            {summary.length ? (
              <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5" data-plan-legend>
                {summary.map((s) => (
                  <li key={s.item} className="flex items-center gap-2 text-[12.5px] text-ink-2">
                    <PlanSwatch item={s.item} marks={planMarks} className="h-9 w-[22px] shrink-0" />
                    <span className="leading-tight">{pick(s.label, lang)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {fadedShown && <p className={cx('text-[12.5px] text-ink-3', summary.length > 0 && 'mt-2')}>{t('toothPlan.fadedLegend')}</p>}
          </div>
          {summary.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="text-[13px] font-bold text-ink-2">{t('toothPlan.summary')}</h4>
                {anyData && (
                  <Button variant="ghost" size="sm" icon={<X className="size-4" />} onClick={clearAll}>
                    {t('toothPlan.clearChart')}
                  </Button>
                )}
              </div>
              <ul className="flex flex-col gap-1 text-[13.5px] text-ink" aria-live="polite" data-plan-summary>
                {summary.map((s) => (
                  <li key={s.item} className="flex gap-2" data-plan-summary-item={s.item}>
                    <span className="shrink-0 font-semibold">{pick(s.short, lang)}:</span>
                    <span dir="ltr" className="min-w-0 text-ink-2">
                      {planTeethText(plan, s, system)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* plan chips: "Extraction: 18, 28" → the matching plan row */}
      {suggested.length > 0 && (
        <div className="lg:col-start-2 lg:row-start-3">
        <SuggestionStrip
          suggested={suggested}
          dismissed={plan._dismissed}
          onDismissed={(d) => commit({ ...plan, _dismissed: d })}
          specialty={specialty}
          place={placePlanChip}
          apply={apply}
          remove={removePlanChip}
        />
        </div>
      )}
    </div>
  );
}
