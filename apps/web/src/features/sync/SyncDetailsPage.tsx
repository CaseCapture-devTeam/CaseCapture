import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, CircleCheck, Copy, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Button, Card, PageHeader, cx } from '@/ui/primitives';
import { useRelativeTime } from '@/lib/hooks';
import { toast } from '@/ui/overlays';
import { db } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { probeDriveLock } from '@/features/drive/lifecycle';
import { caseFolderBase } from '@/features/drive/names';
import type { LockState } from '@/features/drive/passLock';
import type { PassReport, StageReport } from '@/features/drive/passReport';
import { readUnsent } from '@/features/drive/waiting';
import { useDriveAvailable } from '@/features/drive/available';
import { useDrive } from '@/features/drive/store';
import { useLive } from '@/features/live/store';
import { mirrorStateOf, useMirror } from '@/features/live/mirror';
import { useSyncStatus } from './engine';
import { buildId, syncDetailsText } from './syncDetails';

/**
 * Settings > Sync details (`/settings/sync`), opened from "Details" in the sync panel. Read-only and in plain words, made to be screenshotted: where this
 * device stands (address, app version, internet, Google Drive, the sync lock), what is waiting to be sent, and the last 20 sync passes with how long each
 * step took and what failed. "Copy details" gives the same as text for support, with case ids instead of patient names.
 * The names on this screen are fine: it is the dentist's own device.
 */

/** What was read from this device's database and the browser (the rest comes from the stores). */
interface Snapshot {
  unsent: { id: string; name: string }[];
  unsentPhotos: number;
  held: { id: string; name: string }[];
  lock: LockState;
}
type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready'; snap: Snapshot };

const REFRESH_MS = 5_000;

async function namesOf(ids: string[]): Promise<{ id: string; name: string }[]> {
  const rows = await db.cases.bulkGet(ids);
  return ids.map((id, i) => {
    const c = rows[i];
    return { id, name: c ? caseFolderBase(c) : id };
  });
}

