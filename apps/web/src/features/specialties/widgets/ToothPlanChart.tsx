/**
 * The planned-treatment tooth chart (`teethPlan`), inside the Treatment plan step: the same two arches as the findings chart, with
 * today's findings faded underneath. Tap a tooth to choose what is planned for it (a popover on desktop, a bottom sheet on phones);
 * or switch on "select several teeth", tap the teeth, and apply one treatment to all of them.
 *
 * Numbering and dentition are not stored here: they follow the tooth chart of the same case (or the dentist's saved numbering
 * preference when the case has none). Every change goes into the case through `commitPlanChart`, which also keeps the plan chips
 * this chart added to the Treatment plan in step with it, in one undoable update (see teeth/planSuggest.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Popover from '@radix-ui/react-popover';
import { Copy, ListChecks, Trash2, X } from 'lucide-react';
import { rootOf, type ToothOptionTree } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { trackClinicalWidget } from '@/features/sync/caseEvents';
import { Button, Input, Segmented, cx } from '@/ui/primitives';
import { Dialog, confirmDialog } from '@/ui/overlays';
import type { WidgetEditorProps } from './tool';
import { pick, type Lang } from './schema';
import { useNumberingPreference } from './ToothChart';
import { OptionPicker } from './teeth/OptionPicker';
import { PrimsSvg, ToothGrid, type ToothOverlay } from './teeth/ToothGrid';
import type { MarkContext } from './teeth/marks';
import { pathOf } from './teeth/model';
import { DENTITIONS, toothName, toothText, type Dentition } from './teeth/numbering';
import { useToothTree } from './teeth/options.store';
import { PLAN_SCREEN, planLegendPrims, planPrims } from './teeth/planArt';
import { planChartContext } from './teeth/planContext';
import {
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

/** True on phone-sized screens (the picker becomes a bottom sheet there). */
function useIsPhone(): boolean {
  const query = '(max-width: 639px)';
  const [phone, setPhone] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(query);
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return phone;
}

/** The marks of the planned options on one tooth: a stable function, so a tooth only redraws when its own options change. */
const screenPrims = (fdi: string, ids: readonly string[], marks?: MarkContext) => planPrims(fdi, ids, PLAN_SCREEN, marks);

/** A small picture of one planned option for pickers and legends. */
function PlanSwatch({ item, marks, className }: { item: string; marks?: MarkContext; className?: string }) {
  const prims = useMemo(() => planLegendPrims(item, PLAN_SCREEN, marks), [item, marks]);
  return <PrimsSvg prims={prims} className={className} />;
}

/** The list of planned options for one tooth: the shared option picker (the specialty's own first, the rest under "More", levels), a note for "other", a clear button. */
function ItemPicker({
  specialty,
  tree,
  labels,
  lang,
  held,
  onToggle,
  note,
  onNote,
  onClear,
  canClear,
  onDepthChange,
}: {
  specialty: string;
  tree: ToothOptionTree;
  labels: ToothPlanData['labels'];
  lang: Lang;
  held: readonly string[];
  onToggle: (i: string) => void;
  note: string | undefined;
  onNote: (text: string) => void;
  onClear: () => void;
  canClear: boolean;
  onDepthChange?: (n: number) => void;
}) {
  const { t } = useTranslation();
  const { main, more } = useMemo(() => planItemsFor(specialty, tree), [specialty, tree]);
  const marks = useMemo(() => ({ tree, labels }), [tree, labels]);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12.5px] text-ink-3">{t('toothPlan.pickerHint')}</p>
      <OptionPicker
        nodes={tree.plan}
        labels={labels}
        lang={lang}
        main={main}
        more={more}
        last="other"
        held={held}
        onToggle={onToggle}
        moreLabel={t('toothPlan.more')}
        fewerLabel={t('toothPlan.fewer')}
        dataAttr="data-plan-item"
        onDepthChange={onDepthChange}
        swatch={(id) => <PlanSwatch item={id} marks={marks} className="h-8 w-5 shrink-0" />}
      />
      {held.includes('other') && (
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
          {t('toothPlan.note')}
          <Input value={note ?? ''} maxLength={PLAN_NOTE_MAX} placeholder={t('toothPlan.notePh')} onChange={(e) => onNote(e.target.value)} />
        </label>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} disabled={!canClear} onClick={onClear}>
          {t('toothPlan.clearTooth')}
        </Button>
      </div>
    </div>
  );
}

