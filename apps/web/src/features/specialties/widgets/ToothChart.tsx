/**
 * The tooth chart widget (`teeth`): the mouth seen from above (see teeth/MouthChart.tsx). Tap a tooth and a pop-up opens at once with its story and
 * the findings to set (see teeth/ToothPopup.tsx); Shift / Ctrl + click or "Add more teeth" selects several, and so do a drag, the four quarter
 * buttons and Full mouth / Upper / Lower. On wide screens the map is on the start side and the controls, key and summary on the end side, where
 * the pop-up opens; on narrower screens everything is one column. The page never moves by itself.
 * Stored by FDI number whatever numbering is shown; the numbering and dentition switches never change the data.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccountPref } from '@/features/prefs/accountPref';
import { Segmented } from '@/ui/primitives';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { DentitionTabs, useDentitionTabs, type DentitionTab } from './teeth/DentitionTabs';
import { SelectTeethBar } from './teeth/SelectTeethBar';
import { confirmDialog, toast } from '@/ui/overlays';
import type { WidgetEditorProps } from './editors';
import { pick, type Lang } from './schema';
import { type ChartPanelProps } from './teeth/ChartPanel';
import { QuickSelect, scopeOf } from './teeth/QuickSelect';
import { groupTextOf } from './teeth/toothGroups';
import { MouthChart, OcclusalSwatch } from './teeth/MouthChart';
import { ToothPopup } from './teeth/ToothPopup';
import { ChartSummary, splitName, type SummaryRow } from './teeth/ChartSummary';
import { hostBadge, rowWaiting, useHostPopup, waitingSuffix, type ChartHost } from './teeth/host';
import { ChartsWaitingBar, useEditorWaiting } from '@/features/team/charts/editorWaiting';
import { useChartPopup } from './teeth/useChartPopup';
import { mouthRows } from './teeth/mouthMap';
import {
  NOTE_MAX,
  applyStatusTogether,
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
import { recordUse } from './teeth/usage';
import { NUMBERING_SYSTEMS, defaultSystem, isPrimary, setChosenSystem, toothText, type Dentition, type NumberingSystem } from './teeth/numbering';
import { moreTeeth } from './teeth/moreTeeth';

/** The dentist's preferred numbering system: an account preference (kept on this device, the same on their other devices), read when a new chart starts. */
export function useNumberingPreference(): [NumberingSystem, (s: NumberingSystem) => void] {
  const [pref, setPref] = useAccountPref('toothNumbering');
  const choose = useCallback(
    (s: NumberingSystem) => {
      setChosenSystem(s); // at once, for the words written outside this screen
      setPref(s);
    },
    [setPref],
  );
  return [pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), choose];
}

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');