function useVisible(): boolean {
  const [v, setV] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setV(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return v;
}

export default function SyncDetailsPage() {
  const { t, i18n } = useTranslation();
  const online = useSession((s) => s.online);
  const rel = useRelativeTime();
  const visible = useVisible();
  const driveOn = useDriveAvailable();
  const drive = useDrive();
  const usage = useSyncStatus();
  const live = useLive();
  const mirror = useMirror();
  const mirrorState = mirrorStateOf(live.state, mirror);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const heldKey = drive.restoreHeldIds.join(',');

  const read = useCallback(async () => {
    try {
      const held = new Set(heldKey ? heldKey.split(',') : []);
      const unsent = await readUnsent(db, held);
      const [unsentNames, heldNames, lock] = await Promise.all([namesOf(unsent.caseIds), namesOf([...held]), probeDriveLock()]);
      setLoad({ state: 'ready', snap: { unsent: unsentNames, unsentPhotos: unsent.photoIds.length, held: heldNames, lock } });
    } catch {
      setLoad((was) => (was.state === 'ready' ? was : { state: 'error' }));
    }
  }, [heldKey]);

  // Read now, again when a pass ended (the log changed) and every few seconds while the page is open.
  const lastPass = drive.passes[0]?.id ?? 0;
  const lastPassEnded = drive.passes[0]?.outcome !== 'running';
  useEffect(() => {
    void read();
    const id = window.setInterval(() => void read(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [read, lastPass, lastPassEnded]);

  const num = (n: number) => new Intl.NumberFormat(i18n.language).format(n);
  const ms = (v: number): string => {
    if (v < 1000) return t('syncDetails.ms', { n: num(Math.round(v)) });
    if (v < 10_000) return t('syncDetails.s', { n: num(Math.round(v / 100) / 10) });
    if (v < 60_000) return t('syncDetails.s', { n: num(Math.round(v / 1000)) });
    const m = Math.floor(v / 60_000);
    const s = Math.round((v % 60_000) / 1000);
    return s === 0 ? t('syncDetails.min', { m: num(m) }) : t('syncDetails.minS', { m: num(m), s: num(s) });
  };
  const when = (at: number) => new Date(at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'medium' });
  const ago = (at: number | null) => (at === null ? t('syncDetails.never') : `${when(at)} · ${rel(at)}`);

  const snap = load.state === 'ready' ? load.snap : null;
  const lock: LockState = snap?.lock ?? drive.lock;
  const connected = driveOn && drive.status !== 'disconnected' && drive.status !== 'off' && drive.status !== 'error_auth';
  const lastLook = Math.max(drive.lastLookAt ?? 0, drive.lastRestoreAt ?? 0) || null;
  const problemKey = (code: string | null): string => {
    if (!code) return t('syncDetails.none');
    const known = ['timeout', 'our_server', 'our_server_timeout', 'offline', 'rate_limited', 'server', 'busy_elsewhere', 'pictures', 'some_cases_failed', 'auth', 'full'];
    return t(`syncDetails.problem.${known.includes(code) ? code : 'other'}`);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        syncDetailsText({
          now: Date.now(),
          origin: window.location.origin,
          build: buildId(),
          online,
          visible,
          drive: { available: driveOn, status: drive.status, email: drive.email, lastError: drive.lastError, lastBackupAt: drive.lastBackupAt, lastLookAt: drive.lastLookAt, lastRestoreAt: drive.lastRestoreAt, lock, lastArrival: drive.lastArrival, lastSend: drive.lastSend },
          unsentCaseIds: snap?.unsent.map((c) => c.id) ?? [],
          unsentPhotos: snap?.unsentPhotos ?? 0,
          heldCaseIds: drive.restoreHeldIds,
          usagePending: usage.pending,
          usageLastError: usage.lastError,
          live: { state: live.state, since: live.since, lastMessageAt: live.lastMessageAt, tries: live.tries, lastClose: live.lastClose ?? null },
          mirror: { state: mirrorState, lastArrival: mirror.lastArrival },
          passes: drive.passes,
        }),
      );
      toast(t('syncDetails.copied'), { tone: 'ok' });
    } catch {
      toast(t('syncDetails.copyFailed'), { tone: 'error' });
    }
  };

  const driveValue = !driveOn ? t('syncDetails.driveNotAvailable') : drive.status === 'disconnected' ? t('syncDetails.driveNotConnected') : drive.status === 'error_auth' ? t('syncDetails.state.error_auth') : drive.email ? t('syncDetails.driveConnectedAs', { email: drive.email }) : t('syncDetails.driveConnected');

  return (
    <div className="mx-auto w-full max-w-[860px] px-4 py-6" data-sync-details>
      <Link
        to="/settings/data"
        className="-ms-2 mb-2 inline-flex h-11 items-center gap-1 rounded-xl pe-3 ps-1.5 text-[14.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-surface-2"
      >
        <ChevronLeft className="size-5 shrink-0 rtl:-scale-x-100" aria-hidden />
        {t('settings.back')}
      </Link>
      <PageHeader
        title={t('syncDetails.title')}
        subtitle={t('syncDetails.subtitle')}
        actions={
          <Button variant="secondary" className="!h-11" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
            {t('syncDetails.copy')}
          </Button>
        }
      />

      <div className="mt-5 flex flex-col gap-5">
        <Section title={t('syncDetails.deviceTitle')}>
          <Rows>
            <Row label={t('syncDetails.address')} value={<span dir="ltr">{window.location.origin}</span>} />
            <Row label={t('syncDetails.build')} value={buildId() ? <span dir="ltr">{buildId()}</span> : t('syncDetails.devBuild')} />
            <Row label={t('syncDetails.internet')} value={online ? t('syncDetails.online') : t('syncDetails.offline')} warn={!online} />
            <Row label={t('syncDetails.tab')} value={visible ? t('syncDetails.onScreen') : t('syncDetails.hidden')} />
            <Row label={t('syncDetails.drive')} value={<span dir="auto">{driveValue}</span>} />
            {connected && <Row label={t('syncDetails.driveState')} value={t(`syncDetails.state.${drive.status}`)} warn={drive.status === 'error' || drive.status === 'error_full' || drive.status === 'paused_offline'} />}
            {connected && <Row label={t('syncDetails.lastProblem')} value={problemKey(drive.lastError)} warn={!!drive.lastError} />}
            {connected && <Row label={t('syncDetails.lock')} value={lock === 'this_tab' ? t('syncDetails.lockThis') : lock === 'other_tab' ? t('syncDetails.lockOther') : t('syncDetails.lockFree')} warn={lock === 'other_tab'} />}
            {connected && <Row label={t('syncDetails.lastBackup')} value={ago(drive.lastBackupAt)} />}
            {connected && <Row label={t('syncDetails.lastLook')} value={ago(lastLook)} />}
            {connected && (
              <Row label={t('syncDetails.lastArrival')} value={drive.lastArrival ? t('syncDetails.arrivalValue', { time: ms(drive.lastArrival.afterMs) }) : t('syncDetails.arrivalNone')} />
            )}
            <Row label={t('syncDetails.lastMirrorArrival')} value={mirror.lastArrival ? t('syncDetails.mirrorArrivalValue', { time: ms(mirror.lastArrival.afterMs) }) : t('syncDetails.arrivalNone')} />
            {connected && <Row label={t('syncDetails.lastSendRequests')} value={drive.lastSend ? num(drive.lastSend.requests) : t('syncDetails.never')} />}
          </Rows>
        </Section>

        <Section title={t('live.title')} hint={t('live.hint')}>
          <Rows>
            <Row label={t('live.state')} value={t(`live.states.${live.state}`)} warn={live.state === 'retry'} />
            <Row label={t('live.since')} value={live.since === null ? t('live.never') : ago(live.since)} />
            <Row label={t('live.lastMessage')} value={ago(live.lastMessageAt)} />
            <Row label={t('live.tries')} value={num(live.tries)} warn={live.tries > 1} />
            <Row label={t('live.lastClose')} value={live.lastClose ? <span dir="ltr">{`${live.lastClose.code} · ${rel(live.lastClose.at)}`}</span> : t('live.none')} />
            <Row label={t('live.mirror.label')} value={t(`live.mirror.${mirrorState}`)} warn={mirrorState === 'noKey'} />
          </Rows>
        </Section>

        <Section title={t('syncDetails.waitingTitle')}>
          {load.state === 'loading' && (
            <p className="flex min-h-11 items-center gap-2 text-[14px] text-ink-3" role="status">
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              {t('syncDetails.loading')}
            </p>
          )}
          {load.state === 'error' && (
            <div className="flex flex-wrap items-center gap-3" role="alert">
              <p className="flex items-start gap-2 text-[14px] text-warn">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t('syncDetails.error')}
              </p>
              <Button variant="secondary" className="!h-11" onClick={() => void read()}>
                {t('syncDetails.retry')}
              </Button>
            </div>
          )}
          {snap && (
            <>
              <Rows>
                <Row label={t('syncDetails.unsentCases')} value={num(snap.unsent.length)} warn={snap.unsent.length > 0} />
                <Row label={t('syncDetails.unsentPhotos')} value={num(snap.unsentPhotos)} warn={snap.unsentPhotos > 0} />
                <Row label={t('syncDetails.held')} value={num(snap.held.length)} warn={snap.held.length > 0} />
                <Row label={t('syncDetails.usage')} value={num(usage.pending)} warn={usage.pending > 0} />
              </Rows>
              {snap.unsent.length === 0 && snap.held.length === 0 && usage.pending === 0 && snap.unsentPhotos === 0 && <p className="mt-3 text-[14px] text-ink-3">{t('syncDetails.nothing')}</p>}
              <CaseList label={t('syncDetails.unsentCases')} rows={snap.unsent} />
              <CaseList label={t('syncDetails.held')} rows={snap.held} />
            </>
          )}
        </Section>

        <Section title={t('syncDetails.passesTitle')} hint={t('syncDetails.passesHint')}>
          {drive.passes.length === 0 ? (
            <p className="text-[14px] text-ink-3">{t('syncDetails.noPasses')}</p>
          ) : (
            <ol className="flex flex-col gap-3" data-passes>
              {drive.passes.map((p) => (
                <PassCard key={p.id} pass={p} ms={ms} when={when} />
              ))}
            </ol>
          )}
        </Section>
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card as="section" className="p-4">
      <h2 className="text-[17px] font-bold text-ink">{title}</h2>
      {hint && <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{hint}</p>}
      <div className="mt-3">{children}</div>
    </Card>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
}

function Row({ label, value, warn }: { label: string; value: ReactNode; warn?: boolean }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2">
      <dt className="text-[14px] text-ink-3">{label}</dt>
      <dd className={cx('min-w-0 break-words text-end text-[14px] font-semibold', warn ? 'text-warn' : 'text-ink')}>{value}</dd>
    </div>
  );
}

