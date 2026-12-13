/**
 * The periodontal chart widget (`perioChart`): probing depths, bleeding, recession, mobility, furcation and plaque, entered fast.
 *
 * Entry: the chart has four surface tabs (upper buccal, upper palatal, lower lingual, lower buccal) and shows ONE at a time, so a
 * phone screen is never asked to hold 168 sites. Type a depth and the chart moves to the next site in the standard charting order
 * (one serpentine path, see `perio/model.ts`); "B" marks bleeding, "+" then a digit gives 10–15, Enter and the arrows move around,
 * Backspace clears. On touch screens a big number pad (44 px keys) does the same. Teeth the tooth chart marks as missing are skipped;
 * marking a tooth missing here writes it into the tooth chart (one shared record, no second list to keep in step).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Delete, Droplet } from 'lucide-react';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import { Checkbox, Segmented, cx } from '@/ui/primitives';
import type { WidgetEditorProps } from './editors';
import { pick, type Lang } from './schema';
import { PERIO_MODIFIERS, PERIO_NORMS } from './norms.perio';
import { SuggestionStrip } from './SchemaWidgetEditor';
import { currentGlobalFeatures } from '@/features/appconfig/store';
import { writeToolOnDraft } from '@/features/cases/cycle/sync';
import { useNumberingPreference } from './ToothChart';
import { applyStatus, hasRoot, parseToothChart, storedSystem } from './teeth/model';
import { ARCH_ORDER, toothName, toothText } from './teeth/numbering';
import {
  SURFACES,
  SURFACE_DIRECTION,
  absentTeeth,
  canHaveFurcation,
  chartTeeth,
  chartingPath,
  displaySites,
  isChartable,
  isThirdMolar,
  parsePerioChart,
  setFurcation,
  setMobility,
  setPd,
  setPlaque,
  setRecession,
  siteName,
  surfaceArch,
  surfaceSide,
  surfaceTeeth,
  toggleBop,
  type DiabetesLevel,
  type PerioChartData,
  type SiteRef,
  type SmokingLevel,
  type Surface,
} from './perio/model';
import { assessPerio, perioSuggestions } from './perio/staging';
import { AssessmentPanel } from './perio/AssessmentPanel';
import { perioReadContext } from './perio/readContext';
import type { ReadContext } from './schema';
import { summaryRows } from './perio/table';

const toLang = (l: string): Lang => (l.startsWith('ar') ? 'ar' : 'en');
type Tab = Surface | 'teeth';
const same = (a: SiteRef | null, b: SiteRef) => !!a && a.tooth === b.tooth && a.site === b.site;
const cellKey = (s: SiteRef) => `${s.tooth}.${s.site}`;
const ROMAN = ['0', 'I', 'II', 'III'];

/** Colour of a probing depth; the number is always written too, so colour is never the only cue. */
const pdTone = (pd: number | null | undefined): string =>
  pd === null || pd === undefined ? 'bg-surface text-ink-3' : pd >= PERIO_NORMS.pd.deep ? 'bg-danger text-on-danger font-extrabold' : pd >= PERIO_NORMS.pd.watch ? 'bg-warn-soft text-ink font-extrabold border-warn' : 'bg-surface text-ink font-semibold';

/* ---------------------------------------------------------------- recession (one value per tooth and side) */

function RecessionInput({ label, value, onSet }: { label: string; value: number | undefined; onSet: (n: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value === undefined ? '' : String(value));
  }, [value]);
  return (
    <input
      aria-label={label}
      dir="ltr"
      inputMode="text"
      autoComplete="off"
      value={text}
      placeholder="–"
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        setText(value === undefined ? '' : String(value));
      }}
      onChange={(e) => {
        // Digits, with one leading minus sign for a margin ABOVE the cemento-enamel junction (a healthy gingiva usually covers it).
        const typed = e.target.value.replace('−', '-');
        const raw = (typed.trimStart().startsWith('-') ? '-' : '') + typed.replace(/[^\d]/g, '').slice(0, 2);
        setText(raw);
        if (raw === '') return onSet(undefined);
        if (raw === '-') return; // waiting for the digits
        const n = Number(raw) || 0; // "-0" is 0
        if (n <= PERIO_NORMS.maxRecession && n >= -PERIO_NORMS.maxCoronal) onSet(n);
      }}
      className="h-9 w-full rounded-md border border-line bg-surface px-1 text-center text-[13px] font-semibold tabular-nums text-ink outline-none placeholder:text-ink-3 focus:border-accent focus:ring-[3px] focus:ring-accent/20 pointer-coarse:h-11"
    />
  );
}

