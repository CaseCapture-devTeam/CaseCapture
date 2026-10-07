/**
 * The tooth chart widget (`teeth`): an odontogram with two arches. Tap a tooth to set one or more findings from a fixed list
 * (a popover on desktop, a bottom sheet on phones); or switch on "select several teeth", tap the teeth, and apply a finding to all.
 *
 * Phones: the arches keep their 44 px tooth buttons and the chart scrolls sideways inside its own box (stacking the arches would
 * not make 16 teeth fit 375 px either, and a stacked chart loses the one-glance view). The summary and legend wrap normally.
 * Stored by FDI number whatever numbering is shown; the numbering and dentition switches never change the data.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Popover from '@radix-ui/react-popover';
import { ListChecks, Trash2, X } from 'lucide-react';
import { useAccountPref } from '@/features/prefs/accountPref';
import { Button, Input, Segmented } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import type { ToothOptionTree } from '@casecapture/shared';
import type { WidgetEditorProps } from './editors';
import { pick, type Lang } from './schema';
import { OptionPicker } from './teeth/OptionPicker';
import { StatusSwatch, ToothGrid } from './teeth/ToothGrid';
import {
  NOTE_MAX,
  applyStatus,
  clearTooth,
  findingsFor,
  labelOf,
  parseToothChart,
  pathOf,
  recordedTeeth,
  setNote,
  storedSystem,
  summarize,
  teethText,
  type ToothChartData,
} from './teeth/model';
import { useToothTree } from './teeth/options.store';
import { NUMBERING_SYSTEMS, isPrimary, toothName, toothText, type Dentition, type NumberingSystem } from './teeth/numbering';

/** The dentist's preferred numbering system: an account preference (kept on this device, the same on their other devices), read when a new chart starts. */
export function useNumberingPreference(): [NumberingSystem, (s: NumberingSystem) => void] {
  const [pref, setPref] = useAccountPref('toothNumbering');
  return [pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI', setPref];
}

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

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

/** The finding list for one tooth: the shared option picker (levels), a short note for "other", a clear button. */
function StatusPicker({
  fdi,
  data,
  tree,
  specialty,
  lang,
  onToggle,
  onNote,
  onClear,
}: {
  fdi: string;
  data: ToothChartData;
  tree: ToothOptionTree;
  specialty: string;
  lang: Lang;
  onToggle: (id: string) => void;
  onNote: (text: string) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const entry = data.teeth[fdi];
  const { main, more } = useMemo(() => findingsFor(specialty, tree), [specialty, tree]);
  const marks = useMemo(() => ({ tree, labels: data.labels }), [tree, data.labels]);
  return (
    <div className="flex flex-col gap-3">
      <OptionPicker
        nodes={tree.findings}
        labels={data.labels}
        lang={lang}
        main={[...main, ...more]}
        held={entry?.status ?? []}
        onToggle={onToggle}
        swatch={(id) => <StatusSwatch status={id} marks={marks} className="h-8 w-5 shrink-0" />}
      />
      {entry?.status.includes('other') && (
        <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
          {t('widgets.teeth.note')}
          <Input value={entry?.note ?? ''} maxLength={NOTE_MAX} placeholder={t('widgets.teeth.notePh')} onChange={(e) => onNote(e.target.value)} />
        </label>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" />} disabled={!entry} onClick={onClear}>
          {t('widgets.teeth.clearTooth')}
        </Button>
      </div>
    </div>
  );
}

export function ToothChart({ value, onChange, specialty }: WidgetEditorProps<unknown>) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const [pref, savePref] = useNumberingPreference();
  const phone = useIsPhone();

  const stored = storedSystem(value);
  const tree = useToothTree(specialty);
  const parsed = useMemo(() => parseToothChart(value, tree), [value, tree]);
  // A new chart has no system of its own yet: it shows the dentist's saved preference.
  const data: ToothChartData = useMemo(() => ({ ...parsed, system: stored ?? pref }), [parsed, stored, pref]);

  const [multi, setMulti] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const lastEl = useRef<HTMLButtonElement | null>(null);

  const commit = useCallback((next: ToothChartData) => onChange(next), [onChange]);

  const toothLabel = useCallback(
    (fdi: string) => {
      const n = data.system === 'FDI' ? fdi : `${toothText(fdi, data.system)} (FDI ${fdi})`;
      const list = (data.teeth[fdi]?.status ?? []).map((s) => pick(pathOf(tree, data.labels, s), lang).toLocaleLowerCase(lang)).join(lang === 'ar' ? '، ' : ', ');
      return list ? t('widgets.teeth.toothAriaWith', { n, list }) : t('widgets.teeth.toothAria', { n });
    },
    [data, tree, lang, t],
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

  const setSystem = (s: NumberingSystem) => {
    savePref(s);
    commit({ ...data, system: s });
  };
  const setDentition = (d: Dentition) => {
    const keep = recordedTeeth(data);
    const hidden = keep.some((f) => (d === 'permanent' && isPrimary(f)) || (d === 'primary' && !isPrimary(f)));
    if (hidden) {
      toast(t('widgets.teeth.dentitionBlocked'));
      return;
    }
    commit({ ...data, dentition: d });
  };

  const toggleOne = (fdi: string, s: string) => commit(applyStatus(data, [fdi], s, !data.teeth[fdi]?.status.includes(s), tree));
  const applyToSelected = (s: string) => {
    const teeth = [...selected];
    if (!teeth.length) return;
    const everyHas = teeth.every((f) => data.teeth[f]?.status.includes(s));
    commit(applyStatus(data, teeth, s, !everyHas, tree));
  };
  /** The options EVERY selected tooth holds (what the "apply to the selected teeth" panel shows as pressed). */
  const heldByAll = useMemo(() => {
    const list = [...selected];
    if (!list.length) return [];
    return (data.teeth[list[0]]?.status ?? []).filter((id) => list.every((f) => data.teeth[f]?.status.includes(id)));
  }, [selected, data]);

  const marks = useMemo(() => ({ tree, labels: data.labels }), [tree, data.labels]);
  const summary = useMemo(() => summarize(data, tree), [data, tree]);
  const { main: mainRoots, more: moreRoots } = useMemo(() => findingsFor(specialty, tree), [specialty, tree]);
  /** The key of the legend: every offered root (a retired one only while the chart uses it), then the branches the chart uses. */
  const legendIds = useMemo(() => {
    const roots = [...mainRoots, ...moreRoots].filter((id) => !tree.findings.find((n) => n.id === id)?.retired || summary.some((s) => s.root === id));
    return [...roots, ...summary.filter((s) => s.status !== s.root).map((s) => s.status)];
  }, [summary, tree, mainRoots, moreRoots]);
  const anyData = recordedTeeth(data).length > 0;

  const clearAll = async () => {
    const ok = await confirmDialog({ title: t('widgets.teeth.clearConfirmTitle'), body: t('widgets.teeth.clearConfirmBody'), confirmLabel: t('widgets.teeth.clearChart'), danger: true });
    if (ok) {
      setSelected(new Set());
      commit({ ...data, teeth: {} });
    }
  };

  const closePicker = () => setActive(null);
  const picker = active ? (
    <StatusPicker
      fdi={active}
      data={data}
      tree={tree}
      specialty={specialty}
      lang={lang}
      onToggle={(s) => toggleOne(active, s)}
      onNote={(text) => commit(setNote(data, active, text))}
      onClear={() => {
        commit(clearTooth(data, active));
        closePicker();
      }}
    />
  ) : null;

  const systemLabel = (s: NumberingSystem) => t(`widgets.teeth.system.${s}`);

  return (
    <div className="flex flex-col gap-4">
      {/* controls */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="flex flex-col gap-1">
          <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.teeth.numbering')}</span>
          <Segmented size="sm" value={data.system} onChange={setSystem} options={NUMBERING_SYSTEMS.map((s) => ({ value: s, label: systemLabel(s) }))} />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.teeth.dentition')}</span>
          <Segmented
            size="sm"
            value={data.dentition}
            onChange={setDentition}
            options={(['permanent', 'primary', 'mixed'] as const).map((d) => ({ value: d, label: t(`widgets.teeth.dentitions.${d}`) }))}
          />
        </div>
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
          {t('widgets.teeth.selectMany')}
        </Button>
      </div>

      {/* chart */}
      {/* dir="ltr" on the scroller too: in Arabic the box would otherwise start scrolled to its right end (tooth 28) */}
      <div dir="ltr" className="scroll-thin overflow-x-auto rounded-xl border border-line bg-surface-2 p-2 sm:p-3" data-tooth-chart>
        <div className="mx-auto min-w-[736px] max-w-[1000px]">
          <ToothGrid
            dentition={data.dentition}
            system={data.system}
            statusOf={(f) => data.teeth[f]?.status ?? []}
            marks={marks}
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
        <div className="flex flex-col gap-3 rounded-xl border border-accent/40 bg-accent-soft/50 p-3" role="region" aria-label={t('widgets.teeth.selectMany')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13.5px] font-semibold text-ink" aria-live="polite">
              {selected.size ? t('widgets.teeth.selectedCount', { count: selected.size }) : t('widgets.teeth.selectHint')}
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" disabled={!selected.size} onClick={() => setSelected(new Set())}>
                {t('widgets.teeth.clearSelection')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setMulti(false);
                  setSelected(new Set());
                }}
              >
                {t('widgets.teeth.done')}
              </Button>
            </div>
          </div>
          <div role="group" aria-label={t('widgets.teeth.applyTo')}>
            <OptionPicker
              nodes={tree.findings}
              labels={data.labels}
              lang={lang}
              main={[...mainRoots, ...moreRoots]}
              held={heldByAll}
              disabled={!selected.size}
              onToggle={applyToSelected}
              columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
              swatch={(id) => <StatusSwatch status={id} marks={marks} className="h-8 w-5 shrink-0" />}
            />
          </div>
        </div>
      )}

      {/* legend and summary */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div>
          <h4 className="mb-2 text-[13px] font-bold text-ink-2">{t('widgets.teeth.legend')}</h4>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
            {legendIds.map((id) => (
              <li key={id} className="flex items-center gap-2 text-[12.5px] text-ink-2">
                <StatusSwatch status={id} marks={marks} className="h-9 w-[22px] shrink-0" />
                <span className="leading-tight">{pick(id.includes('.') ? pathOf(tree, data.labels, id) : labelOf(tree, data.labels, id), lang)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-[13px] font-bold text-ink-2">{t('widgets.teeth.summary')}</h4>
            {anyData && (
              <Button variant="ghost" size="sm" icon={<X className="size-4" />} onClick={clearAll}>
                {t('widgets.teeth.clearChart')}
              </Button>
            )}
          </div>
          {summary.length ? (
            <ul className="flex flex-col gap-1 text-[13.5px] text-ink" aria-live="polite">
              {summary.map((s) => (
                <li key={s.status} className="flex gap-2" data-status={s.status}>
                  <span className="shrink-0 font-semibold">{pick(s.short, lang)}:</span>
                  <span dir="ltr" className="min-w-0 text-ink-2">
                    {teethText(data, s)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13.5px] text-ink-3">{t('widgets.teeth.empty')}</p>
          )}
        </div>
      </div>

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
              aria-label={active ? t('widgets.teeth.toothAria', { n: toothText(active, data.system) }) : undefined}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                lastEl.current?.focus({ preventScroll: true });
              }}
              className="scroll-thin z-[var(--z-popover)] max-h-[var(--radix-popover-content-available-height)] w-[min(92vw,380px)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-3 shadow-lg outline-none"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14.5px] font-bold text-ink">{active ? t('widgets.teeth.toothAria', { n: toothText(active, data.system) }) : ''}</p>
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
        <Dialog
          open={!!active}
          onOpenChange={(o) => !o && closePicker()}
          title={active ? t('widgets.teeth.toothAria', { n: toothText(active, data.system) }) : ''}
          description={active ? toothName(active, lang) : undefined}
          size="sm"
        >
          {picker}
        </Dialog>
      )}
    </div>
  );
}