function CaseList({ label, rows }: { label: string; rows: { id: string; name: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="mt-3">
      <h3 className="text-[13px] font-semibold text-ink-3">{label}</h3>
      <ul className="mt-1 flex flex-col gap-1">
        {rows.map((r) => (
          <li key={r.id} className="min-w-0 break-words rounded-lg bg-surface-2 px-3 py-2 text-[14px] text-ink" dir="auto">
            {r.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

const OUTCOME_TONE: Record<PassReport['outcome'], string> = {
  running: 'bg-surface-2 text-ink-2',
  ok: 'bg-ok-soft text-ok',
  busy: 'bg-surface-2 text-ink-2',
  cancelled: 'bg-surface-2 text-ink-2',
  timeout: 'bg-warn-soft text-warn',
  offline: 'bg-warn-soft text-warn',
  auth: 'bg-warn-soft text-warn',
  full: 'bg-warn-soft text-warn',
  pictures: 'bg-warn-soft text-warn',
  some_failed: 'bg-warn-soft text-warn',
  error: 'bg-danger-soft text-danger',
};

function PassCard({ pass: p, ms, when }: { pass: PassReport; ms: (v: number) => string; when: (at: number) => string }) {
  const { t } = useTranslation();
  const request = (r: NonNullable<PassReport['slowest']>) =>
    t('syncDetails.slowest', {
      kind: t(`syncDetails.requestKind.${r.kind}`),
      time: ms(r.ms),
      result: r.failure ? t(`syncDetails.result.${r.failure}`) : r.status === null ? t('syncDetails.result.none') : t('syncDetails.result.status', { code: r.status }),
    });
  return (
    <li className="rounded-xl border border-line bg-surface-2/40 p-3" data-pass={p.id} data-outcome={p.outcome}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[14px] font-bold text-ink">{t(`syncDetails.why.${p.why}`)}</span>
        <span className={cx('rounded-full px-2.5 py-1 text-[12px] font-semibold', OUTCOME_TONE[p.outcome])}>{t(`syncDetails.outcome.${p.outcome}`)}</span>
      </div>
      <p className="mt-0.5 text-[12.5px] text-ink-3">
        {when(p.startedAt)} · {t('syncDetails.total', { time: ms(p.totalMs) })}
        {p.lockWaitMs >= 50 && ` · ${t('syncDetails.lockWait', { time: ms(p.lockWaitMs) })}`}
      </p>
      {p.errorKind && (
        <p className="mt-0.5 text-[12.5px] text-warn" dir="ltr">
          {t('syncDetails.code', { code: p.errorKind })}
        </p>
      )}
      {p.stages.length > 0 && (
        <ul className="mt-2 flex flex-col divide-y divide-line">
          {p.stages.map((s, i) => (
            <StageRow key={`${s.stage}-${i}`} s={s} ms={ms} request={request} />
          ))}
        </ul>
      )}
      {p.slowest && <p className="mt-2 text-[12.5px] text-ink-3">{request(p.slowest)}</p>}
    </li>
  );
}

function StageRow({ s, ms, request }: { s: StageReport; ms: (v: number) => string; request: (r: NonNullable<StageReport['slowest']>) => string }) {
  const { t } = useTranslation();
  const did = [s.restored ? t('syncDetails.broughtIn', { count: s.restored }) : null, s.casesSent ? t('syncDetails.casesSent', { count: s.casesSent }) : null, s.photosSent ? t('syncDetails.photosSent', { count: s.photosSent }) : null].filter(Boolean);
  return (
    <li className="py-1.5" data-stage={s.stage} data-ok={s.ok}>
      <div className="flex items-center justify-between gap-3 text-[13.5px]">
        <span className="flex min-w-0 items-center gap-1.5 text-ink">
          {s.ok ? <CircleCheck className="size-3.5 shrink-0 text-ok" aria-hidden /> : <TriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden />}
          <span className="min-w-0 break-words">{t(`syncDetails.stage.${s.stage}`)}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-ink-2">{ms(s.ms)}</span>
      </div>
      {did.length > 0 && <p className="ms-5 text-[12.5px] text-ink-3">{did.join(' · ')}</p>}
      {!s.ok && (
        <p className="ms-5 text-[12.5px] text-warn">
          {t('syncDetails.stageFailed')}
          {s.error && (
            <>
              {' · '}
              <span dir="ltr">{s.error}</span>
            </>
          )}
        </p>
      )}
      {s.slowest && s.requests > 1 && <p className="ms-5 text-[12.5px] text-ink-3">{request(s.slowest)}</p>}
    </li>
  );
}
