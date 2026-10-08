/**
 * The tooth chart widget (`teeth`): the mouth seen from above (see teeth/MouthChart.tsx). Tap a tooth and a pop-up opens at once with its story and
 * the findings to set (see teeth/ToothPopup.tsx); Shift / Ctrl + click or "Add more teeth" selects several, and so do a drag, the four quarter
 * buttons and Whole mouth / Upper / Lower. On wide screens the map is on the start side and the controls, key and summary on the end side, where
 * the pop-up opens; on narrower screens everything is one column. The page never moves by itself.
 * Stored by FDI number whatever numbering is shown; the numbering and dentition switches never change the data.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccountPref } from '@/features/prefs/accountPref';
import { Segmented } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import type { WidgetEditorProps } from './editors';
import { pick, type Lang } from './schema';
import { type ChartPanelProps } from './teeth/ChartPanel';
import { ToothStateControl } from '@/features/cases/editor/ToothStateControl';
import { QuickSelect, scopeOf } from './teeth/QuickSelect';
import { MouthChart, OcclusalSwatch } from './teeth/MouthChart';
import { ToothPopup } from './teeth/ToothPopup';
import { ChartSummary, splitName, type SummaryRow } from './teeth/ChartSummary';
import { useChartPopup } from './teeth/useChartPopup';
import { mouthRows } from './teeth/mouthMap';
import {
  NOTE_MAX,
  applyStatus,
  clearTooth,
  findingsFor,
  parseToothChart,
  pathOf,
  recordedTeeth,
  setNote,
  storedSystem,
  summarize,
  teethChips,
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

  const rows = useMemo(() => mouthRows(data.dentition), [data.dentition]);
  const root = useRef<HTMLDivElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const ui = useChartPopup(rows, root);
  const sel = ui.sel;
  /** The finding applied last in this session (not kept): the pop-up offers it as "Same as last". */
  const [lastApplied, setLastApplied] = useState<string | null>(null);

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
    if (!everyHas) setLastApplied(s);
  };
  /** The options EVERY selected tooth holds (for one tooth: its own). */
  const heldByAll = useMemo(() => {
    if (!targets.length) return [];
    return (data.teeth[targets[0]]?.status ?? []).filter((id) => targets.every((f) => data.teeth[f]?.status.includes(id)));
  }, [targets, data]);
  const clearSelected = () => {
    commit(targets.reduce((acc, f) => clearTooth(acc, f), data));
  };
  const one = targets.length === 1 ? targets[0] : null;
  const editNote = (text: string) => {
    if (!one) return;
    commit(setNote(data, one, text));
  };

  const marks = useMemo(() => ({ tree, labels: data.labels }), [tree, data.labels]);
  const summary = useMemo(() => summarize(data, tree), [data, tree]);
  const { main: mainRoots, more: moreRoots } = useMemo(() => findingsFor(specialty, tree), [specialty, tree]);
  const summaryRows = useMemo<SummaryRow[]>(
    () => summary.map((x) => ({ id: x.status, ...splitName(tree.findings, data.labels, x.status, lang), teeth: x.teeth, chips: teethChips(data, x) })),
    [summary, tree, data, lang],
  );
  const anyData = recordedTeeth(data).length > 0;
  const showSummary = summary.length > 0 || anyData;

  const clearAll = async () => {
    const ok = await confirmDialog({ title: t('widgets.teeth.clearConfirmTitle'), body: t('widgets.teeth.clearConfirmBody'), confirmLabel: t('widgets.teeth.clearChart'), danger: true });
    if (ok) {
      ui.clear();
      commit({ ...data, teeth: {} });
    }
  };

  const systemLabel = (s: NumberingSystem) => t(`widgets.teeth.system.${s}`);
  const scope = scopeOf(rows, sel.selected);
  const pickerSpec = useMemo<ChartPanelProps['picker']>(
    () => ({ nodes: tree.findings, labels: data.labels, main: mainRoots, more: moreRoots, last: 'other', moreLabel: t('widgets.teeth.moreFindings'), fewerLabel: t('widgets.teeth.fewerFindings'), swatch: (id) => <OcclusalSwatch side="findings" id={id} marks={marks} className="size-8 shrink-0" /> }),
    [tree, data.labels, mainRoots, moreRoots, marks, t],
  );

  const lastOption = lastApplied ? { id: lastApplied, label: pick(pathOf(tree, data.labels, lastApplied), lang) } : undefined;

  return (
    <div ref={root} className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,484px)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-4">
      {/* controls (the end column from `lg` on) */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 lg:col-start-2 lg:row-start-1">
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
        <QuickSelect rows={rows} selected={sel.selected} onSelect={ui.select} onClear={ui.clear} />
      </div>

      {/* the map: the mouth seen from above (the pop-up opens next to it) */}
      <div ref={mapBox} className="mx-auto w-full max-w-[508px] rounded-xl border border-line bg-surface-2 p-2 sm:p-3 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mx-0" data-tooth-chart>
        <MouthChart
          dentition={data.dentition}
          system={data.system}
          statusOf={(f) => data.teeth[f]?.status ?? []}
          marks={marks}
          selected={sel.selected}
          label={toothLabel}
          onPick={ui.onPick}
          onExtend={sel.extend}
          onRange={ui.onRange}
          quadrants={{ onSelect: ui.select }}
          groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
        />
      </div>

      {/* the pop-up: the story of one tooth, and the findings to set on the selected teeth */}
      <ToothPopup
        panel={{
          kind: 'findings',
          teeth: targets,
          lang,
          tree,
          picker: pickerSpec,
          last: lastOption,
          held: heldByAll,
          onToggle: applyToSelected,
          note: one ? { value: data.teeth[one]?.note ?? '', max: NOTE_MAX, onChange: editNote } : undefined,
          canClear: targets.some((f) => !!data.teeth[f]),
          onClear: clearSelected,
          stateExtra: stateExtra ?? finishedControl,
        }}
        system={data.system}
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

      {/* summary: one row per finding in use; a row selects its teeth and opens the pop-up */}
      {showSummary && (
        <div className="lg:col-start-2 lg:row-start-2">
          <ChartSummary
            side="findings"
            heading={t('widgets.teeth.summary')}
            rows={summaryRows}
            marks={marks}
            rowAttr="data-status"
            clearLabel={t('widgets.teeth.clearChart')}
            onClear={clearAll}
            onSelect={ui.select}
          />
        </div>
      )}
    </div>
  );
}
