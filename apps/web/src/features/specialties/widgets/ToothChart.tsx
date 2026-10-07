/**
 * The tooth chart widget (`teeth`): an odontogram with two arches. Tap teeth to select them (one, several, or Whole mouth / Upper / Lower
 * with the buttons above the chart); the panel under the chart then shows the findings to set on all of them (see teeth/ChartPanel.tsx).
 *
 * Phones: the arches keep their 44 px tooth buttons and the chart scrolls sideways inside its own box (stacking the arches would
 * not make 16 teeth fit 375 px either, and a stacked chart loses the one-glance view). On a mouse screen the chart fits its box.
 * Stored by FDI number whatever numbering is shown; the numbering and dentition switches never change the data.
 */
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useAccountPref } from '@/features/prefs/accountPref';
import { Button, Segmented, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import type { WidgetEditorProps } from './editors';
import { pick, type Lang } from './schema';
import { ChartPanel, type ChartPanelProps } from './teeth/ChartPanel';
import { ToothStateControl } from '@/features/cases/editor/ToothStateControl';
import { QuickSelect, scopeOf } from './teeth/QuickSelect';
import { StatusSwatch, ToothGrid, ToothGridFrame, chartRows } from './teeth/ToothGrid';
import { useSelectionEscape, useToothSelection } from './teeth/useToothSelection';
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
import { NUMBERING_SYSTEMS, isPrimary, toothText, type Dentition, type NumberingSystem } from './teeth/numbering';

/** The dentist's preferred numbering system: an account preference (kept on this device, the same on their other devices), read when a new chart starts. */
export function useNumberingPreference(): [NumberingSystem, (s: NumberingSystem) => void] {
  const [pref, setPref] = useAccountPref('toothNumbering');
  return [pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI', setPref];
}

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

/** Beside a tooth's state in the panel: the dentist's own word on whether the tooth is finished (it draws nothing when no case is open). */
const finishedControl = (fdi: string) => <ToothStateControl fdi={fdi} />;

export function ToothChart({ value, onChange, specialty, stateExtra }: WidgetEditorProps<unknown> & Pick<ChartPanelProps, 'stateExtra'>) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const [pref, savePref] = useNumberingPreference();

  const stored = storedSystem(value);
  const tree = useToothTree(specialty);
  const parsed = useMemo(() => parseToothChart(value, tree), [value, tree]);
  // A new chart has no system of its own yet: it shows the dentist's saved preference.
  const data: ToothChartData = useMemo(() => ({ ...parsed, system: stored ?? pref }), [parsed, stored, pref]);

  const rows = useMemo(() => chartRows(data.dentition), [data.dentition]);
  const sel = useToothSelection(rows);
  const root = useRef<HTMLDivElement>(null);
  useSelectionEscape(root, sel.selected.size > 0, sel.clear, sel.lastFdi);

  const commit = useCallback((next: ToothChartData) => onChange(next), [onChange]);

  const toothLabel = useCallback(
    (fdi: string) => {
      const n = data.system === 'FDI' ? fdi : `${toothText(fdi, data.system)} (FDI ${fdi})`;
      const list = (data.teeth[fdi]?.status ?? []).map((s) => pick(pathOf(tree, data.labels, s), lang).toLocaleLowerCase(lang)).join(lang === 'ar' ? '، ' : ', ');
      return list ? t('widgets.teeth.toothAriaWith', { n, list }) : t('widgets.teeth.toothAria', { n });
    },
    [data, tree, lang, t],
  );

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

  const targets = sel.list;
  /** A tap on an option: set it on every selected tooth, or take it off them all when they all hold it. */
  const applyToSelected = (s: string) => {
    if (!targets.length) return;
    const everyHas = targets.every((f) => data.teeth[f]?.status.includes(s));
    commit(applyStatus(data, targets, s, !everyHas, tree));
    sel.applied();
  };
  /** The options EVERY selected tooth holds (for one tooth: its own). */
  const heldByAll = useMemo(() => {
    if (!targets.length) return [];
    return (data.teeth[targets[0]]?.status ?? []).filter((id) => targets.every((f) => data.teeth[f]?.status.includes(id)));
  }, [targets, data]);
  const clearSelected = () => {
    commit(targets.reduce((acc, f) => clearTooth(acc, f), data));
    sel.applied();
  };
  const one = targets.length === 1 ? targets[0] : null;
  const editNote = (text: string) => {
    if (!one) return;
    commit(setNote(data, one, text));
    sel.applied();
  };

  const marks = useMemo(() => ({ tree, labels: data.labels }), [tree, data.labels]);
  const summary = useMemo(() => summarize(data, tree), [data, tree]);
  const { main: mainRoots, more: moreRoots } = useMemo(() => findingsFor(specialty, tree), [specialty, tree]);
  /** The key of the legend: every offered root (a retired one only while the chart uses it), then the branches the chart uses. */
  const legendIds = useMemo(() => {
    const roots = [...mainRoots, ...moreRoots].filter((id) => !tree.findings.find((n) => n.id === id)?.retired || summary.some((s) => s.root === id));
    return [...roots, ...summary.filter((s) => s.status !== s.root).map((s) => s.status)];
  }, [summary, tree, mainRoots, moreRoots]);
  const anyData = recordedTeeth(data).length > 0;
  const showSummary = summary.length > 0 || anyData;

  const clearAll = async () => {
    const ok = await confirmDialog({ title: t('widgets.teeth.clearConfirmTitle'), body: t('widgets.teeth.clearConfirmBody'), confirmLabel: t('widgets.teeth.clearChart'), danger: true });
    if (ok) {
      sel.clear();
      commit({ ...data, teeth: {} });
    }
  };

  const systemLabel = (s: NumberingSystem) => t(`widgets.teeth.system.${s}`);
  const scope = scopeOf(rows, sel.selected);
  const pickerSpec = useMemo<ChartPanelProps['picker']>(
    () => ({ nodes: tree.findings, labels: data.labels, main: [...mainRoots, ...moreRoots], swatch: (id) => <StatusSwatch status={id} marks={marks} className="h-8 w-5 shrink-0" /> }),
    [tree, data.labels, mainRoots, moreRoots, marks],
  );

  return (
    <div ref={root} className="flex flex-col gap-4">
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
        <QuickSelect rows={rows} selected={sel.selected} onSelect={sel.replace} onClear={sel.clear} className="ms-auto" />
      </div>

      {/* chart */}
      <ToothGridFrame>
        <ToothGrid
          dentition={data.dentition}
          system={data.system}
          statusOf={(f) => data.teeth[f]?.status ?? []}
          marks={marks}
          selected={sel.selected}
          pressable
          label={toothLabel}
          onPick={(fdi, _el, mods) => sel.tap(fdi, mods?.shift)}
          onExtend={sel.extend}
          groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
        />
      </ToothGridFrame>

      {/* the panel under the chart: the story of one tooth, and the findings to set on the selected teeth */}
      <ChartPanel
        kind="findings"
        teeth={targets}
        scope={scope}
        system={data.system}
        lang={lang}
        tree={tree}
        picker={pickerSpec}
        held={heldByAll}
        onToggle={applyToSelected}
        note={one ? { value: data.teeth[one]?.note ?? '', max: NOTE_MAX, onChange: editNote } : undefined}
        canClear={targets.some((f) => !!data.teeth[f])}
        onClear={clearSelected}
        stateExtra={stateExtra ?? finishedControl}
      />

      {/* legend and summary */}
      <div className={cx('grid gap-4', showSummary && 'lg:grid-cols-[1fr_1fr]')}>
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
        {showSummary && (
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="text-[13px] font-bold text-ink-2">{t('widgets.teeth.summary')}</h4>
              {anyData && (
                <Button variant="ghost" size="sm" icon={<X className="size-4" />} onClick={clearAll}>
                  {t('widgets.teeth.clearChart')}
                </Button>
              )}
            </div>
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
          </div>
        )}
      </div>
    </div>
  );
}
