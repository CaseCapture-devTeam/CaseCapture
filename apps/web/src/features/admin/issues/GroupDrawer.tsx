import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ISSUE_STATUSES, type IssueDetailResponse, type IssueGroup, type IssueReportFull, type IssueReportRow, type IssueStatus } from '@casecapture/shared';
import { Badge, Button, Field, Input, Segmented, Textarea } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import type { JourneyEvent } from '@/features/diagnostics/buffer';
import { RequestTable } from '@/features/sync/RequestTable';
import type { PassReport, PassRequest } from '@/features/drive/passReport';
import { adminApi } from '../api';
import { can, useAdmin } from '../access';
import { errorText } from '../errors';
import { formatNumber, formatStamp } from '../format';
import { explain, shortBuild } from '../issuesLogic';
import { useLoader } from '../ui/hooks';
import { ErrorState, LoadingBlock } from '../ui/States';
import { durationText } from './Overview';

export const STATUS_TONE: Record<IssueStatus, 'accent' | 'warn' | 'ok'> = { new: 'warn', watching: 'accent', fixed: 'ok' };

export function StatusBadge({ group }: { group: Pick<IssueGroup, 'status' | 'fixedBuild' | 'reopenedAt'> }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={STATUS_TONE[group.status]}>{t(`console.issues.statuses.${group.status}`)}</Badge>
      {group.status === 'fixed' && group.fixedBuild && (
        <span className="text-[12px] text-ink-3" dir="ltr">
          {t('console.issues.fixedIn', { build: shortBuild(group.fixedBuild) })}
        </span>
      )}
      {group.status === 'new' && group.reopenedAt !== null && <Badge tone="danger">{t('console.issues.reopened')}</Badge>}
    </span>
  );
}

/** The request list of a report's facts, drawn the way Sync details draws it. */
function requestsOf(facts: Record<string, unknown>): PassRequest[] {
  const list = Array.isArray(facts.requests) ? (facts.requests as Record<string, unknown>[]) : [];
  return list.map((r, i) => ({ ...(r as unknown as PassRequest), at: typeof r.at === 'number' ? r.at : i }));
}

type JourneyStatus = NonNullable<JourneyEvent['status']>;

const JOURNEY_STATUS_TONE: Record<JourneyStatus, 'neutral' | 'ok' | 'danger' | 'warn'> = {
  start: 'neutral',
  ok: 'ok',
  error: 'danger',
  offline: 'warn',
  cancelled: 'neutral',
};

function journeyEvents(input: unknown): JourneyEvent[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((e): e is JourneyEvent => e && typeof e.seq === 'number' && typeof e.at === 'number' && typeof e.name === 'string')
    .sort((a, b) => a.seq - b.seq);
}