export function ToothChart({ value, onChange, specialty, host }: WidgetEditorProps<unknown> & { host?: ChartHost }) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const [pref, savePref] = useNumberingPreference();

  const stored = storedSystem(value);
  const tree = useToothTree(specialty);
  const parsed = useMemo(() => parseToothChart(value, tree), [value, tree]);
  // A new chart has no system of its own yet: it shows the dentist's saved preference.
  const data: ToothChartData = useMemo(() => (host ? { ...parsed, system: host.system, dentition: host.dentition } : { ...parsed, system: stored ?? pref }), [parsed, stored, pref, host?.system, host?.dentition]); // eslint-disable-line react-hooks/exhaustive-deps -- `host` is read by its two fields

  // New design (not on the team page): Adult teeth | Baby teeth, each a full-size chart; the tab is a view only (see teeth/DentitionTabs.tsx).
  const tabbed = !host && readDiagnoseProto() !== null;
  const recordedList = useMemo(() => recordedTeeth(data), [data]);
  const tabs = useDentitionTabs(specialty, recordedList);
  const drawn = tabbed ? tabs.drawn : data.dentition;
  const rows = useMemo(() => mouthRows(drawn), [drawn]);
  const root = useRef<HTMLDivElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const ui = useChartPopup(rows, root);
  const switchTab = (next: DentitionTab) => {
    if (next === tabs.tab) return;
    // the ticked teeth belong to the tab that was shown; "Select teeth" stays on for the other tab
    if (ui.picking) ui.startPicking();
    else ui.clear();
    tabs.setTab(next);
  };
  useHostPopup(host, ui.open);
  // In the editor: the teeth that a colleague's edit waits on carry a clock (the chart itself is the lead's real one).
  const editorWaiting = useEditorWaiting('findings', data, tree);
  const marked = useMemo(() => host ?? (editorWaiting ? { waiting: editorWaiting } : undefined), [host, editorWaiting]);
  const sel = ui.sel;
  /** The finding applied last in this session (not kept): the pop-up offers it as "Same as last". */
  const [lastApplied, setLastApplied] = useState<string | null>(null);

  const commit = useCallback((next: ToothChartData) => onChange(next), [onChange]);

  const toothLabel = useCallback(
    (fdi: string) => {
      const n = data.system === 'FDI' ? fdi : `${toothText(fdi, data.system)} (FDI ${fdi})`;
      const list = (data.teeth[fdi]?.status ?? []).map((s) => pick(pathOf(tree, data.labels, s), lang).toLocaleLowerCase(lang)).join(lang === 'ar' ? '، ' : ', ');
      return (list ? t('widgets.teeth.toothAriaWith', { n, list }) : t('widgets.teeth.toothAria', { n })) + waitingSuffix(marked, fdi, lang === 'ar' ? '، ' : ', ');
    },
    [data, tree, lang, t, marked],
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
    commit(applyStatusTogether(data, targets, s, !everyHas, tree));
    if (!everyHas) {
      setLastApplied(s);
      recordUse('findings', s);
    }
  };
  /** The options EVERY selected tooth holds (for one tooth: its own). */
  const heldByAll = useMemo(() => {
    if (!targets.length) return [];
    return (data.teeth[targets[0]]?.status ?? []).filter((id) => targets.every((f) => data.teeth[f]?.status.includes(id)));
  }, [targets, data]);
  const clearSelected = () => {
    commit(targets.reduce((acc, f) => clearTooth(acc, f), data));
  };
  /** "+ UL3", "+ All four", "+ UR4": the teeth join the selection and get what the selected teeth hold, as one choice made together. */
  const more = useMemo(() => (tabbed ? moreTeeth(targets, rows.flat(), ui.prev) : undefined), [tabbed, targets, rows, ui.prev]);
  const addMore = (extra: string[]) => {
    if (heldByAll.length) commit(heldByAll.reduce((acc, s) => applyStatusTogether(acc, [...targets, ...extra], s, true, tree), data));
    ui.addTeeth(extra);
  };
  // The note of "Other": one text for every selected tooth that holds it (the picker shows the field while ALL selected teeth hold "other").
  const noteTeeth = useMemo(() => targets.filter((f) => data.teeth[f]?.status.includes('other')), [targets, data]);
  const noteTexts = noteTeeth.map((f) => data.teeth[f]?.note ?? '');
  const noteMixed = noteTexts.some((x) => x !== noteTexts[0]);
  const editNote = (text: string) => {
    if (!noteTeeth.length) return;
    commit(noteTeeth.reduce((acc, f) => setNote(acc, f, text), data));
  };

  const marks = useMemo(() => ({ tree, labels: data.labels }), [tree, data.labels]);
  const summary = useMemo(() => summarize(data, tree), [data, tree]);
  const { main: mainRoots } = useMemo(() => findingsFor(specialty, tree), [specialty, tree]);
  const summaryRows = useMemo<SummaryRow[]>(
    () =>
      summary.map((x) => {
        const groupOf = (teeth: readonly string[]) => {
          const group = groupTextOf(teeth, data.dentition, lang);
          return group ? { group } : {};
        };
        const waiting = rowWaiting(host, x.status, x.teeth);
        return { id: x.status, ...splitName(tree.findings, data.labels, x.status, lang, true), teeth: x.teeth, chips: teethChips(data, x), ...(x.status === 'other' ? {} : groupOf(x.teeth)), ...(waiting ? { waiting } : {}) };
      }),
    [summary, tree, data, lang, host?.waiting, host?.words], // eslint-disable-line react-hooks/exhaustive-deps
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
    () => ({ nodes: tree.findings, labels: data.labels, side: 'findings', specialty, main: mainRoots, swatch: (id) => <OcclusalSwatch side="findings" id={id} marks={marks} className="size-8 shrink-0" /> }),
    [tree, data.labels, specialty, mainRoots, marks],
  );

  const lastOption = lastApplied ? { id: lastApplied, label: pick(pathOf(tree, data.labels, lastApplied), lang) } : undefined;

  return (
    <>
      {!host && <ChartsWaitingBar side="findings" />}
      <div ref={root} className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,484px)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-4">
        {/* controls (the end column from `lg` on) */}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3 lg:col-start-2 lg:row-start-1">
          {/* the numbering and the dentition are the case's own outside the editor (a host): nothing to change here */}
          {!host && (() => {
            const numbering = (
              <div className="flex flex-col gap-1">
                <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.teeth.numbering')}</span>
                <Segmented size="sm" value={data.system} onChange={setSystem} options={NUMBERING_SYSTEMS.map((s) => ({ value: s, label: systemLabel(s) }))} />
              </div>
            );
            const numberingAndDentition = (
              <>
                {numbering}
                <div className="flex flex-col gap-1">
                  <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.teeth.dentition')}</span>
                  <Segmented
                    size="sm"
                    value={data.dentition}
                    onChange={setDentition}
                    options={(['permanent', 'primary', 'mixed'] as const).map((d) => ({ value: d, label: t(`widgets.teeth.dentitions.${d}`) }))}
                  />
                </div>
              </>
            );
            // New design: the adult / baby teeth are the tabs above the chart; only the numbering sits under one quiet fold
            return tabbed ? (
              <details className="w-full text-[13px] text-ink-2">
                <summary className="cursor-pointer select-none py-1 font-semibold text-ink-3">{t('widgets.teeth.numberingFold')}</summary>
                <div className="mt-2 flex flex-wrap items-end gap-x-5 gap-y-3">{numbering}</div>
              </details>
            ) : (
              numberingAndDentition
            );
          })()}
          <QuickSelect rows={rows} selected={sel.selected} onSelect={ui.select} onClear={ui.clear} fronts={tabbed} />
        </div>

        {/* the map: the mouth seen from above (the pop-up opens next to it) */}
        <div ref={mapBox} className="mx-auto w-full max-w-[508px] rounded-xl border border-line bg-surface-2 p-2 sm:p-3 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mx-0" data-tooth-chart>
          {tabbed && <DentitionTabs tab={tabs.tab} counts={tabs.counts} onChange={switchTab} />}
          {tabbed && <SelectTeethBar picking={ui.picking} count={sel.selected.size} onChoose={ui.choosePicked} onCancel={ui.cancelPicking} />}
          <MouthChart
            dentition={drawn}
            system={data.system}
            statusOf={(f) => data.teeth[f]?.status ?? []}
            marks={marks}
            badgeOf={hostBadge(marked)}
            selected={sel.selected}
            label={toothLabel}
            onPick={ui.onPick}
            onExtend={sel.extend}
            onRange={ui.onRange}
            {...(tabbed ? { onHold: ui.onHold } : {})}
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
            note: targets.length ? { value: noteMixed ? '' : (noteTexts[0] ?? ''), max: NOTE_MAX, mixed: noteMixed, onChange: editNote } : undefined,
            chart: data,
            canClear: targets.some((f) => !!data.teeth[f]),
            onClear: clearSelected,
            ...(more ? { more, onMore: addMore } : {}),
            ...(host ? { host } : {}),
          }}
          system={data.system}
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
              onClear={host ? undefined : clearAll}
              onSelect={(teeth) => {
                if (tabbed) tabs.follow(teeth);
                ui.select(teeth);
              }}
            />
          </div>
        )}
      </div>
    </>
  );
}
