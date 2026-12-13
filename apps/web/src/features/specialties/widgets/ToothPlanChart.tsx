/**
 * The planned-treatment tooth chart (`teethPlan`), inside the Treatment plan step: the same mouth seen from above as the findings chart, with
 * today's findings faded underneath and the plan drawn on top. Tap a tooth and a pop-up opens at once with the treatments to plan (see
 * teeth/ToothPopup.tsx); Shift / Ctrl + click, "Add more teeth", a drag, the quarter buttons and Full mouth / Upper / Lower select several.
 *
 * Numbering and dentition are not stored here: they follow the tooth chart of the same case (or the dentist's saved numbering
 * preference when the case has none). Every change goes into the case through `commitPlanChart`, which also keeps the plan chips
 * this chart added to the Treatment plan in step with it, in one undoable update (see teeth/planSuggest.ts).
 *
 * With the connected flow on (the case editor's own chart, never a host), choosing a treatment decides everything at once: its plan line and its step are written in that same
 * update (nothing is left to pick up), and the pop-up says so under the choices, with the stage of the step and an optional reason (cases/cycle/DecideBlock.tsx).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import { ancestorsOf, optionScope, plainOptionLabel, rootOf, segmentLabel } from '@casecapture/shared';
import { getSpecialty, useEditor } from '@/app/stores';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { findingIdOfRow, linkAnswer, unlinkOption } from '@/features/cases/cycle/answers';
import { optionOfRowId } from '@/features/cases/toothRows';
import { TEETH_TOOL } from '@/features/cases/cycle/autoDiagnosis';
import { chooseMouthNow, removeOtherAsk, type OtherTarget } from '@/features/cases/cycle/otherPlanActions';
import { itemsOf } from '@/features/cases/problemPlans';
import { useDecide } from '@/features/cases/cycle/useDecide';
import { trackClinicalWidget } from '@/features/sync/caseEvents';
import { Button, Segmented } from '@/ui/primitives';
import { confirmDialog } from '@/ui/overlays';
import type { WidgetEditorProps } from './tool';
import { pick, type Lang } from './schema';
import { useNumberingPreference } from './ToothChart';
import { type ChartPanelProps } from './teeth/ChartPanel';
import { toothJourney } from '@/features/cases/toothJourney';
import { useJourneyView } from '@/features/cases/useJourneyView';
import { QuickSelect, scopeOf } from './teeth/QuickSelect';
import { groupTextOf } from './teeth/toothGroups';
import { askVerdict, focusAskingRow, usePlanChartAsk } from './teeth/planChartAsk';
import { MouthChart, OcclusalSwatch } from './teeth/MouthChart';
import { ToothPopup } from './teeth/ToothPopup';
import { ChartSummary, splitName, type SummaryRow } from './teeth/ChartSummary';
import { hostBadge, rowWaiting, useHostPopup, waitingSuffix, type ChartHost } from './teeth/host';
import { ChartsWaitingBar, useEditorWaiting } from '@/features/team/charts/editorWaiting';
import { useChartPopup } from './teeth/useChartPopup';
import { mouthRows } from './teeth/mouthMap';
import { DentitionTabs, useDentitionTabs, type DentitionTab } from './teeth/DentitionTabs';
import { SelectTeethBar } from './teeth/SelectTeethBar';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import type { MarkContext } from './teeth/marks';
import { pathOf } from './teeth/model';
import { DENTITIONS, toothText, type Dentition } from './teeth/numbering';
import { useToothTree } from './teeth/options.store';
import { useToothOptions } from './teeth/mine.store';
import { buildMouthPicks, withoutMouthItems } from './teeth/mouthItems';
import { wholeOf } from './toothOptionsConfig';
import { planChartContext } from './teeth/planContext';
import type { PickerSuggestion } from './teeth/OptionPicker';
import { BRIDGE_PARTS } from './teeth/groups';
import { suggestPlan } from './teeth/smartSuggest';
import { recordUse } from './teeth/usage';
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
  planTeethChips,
  setPlanNote,
  summarizePlan,
  teethWithFinding,
  type ToothPlanData,
} from './teeth/planModel';
import { applyPlanChip, commitPlanChart, placePlanChip, planSuggestions, removePlanChip } from './teeth/planSuggest';
import { SuggestionStrip } from './SuggestionStrip';
import { scrollBehavior } from '@/features/motion/motion';
import { usePopupOnly } from './teeth/popupOnly';

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

export function ToothPlanChart({ value, onChange, specialty, host }: WidgetEditorProps<unknown> & { host?: ChartHost }) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const [editorPref] = useNumberingPreference();
  const editorWidgets = useEditor((s) => s.c?.widgets);
  const editorLang: Lang = useEditor((s) => (s.c?.output?.lang === 'ar' ? 'ar' : 'en'));
  // Outside the case editor (a host: the team page) these come from the host; the editor's store is never read for them.
  const pref = host ? host.system : editorPref;
  const widgets = host ? host.widgets : editorWidgets;
  const caseLang: Lang = host ? host.lang : editorLang;

  const fullTree = useToothTree(specialty);
  // a colleague's chart (the team page) has no whole-mouth treatments: those are the lead's plan lines
  const tree = useMemo(() => (host ? withoutMouthItems(fullTree) : fullTree), [fullTree, host]);
  const plan = useMemo(() => parseToothPlan(value, tree), [value, tree]);
  // Without a tooth chart in the case the dentist picks the dentition here (not stored: it only decides which teeth are drawn).
  const [ownDentition, setOwnDentition] = useState<Dentition>(specialty === 'pedo' ? 'mixed' : 'permanent');
  const fallbackDentition = host ? host.dentition : ownDentition;
  const hasFindingsChart = !!widgets?.teeth && typeof widgets.teeth === 'object';
  const ctx = useMemo(() => planChartContext(widgets, plan, pref, fallbackDentition, tree), [widgets, plan, pref, fallbackDentition, tree]);
  const { findings, system, dentition } = ctx;

  // New design (not on the team page): Adult teeth | Baby teeth, each a full-size chart; a view only, the words and steps keep the case's dentition.
  const tabbed = !host && readDiagnoseProto() !== null;
  const recordedList = useMemo(() => [...new Set([...Object.keys(findings?.teeth ?? {}), ...Object.keys(plan.teeth)])], [findings, plan]);
  const tabs = useDentitionTabs(specialty, recordedList);
  const drawn = tabbed ? tabs.drawn : dentition;
  const rows = useMemo(() => mouthRows(drawn), [drawn]);
  const root = useRef<HTMLDivElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  // Plan → "Choose another treatment": only the pop-up shows (the host keeps the chart out of sight), as the sheet, and the host hears when it closes
  const popupOnly = usePopupOnly();
  const ui = useChartPopup(rows, root, { alwaysSheet: !!popupOnly });
  const wasOpen = useRef(false);
  useEffect(() => {
    if (popupOnly && wasOpen.current && !ui.open) popupOnly.onClosed();
    wasOpen.current = ui.open;
  }, [popupOnly, ui.open]);
  const switchTab = (next: DentitionTab) => {
    if (next === tabs.tab) return;
    // the ticked teeth belong to the tab that was shown; "Select teeth" stays on for the other tab
    if (ui.picking) ui.startPicking();
    else ui.clear();
    tabs.setTab(next);
  };
  useHostPopup(host, ui.open);
  // In the editor: the teeth that a colleague's edit waits on carry a clock (the chart itself is the lead's real one).
  const editorWaiting = useEditorWaiting('plan', plan, tree);
  const marked = useMemo(() => host ?? (editorWaiting ? { waiting: editorWaiting } : undefined), [host, editorWaiting]);
  const sel = ui.sel;

  // A button elsewhere on the page ("Choose a treatment" of a problem, its tooth badge) asks for the pop-up on its teeth (see teeth/planChartAsk.ts). A request is
  // addressed: the chart of the case editor takes the ones for the editor, the chart of a host (the team page) the ones for the team page, and each leaves the others
  // alone. A request made while the chart was folded away or still loading waits until it is here.
  const asked = usePlanChartAsk((a) => a.pending);
  const hosted = !!host;
  /** The connected flow, for the case editor's own chart: treatments write their plan line and step by themselves, and the pop-up shows what they became. */
  const cycleOn = useGlobalFeatures().cycle;
  const auto = !host && cycleOn;
  /** The problem row whose button opened the pop-up: the keyboard goes back to it when the pop-up closes. Any tap in the chart itself ends that. */
  const askedBy = useRef<string | null>(null);
  /** The same row, as state: "Next problem" is worked out from the problem the dentist is on. */
  const [asking, setAsking] = useState<string | null>(null);
  const askRow = useCallback((rowId: string | null) => {
    askedBy.current = rowId;
    setAsking(rowId);
  }, []);
  const { select: selectOn, onPick: pickTooth, onRange: rangeTeeth, focusTooth, sheet } = ui;
  const { follow } = tabs;
  // the pop-up asked for on some teeth: show the tab (adult / baby) that holds them first, so they are never hidden
  const openOn = useCallback<typeof selectOn>(
    (teeth, opts) => {
      if (tabbed) follow(teeth);
      selectOn(teeth, opts);
    },
    [tabbed, follow, selectOn],
  );
  useEffect(() => {
    const verdict = askVerdict(asked, { hosted, caseId: useEditor.getState().c?.id });
    if (!asked || verdict === 'none' || verdict === 'other') return;
    usePlanChartAsk.getState().take(asked.id);
    if (verdict === 'stale') return;
    // the page scrolls only when the mouth is (mostly) out of view and there is no sheet to cover it; never for someone who asked for less motion
    const box = mapBox.current;
    if (!sheet && box?.scrollIntoView) {
      const r = box.getBoundingClientRect();
      const vh = window.innerHeight;
      const seen = Math.min(r.bottom, vh) - Math.max(r.top, 0);
      if (seen < Math.min(r.height, vh) * 0.8) {
        box.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
      }
    }
    askRow(asked.rowId ?? null);
    openOn([...asked.teeth], { keyboard: asked.keyboard });
  }, [asked, hosted, openOn, sheet, askRow]);
  const selectTeeth = useCallback(
    (teeth: string[]) => {
      askRow(null);
      openOn(teeth);
    },
    [openOn, askRow],
  );
  const onPick = useCallback(
    (...args: Parameters<typeof pickTooth>) => {
      askRow(null);
      pickTooth(...args);
    },
    [pickTooth, askRow],
  );
  const onRange = useCallback(
    (fdis: string[]) => {
      askRow(null);
      rangeTeeth(fdis);
    },
    [rangeTeeth, askRow],
  );
  /** The pop-up closed: the keyboard goes back to the button that asked for it (or the tooth badge of that problem once its button is gone), else to the last tapped tooth. */
  const returnFocus = useCallback(() => {
    const row = askedBy.current;
    askedBy.current = null;
    if (row && focusAskingRow(row)) return;
    focusTooth();
  }, [focusTooth]);
  /** The treatment planned last in this session (not kept): the pop-up offers it as "Same as last". */
  const [lastApplied, setLastApplied] = useState<string | null>(null);

  const commit = useCallback(
    (next: ToothPlanData, coalesce?: string) => {
      const c = useEditor.getState().c;
      if (host || !c) {
        onChange(next); // no case open in the editor (a stand-alone form, or a host: the team page): just hand the data back
        return;
      }
      if (!hasPlanData(plan) && hasPlanData(next)) void trackClinicalWidget(c, 'teethPlan');
      commitPlanChart(next, { lang: caseLang, system, specialtyId: specialty, tree, dentition, ...(auto ? { auto: { lang, untitled: (n: number) => t('journey.untitled', { n }) } } : {}) }, coalesce);
    },
    [onChange, plan, caseLang, system, specialty, tree, host, dentition, auto, lang, t],
  );

  // Where each tooth stands in the treatment (finished / in progress), from the journey of the open case: drawn as a small mark on the tooth.
  const editorCase = useEditor((s) => s.c);
  const openCase = host ? null : editorCase;
  const journeyView = useJourneyView(openCase);
  const progress = useMemo(() => {
    if (host) return host.progress ?? new Map<string, 'done' | 'now'>();
    const out = new Map<string, 'done' | 'now'>();
    if (!openCase) return out;
    for (const x of toothJourney(openCase, journeyView ?? { stages: [] }, tree).teeth) if (x.state === 'done' || x.state === 'now') out.set(x.fdi, x.state);
    return out;
  }, [openCase, journeyView, tree, host?.progress]); // eslint-disable-line react-hooks/exhaustive-deps -- `host` is read by this one field
  const badgeOf = useCallback((fdi: string) => progress.get(fdi), [progress]);

  const toothLabel = useCallback(
    (fdi: string) => {
      const n = system === 'FDI' ? fdi : `${toothText(fdi, system)} (FDI ${fdi})`;
      const sep = lang === 'ar' ? '، ' : ', ';
      const list = (plan.teeth[fdi]?.plan ?? []).map((i) => pick(planPathOf(tree, plan.labels, i), lang).toLocaleLowerCase(lang)).join(sep);
      const found = (findings?.teeth[fdi]?.status ?? []).map((s) => pick(pathOf(tree, findings?.labels, s), lang).toLocaleLowerCase(lang)).join(sep);
      const state = progress.get(fdi);
      // A finished or in-progress tooth says so after its description (the same words as the state chip of the panel); a tooth with something waiting says that too.
      const where = (state ? `${sep}${t(`widgets.teeth.story.state.${state}`).toLocaleLowerCase(lang)}` : '') + waitingSuffix(marked, fdi, sep);
      if (list && found) return t('toothPlan.toothAriaBoth', { n, found, list }) + where;
      if (list) return t('toothPlan.toothAriaWith', { n, list }) + where;
      if (found) return t('toothPlan.toothAriaFinding', { n, found }) + where;
      return t('toothPlan.toothAria', { n }) + where;
    },
    [system, plan, findings, tree, lang, t, progress, marked],
  );

  const targets = sel.list;
  const decide = useDecide({
    enabled: auto,
    teeth: targets,
    open: ui.open,
    lang,
    system,
    dentition,
    asking,
    goTo: (teeth, rowId, keyboard) => {
      openOn(teeth, { keyboard });
      askRow(rowId);
    },
  });
  /** A tap on a treatment: plan it on every selected tooth, or take it off them all when they all have it. */
  const applyToSelected = (item: string) => {
    if (!targets.length) return;
    // a WHOLE-MOUTH treatment (a Hawley retainer, a rapid expander) is not a mark on a tooth: it is written for the whole mouth and answers the problem the pop-up was opened from
    if (optionScope(tree.plan, item) === 'mouth') {
      toggleWholeMouth(item);
      return;
    }
    const everyHas = targets.every((f) => plan.teeth[f]?.plan.includes(item));
    // the teeth this tap gives the treatment: what the pop-up's steps and lines are about (a tooth that had it already is not one of them)
    const gained = targets.filter((f) => !plan.teeth[f]?.plan.includes(item));
    let next = applyPlanItem(plan, targets, item, !everyHas, tree);
    if (auto) {
      // a treatment chosen from a problem's row is that problem's treatment (the plan remembers it, in the same step); one taken off its last tooth is nobody's any more
      const finding = findingIdOfRow(asking);
      if (!everyHas && finding) next = linkAnswer(next, finding, item);
      else if (everyHas && !Object.values(next.teeth).some((e) => e.plan.some((id) => rootOf(id) === rootOf(item)))) next = unlinkOption(next, item);
    }
    commit(next);
    decide.note(item, !everyHas, gained);
    if (!everyHas) {
      setLastApplied(item);
      recordUse('plan', item);
    }
  };
  // ---- whole-mouth treatments chosen from this pop-up (the one catalogue shows them next to the tooth treatments)
  const ownWhole = wholeOf(useToothOptions((s) => s.mine));
  const mouthPicks = useMemo(() => buildMouthPicks({ plan: getSpecialty(specialty).plan, own: ownWhole, extra: [] }), [specialty, ownWhole]);
  const askedFinding = findingIdOfRow(asking);
  /** The tooth problem the pop-up was opened from (its row's button), as a target of the problem machinery. */
  const askedTargets = useMemo<OtherTarget[]>(
    () => (askedFinding ? [{ key: `i:${TEETH_TOOL}|${askedFinding}`, text: plainOptionLabel(tree.findings, findings?.labels, optionOfRowId(askedFinding), lang), slot: '' }] : []),
    [askedFinding, tree, findings, lang],
  );
  const problemPlans = useEditor((s) => s.c?.problemPlans);
  /** The whole-mouth treatments that problem already holds (shown as chosen in the pop-up). */
  const mouthHeld = useMemo(
    () => (askedTargets[0] ? itemsOf(problemPlans, askedTargets[0].key).filter((i) => !i.item).map((i) => mouthPicks.idOf(i)).filter((id) => !id.startsWith('mz')) : []),
    [askedTargets, problemPlans, mouthPicks],
  );
  const toggleWholeMouth = (item: string) => {
    const pick = mouthPicks.pickOf(item);
    if (!pick || host) return;
    if (mouthHeld.includes(item)) void removeOtherAsk(askedTargets, pick);
    else {
      chooseMouthNow(askedTargets, pick);
      recordUse('plan', item);
    }
  };
  /** The treatments EVERY selected tooth has planned (for one tooth: its own). */
  const heldByAll = useMemo(() => {
    if (!targets.length) return [];
    return (plan.teeth[targets[0]]?.plan ?? []).filter((id) => targets.every((f) => plan.teeth[f]?.plan.includes(id)));
  }, [targets, plan]);
  /** "Suggested for this tooth": what the findings recorded on the selected teeth lead to (only what fits every selected tooth). */
  const suggestions = useMemo<PickerSuggestion[]>(() => {
    /** A bridge part that is not "New bridge" reads "Bridge · pontic" (plus its kinds), not the bare "Bridge pontic". */
    const bridgeLabel = (id: string) => {
      const root = rootOf(id);
      if (root !== BRIDGE_PARTS.plan.abutment && root !== BRIDGE_PARTS.plan.pontic) return {};
      const role = t(root === BRIDGE_PARTS.plan.abutment ? 'toothOptions.bridge.abutmentShort' : 'toothOptions.bridge.ponticShort');
      const kinds = ancestorsOf(id).slice(1).map((k) => segmentLabel(tree.plan, plan.labels, k, lang));
      return { label: [t('toothOptions.bridge.name'), role, ...kinds].join(' · ') };
    };
    return suggestPlan({ teeth: targets.map((f) => findings?.teeth[f]?.status ?? []), fdis: targets, tree, held: heldByAll }).map((s) => ({
      id: s.id,
      reason: plainOptionLabel(tree.findings, findings?.labels, s.because, lang),
      ...(s.newBridge ? { label: t('toothOptions.bridge.newBridge') } : bridgeLabel(s.id)),
    }));
  }, [targets, findings, tree, plan.labels, heldByAll, lang, t]);
  const clearSelected = () => {
    commit(targets.reduce((acc, f) => clearPlanTooth(acc, f), plan));
  };
  // The note of "Other": one text for every selected tooth that holds it (the picker shows the field while ALL selected teeth hold "other").
  const noteTeeth = useMemo(() => targets.filter((f) => plan.teeth[f]?.plan.includes('other')), [targets, plan]);
  const noteTexts = noteTeeth.map((f) => plan.teeth[f]?.note ?? '');
  const noteMixed = noteTexts.some((x) => x !== noteTexts[0]);
  const editNote = (text: string) => {
    if (!noteTeeth.length) return;
    commit(noteTeeth.reduce((acc, f) => setPlanNote(acc, f, text), plan), 'note');
  };

  const summary = useMemo(() => summarizePlan(plan, tree), [plan, tree]);
  const summaryRows = useMemo<SummaryRow[]>(
    () =>
      summary.map((x) => {
        const group = (teeth: readonly string[]) => {
          const words = groupTextOf(teeth, dentition, lang);
          return words ? { group: words } : {};
        };
        const waiting = rowWaiting(host, x.item, x.teeth);
        return { id: x.item, ...splitName(tree.plan, plan.labels, x.item, lang), teeth: x.teeth, chips: planTeethChips(plan, x, system), ...(x.item === 'other' ? {} : group(x.teeth)), ...(waiting ? { waiting } : {}) };
      }),
    [summary, tree, plan, system, lang, dentition, host?.waiting, host?.words], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const planMarks = useMemo<MarkContext>(() => ({ tree, labels: plan.labels }), [tree, plan.labels]);
  const findingMarks = useMemo<MarkContext>(() => ({ tree, labels: findings?.labels }), [tree, findings?.labels]);
  const { main: mainItems } = useMemo(() => planItemsFor(specialty, tree), [specialty, tree]);

  // Teeth of the findings chart marked "Extraction planned" (any kind) that are not planned as extractions yet.
  const toCopy = useMemo(() => teethWithFinding(findings, 'extraction').filter((f) => !plan.teeth[f]?.plan.some((p) => rootOf(p) === rootOf(FINDING_TO_PLAN.extraction!))), [findings, plan]);

  const clearAll = async () => {
    const ok = await confirmDialog({ title: t('toothPlan.clearConfirmTitle'), body: t('toothPlan.clearConfirmBody'), confirmLabel: t('toothPlan.clearChart'), danger: true });
    if (ok) {
      ui.clear();
      commit(clearPlanChart(plan));
    }
  };

  const suggested = useMemo(() => planSuggestions(plan, system, caseLang, specialty, tree, dentition), [plan, system, caseLang, specialty, tree, dentition]);
  const apply = useCallback((_p: unknown, s: (typeof suggested)[number], sp2: Parameters<typeof applyPlanChip>[1]) => applyPlanChip(s, sp2, { lang: caseLang, system, tree, dentition }), [caseLang, system, tree, dentition]);

  const scope = scopeOf(rows, sel.selected);
  const pickerSpec = useMemo<ChartPanelProps['picker']>(
    () => ({
      nodes: tree.plan,
      labels: plan.labels,
      side: 'plan',
      specialty,
      main: mainItems,
      dataAttr: 'data-plan-item',
      swatch: (id) => <OcclusalSwatch side="plan" id={id} marks={planMarks} className="size-8 shrink-0" />,
    }),
    [tree, plan.labels, specialty, mainItems, planMarks],
  );

  const lastOption = lastApplied ? { id: lastApplied, label: pick(planPathOf(tree, plan.labels, lastApplied), lang) } : undefined;

  return (
    <>
      {!host && <ChartsWaitingBar side="plan" />}
      <div
        ref={root}
        className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,484px)_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-4"
        data-tooth-plan
      >
        {/* controls (the end column from `lg` on) */}
        <div className="flex flex-col gap-4 empty:hidden lg:col-start-2 lg:row-start-1">
          {/* New design: the quick picks are in the chart's own corner, so this row is not there */}
          {!tabbed && (
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            {!hasFindingsChart && !host && !tabbed && (
              <div className="flex flex-col gap-1">
                <span className="text-[12.5px] font-semibold text-ink-3">{t('toothPlan.dentition')}</span>
                <Segmented size="sm" value={dentition} onChange={setOwnDentition} options={DENTITIONS.map((d) => ({ value: d, label: t(`toothPlan.dentitions.${d}`) }))} />
              </div>
            )}
            <QuickSelect rows={rows} selected={sel.selected} onSelect={selectTeeth} onClear={ui.clear} />
          </div>
          )}
          {toCopy.length > 0 && !host && (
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
          {/* New design: one slim line in the chart's own corner: Permanent | Primary at the start, the three quick picks at the end */}
          {tabbed && (
            <div className="relative z-[1] flex flex-wrap items-center gap-x-1.5 gap-y-1 @container" data-chart-head>
              <DentitionTabs tab={tabs.tab} counts={tabs.counts} onChange={switchTab} />
              <QuickSelect icons rows={rows} selected={sel.selected} onSelect={selectTeeth} onClear={ui.clear} />
            </div>
          )}
          {tabbed && <SelectTeethBar picking={ui.picking} count={sel.selected.size} onChoose={ui.choosePicked} onCancel={ui.cancelPicking} />}
          <MouthChart
            dentition={drawn}
            system={system}
            statusOf={(f) => findings?.teeth[f]?.status ?? []}
            marks={findingMarks}
            faded
            planOf={(f) => plan.teeth[f]?.plan ?? []}
            planMarks={planMarks}
            badgeOf={hostBadge(marked, badgeOf)}
            selected={sel.selected}
            label={toothLabel}
            onPick={onPick}
            onExtend={sel.extend}
            onRange={onRange}
            {...(tabbed ? { onHold: ui.onHold } : {})}
            quadrants={{ onSelect: selectTeeth }}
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
            suggestions,
            last: lastOption,
            held: [...heldByAll, ...mouthHeld],
            onToggle: applyToSelected,
            note: targets.length ? { value: noteMixed ? '' : (noteTexts[0] ?? ''), max: PLAN_NOTE_MAX, mixed: noteMixed, onChange: editNote } : undefined,
            canClear: targets.some((f) => !!plan.teeth[f]),
            onClear: clearSelected,
            ...(host ? { host } : {}),
            ...(decide.block ? { decide: decide.block } : {}),
            ...(decide.next ? { nextProblem: decide.next } : {}),
          }}
          system={system}
          scope={scope}
          rows={rows}
          open={ui.open}
          adding={ui.adding}
          keyboard={ui.keyboard}
          sheet={ui.sheet}
          anchor={mapBox}
          onClose={ui.close}
          onGo={ui.go}
          onAddMore={ui.startAdding}
          onDoneAdding={ui.doneAdding}
          returnFocus={returnFocus}
          fixedTeeth={!!popupOnly}
        />

        {/* summary: one row per planned treatment; a row selects its teeth and opens the pop-up */}
        {summary.length > 0 && (
          <div className="lg:col-start-2 lg:row-start-2">
            <ChartSummary
              side="plan"
              heading={t('toothPlan.summary')}
              rows={summaryRows}
              marks={planMarks}
              rowAttr="data-plan-summary-item"
              listAttr="data-plan-summary"
              clearLabel={t('toothPlan.clearChart')}
              onClear={host ? undefined : clearAll}
              onSelect={selectTeeth}
            />
          </div>
        )}

        {/* plan chips: "Extraction: 18, 28" → the matching plan row */}
        {suggested.length > 0 && !host && !auto && (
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
    </>
  );
}
