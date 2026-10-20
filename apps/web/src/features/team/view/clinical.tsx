import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldOff } from 'lucide-react';
import { justifyKey, type CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { effectiveTool, normsEditedFor } from '@/features/specialties/widgets/effective';
import { caseToolIds, ensureCaseTools, toolOf } from '@/features/specialties/widgets/registry';
import type { WidgetTable } from '@/features/specialties/widgets/tool';
import { useCaseWords } from '@/features/cases/useCaseWords';
import { Card } from '@/ui/primitives';
import { SectionFold } from '@/ui/fold';
import { useWide } from '../page/useWide';
import { waitingChartBatches } from '../charts/overlay';
import type { ChartSide } from '../charts/types';
import { drName } from '../names';
import { splitPlanValue } from './planValue';
import { ToolReadings, countOutside } from './readings';
import { viewReadContext } from './readContext';
import type { ChartsCtx } from './teamCharts';
import { hasFindingsChart, hasPlanChart, markedTeeth } from './toothData';

// The top-view mouth charts are part of the tooth chart's own download: they load when a chapter that shows one is opened.
const MouthRecords = lazy(() => import('./MouthRecords'));

/** The two tooth charts are drawn as the editor's own mouth chart (`MouthRecords`), so the generic printed pictures and tables skip them. */
export const CHART_TOOLS = new Set(['teeth', 'teethPlan']);

function Section({ id, title, children, tour }: { id: string; title: string; children: ReactNode; tour?: 'charts' }) {
  return (
    <Card as="section" aria-labelledby={id} className="p-4 sm:p-5" {...(tour ? { 'data-tour': tour } : {})}>
      <h2 id={id} className="mb-3 text-[15px] font-bold text-ink">
        {title}
      </h2>
      {children}
    </Card>
  );
}

/**
 * A block of the page that folds away: the app's own `SectionFold` (title, one summary line, chevron), as a card. Closed on a phone and a small tablet; `wideOpen` opens it on a PC screen. The body is built
 * once and then only hidden (`lazy`: not before the first opening, for heavy ones), so nothing in it is lost by folding it.
 */
export function FoldSection({ id, title, summary, count, children, wideOpen = false, keepMounted = 'always', tour, testId }: { id: string; title: string; summary?: ReactNode; count?: number; children: ReactNode; wideOpen?: boolean; keepMounted?: 'always' | 'lazy'; tour?: 'charts'; testId?: string }) {
  const wide = useWide();
  return (
    <SectionFold level={2} id={id} title={title} {...(summary ? { summary } : {})} {...(count !== undefined ? { count } : {})} defaultOpen={wideOpen && wide} keepMounted={keepMounted} data={{ root: { ...(tour ? { 'data-tour': tour } : {}), ...(testId ? { 'data-testid': testId } : {}) } }}>
      {children}
    </SectionFold>
  );
}

/** The patient's details, only when the lead chose to share them (the shared copy does not even contain them otherwise). */
export function PatientBlock({ body, show }: { body: CaseRecord; show: boolean }) {
  const { t } = useTranslation();
  if (!show)
    return (
      <p className="flex items-center gap-2 px-1 text-[13.5px] text-ink-3" data-testid="patient-hidden">
        <ShieldOff className="size-4 shrink-0" aria-hidden />
        {t('team.view.patientHidden')}
      </p>
    );
  const p = body.patient;
  const rows: [string, string][] = [
    [t('team.view.patientName'), p.name],
    [t('team.view.patientAge'), p.age],
    [t('team.view.patientDob'), p.dob],
    [t('team.view.patientGender'), p.gender],
    [t('team.view.patientFile'), p.fileNo],
    [t('team.view.patientComplaint'), p.cc],
  ].filter((r): r is [string, string] => !!r[1]?.trim());
  if (!rows.length) return null;
  return (
    <Section id="team-patient" title={t('team.view.patientTitle')}>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="patient-block">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[12.5px] text-ink-3">{k}</dt>
            <dd className="break-words text-[14.5px] font-medium text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

interface ToolView {
  id: string;
  name: string;
  /** Print-safe pictures of the chart (tooth chart, periodontal chart), as data URLs of the drawing. */
  images: string[];
  tables: { suffix: string; table: WidgetTable }[];
}

/**
 * The clinical tools the lead filled in (tooth charts, ceph, canals ...) as READ-ONLY pictures and tables. This does not use the tools' editors: it uses the
 * same print-safe drawing and table each tool already makes for the exported slides (`WidgetDef.image` / `toTable` / `pages`), so what a colleague reads is what
 * the lead's own export would show. A tool that cannot be read is left out, never an error.
 */
function useToolViews(body: CaseRecord, sp: Specialty, lang: 'en' | 'ar'): { views: ToolView[]; custom: boolean } | null {
  const [ready, setReady] = useState(false);
  const key = caseToolIds(body, sp.widgets).join('|');
  const clinical = sp.clinical;
  useEffect(() => {
    let live = true;
    setReady(false);
    ensureCaseTools(body, sp.widgets).then(
      () => live && setReady(true),
      () => live && setReady(true),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return useMemo(() => {
    if (!ready) return null;
    const out: ToolView[] = [];
    let custom = false;
    for (const id of caseToolIds(body, sp.widgets)) {
      // The tool as the LEAD's specialty shapes it (his edited norms and band limits), so the words are his; the shared tool when he edited nothing.
      const tool = effectiveTool(sp, id) ?? toolOf(id);
      const data = body.widgets?.[id];
      if (!tool || CHART_TOOLS.has(id) || !tool.def.isFilled(data)) continue;
      try {
        const def = tool.def;
        // A tool writes its table in the language of the case's export settings: here that is the language the viewer reads the page in.
        const ctx = { c: { ...body, output: { ...body.output, lang } }, rc: viewReadContext(body, clinical ? { clinical } : {}) } as Parameters<NonNullable<typeof def.toTable>>[1];
        const imgs = def.images ? Object.values(def.images(data, lang, body)) : def.image ? [def.image(data, lang, body)] : [];
        const images = imgs.filter((x): x is NonNullable<typeof x> => !!x).map((x) => `data:image/svg+xml;utf8,${encodeURIComponent(x.svg)}`);
        const tables = def.pages ? def.pages(data, ctx).map((p) => ({ suffix: p.suffix ?? '', table: p.table })) : def.toTable ? [{ suffix: '', table: def.toTable(data, ctx) }] : [];
        out.push({ id, name: def.name[lang] ?? def.name.en, images, tables });
        // (the lead's edited norms are in the specialty snapshot: a tool read with them says so)
        if (normsEditedFor(sp, id)) custom = true;
      } catch {
        /* a tool whose data does not read is simply not shown */
      }
    }
    return { views: out, custom };
  }, [ready, body, sp, clinical, lang]);
}

/** Do the plan rows hold anything to read? */
export const hasPlanRows = (body: CaseRecord): boolean => body.plan.some((r) => r.values.length > 0);

/** The treatment plan as the lead wrote it: the case type, then every plan row with its values (and the teeth a value names). Nothing when no row holds a value. */
export function PlanRead({ body, sp }: { body: CaseRecord; sp: Specialty }) {
  const { t } = useTranslation();
  const { say } = useCaseWords(body);
  const plan = body.plan.filter((r) => r.values.length > 0);
  const type = body.casetype.trim();
  if (plan.length === 0) return null;
  return (
    <FoldSection id="team-plan" title={sp.titles.plan} summary={t('team.page.plan.rowsN', { count: plan.length })} testId="plan-read">
      {type && (
        <p className="mb-3 text-[14px] text-ink" data-testid="case-type">
          <span className="text-[12.5px] text-ink-3">{t('team.page.plan.caseType')}</span> <span className="font-semibold">{type}</span>
        </p>
      )}
      <dl className="flex flex-col divide-y divide-line" data-testid="treatment-plan">
        {plan.map((r) => (
          <div key={r.id} className="grid gap-1.5 py-3 first:pt-0 last:pb-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-start sm:gap-4" data-plan-row={r.id}>
            <dt className="min-w-0 break-words text-[13px] font-semibold text-ink-3 sm:pt-1">{r.label}</dt>
            <dd>
              <ul className="flex flex-wrap gap-1.5">
                {r.values.map((v, i) => {
                  const pv = splitPlanValue(say(v));
                  return (
                    <li key={i} className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1 text-[13.5px] text-ink" data-plan-value>
                      <span className="min-w-0 break-words font-medium">{pv.name}</span>
                      {pv.teeth.length > 0 && (
                        <span dir="ltr" className="inline-flex flex-wrap gap-1" data-plan-teeth>
                          {pv.teeth.map((tooth, k) => (
                            <span key={k} className="rounded-md bg-accent-soft px-1.5 py-px text-[12px] font-semibold tabular-nums text-accent-text">
                              {tooth}
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </FoldSection>
  );
}

/** "Why this plan": the lead's reason for each plan value that has one. Nothing while there are none. */
export function JustifyRead({ body }: { body: CaseRecord }) {
  const { t } = useTranslation();
  const { say } = useCaseWords(body);
  const items = body.plan.flatMap((row) =>
    row.label.trim()
      ? row.values.flatMap((value) => {
          const why = (body.justify[justifyKey(row.label, value)] ?? '').trim();
          return why ? [{ key: `${row.id}|${value}`, label: row.label, name: splitPlanValue(say(value)).name, why }] : [];
        })
      : [],
  );
  if (items.length === 0) return null;
  return (
    <FoldSection id="team-why" title={t('cycle.why')} summary={t('team.page.plan.reasonsN', { count: items.length })} testId="why-read">
      <ul className="flex flex-col divide-y divide-line" data-testid="why-plan">
        {items.map((x) => (
          <li key={x.key} className="py-3 first:pt-0 last:pb-0">
            <p className="break-words text-[14px] font-semibold text-ink">
              {x.name} <span className="text-[12.5px] font-normal text-ink-3">· {x.label}</span>
            </p>
            <p className="mt-0.5 break-words text-[14px] text-ink-2">{x.why}</p>
          </li>
        ))}
      </ul>
    </FoldSection>
  );
}

/** The other clinical tools the lead filled in (ceph, canals, periodontal ...), as pictures and tables. The two tooth charts are not among them: they have their own section. */
export function ToolsRead({ body, sp, lang, leadName }: { body: CaseRecord; sp: Specialty; lang: 'en' | 'ar'; leadName?: string }) {
  const { t } = useTranslation();
  const read = useToolViews(body, sp, lang);
  if (!read || read.views.length === 0) return null;
  const tools = read.views;
  // one closed fold: how many readings are outside the norm (what the dentist looks for first), else how many tools
  const out = countOutside(tools.flatMap((x) => x.tables));
  return (
    <FoldSection id="team-clinical" title={t('team.view.clinicalTitle')} summary={out > 0 ? t('widgets.outsideNorm', { count: out }) : t('team.page.records.toolsN', { count: tools.length })} keepMounted="lazy" testId="clinical-read">
      {/* Once for the whole case view, only for a colleague (the lead reads his own ranges) and only when the lead's ranges differ from the standard ones. */}
      {leadName !== undefined && read.custom && (
        <p className="-mt-1 mb-3 text-[12.5px] text-ink-3" data-testid="norms-of-lead">
          {leadName.trim() ? t('team.view.normsOf', { lead: drName(leadName, lang) }) : t('team.view.normsOfLead')}
        </p>
      )}
      <div className="flex flex-col gap-5" data-testid="clinical-tools">
        {tools.map((tool) => (
          <ToolReadings key={tool.id} id={tool.id} name={tool.name} tables={tool.tables} lang={lang}>
            {tool.images.map((src, i) => (
              // The drawing is an image (never inserted as markup), so nothing in it can run.
              <img key={i} src={src} alt={t('team.view.chartPicture', { name: tool.name })} className="max-h-72 w-full rounded-xl border border-line bg-white object-contain p-2" dir="ltr" />
            ))}
          </ToolReadings>
        ))}
      </div>
    </FoldSection>
  );
}

/** Is there a chart of this side to draw: the lead's own has a tooth, a colleague may edit it, or edits to it are waiting or have just been approved? */
export function showsChart(body: CaseRecord, side: ChartSide, team?: ChartsCtx): boolean {
  const mine = side === 'findings' ? hasFindingsChart(body.widgets) : hasPlanChart(body.widgets);
  return mine || (!!team && (team.canEdit || waitingChartBatches(team.view, side).length > 0));
}

/**
 * One of the two tooth charts (`findings`: what is found, in Diagnose; `plan`: what is planned, in Plan) as the editor's own top-view mouth chart: for looking, with the edits
 * waiting for the lead drawn and marked, or, for a colleague the lead allowed, to add to. The drawing loads when the tab opens (it is part of the tooth chart's own download).
 * Nothing when `showsChart` says there is nothing to draw.
 */
export function ChartSection({ body, side, team, bare = false }: { body: CaseRecord; side: ChartSide; team?: ChartsCtx; bare?: boolean }) {
  const { t } = useTranslation();
  if (!showsChart(body, side, team)) return null;
  const inner = (
    <Suspense fallback={<div role="status" aria-busy aria-label={t('common.loading')} className="h-48 animate-pulse rounded-xl bg-surface-2 motion-reduce:animate-none" />}>
      <MouthRecords widgets={body.widgets} specialtyId={body.specialty} side={side} {...(team ? { team } : {})} {...(bare ? { quiet: true } : {})} />
    </Suspense>
  );
  const label = t(side === 'findings' ? 'team.page.records.findingsChart' : 'team.page.records.planChart');
  // `bare`: inside a fold that has the chart's title (see `ChartFold`), so no card of its own
  if (bare) return <section aria-label={label}>{inner}</section>;
  return (
    <Card as="section" aria-label={label} className="p-4 sm:p-5" {...(team?.canEdit ? { 'data-tour': 'charts' } : {})}>
      {inner}
    </Card>
  );
}

/**
 * One of the two tooth charts as a fold ("Tooth chart · 12 teeth marked", "Planned treatment · 12 teeth planned"): closed on a phone and a small tablet, open on a PC. The drawing is built when the
 * fold is first opened. Nothing when there is no chart of this side to draw.
 */
export function ChartFold({ body, side, team }: { body: CaseRecord; side: ChartSide; team?: ChartsCtx }) {
  const { t } = useTranslation();
  if (!showsChart(body, side, team)) return null;
  const n = markedTeeth(body.widgets, side);
  return (
    <FoldSection
      id={`team-chart-${side}`}
      title={t(side === 'findings' ? 'team.page.records.findingsChart' : 'team.page.records.planChart')}
      {...(n > 0 ? { summary: t(side === 'findings' ? 'team.page.records.teethMarked' : 'team.page.records.teethPlanned', { count: n }) } : {})}
      wideOpen
      keepMounted="lazy"
      {...(team?.canEdit ? { tour: 'charts' as const } : {})}
      testId={`chart-fold-${side}`}
    >
      <ChartSection body={body} side={side} {...(team ? { team } : {})} bare />
    </FoldSection>
  );
}