export function ToothPlanChart({ value, onChange, specialty }: WidgetEditorProps<unknown>) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const phone = useIsPhone();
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

  const [multi, setMulti] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const lastEl = useRef<HTMLButtonElement | null>(null);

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

  const toothLabel = useCallback(
    (fdi: string) => {
      const n = system === 'FDI' ? fdi : `${toothText(fdi, system)} (FDI ${fdi})`;
      const sep = lang === 'ar' ? '، ' : ', ';
      const list = (plan.teeth[fdi]?.plan ?? []).map((i) => pick(planPathOf(tree, plan.labels, i), lang).toLocaleLowerCase(lang)).join(sep);
      const found = (findings?.teeth[fdi]?.status ?? []).map((s) => pick(pathOf(tree, findings?.labels, s), lang).toLocaleLowerCase(lang)).join(sep);
      if (list && found) return t('toothPlan.toothAriaBoth', { n, found, list });
      if (list) return t('toothPlan.toothAriaWith', { n, list });
      if (found) return t('toothPlan.toothAriaFinding', { n, found });
      return t('toothPlan.toothAria', { n });
    },
    [system, plan, findings, tree, lang, t],
  );

  const onPick = (fdi: string, el: HTMLButtonElement) => {
    if (multi) {
      setSelected((cur) => {
        const next = new Set(cur);
        if (next.has(fdi)) next.delete(fdi);
        else next.add(fdi);
        return next;
      });
      return;
    }
    anchor.current = el;
    lastEl.current = el;
    setActive((cur) => (cur === fdi ? null : fdi));
  };

  const toggleOne = (fdi: string, item: string) => commit(applyPlanItem(plan, [fdi], item, !plan.teeth[fdi]?.plan.includes(item), tree));
  const applyToSelected = (item: string) => {
    const teeth = [...selected];
    if (!teeth.length) return;
    const everyHas = teeth.every((f) => plan.teeth[f]?.plan.includes(item));
    commit(applyPlanItem(plan, teeth, item, !everyHas, tree));
  };
  /** The options EVERY selected tooth has planned (what the "apply to the selected teeth" panel shows as pressed). */
  const heldByAll = useMemo(() => {
    const list = [...selected];
    if (!list.length) return [];
    return (plan.teeth[list[0]]?.plan ?? []).filter((id) => list.every((f) => plan.teeth[f]?.plan.includes(id)));
  }, [selected, plan]);

  const summary = useMemo(() => summarizePlan(plan, tree), [plan, tree]);
  const anyData = summary.length > 0;
  const planMarks = useMemo<MarkContext>(() => ({ tree, labels: plan.labels }), [tree, plan.labels]);
  const findingMarks = useMemo<MarkContext>(() => ({ tree, labels: findings?.labels }), [tree, findings?.labels]);
  const overlayOf = useCallback((fdi: string): ToothOverlay | undefined => ({ ids: plan.teeth[fdi]?.plan ?? [], prims: screenPrims, marks: planMarks }), [plan, planMarks]);
  const { main: mainItems, more: moreItems } = useMemo(() => planItemsFor(specialty, tree), [specialty, tree]);

  // Teeth of the findings chart marked "Extraction planned" (any kind) that are not planned as extractions yet.
  const toCopy = useMemo(() => teethWithFinding(findings, 'extraction').filter((f) => !plan.teeth[f]?.plan.some((p) => rootOf(p) === rootOf(FINDING_TO_PLAN.extraction!))), [findings, plan]);

  const clearAll = async () => {
    const ok = await confirmDialog({ title: t('toothPlan.clearConfirmTitle'), body: t('toothPlan.clearConfirmBody'), confirmLabel: t('toothPlan.clearChart'), danger: true });
    if (ok) {
      setSelected(new Set());
      commit({ ...plan, teeth: {} });
    }
  };

  const suggested = useMemo(() => planSuggestions(plan, system, caseLang, specialty, tree), [plan, system, caseLang, specialty, tree]);
  const apply = useCallback((_p: unknown, s: (typeof suggested)[number], sp2: Parameters<typeof applyPlanChip>[1]) => applyPlanChip(s, sp2, { lang: caseLang, system, tree }), [caseLang, system, tree]);

  const closePicker = () => setActive(null);
  const picker = active ? (
    <ItemPicker
      key={active}
      specialty={specialty}
      tree={tree}
      labels={plan.labels}
      lang={lang}
      held={plan.teeth[active]?.plan ?? []}
      onToggle={(i) => toggleOne(active, i)}
      note={plan.teeth[active]?.note}
      onNote={(text) => commit(setPlanNote(plan, active, text), 'note')}
      canClear={!!plan.teeth[active]}
      onClear={() => {
        commit(clearPlanTooth(plan, active));
        closePicker();
      }}
    />
  ) : null;

  const activeTitle = active ? t('toothPlan.toothAria', { n: toothText(active, system) }) : '';

  return (
    <div className="flex flex-col gap-4" data-tooth-plan>
      {/* controls */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        {!hasFindingsChart && (
          <div className="flex flex-col gap-1">
            <span className="text-[12.5px] font-semibold text-ink-3">{t('toothPlan.dentition')}</span>
            <Segmented size="sm" value={dentition} onChange={setOwnDentition} options={DENTITIONS.map((d) => ({ value: d, label: t(`toothPlan.dentitions.${d}`) }))} />
          </div>
        )}
        <p className="min-w-0 flex-1 basis-56 text-[12.5px] text-ink-3">{hasFindingsChart ? t('toothPlan.followsFindings') : t('toothPlan.followsPreference')}</p>
        <Button
          variant={multi ? 'primary' : 'secondary'}
          size="sm"
          aria-pressed={multi}
          icon={<ListChecks className="size-4" />}
          onClick={() => {
            setMulti((m) => !m);
            setSelected(new Set());
            setActive(null);
          }}
          className="ms-auto"
        >
          {t('toothPlan.selectMany')}
        </Button>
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

      {/* chart: dir="ltr" on the scroller too, so in Arabic the box does not start scrolled to its right end */}
      <div dir="ltr" className="scroll-thin overflow-x-auto rounded-xl border border-line bg-surface-2 p-2 sm:p-3" data-tooth-chart>
        <div className="mx-auto min-w-[736px] max-w-[1000px]">
          <ToothGrid
            dentition={dentition}
            system={system}
            statusOf={(f) => findings?.teeth[f]?.status ?? []}
            marks={findingMarks}
            faded
            overlayOf={overlayOf}
            selected={multi ? selected : active ? new Set([active]) : undefined}
            pressable={multi}
            label={toothLabel}
            onPick={onPick}
            groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
          />
        </div>
      </div>
      <p className="-mt-2 text-[12.5px] text-ink-3">{t('widgets.teeth.orientation')}</p>

      {/* several teeth at once */}
      {multi && (
        <div className="flex flex-col gap-3 rounded-xl border border-accent/40 bg-accent-soft/50 p-3" role="region" aria-label={t('toothPlan.selectMany')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13.5px] font-semibold text-ink" aria-live="polite">
              {selected.size ? t('toothPlan.selectedCount', { count: selected.size }) : t('toothPlan.selectHint')}
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" disabled={!selected.size} onClick={() => setSelected(new Set())}>
                {t('toothPlan.clearSelection')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setMulti(false);
                  setSelected(new Set());
                }}
              >
                {t('toothPlan.done')}
              </Button>
            </div>
          </div>
          <div role="group" aria-label={t('toothPlan.applyTo')}>
            <OptionPicker
              nodes={tree.plan}
              labels={plan.labels}
              lang={lang}
              main={mainItems}
              more={moreItems.filter((i) => i !== 'other')}
              last="other"
              held={heldByAll}
              disabled={!selected.size}
              onToggle={applyToSelected}
              moreLabel={t('toothPlan.more')}
              fewerLabel={t('toothPlan.fewer')}
              dataAttr="data-apply-item"
              columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
              swatch={(id) => <PlanSwatch item={id} marks={planMarks} className="h-8 w-5 shrink-0" />}
            />
          </div>
        </div>
      )}

      {/* legend and summary */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div>
          <h4 className="mb-2 text-[13px] font-bold text-ink-2">{t('toothPlan.legend')}</h4>
          {summary.length ? (
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3" data-plan-legend>
              {summary.map((s) => (
                <li key={s.item} className="flex items-center gap-2 text-[12.5px] text-ink-2">
                  <PlanSwatch item={s.item} marks={planMarks} className="h-9 w-[22px] shrink-0" />
                  <span className="leading-tight">{pick(s.label, lang)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className={cx('text-[12.5px] text-ink-3', summary.length && 'mt-2')}>{t('toothPlan.legendFaded')}</p>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-[13px] font-bold text-ink-2">{t('toothPlan.summary')}</h4>
            {anyData && (
              <Button variant="ghost" size="sm" icon={<X className="size-4" />} onClick={clearAll}>
                {t('toothPlan.clearChart')}
              </Button>
            )}
          </div>
          {summary.length ? (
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
          ) : (
            <p className="text-[13.5px] text-ink-3">{t('toothPlan.empty')}</p>
          )}
        </div>
      </div>

      {/* plan chips: "Extraction: 18, 28" → the matching plan row */}
      {suggested.length > 0 && (
        <SuggestionStrip
          suggested={suggested}
          dismissed={plan._dismissed}
          onDismissed={(d) => commit({ ...plan, _dismissed: d })}
          specialty={specialty}
          place={placePlanChip}
          apply={apply}
          remove={removePlanChip}
        />
      )}

      {/* picker: popover next to the tooth on desktop, bottom sheet on phones */}
      {!phone && (
        <Popover.Root open={!!active} onOpenChange={(o) => !o && closePicker()}>
          <Popover.Anchor virtualRef={anchor as unknown as React.RefObject<{ getBoundingClientRect(): DOMRect }>} />
          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="center"
              sideOffset={6}
              collisionPadding={12}
              aria-label={activeTitle || undefined}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                lastEl.current?.focus({ preventScroll: true });
              }}
              className="scroll-thin z-[var(--z-popover)] max-h-[var(--radix-popover-content-available-height)] w-[min(92vw,420px)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-3 shadow-lg outline-none"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14.5px] font-bold text-ink">{activeTitle}</p>
                  <p className="text-[12.5px] text-ink-3">{active ? toothName(active, lang) : ''}</p>
                </div>
                <Popover.Close className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 pointer-coarse:size-11" aria-label={t('common.close')}>
                  <X className="size-4" />
                </Popover.Close>
              </div>
              {picker}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {phone && (
        <Dialog open={!!active} onOpenChange={(o) => !o && closePicker()} title={activeTitle} description={active ? toothName(active, lang) : undefined} size="sm">
          {picker}
        </Dialog>
      )}
    </div>
  );
}