function JourneyTimeline({
  journey,
  sessionId,
  clientTraceId,
  serverTraceId,
  userName,
  lang,
}: {
  journey: unknown;
  sessionId: unknown;
  clientTraceId: unknown;
  serverTraceId: unknown;
  userName: unknown;
  lang: string;
}) {
  const { t } = useTranslation();
  const events = useMemo(() => journeyEvents(journey), [journey]);
  const start = events[0]?.at;
  const ids = [
    { key: 'userName', value: userName },
    { key: 'session', value: sessionId },
    { key: 'clientTrace', value: clientTraceId },
    { key: 'serverTrace', value: serverTraceId },
  ] as const;
  return (
    <section aria-labelledby="issue-journey" className="rounded-xl border border-line bg-surface-2/40 p-3 sm:p-4" data-issues="journey">
      <h3 id="issue-journey" className="m-0 text-[14px] font-bold text-ink">
        {t('console.issues.drawer.journeyTitle')}
      </h3>
      <p className="m-0 mt-0.5 text-[12.5px] text-ink-3">{t('console.issues.drawer.journeyHint')}</p>
      <div className="mt-3 flex flex-wrap gap-3 text-[12px] text-ink-3">
        {ids.map(({ key, value }) =>
          value ? (
            <span key={key} dir="ltr" className="max-w-full truncate">
              <span className="text-ink-2">{t(`console.issues.drawer.journey.${key}`)}:</span> {String(value).slice(0, 36)}
            </span>
          ) : null,
        )}
      </div>
      {events.length === 0 ? (
        <p className="m-0 mt-3 text-[14px] text-ink-3">{t('console.issues.drawer.journey.empty')}</p>
      ) : (
        <ol className="m-0 mt-3 flex list-none flex-col gap-2 border-s border-line ps-3 p-0">
          {events.map((ev) => {
          const rel = ev.at - start;
          return (
            <li key={ev.seq} className="relative">
              <span className="absolute -start-[15px] top-2.5 block size-2 rounded-full bg-line" />
              <div className="rounded-lg bg-surface p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[13px] font-semibold text-ink" dir="ltr">
                    {ev.name}
                  </span>
                  {ev.status && <Badge tone={JOURNEY_STATUS_TONE[ev.status]}>{t(`console.issues.drawer.journey.status.${ev.status}`)}</Badge>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-ink-3">
                  {ev.screen && (
                    <span dir="ltr">
                      {t('console.issues.drawer.journey.screen')}: {ev.screen}
                    </span>
                  )}
                  {typeof ev.durationMs === 'number' && (
                    <span dir="ltr">
                      {t('console.issues.drawer.journey.duration')}: {durationText(ev.durationMs, lang)}
                    </span>
                  )}
                  {ev.serverTraceId && (
                    <span dir="ltr" className="max-w-[12rem] truncate">
                      {t('console.issues.drawer.journey.serverTrace')}: {String(ev.serverTraceId).slice(0, 24)}
                    </span>
                  )}
                  <span dir="ltr">{formatStamp(ev.at, lang)}</span>
                  {rel > 0 && (
                    <span dir="ltr" className="tnum">
                      +{durationText(rel, lang)}
                    </span>
                  )}
                </div>
                {ev.detail && (
                  <p className="m-0 mt-1 text-[12.5px] text-ink-2" dir="auto">
                    {ev.detail}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      )}
    </section>
  );
}

function Example({ sample, lang }: { sample: IssueReportFull; lang: string }) {
  const { t } = useTranslation();
  const requests = requestsOf(sample.facts);
  const stages = Array.isArray(sample.facts.stages) ? (sample.facts.stages as { stage: string; ms: number; ok: boolean; error?: string }[]) : [];
  const fake = { id: 0, requestList: requests, retries: Array.isArray(sample.facts.retries) ? sample.facts.retries : undefined } as unknown as PassReport;
  const ms = (v: number) => durationText(v, lang);
  return (
    <section aria-labelledby="issue-example" className="rounded-xl border border-line bg-surface-2/40 p-3 sm:p-4" data-issues="example">
      <h3 id="issue-example" className="m-0 text-[14px] font-bold text-ink">
        {t('console.issues.drawer.example')}
      </h3>
      <p className="m-0 mt-0.5 text-[12.5px] text-ink-3">{t('console.issues.drawer.exampleHint')}</p>
      {sample.note && (
        <div className="mt-3 rounded-lg bg-surface p-3" data-issues="note">
          <div className="text-[12px] font-semibold text-ink-3">{t('console.issues.drawer.note')}</div>
          <p className="m-0 mt-0.5 whitespace-pre-wrap break-words text-[14.5px] text-ink" dir="auto">
            {sample.note}
          </p>
        </div>
      )}
      {stages.length > 0 && (
        <ul className="m-0 mt-3 flex list-none flex-col divide-y divide-line p-0 text-[13.5px]">
          {stages.map((s, i) => (
            <li key={`${s.stage}-${i}`} className="flex items-center justify-between gap-3 py-1.5">
              <span className={s.ok ? 'text-ink' : 'text-warn'}>
                {t(`syncDetails.stage.${s.stage}`, { defaultValue: s.stage })}
                {!s.ok && s.error ? <span className="ms-1.5 text-[12px]" dir="ltr">({s.error})</span> : null}
              </span>
              <span className="font-semibold tnum text-ink-2">{ms(s.ms)}</span>
            </li>
          ))}
        </ul>
      )}
      {requests.length > 0 && <RequestTable pass={fake} ms={ms} />}
      <details className="mt-3">
        <summary className="min-h-11 cursor-pointer py-2 text-[13px] font-semibold text-accent-text">{t('console.issues.drawer.facts')}</summary>
        <pre dir="ltr" className="max-h-72 overflow-auto rounded-lg bg-surface p-3 text-start text-[11.5px] leading-snug text-ink-2">
          {JSON.stringify(sample.facts, null, 2)}
        </pre>
      </details>
    </section>
  );
}

function ReportList({ reports, lang }: { reports: IssueReportRow[]; lang: string }) {
  const { t } = useTranslation();
  if (reports.length === 0) return <p className="m-0 text-[14px] text-ink-3">{t('console.issues.drawer.noReports')}</p>;
  return (
    <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-xl border border-line p-0" data-issues="reports">
      {reports.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2 text-[13px]">
          <span className="min-w-0 font-semibold text-ink">
            {r.dentist ? (
              <Link to={`/admin/users/${r.dentist.id}`} className="text-accent-text hover:underline">
                {r.dentist.name || t('console.issues.drawer.openDentist')}
              </Link>
            ) : (
              '—'
            )}
          </span>
          <span className="text-ink-3" dir="auto">
            {[r.browser, r.os, t(`console.issues.overview.formFactor.${r.formFactor}`)].filter(Boolean).join(' · ')}
          </span>
          <span className="text-ink-3" dir="auto">
            {[r.asOrg ?? (r.asn ? `AS${r.asn}` : null), r.country, r.colo].filter(Boolean).join(' · ') || t('console.issues.drawer.notTold')}
          </span>
          <span className="tnum text-ink-3" dir="ltr">
            {shortBuild(r.build)} · {formatStamp(r.createdAt, lang)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Track({ group, onSaved }: { group: IssueGroup; onSaved: (g: IssueGroup) => void }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<IssueStatus>(group.status);
  const [build, setBuild] = useState(group.fixedBuild ?? '');
  const [note, setNote] = useState(group.ownerNote ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setStatus(group.status);
    setBuild(group.fixedBuild ?? '');
    setNote(group.ownerNote ?? '');
  }, [group.signature, group.status, group.fixedBuild, group.ownerNote]);

  const save = async () => {
    setBusy(true);
    try {
      const saved = await adminApi.issues.patch(group.signature, {
        status,
        ...(status === 'fixed' ? { fixedBuild: build.trim() || undefined } : {}),
        ownerNote: note.trim() || null,
      });
      onSaved(saved);
      toast(t('console.issues.drawer.saved'), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e) || t('console.issues.drawer.saveFailed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="issue-track" className="flex flex-col gap-3 rounded-xl border border-line p-3 sm:p-4" data-issues="track">
      <h3 id="issue-track" className="m-0 text-[14px] font-bold text-ink">
        {t('console.issues.drawer.track')}
      </h3>
      <Field label={t('console.issues.drawer.statusLabel')}>
        <div role="group" aria-label={t('console.issues.drawer.statusLabel')}>
          <Segmented size="md" value={status} onChange={setStatus} options={ISSUE_STATUSES.map((s) => ({ value: s, label: t(`console.issues.statuses.${s}`) }))} />
        </div>
      </Field>
      {status === 'fixed' && (
        <Field label={t('console.issues.drawer.fixedBuildLabel')} htmlFor="issue-fixed-build" hint={t('console.issues.drawer.fixedBuildHint')}>
          <Input id="issue-fixed-build" dir="ltr" value={build} maxLength={80} onChange={(e) => setBuild(e.target.value)} placeholder={group.lastBuild ?? ''} />
        </Field>
      )}
      <Field label={t('console.issues.drawer.ownerNote')} htmlFor="issue-owner-note">
        <Textarea id="issue-owner-note" dir="auto" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('console.issues.drawer.ownerNotePlaceholder')} />
      </Field>
      <div>
        <Button variant="primary" className="min-h-11" loading={busy} onClick={() => void save()} data-testid="issue-save">
          {t('console.issues.drawer.save')}
        </Button>
      </div>
    </section>
  );
}

/** What the status, fixed build and note are, for someone who may look but not change (no `issues.manage`). */
function ReadOnlyTrack({ group }: { group: IssueGroup }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="issue-track" className="flex flex-col gap-2 rounded-xl border border-line p-3 sm:p-4" data-issues="track-readonly">
      <h3 id="issue-track" className="m-0 text-[14px] font-bold text-ink">
        {t('console.issues.drawer.track')}
      </h3>
      <p className="m-0 text-[14px] text-ink-2">{t(`console.issues.statuses.${group.status}`)}</p>
      {group.fixedBuild && (
        <p className="m-0 text-[13.5px] text-ink-3">
          {t('console.issues.drawer.fixedBuildLabel')}: <span dir="ltr">{group.fixedBuild}</span>
        </p>
      )}
      {group.ownerNote && (
        <p className="m-0 whitespace-pre-wrap text-[13.5px] text-ink-2" dir="auto">
          {group.ownerNote}
        </p>
      )}
    </section>
  );
}

/** The drawer of one group: the plain-words explanation, an example report, the newest reports, and the owner's status and note. */
export function GroupDrawer({ signature, onClose, onChanged }: { signature: string | null; onClose: () => void; onChanged: (g: IssueGroup) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const loader = useLoader<IssueDetailResponse | null>(() => (signature ? adminApi.issues.group(signature) : Promise.resolve(null)), [signature]);
  const { data, error, loading, setData } = loader;
  const n = (v: number) => formatNumber(v, lang);
  // Changing a group (status, fixed build, note) needs `issues.manage`; the server checks it again.
  const canManage = can(useAdmin((s) => s.me?.permissions), 'issues.manage');

  const group = data?.group;
  const ex = group ? explain(group.signature, group.kind) : null;
  const vars = ex
    ? {
        stage: ex.vars.stage ? t(`syncDetails.stage.${ex.vars.stage}`, { defaultValue: ex.vars.stage }) : '',
        requestKind: ex.vars.requestKind ? t(`syncDetails.requestKind.${ex.vars.requestKind}`, { defaultValue: ex.vars.requestKind }) : '',
        reason: ex.vars.reason ? t(`syncDetails.requests.reason.${ex.vars.reason}`, { defaultValue: ex.vars.reason }) : '',
        name: ex.vars.name ?? '',
      }
    : null;

  return (
    <Dialog
      open={signature !== null}
      onOpenChange={(o) => !o && onClose()}
      title={<span dir="ltr" className="break-all text-[16px]" data-issues="drawer-title">{signature ?? ''}</span>}
      description={group ? <StatusBadge group={group} /> : undefined}
      size="xl"
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" className="min-h-11" onClick={onClose}>
            {t('console.issues.drawer.close')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5" data-issues="drawer">
        {!!error && !data && <ErrorState error={error} onRetry={() => void loader.reload()} />}
        {loading && !data && <LoadingBlock rows={3} />}
        {data && group && ex && vars && (
          <>
            <p className="m-0 text-[13.5px] text-ink-2" data-issues="seen">
              {t('console.issues.drawer.seen', { reports: n(group.reports), devices: n(group.devices), dentists: n(group.dentists), build: shortBuild(group.lastBuild) })}
            </p>

            <section aria-labelledby="issue-explain" data-issues="explain">
              <h3 id="issue-explain" className="m-0 mb-2 text-[14px] font-bold text-ink">
                {t('console.issues.drawer.explainTitle')}
              </h3>
              <div role="table" className="overflow-hidden rounded-xl border border-line text-[14px]">
                {(['meaning', 'cause', 'action'] as const).map((row) => (
                  <div role="row" key={row} className="grid gap-1 border-t border-line px-3 py-2.5 first:border-t-0 sm:grid-cols-[10rem_1fr] sm:gap-4" data-explain-row={row}>
                    <span role="rowheader" className="text-[12px] font-bold uppercase tracking-[0.04em] text-ink-3">
                      {t(`console.issues.drawer.col${row === 'meaning' ? 'What' : row === 'cause' ? 'Cause' : 'Action'}`)}
                    </span>
                    <span role="cell" className="leading-relaxed text-ink">
                      {t(`console.issues.explain.${ex.id}.${row}`, vars)}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {data.sample ? <Example sample={data.sample} lang={lang} /> : <p className="m-0 text-[14px] text-ink-3">{t('console.issues.drawer.noExample')}</p>}

            <JourneyTimeline journey={data.sample?.facts?.journey} sessionId={data.sample?.facts?.sessionId} clientTraceId={data.sample?.facts?.clientTraceId} serverTraceId={data.sample?.facts?.serverTraceId} userName={data.sample?.facts?.userName} lang={lang} />

            <section aria-labelledby="issue-reports">
              <h3 id="issue-reports" className="m-0 mb-2 text-[14px] font-bold text-ink">
                {t('console.issues.drawer.reports')}
              </h3>
              <ReportList reports={data.reports} lang={lang} />
            </section>

            {canManage ? (
              <Track
                group={group}
                onSaved={(g) => {
                  setData((cur) => (cur ? { ...cur, group: g } : cur));
                  onChanged(g);
                }}
              />
            ) : (
              <ReadOnlyTrack group={group} />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
