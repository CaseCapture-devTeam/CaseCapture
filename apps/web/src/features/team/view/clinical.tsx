import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag, ShieldOff } from 'lucide-react';
import { justifyKey, type CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { effectiveTool, normsEditedFor } from '@/features/specialties/widgets/effective';
import { caseToolIds, ensureCaseTools, toolOf } from '@/features/specialties/widgets/registry';
import type { WidgetCell, WidgetTable } from '@/features/specialties/widgets/tool';
import { slotKey } from '@/features/templates/identity';
import { useCaseWords } from '@/features/cases/useCaseWords';
import { chipKey } from '@/lib/chipAlias';
import { Card, cx } from '@/ui/primitives';
import { waitingChartBatches } from '../charts/overlay';
import type { ChartSide } from '../charts/types';
import { FindingPhotos } from '../page/FindingPhotos';
import type { FindingPhotoLookup } from '../page/findingLookup';
import type { StageActions } from '../page/ctx';
import { drName } from '../names';
import { splitPlanValue } from './planValue';
import { viewReadContext } from './readContext';
import type { ChartsCtx } from './teamCharts';
import { hasFindingsChart, hasPlanChart } from './toothData';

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

const cellText = (c: WidgetCell): string => (typeof c === 'string' ? c : c.text);

function ReadTable({ table, caption }: { table: WidgetTable; caption: string }) {
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full min-w-[20rem] border-collapse text-start text-[13.5px]" dir="auto">
        <caption className="sr-only">{caption}</caption>
        {table.head.some(Boolean) && (
          <thead>
            <tr>
              {table.head.map((h, i) => (
                <th key={i} scope="col" className="border-b border-line px-2 py-1.5 text-start text-[12.5px] font-semibold text-ink-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i} className="border-b border-line/60 last:border-0">
              {r.map((c, j) => {
                const flag = typeof c !== 'string' && c.flag;
                const head = typeof c !== 'string' && c.head;
                return j === 0 || head ? (
                  <th key={j} scope="row" className={cx('px-2 py-1.5 text-start font-semibold text-ink', flag && 'text-danger')}>
                    {cellText(c)}
                  </th>
                ) : (
                  <td key={j} className={cx('px-2 py-1.5 text-ink-2', flag && 'font-semibold text-danger')}>
                    {cellText(c)}
                    {flag && <Flag className="ms-1 inline size-3" aria-label="!" />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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

/** The pictures linked to the findings (read-only) and what a tap on one does. Without it a finding shows its words only. */
export interface FindingPhotosProps {
  lookup: FindingPhotoLookup;
  actions: Pick<StageActions, 'openPhoto' | 'waitingNote'>;
}

/** Key findings: what the lead marked as the important few, flagged ones first as he wrote them, each with the pictures linked to it. Nothing when there are none. */
export function FindingsRead({ body, photos }: { body: CaseRecord; photos?: FindingPhotosProps }) {
  const { t } = useTranslation();
  const { say } = useCaseWords(body);
  const findings = body.findings.filter((f) => f.text.trim());
  if (findings.length === 0) return null;
  return (
    <Section id="team-findings" title={t('team.view.findingsTitle')}>
      <ul className="flex flex-col gap-1.5" data-testid="findings">
        {findings.map((f, i) => (
          <li key={i} className="flex items-start gap-2 text-[14.5px] text-ink">
            {f.flag && (
              <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-[11.5px] font-semibold text-danger">
                <Flag className="size-3" aria-hidden />
                {t('team.view.important')}
              </span>
            )}
            <div className="min-w-0">
              <span className="break-words">{say(f.text)}</span>
              {photos && <FindingPhotos text={f.text} label={say(f.text)} photos={photos.lookup.of(f.text)} actions={photos.actions} />}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * The problem list in the columns of the lead's specialty, each chip with the pictures linked to it. Nothing when it is empty.
 * `findingWords`: the lead's findings (not problems); their chips come apart from the columns and sit after them under "Findings", quietly, with their pictures, so a colleague reads
 * the same split as the lead.
 */
export function ProblemListRead({ body, sp, photos, findingWords }: { body: CaseRecord; sp: Specialty; photos?: FindingPhotosProps; findingWords?: readonly string[] }) {
  const { t } = useTranslation();
  const { say } = useCaseWords(body);
  const isFinding = (text: string) => !!findingWords?.some((w) => chipKey(w) === chipKey(text));
  const all = sp.problem.map((col, i) => ({ label: col.label, tags: body.problem?.[slotKey(col, i)] ?? [] }));
  const columns = all.map((c) => ({ ...c, tags: c.tags.filter((tag) => !isFinding(tag.text)) })).filter((c) => c.tags.length > 0);
  const noted = all.flatMap((c) => c.tags.filter((tag) => isFinding(tag.text))).filter((tag, i, list) => list.findIndex((x) => chipKey(x.text) === chipKey(tag.text)) === i);
  if (columns.length === 0 && noted.length === 0) return null;
  const quiet = (tag: { text: string }, i: number) => {
    const pics = photos?.lookup.of(tag.text) ?? [];
    const chip = 'inline-block max-w-full break-words rounded-full border border-line px-2.5 py-1 text-[13px] text-ink-3';
    return pics.length === 0 || !photos ? (
      <li key={i} className={chip}>
        {say(tag.text)}
      </li>
    ) : (
      <li key={i} className="max-w-full">
        <span className={chip}>{say(tag.text)}</span>
        <FindingPhotos text={tag.text} label={say(tag.text)} photos={pics} actions={photos.actions} />
      </li>
    );
  };
  return (
    <Section id="team-problems" title={sp.titles.problem}>
      <div className="grid gap-4 sm:grid-cols-2" data-testid="problem-list">
        {columns.map((c) => (
          <div key={c.label}>
            <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{c.label}</h3>
            <ul className="flex flex-wrap items-start gap-1.5">
              {c.tags.map((tag, i) => {
                const pics = photos?.lookup.of(tag.text) ?? [];
                const chip = cx('rounded-full px-2.5 py-1 text-[13px]', tag.hl ? 'bg-hl text-hl-text' : 'bg-surface-2 text-ink-2');
                // A chip with pictures keeps its pill and carries the pictures under it; one without is exactly the pill it always was.
                return pics.length === 0 || !photos ? (
                  <li key={i} className={chip}>
                    {say(tag.text)}
                  </li>
                ) : (
                  <li key={i} className="max-w-full">
                    <span className={cx('inline-block max-w-full break-words', chip)}>{say(tag.text)}</span>
                    <FindingPhotos text={tag.text} label={say(tag.text)} photos={pics} actions={photos.actions} />
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {noted.length > 0 && (
        <div data-testid="problem-list-noted" className={cx(columns.length > 0 && 'mt-4')}>
          <h3 className="mb-1.5 text-[12.5px] font-semibold text-ink-3">{t('cycle.findings.title', { count: noted.length })}</h3>
          <ul className="flex flex-wrap items-start gap-1.5">{noted.map(quiet)}</ul>
        </div>
      )}
    </Section>
  );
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
    <Section id="team-plan" title={sp.titles.plan}>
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
    </Section>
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
    <Section id="team-why" title={t('cycle.why')}>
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
    </Section>
  );
}

/** The other clinical tools the lead filled in (ceph, canals, periodontal ...), as pictures and tables. The two tooth charts are not among them: they have their own section. */
export function ToolsRead({ body, sp, lang, leadName }: { body: CaseRecord; sp: Specialty; lang: 'en' | 'ar'; leadName?: string }) {
  const { t } = useTranslation();
  const read = useToolViews(body, sp, lang);
  if (!read || read.views.length === 0) return null;
  const tools = read.views;
  return (
    <Section id="team-clinical" title={t('team.view.clinicalTitle')}>
      {/* Once for the whole case view, only for a colleague (the lead reads his own ranges) and only when the lead's ranges differ from the standard ones. */}
      {leadName !== undefined && read.custom && (
        <p className="-mt-1 mb-3 text-[12.5px] text-ink-3" data-testid="norms-of-lead">
          {leadName.trim() ? t('team.view.normsOf', { lead: drName(leadName, lang) }) : t('team.view.normsOfLead')}
        </p>
      )}
      <div className="flex flex-col gap-5" data-testid="clinical-tools">
        {tools.map((tool) => (
          <div key={tool.id} data-tool={tool.id} className="flex flex-col gap-2">
            <h3 className="text-[14px] font-bold text-ink">{tool.name}</h3>
            {tool.images.map((src, i) => (
              // The drawing is an image (never inserted as markup), so nothing in it can run.
              <img key={i} src={src} alt={t('team.view.chartPicture', { name: tool.name })} className="max-h-72 w-full rounded-xl border border-line bg-white object-contain p-2" dir="ltr" />
            ))}
            {tool.tables.map((tb, i) => (
              <ReadTable key={i} table={tb.table} caption={`${tool.name}${tb.suffix ? ` ${tb.suffix}` : ''}`} />
            ))}
          </div>
        ))}
      </div>
    </Section>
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
export function ChartSection({ body, side, team }: { body: CaseRecord; side: ChartSide; team?: ChartsCtx }) {
  const { t } = useTranslation();
  if (!showsChart(body, side, team)) return null;
  return (
    <Card as="section" aria-label={t(side === 'findings' ? 'team.page.records.findingsChart' : 'team.page.records.planChart')} className="p-4 sm:p-5" {...(team?.canEdit ? { 'data-tour': 'charts' } : {})}>
      <Suspense fallback={<div role="status" aria-busy aria-label={t('common.loading')} className="h-48 animate-pulse rounded-xl bg-surface-2 motion-reduce:animate-none" />}>
        <MouthRecords widgets={body.widgets} specialtyId={body.specialty} side={side} {...(team ? { team } : {})} />
      </Suspense>
    </Card>
  );
}
