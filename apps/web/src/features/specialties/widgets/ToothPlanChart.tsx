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
import { ChevronDown, ChevronUp, Copy, ListChecks, Trash2, X } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { trackClinicalWidget } from '@/features/sync/caseEvents';
import { Button, Input, Segmented, cx } from '@/ui/primitives';
import { Dialog, confirmDialog } from '@/ui/overlays';
import type { WidgetEditorProps } from './tool';
import { pick, type Lang } from './schema';
import { useNumberingPreference } from './ToothChart';
import { PrimsSvg, ToothGrid, type ToothOverlay } from './teeth/ToothGrid';
import { TOOTH_STATUSES, type ToothStatusId } from './teeth/model';
import { DENTITIONS, toothName, toothText, type Dentition } from './teeth/numbering';
import { PLAN_SCREEN, planLegendPrims, planPrims } from './teeth/planArt';
import { planChartContext } from './teeth/planContext';
import {
  FINDING_TO_PLAN,
  PLAN_NOTE_MAX,
  applyPlanItem,
  clearPlanTooth,
  hasPlanData,
  parseToothPlan,
  planItemDef,
  planItemsFor,
  planTeethText,
  setPlanNote,
  summarizePlan,
  teethWithFinding,
  type PlanItemId,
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

/** The marks of the planned items on one tooth: a stable function, so a tooth only redraws when its own items change. */
const screenPrims = (fdi: string, ids: readonly string[]) => planPrims(fdi, ids as PlanItemId[], PLAN_SCREEN);

/** A small picture of one planned item for pickers and legends. */
function PlanSwatch({ item, className }: { item: PlanItemId; className?: string }) {
  const prims = useMemo(() => planLegendPrims(item, PLAN_SCREEN), [item]);
  return <PrimsSvg prims={prims} className={className} />;
}

const itemButton = (on: boolean, disabled?: boolean) =>
  cx(
    'flex min-h-11 items-center gap-2 rounded-lg border px-2 py-1.5 text-start text-[13px] font-semibold outline-none transition-colors',
    'focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-45',
    on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:bg-surface-2',
    disabled && 'pointer-events-none',
  );

/** The list of planned items for one tooth: the specialty's own first, the rest under "More", a note for "other", a clear button. */
function ItemPicker({
  specialty,
  lang,
  has,
  onToggle,
  note,
  onNote,
  onClear,
  canClear,
}: {
  specialty: string;
  lang: Lang;
  has: (i: PlanItemId) => boolean;
  onToggle: (i: PlanItemId) => void;
  note: string | undefined;
  onNote: (text: string) => void;
  onClear: () => void;
  canClear: boolean;
}) {
  const { t } = useTranslation();
  const { main, more } = useMemo(() => planItemsFor(specialty), [specialty]);
  // "More" opens by itself when the tooth already has a treatment that sits there.
  const [showMore, setShowMore] = useState(() => more.some((i) => has(i) && i !== 'other'));
  const row = (i: PlanItemId) => (
    <button key={i} type="button" aria-pressed={has(i)} data-plan-item={i} onClick={() => onToggle(i)} className={itemButton(has(i))}>
      <PlanSwatch item={i} className="h-8 w-5 shrink-0" />
      <span className="min-w-0 leading-tight">{pick(planItemDef(i).label, lang)}</span>
    </button>
  );
  const rest = more.filter((i) => i !== 'other');
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12.5px] text-ink-3">{t('toothPlan.pickerHint')}</p>
      <div className="grid grid-cols-2 gap-1.5">{main.map(row)}</div>
      {rest.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Button variant="ghost" size="sm" aria-expanded={showMore} icon={showMore ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />} onClick={() => setShowMore((v) => !v)} className="self-start">
            {showMore ? t('toothPlan.fewer') : t('toothPlan.more')}
          </Button>
          {showMore && <div className="grid grid-cols-2 gap-1.5">{rest.map(row)}</div>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-1.5">{row('other')}</div>
      {has('other') && (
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

  const plan = useMemo(() => parseToothPlan(value), [value]);
  // Without a tooth chart in the case the dentist picks the dentition here (not stored: it only decides which teeth are drawn).
  const [ownDentition, setOwnDentition] = useState<Dentition>(specialty === 'pedo' ? 'mixed' : 'permanent');
  const hasFindingsChart = !!widgets?.teeth && typeof widgets.teeth === 'object';
  const ctx = useMemo(() => planChartContext(widgets, plan, pref, ownDentition), [widgets, plan, pref, ownDentition]);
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
      commitPlanChart(next, { lang: caseLang, system, specialtyId: specialty }, coalesce);
    },
    [onChange, plan, caseLang, system, specialty],
  );

  const toothLabel = useCallback(
    (fdi: string) => {
      const n = system === 'FDI' ? fdi : `${toothText(fdi, system)} (FDI ${fdi})`;
      const sep = lang === 'ar' ? '، ' : ', ';
      const list = (plan.teeth[fdi]?.plan ?? []).map((i) => pick(planItemDef(i).short, lang).toLocaleLowerCase(lang)).join(sep);
      const found = (findings?.teeth[fdi]?.status ?? []).map((s: ToothStatusId) => pick(TOOTH_STATUSES.find((d) => d.id === s)!.short, lang).toLocaleLowerCase(lang)).join(sep);
      if (list && found) return t('toothPlan.toothAriaBoth', { n, found, list });
      if (list) return t('toothPlan.toothAriaWith', { n, list });
      if (found) return t('toothPlan.toothAriaFinding', { n, found });
      return t('toothPlan.toothAria', { n });
    },
    [system, plan, findings, lang, t],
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

  const toggleOne = (fdi: string, item: PlanItemId) => commit(applyPlanItem(plan, [fdi], item, !plan.teeth[fdi]?.plan.includes(item)));
  const applyToSelected = (item: PlanItemId) => {
    const teeth = [...selected];
    if (!teeth.length) return;
    const everyHas = teeth.every((f) => plan.teeth[f]?.plan.includes(item));
    commit(applyPlanItem(plan, teeth, item, !everyHas));
  };

  const summary = useMemo(() => summarizePlan(plan), [plan]);
  const anyData = summary.length > 0;
  const overlayOf = useCallback((fdi: string): ToothOverlay | undefined => ({ ids: plan.teeth[fdi]?.plan ?? [], prims: screenPrims }), [plan]);

  // "Extraction planned" teeth of the findings chart that are not planned as extractions yet.
  const toCopy = useMemo(() => teethWithFinding(findings, 'extraction').filter((f) => !plan.teeth[f]?.plan.includes(FINDING_TO_PLAN.extraction!)), [findings, plan]);

  const clearAll = async () => {
    const ok = await confirmDialog({ title: t('toothPlan.clearConfirmTitle'), body: t('toothPlan.clearConfirmBody'), confirmLabel: t('toothPlan.clearChart'), danger: true });
    if (ok) {
      setSelected(new Set());
      commit({ ...plan, teeth: {} });
    }
  };

  const suggested = useMemo(() => planSuggestions(plan, system, caseLang, specialty), [plan, system, caseLang, specialty]);
  const apply = useCallback((_p: unknown, s: (typeof suggested)[number], sp2: Parameters<typeof applyPlanChip>[1]) => applyPlanChip(s, sp2, { lang: caseLang, system }), [caseLang, system]);

  const closePicker = () => setActive(null);
  const picker = active ? (
    <ItemPicker
      specialty={specialty}
      lang={lang}
      has={(i) => !!plan.teeth[active]?.plan.includes(i)}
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
              commit(applyPlanItem(plan, toCopy, 'extraction', true));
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
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4" role="group" aria-label={t('toothPlan.applyTo')}>
            {[...planItemsFor(specialty).main, ...planItemsFor(specialty).more].map((i) => {
              const all = selected.size > 0 && [...selected].every((f) => plan.teeth[f]?.plan.includes(i));
              return (
                <button key={i} type="button" data-apply-item={i} disabled={!selected.size} aria-pressed={all} onClick={() => applyToSelected(i)} className={itemButton(all)}>
                  <PlanSwatch item={i} className="h-8 w-5 shrink-0" />
                  <span className="min-w-0 leading-tight">{pick(planItemDef(i).label, lang)}</span>
                </button>
              );
            })}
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
                  <PlanSwatch item={s.item} className="h-9 w-[22px] shrink-0" />
                  <span className="leading-tight">{pick(planItemDef(s.item).label, lang)}</span>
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
                <li key={s.item} className="flex gap-2">
                  <span className="shrink-0 font-semibold">{pick(planItemDef(s.item).short, lang)}:</span>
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
              className="z-[var(--z-popover)] w-[min(92vw,420px)] rounded-xl border border-line bg-surface p-3 shadow-lg outline-none"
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