/* ---------------------------------------------------------------- the number pad */

function NumberPad({ plus, onDigit, onPlus, onBop, onClear, onStep, show }: { plus: boolean; onDigit: (n: number) => void; onPlus: () => void; onBop: () => void; onClear: () => void; onStep: (d: -1 | 1) => void; show: boolean }) {
  const { t } = useTranslation();
  const key = 'flex min-h-12 items-center justify-center rounded-xl border border-line bg-surface text-[18px] font-bold text-ink outline-none select-none transition-colors active:bg-surface-3 focus-visible:ring-[3px] focus-visible:ring-accent/50 hover:bg-surface-2';
  const digit = (n: number) => (
    <button key={n} type="button" className={key} onClick={() => onDigit(n)}>
      {n}
    </button>
  );
  return (
    <div dir="ltr" role="group" aria-label={t('widgets.perio.pad.label')} data-pad className={cx('grid-cols-4 gap-2 rounded-2xl border border-line bg-surface-2 p-2', show ? 'grid' : 'hidden pointer-coarse:grid')}>
      {[7, 8, 9].map(digit)}
      <button type="button" className={cx(key, 'text-[15px]')} aria-label={t('widgets.perio.pad.backAria')} onClick={onClear}>
        <Delete className="size-5" aria-hidden />
      </button>
      {[4, 5, 6].map(digit)}
      <button type="button" className={cx(key, 'gap-1 text-[15px]')} aria-label={t('widgets.perio.pad.bopAria')} onClick={onBop}>
        <Droplet className="size-4 text-danger" aria-hidden />
        {t('widgets.perio.pad.bop')}
      </button>
      {[1, 2, 3].map(digit)}
      <button type="button" className={cx(key, 'text-[15px]', plus && 'border-accent bg-accent-soft text-accent-text')} aria-pressed={plus} aria-label={t('widgets.perio.pad.plusAria')} onClick={onPlus}>
        {t('widgets.perio.pad.plus')}
      </button>
      <button type="button" className={key} aria-label={t('widgets.perio.pad.prev')} onClick={() => onStep(-1)}>
        <ChevronLeft className="size-5" aria-hidden />
      </button>
      <button type="button" className={cx(key, 'col-span-2')} onClick={() => onDigit(0)}>
        0
      </button>
      <button type="button" className={key} aria-label={t('widgets.perio.pad.next')} onClick={() => onStep(1)}>
        <ChevronRight className="size-5" aria-hidden />
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- the editor */

export function PerioChart({ value, onChange, specialty }: WidgetEditorProps<unknown>) {
  const { t, i18n } = useTranslation();
  const lang = toLang(i18n.language);
  const [pref] = useNumberingPreference();
  const toothRaw = useEditor((s) => s.c?.widgets?.teeth);
  // The patient (age) and the other tools of the case (Medical risk: smoking, HbA1c), for the grade proposal.
  const patient = useEditor((s) => s.c?.patient);
  const widgets = useEditor((s) => s.c?.widgets);
  // (read through this specialty's template, so what it takes from the Medical risk record follows the norms of that tool's own form)
  const custom = useSpecialties((s) => s.custom);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ctx = useMemo<ReadContext | undefined>(() => perioReadContext(patient, widgets, getSpecialty(specialty)), [patient, widgets, specialty, custom]);

  const data = useMemo(() => parsePerioChart(value), [value]);
  const absent = useMemo(() => absentTeeth(toothRaw), [toothRaw]);
  const teeth = useMemo(() => chartTeeth(data, absent), [data, absent]);
  const system = data.system ?? storedSystem(toothRaw) ?? pref;
  const numbered = (fdi: string) => toothText(fdi, system);

  const [tab, setTab] = useState<Tab>('UB');
  const [active, setActive] = useState<SiteRef | null>(null);
  const [plus, setPlus] = useState(false);
  const [padOn, setPadOn] = useState(false);
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const wantFocus = useRef(false);
  const tabId = useId();

  const surface: Surface | null = tab === 'teeth' ? null : tab;
  const path = useMemo(() => (surface ? chartingPath(surface, teeth) : []), [surface, teeth]);
  const here = active && path.some((p) => same(active, p)) ? active : null;
  const index = here ? path.findIndex((p) => same(here, p)) : -1;

  const commit = (next: PerioChartData) => onChange({ ...next, system: next.system ?? system });

  // Move the keyboard focus to the active cell after the chart moved on by itself (auto-advance, Enter, the pad).
  useEffect(() => {
    if (!wantFocus.current || !here) return;
    wantFocus.current = false;
    const el = cells.current.get(cellKey(here));
    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [here]);

  const go = (i: number) => {
    const step = path[Math.max(0, Math.min(path.length - 1, i))];
    if (!step) return;
    wantFocus.current = true;
    setActive(step);
  };
  const current = (): SiteRef | null => here ?? path[0] ?? null;

  const enterDigit = (digit: number) => {
    const cur = current();
    if (!cur) return;
    const n = plus ? 10 + digit : digit;
    setPlus(false);
    if (n > PERIO_NORMS.maxPd) return;
    commit(setPd(data, cur.tooth, cur.site, n));
    const i = path.findIndex((p) => same(cur, p));
    wantFocus.current = true;
    setActive(path[Math.min(path.length - 1, i + 1)] ?? cur);
  };
  const toggleBleeding = () => {
    const cur = current();
    if (!cur) return;
    wantFocus.current = true;
    setActive(cur);
    commit(toggleBop(data, cur.tooth, cur.site));
  };
  const clearHere = () => {
    const cur = current();
    if (!cur) return;
    const i = path.findIndex((p) => same(cur, p));
    if (data.teeth[cur.tooth]?.pd[cur.site] !== null && data.teeth[cur.tooth]?.pd[cur.site] !== undefined) {
      wantFocus.current = true;
      setActive(cur);
      commit(setPd(data, cur.tooth, cur.site, null));
      return;
    }
    // nothing here: step back and clear that one
    const prev = path[Math.max(0, i - 1)];
    if (!prev) return;
    wantFocus.current = true;
    setActive(prev);
    commit(setPd(data, prev.tooth, prev.site, null));
  };

  /** The sites of the surface as drawn, left to right, for the arrow keys. */
  const drawn = useMemo(() => (surface ? surfaceTeeth(surface, teeth).flatMap((tooth) => displaySites(tooth, surfaceSide(surface)).map((site) => ({ tooth, site }))) : []), [surface, teeth]);

  const onCellKey = (e: React.KeyboardEvent, step: SiteRef) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    const i = path.findIndex((p) => same(step, p));
    const prevent = () => e.preventDefault();
    if (/^[0-9]$/.test(k)) {
      prevent();
      setActive(step);
      // the digit applies to THIS cell (the one that has the focus)
      const n = plus ? 10 + Number(k) : Number(k);
      setPlus(false);
      if (n > PERIO_NORMS.maxPd) return;
      commit(setPd(data, step.tooth, step.site, n));
      wantFocus.current = true;
      setActive(path[Math.min(path.length - 1, i + 1)] ?? step);
    } else if (k === '+') {
      prevent();
      setPlus((p) => !p);
    } else if (k === 'b' || k === 'B' || k === ' ') {
      prevent();
      commit(toggleBop(data, step.tooth, step.site));
    } else if (k === 'Enter') {
      prevent();
      go(i + (e.shiftKey ? -1 : 1));
    } else if (k === 'Backspace') {
      prevent();
      setActive(step);
      const has = data.teeth[step.tooth]?.pd[step.site];
      if (has !== null && has !== undefined) commit(setPd(data, step.tooth, step.site, null));
      else {
        const prev = path[Math.max(0, i - 1)];
        if (prev) {
          wantFocus.current = true;
          setActive(prev);
          commit(setPd(data, prev.tooth, prev.site, null));
        }
      }
    } else if (k === 'Delete') {
      prevent();
      commit(setPd(data, step.tooth, step.site, null));
    } else if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'Home' || k === 'End') {
      prevent();
      const j = drawn.findIndex((d) => d.tooth === step.tooth && d.site === step.site);
      const to = k === 'Home' ? 0 : k === 'End' ? drawn.length - 1 : Math.max(0, Math.min(drawn.length - 1, j + (k === 'ArrowRight' ? 1 : -1)));
      const target = drawn[to];
      if (target) {
        wantFocus.current = true;
        setActive({ tooth: target.tooth, site: target.site });
      }
    }
  };

  /** Mark a tooth missing (or present again) in the shared tooth chart. */
  const setMissing = (fdi: string, on: boolean) => {
    useEditor.getState().update((d) => {
      const raw = (d.widgets ?? {}).teeth;
      const cur = parseToothChart(raw);
      // "missing" may be a branch ("missing.extracted"): present again takes off whichever kind the tooth holds
      const next = on ? applyStatus(cur, [fdi], 'missing', true) : (cur.teeth[fdi]?.status ?? []).filter((s) => hasRoot([s], 'missing')).reduce((acc, id) => applyStatus(acc, [fdi], id, false), cur);
      const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      writeToolOnDraft(d, 'teeth', { ...base, formatVersion: 1, dentition: next.dentition, teeth: next.teeth }, currentGlobalFeatures().cycle);
    }, 'widget.teeth');
  };

  const rows = useMemo(() => summaryRows(data, teeth, system, ctx), [data, teeth, system, ctx]);
  const suggested = useMemo(() => perioSuggestions(data, teeth, specialty, ctx), [data, teeth, specialty, ctx]);
  const assessment = useMemo(() => assessPerio(data, teeth, undefined, ctx), [data, teeth, ctx]);

  const sideWord = (s: Surface) => (surfaceSide(s) === 'buccal' ? t('widgets.perio.sides.buccal') : surfaceArch(s) === 'upper' ? t('widgets.perio.sides.palatal') : t('widgets.perio.sides.lingual'));

  /* ---------- the surface grid */
  const renderSurface = (s: Surface) => {
    const list = surfaceTeeth(s, teeth);
    const upper = surfaceArch(s) === 'upper';
    const side = surfaceSide(s);
    if (!list.length) return <p className="text-[13px] text-ink-3">{t('widgets.perio.empty')}</p>;
    const first = path[0];
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12.5px] text-ink-3">
          <span data-order>{t(SURFACE_DIRECTION[s] === 'ltr' ? 'widgets.perio.order.ltr' : 'widgets.perio.order.rtl')}</span>
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label={t('widgets.perio.legend.label')}>
            <li className="flex items-center gap-1.5"><span className="size-3.5 rounded border border-warn bg-warn-soft" aria-hidden />{t('widgets.perio.legend.amber')}</li>
            <li className="flex items-center gap-1.5"><span className="size-3.5 rounded bg-danger" aria-hidden />{t('widgets.perio.legend.red')}</li>
            <li className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-danger ring-1 ring-surface" aria-hidden />{t('widgets.perio.legend.bop')}</li>
          </ul>
        </div>
        <div dir="ltr" className="scroll-thin overflow-x-auto rounded-xl border border-line bg-surface-2/50 p-2" data-grid={s}>
          <div role="group" aria-label={t('widgets.perio.surfaceAria', { surface: t(`widgets.perio.tabs.${s}`) })} className="grid w-max [--cw:2.25rem] pointer-coarse:[--cw:2.75rem] xl:pointer-fine:w-full xl:pointer-fine:[--cw:minmax(1.6rem,1fr)]" style={{ gridTemplateColumns: `repeat(${list.length * 3}, var(--cw))` }}>
            {list.map((fdi) => (
              <div key={`l${fdi}`} title={toothName(fdi, lang)} data-tooth={fdi} className={cx('border-b border-line pb-1 text-center text-[13px] font-bold tabular-nums text-ink', /^[23]/.test(fdi) && fdi[1] === '1' && 'border-l border-l-line-strong')} style={{ gridColumn: 'span 3' }}>
                {numbered(fdi)}
              </div>
            ))}
            {list.flatMap((fdi) =>
              displaySites(fdi, side).map((site) => {
                const ref: SiteRef = { tooth: fdi, site };
                const tooth = data.teeth[fdi];
                const pd = tooth?.pd[site] ?? null;
                const bleeds = !!tooth?.bop.includes(site);
                const isActive = same(here, ref);
                const tabbable = isActive || (!here && first && same(first, ref));
                const name = `${t('widgets.perio.siteWord')} ${numbered(fdi)} ${siteName(site, upper)}`;
                return (
                  <button
                    key={cellKey(ref)}
                    ref={(el) => {
                      if (el) cells.current.set(cellKey(ref), el);
                      else cells.current.delete(cellKey(ref));
                    }}
                    type="button"
                    tabIndex={tabbable ? 0 : -1}
                    data-site={cellKey(ref)}
                    data-pd={pd ?? ''}
                    data-bop={bleeds || undefined}
                    data-active={isActive || undefined}
                    aria-label={pd === null ? t('widgets.perio.cellEmptyAria', { tooth: numbered(fdi), site: siteName(site, upper), bleeding: bleeds ? t('widgets.perio.bleeding') : '' }) : t('widgets.perio.cellAria', { tooth: numbered(fdi), site: siteName(site, upper), pd, bleeding: bleeds ? t('widgets.perio.bleeding') : '' })}
                    title={name}
                    onFocus={() => setActive(ref)}
                    onClick={() => setActive(ref)}
                    onKeyDown={(e) => onCellKey(e, ref)}
                    className={cx(
                      'relative h-10 border border-line text-[15px] tabular-nums outline-none pointer-coarse:h-11',
                      'focus-visible:z-10 focus-visible:ring-[3px] focus-visible:ring-accent',
                      isActive && 'z-10 ring-[3px] ring-accent',
                      pdTone(pd),
                    )}
                  >
                    {pd ?? <span aria-hidden>·</span>}
                    {bleeds && <span aria-hidden className="absolute end-0.5 top-0.5 size-2 rounded-full bg-danger ring-2 ring-white" />}
                  </button>
                );
              }),
            )}
            {list.map((fdi) => (
              <div key={`r${fdi}`} className="px-1 pt-1.5" style={{ gridColumn: 'span 3' }}>
                <RecessionInput
                  label={t('widgets.perio.recessionAria', { tooth: numbered(fdi), side: sideWord(s) })}
                  value={side === 'buccal' ? data.teeth[fdi]?.recB : data.teeth[fdi]?.recL}
                  onSet={(n) => commit(setRecession(data, fdi, side, n))}
                />
              </div>
            ))}
          </div>
        </div>
        <p className="text-[12.5px] text-ink-3">
          <span className="font-semibold text-ink-2">{t('widgets.perio.recession')}.</span> {t('widgets.perio.recessionHint')}
        </p>
      </div>
    );
  };

  /* ---------- the per-tooth tab */
  const renderTeeth = () => {
    const all = [...ARCH_ORDER.permanent.upper, ...ARCH_ORDER.permanent.lower].filter((f) => isChartable(f) && (!isThirdMolar(f) || data.thirdMolars || !!data.teeth[f]));
    const chartEntries = parseToothChart(toothRaw).teeth;
    return (
      <ul className="flex flex-col divide-y divide-line rounded-xl border border-line bg-surface" data-pertooth>
        {all.map((fdi) => {
          const e = data.teeth[fdi];
          const gone = absent.has(fdi);
          const fromChart = chartEntries[fdi]?.status ?? [];
          const isMissing = hasRoot(fromChart, 'missing');
          return (
            <li key={fdi} data-tooth={fdi} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
              <span className="w-14 text-[14px] font-bold tabular-nums text-ink" title={toothName(fdi, lang)}>
                {numbered(fdi)}
              </span>
              {gone ? (
                <>
                  <span className="rounded-full bg-surface-3 px-2.5 py-1 text-[12.5px] font-semibold text-ink-2">{isMissing ? t('widgets.perio.perTooth.missing') : t('widgets.perio.perTooth.notCharted')}</span>
                  {isMissing && (
                    <button type="button" aria-label={t('widgets.perio.perTooth.markPresent', { tooth: numbered(fdi) })} onClick={() => setMissing(fdi, false)} className="min-h-9 rounded-lg border border-line px-3 text-[13px] font-semibold text-ink hover:bg-surface-2 pointer-coarse:min-h-11">
                      {t('widgets.perio.perTooth.present')}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button type="button" aria-label={t('widgets.perio.perTooth.markMissing', { tooth: numbered(fdi) })} onClick={() => setMissing(fdi, true)} className="min-h-9 rounded-lg border border-line px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 pointer-coarse:min-h-11">
                    {t('widgets.perio.perTooth.missing')}
                  </button>
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.perio.perTooth.mobility')}</span>
                    <Segmented
                      size="sm"
                      value={String(e?.mob ?? 0)}
                      options={[0, 1, 2, 3].map((n) => ({ value: String(n), label: String(n), ariaLabel: t('widgets.perio.perTooth.mobilityAria', { tooth: numbered(fdi), grade: n }) }))}
                      onChange={(v) => commit(setMobility(data, fdi, Number(v)))}
                    />
                  </div>
                  {canHaveFurcation(fdi) && (
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.perio.perTooth.furcation')}</span>
                      <Segmented
                        size="sm"
                        value={String(e?.fur ?? 0)}
                        options={[0, 1, 2, 3].map((n) => ({ value: String(n), label: ROMAN[n], ariaLabel: t('widgets.perio.perTooth.furcationAria', { tooth: numbered(fdi), degree: ROMAN[n] }) }))}
                        onChange={(v) => commit(setFurcation(data, fdi, Number(v)))}
                      />
                    </div>
                  )}
                  <Checkbox checked={!!e?.plaque} onChange={(on) => commit(setPlaque(data, fdi, on))}>
                    <span className="text-[13px]">{t('widgets.perio.perTooth.plaque')}</span>
                    <span className="sr-only"> {numbered(fdi)}</span>
                  </Checkbox>
                </>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const tabs: Tab[] = [...SURFACES, 'teeth'];
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    setTab(next);
    document.getElementById(`${tabId}-tab-${next}`)?.focus();
  };

  const activeRef = here ?? (path[0] ?? null);

  return (
    <div className="flex flex-col gap-5">
      {/* tabs */}
      <div className="flex flex-col gap-3">
        <div role="tablist" aria-label={t('widgets.perio.tabsLabel')} className="scroll-thin -mx-1 flex gap-1 overflow-x-auto px-1">
          {tabs.map((id, i) => (
            <button
              key={id}
              id={`${tabId}-tab-${id}`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              aria-controls={`${tabId}-panel`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(e) => onTabKey(e, i)}
              className={cx(
                'min-h-11 shrink-0 rounded-lg border px-3.5 text-[13.5px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50',
                tab === id ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
              )}
            >
              {t(`widgets.perio.tabs.${id}`)}
            </button>
          ))}
        </div>
        <div id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-tab-${tab}`} className="flex flex-col gap-3">
          {surface ? (
            <>
              <p className="text-[12.5px] leading-relaxed text-ink-3">{t('widgets.perio.hint')}</p>
              {renderSurface(surface)}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-ink-2" aria-live="polite" data-now>
                  {activeRef ? t('widgets.perio.now', { tooth: numbered(activeRef.tooth), site: siteName(activeRef.site, surfaceArch(surface) === 'upper') }) : ''}
                  {plus && <span className="ms-2 rounded-md bg-accent-soft px-1.5 py-0.5 text-[12px] font-bold text-accent-text">{t('widgets.perio.pad.plus')}</span>}
                </p>
                <button type="button" aria-pressed={padOn} onClick={() => setPadOn((v) => !v)} className="min-h-9 rounded-lg border border-line px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-text pointer-coarse:hidden">
                  {t('widgets.perio.pad.show')}
                </button>
              </div>
              <NumberPad
                show={padOn}
                plus={plus}
                onDigit={enterDigit}
                onPlus={() => setPlus((p) => !p)}
                onBop={toggleBleeding}
                onClear={clearHere}
                onStep={(d) => go((index < 0 ? 0 : index) + d)}
              />
            </>
          ) : (
            renderTeeth()
          )}
        </div>
      </div>

      {/* summary */}
      <section aria-labelledby={`${tabId}-sum`} data-summary className="rounded-xl border border-line bg-surface p-3 sm:p-4">
        <h4 id={`${tabId}-sum`} className="text-[14px] font-bold text-ink">
          {t('widgets.perio.summary.title')}
        </h4>
        {rows.length === 0 ? (
          <p className="mt-1 text-[13px] text-ink-3">{t('widgets.perio.summary.empty')}</p>
        ) : (
          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {rows.map((r) => (
              <div key={r.key} data-row={r.key} className="flex flex-wrap items-baseline gap-x-2 border-b border-line/60 pb-1">
                <dt className="text-[12.5px] font-semibold text-ink-3">{pick(r.label, lang)}</dt>
                <dd dir="auto" className={cx('text-[13.5px] font-semibold', r.flag ? 'text-danger' : 'text-ink')}>{pick(r.value, lang)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <AssessmentPanel data={data} assessment={assessment} lang={lang} commit={commit} />

      <SuggestionStrip suggested={suggested} dismissed={data._dismissed} onDismissed={(d) => commit({ ...data, _dismissed: d })} specialty={specialty} />

      {/* teeth on the chart and risk modifiers */}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-1.5">
          <Checkbox checked={!!data.thirdMolars} onChange={(on) => commit({ ...data, thirdMolars: on || undefined })}>
            {t('widgets.perio.thirdMolars')}
          </Checkbox>
          <p className="text-[12.5px] text-ink-3">{t('widgets.perio.skipHint')}</p>
        </div>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="text-[13px] font-semibold text-ink-2">{t('widgets.perio.modifiers.title')}</legend>
          <p className="max-w-md text-[12.5px] text-ink-3">{t('widgets.perio.modifiers.hint')}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.perio.modifiers.smoking')}</span>
            <Segmented<SmokingLevel> size="sm" value={data.smoking ?? ('' as SmokingLevel)} options={PERIO_MODIFIERS.smoking.map((m) => ({ value: m.value as SmokingLevel, label: pick(m.label, lang) }))} onChange={(v) => commit({ ...data, smoking: data.smoking === v ? undefined : v })} />
            <span className="text-[12.5px] font-semibold text-ink-3">{t('widgets.perio.modifiers.diabetes')}</span>
            <Segmented<DiabetesLevel> size="sm" value={data.diabetes ?? ('' as DiabetesLevel)} options={PERIO_MODIFIERS.diabetes.map((m) => ({ value: m.value as DiabetesLevel, label: pick(m.label, lang) }))} onChange={(v) => commit({ ...data, diabetes: data.diabetes === v ? undefined : v })} />
          </div>
        </fieldset>
      </div>
    </div>
  );
}
