import { isRealTime } from '@casecapture/shared';
import { dateTimeText } from '@/lib/dates';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, CircleCheck, Copy, LoaderCircle, Send, TriangleAlert } from 'lucide-react';
import { Button, PageHeader, cx } from '@/ui/primitives';
import { useRelativeTime } from '@/lib/hooks';
import { toast } from '@/ui/overlays';
import { db } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { probeDriveLock } from '@/features/drive/lifecycle';
import { caseFolderBase } from '@/features/drive/names';
import type { LockState } from '@/features/drive/passLock';
import type { PassReport, StageReport } from '@/features/drive/passReport';
import { readUnsent, unsentSignature } from '@/features/drive/waiting';
import { useDriveAvailable } from '@/features/drive/available';
import { useDriveSyncNow } from '@/features/drive/SyncNow';
import { useDrive } from '@/features/drive/store';
import { useLive } from '@/features/live/store';
import { MIRROR_SKIPS, mirrorStateOf, recheckMirrorKey, useMirror } from '@/features/live/mirror';
import { OpenWithPassword } from '@/features/team/OpenWithPassword';
import { NotesSection } from '@/features/syncnotes/NotesSection';
import { notesDeviceOff } from '@/features/syncnotes/appRuntime';
import { useNotes } from '@/features/syncnotes/store';
import { sizeText } from '@/features/drive/diag/deviceInfo';
import { STORAGE_KINDS, TABLE_GROUPS } from '@/features/drive/diag/storageTiming';
import { useSyncStatus } from './engine';
import { unsentReasonOf } from './unsentReason';
import { SLOW_STORAGE_MS, SPLIT_MIN_MS, buildId, syncDetailsText, type DeviceFacts } from './syncDetails';
import { readDeviceFacts } from './deviceFacts';
import { Row, Rows, Section } from './syncParts';
import { StorageTestSection } from './StorageTestSection';
import { RequestTable } from './RequestTable';
import { readLastSent, type LastSent } from '@/features/issues/store';
import { issueReportsEnabled } from '@/features/issues/reporting';
import { useSettings } from '@/app/stores';
import { lastStorageTest } from './storageTest';
import { DeviceCheckSection } from '@/features/deviceCheck/DeviceCheckSection';
import { useDeviceCheck } from '@/features/deviceCheck/store';

/**
 * Settings > Sync details (`/settings/sync`), opened from "Details" in the sync panel. Read-only and in plain words, made to be screenshotted: where this
 * device stands (address, app version, internet, Google Drive, the sync lock), what is waiting to be sent, and the last 20 sync passes with how long each
 * step took and what failed. "Copy details" gives the same as text for support, with case ids instead of patient names.
 * The names on this screen are fine: it is the dentist's own device.
 */

/** What was read from this device's database and the browser (the rest comes from the stores). */
interface Snapshot {
  /** `note`: only the pictures of this case are left (its text is in Drive), or its text is not in Drive yet. */
  unsent: { id: string; name: string; note?: 'picturesOnly' | 'textWaits' }[];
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
  const notes = useNotes();
  const mirrorState = mirrorStateOf(live.state, mirror);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [device, setDevice] = useState<DeviceFacts | null>(null);
  const [lastReport, setLastReport] = useState<LastSent | null>(null);
  const reportsOn = useSettings((s) => s.issueReports);
  const heldKey = drive.restoreHeldIds.join(',');

  // The fingerprint of what was waiting at the last full read: the every-few-seconds look only asks the database for this (keys, no rows) and reads the waiting cases in full when it changed.
  const lastSignature = useRef<string | null>(null);
  const read = useCallback(
    async (full = true) => {
      try {
        const held = new Set(heldKey ? heldKey.split(',') : []);
        const signature = await unsentSignature(db, held);
        if (!full && signature === lastSignature.current) {
          // Nothing new is waiting: only the sync lock (a quick check of another tab) is looked at again.
          const lock = await probeDriveLock();
          setLoad((was) => (was.state === 'ready' && was.snap.lock !== lock ? { state: 'ready', snap: { ...was.snap, lock } } : was));
          return;
        }
        const unsent = await readUnsent(db, held);
        const [unsentNames, heldNames, lock] = await Promise.all([namesOf(unsent.caseIds), namesOf([...held]), probeDriveLock()]);
        const textWaiting = new Set(unsent.textCaseIds);
        const unsentNoted = unsentNames.map((c) => ({ ...c, note: textWaiting.has(c.id) ? ('textWaits' as const) : ('picturesOnly' as const) }));
        lastSignature.current = signature;
        setLoad({ state: 'ready', snap: { unsent: unsentNoted, unsentPhotos: unsent.photoIds.length, held: heldNames, lock } });
      } catch {
        setLoad((was) => (was.state === 'ready' ? was : { state: 'error' }));
      }
    },
    [heldKey],
  );

  // What kind of device this is: read now and every half minute (it asks the browser how full the storage is).
  useEffect(() => {
    let live = true;
    const load = () => void readDeviceFacts().then((d) => live && setDevice(d)).catch(() => undefined);
    load();
    const id = window.setInterval(load, 30_000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, []);

  const lastPassId = drive.passes[0]?.id;
  const lastPassOutcome = drive.passes[0]?.outcome;

  // The last problem report that reached our server (kept on this device); looked at again when a pass ended.
  useEffect(() => {
    let live = true;
    void readLastSent().then((v) => live && setLastReport(v));
    return () => {
      live = false;
    };
  }, [lastPassId, lastPassOutcome]);
  // Read now, again when a pass ended (the log changed) and every few seconds while the page is open.
  const lastPass = drive.passes[0]?.id ?? 0;
  const lastPassEnded = drive.passes[0]?.outcome !== 'running';
  useEffect(() => {
    void read();
    const id = window.setInterval(() => void read(false), REFRESH_MS);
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
  const when = (at: number) => dateTimeText(at, i18n.language, { dateStyle: 'medium', timeStyle: 'medium' });
  // A moment that is not real (0 / missing) reads "never", never "1 Jan 1970".
  const ago = (at: number | null) => (at === null || !isRealTime(at) ? t('syncDetails.never') : `${when(at)} · ${rel(at)}`);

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
      const [facts, storageTest, lastSent] = await Promise.all([readDeviceFacts().catch(() => device), lastStorageTest(db), readLastSent()]);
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
          mirror: { state: mirrorState, lastArrival: mirror.lastArrival, stats: mirror.stats },
          notes: { state: notes.state, deviceOff: notesDeviceOff(), stats: notes.stats, arrivals: notes.arrivals, lastCatchUp: notes.lastCatchUp, waiting: notes.waiting },
          ...(facts ? { device: facts } : {}),
          passes: drive.passes,
          ...(storageTest ? { storageTest } : {}),
          issueReports: { enabled: issueReportsEnabled(), lastSent },
          ...(useDeviceCheck.getState().lines ? { deviceCheck: useDeviceCheck.getState().lines!.map((l) => ({ id: l.id, status: l.status, variant: l.variant, affectsData: l.affectsData })) } : {}),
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
            <Row
              label={t('syncDetails.report.last')}
              value={lastReport ? t('syncDetails.report.value', { when: ago(lastReport.at), kind: lastReport.kind ? t(`issues.kinds.${lastReport.kind}`) : '' }) : t('syncDetails.report.never')}
            />
            <Row label={t('syncDetails.report.title')} value={reportsOn ? t('syncDetails.report.on') : t('syncDetails.report.off')} />
            {device && <DeviceRows d={device} passes={drive.passes} ms={ms} ago={ago} num={num} />}
          </Rows>
        </Section>

        <DeviceCheckSection />

        <Section title={t('live.title')} hint={t('live.hint')}>
          <Rows>
            <Row label={t('live.state')} value={t(`live.states.${live.state}`)} warn={live.state === 'retry'} />
            <Row label={t('live.since')} value={live.since === null ? t('live.never') : ago(live.since)} />
            <Row label={t('live.lastMessage')} value={ago(live.lastMessageAt)} />
            <Row label={t('live.tries')} value={num(live.tries)} warn={live.tries > 1} />
            <Row label={t('live.lastClose')} value={live.lastClose ? <span dir="ltr">{`${live.lastClose.code} · ${rel(live.lastClose.at)}`}</span> : t('live.none')} />
            <Row label={t('live.mirror.label')} value={t(`live.mirror.${mirrorState}`)} warn={mirrorState === 'noKey' || mirrorState === 'keyOld' || mirrorState === 'keyUnknown'} />
            <Row
              label={t('live.mirror.stats')}
              value={t('live.mirror.statsValue', { sent: num(mirror.stats.sent.count), received: num(mirror.stats.received), written: num(mirror.stats.written.count) })}
            />
            {mirror.stats.sent.lastAt !== null && <Row label={t('live.mirror.lastSent')} value={ago(mirror.stats.sent.lastAt)} />}
            {mirror.stats.written.lastAt !== null && (
              <Row label={t('live.mirror.lastWritten')} value={`${ago(mirror.stats.written.lastAt)} · ${t('live.mirror.writtenAfter', { time: ms(mirror.stats.written.lastDelayMs ?? 0) })}`} />
            )}
            <Row label={t('live.mirror.notWritten')} value={<MirrorSkips skipped={mirror.stats.skipped} num={num} />} />
          </Rows>
          {(mirrorState === 'keyOld' || mirrorState === 'noKey') && (
            <div className="mt-3" data-mirror-key-prompt>
              <OpenWithPassword leadName="" acceptedText={t('live.mirror.keyFixed')} onOpened={recheckMirrorKey} />
            </div>
          )}
        </Section>

        <NotesSection ms={ms} num={num} ago={ago} />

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
              <CaseList label={t('syncDetails.unsentCases')} rows={snap.unsent.map((r) => ({ ...r, note: r.note ? t(`syncDetails.${r.note}`) : undefined }))} />
              <SendNow unsent={snap.unsent.length} textWaiting={snap.unsent.filter((r) => r.note === 'textWaits').length} />
              <CaseList label={t('syncDetails.held')} rows={snap.held} />
            </>
          )}
        </Section>

        <StorageTestSection ms={ms} when={when} />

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

/** Why the waiting cases have not gone yet, in plain words, and a button that sends them now (the same send as "Sync now" in the sync panel). */
function SendNow({ unsent, textWaiting }: { unsent: number; textWaiting: number }) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  const drive = useDrive();
  const sync = useDriveSyncNow();
  if (unsent === 0) return null;
  const why = unsentReasonOf({ online, status: drive.status, lastError: drive.lastError, pending: unsent, pendingText: textWaiting });
  const busy = sync.running;
  return (
    <div className="mt-3 flex flex-col items-start gap-2" data-send-now>
      {why && (
        <p className="text-[14px] text-ink-2" data-unsent-reason={why}>
          {t(`sync.reason.${why}`)}
        </p>
      )}
      <Button variant="secondary" className="!h-11" loading={busy} disabled={!online || busy} icon={!busy ? <Send className="size-4" /> : undefined} onClick={() => void sync.run()}>
        {busy ? t('syncDetails.sending') : t('syncDetails.sendNow')}
      </Button>
    </div>
  );
}

function CaseList({ label, rows }: { label: string; rows: { id: string; name: string; note?: string | undefined }[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="mt-3">
      <h3 className="text-[13px] font-semibold text-ink-3">{label}</h3>
      <ul className="mt-1 flex flex-col gap-1">
        {rows.map((r) => (
          <li key={r.id} className="min-w-0 break-words rounded-lg bg-surface-2 px-3 py-2 text-[14px] text-ink" dir="auto">
            {r.name}
            {r.note && <span className="mt-0.5 block text-[12.5px] text-ink-3">{r.note}</span>}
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
      <PassNotes p={p} ms={ms} />
      <RequestTable pass={p} ms={ms} />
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
      {s.split && s.ms >= SPLIT_MIN_MS && <StageSplitLines s={s} ms={ms} />}
      {s.slowest && (s.requests > 1 || s.ms >= SPLIT_MIN_MS) && <p className="ms-5 text-[12.5px] text-ink-3">{request(s.slowest)}</p>}
    </li>
  );
}

function DeviceRows({ d, passes, ms, ago, num }: { d: DeviceFacts; passes: PassReport[]; ms: (v: number) => string; ago: (at: number | null) => string; num: (n: number) => string }) {
  const { t } = useTranslation();
  const yn = (v: boolean | null) => (v === null ? t('syncDetails.unknown') : v ? t('syncDetails.yes') : t('syncDetails.no'));
  const probed = passes.find((p) => typeof p.storageProbeMs === 'number');
  const first = [...passes].reverse().find((p) => p.startNotes);
  const last = passes[0];
  const sw = d.sw;
  const swValue = !sw.supported
    ? t('syncDetails.swNone')
    : t('syncDetails.swValue', {
        controlled: yn(sw.controlled),
        version: t(`syncDetails.swVersion.${sw.installing ? 'installing' : sw.waiting ? 'waiting' : 'none'}`),
        during: last?.swInstallMs ? t('syncDetails.swDuring', { time: ms(last.swInstallMs) }) : t('syncDetails.swNotDuring'),
      });
  const pictureState = t(`syncDetails.pictureState.${d.pictures.state === 'ok' || d.pictures.state === 'stuck' ? d.pictures.state : 'unknown'}`);
  return (
    <>
      <Row label={t('syncDetails.browser')} value={<span dir="ltr">{d.browser}</span>} />
      <Row label={t('syncDetails.openedAs')} value={d.installed === null ? t('syncDetails.unknown') : d.installed ? t('syncDetails.openedInstalled') : t('syncDetails.openedTab')} />
      <Row
        label={t('syncDetails.storageUse')}
        value={t('syncDetails.storageValue', {
          used: d.storage.usedBytes === null ? t('syncDetails.unknown') : sizeText(d.storage.usedBytes),
          quota: d.storage.quotaBytes === null ? t('syncDetails.unknown') : sizeText(d.storage.quotaBytes),
          persistent: yn(d.storage.persistent),
        })}
      />
      <Row label={t('syncDetails.onDevice')} value={t('syncDetails.onDeviceValue', { cases: d.cases === null ? '?' : num(d.cases), photos: d.photos === null ? '?' : num(d.photos) })} />
      <Row
        label={t('syncDetails.pictureCheck')}
        warn={d.pictures.state === 'stuck'}
        value={t('syncDetails.pictureValue', {
          state: pictureState,
          when: d.pictures.lastCheckAt ? t('syncDetails.pictureLast', { when: ago(d.pictures.lastCheckAt) }) : t('syncDetails.pictureNever'),
          healed: num(d.pictures.healed),
        })}
      />
      <Row label={t('syncDetails.serviceWorker')} value={swValue} />
      {probed && (
        <Row
          label={t('syncDetails.storageSpeed')}
          warn={(probed.storageProbeMs ?? 0) >= SLOW_STORAGE_MS}
          value={t((probed.storageProbeMs ?? 0) >= SLOW_STORAGE_MS ? 'syncDetails.storageSpeedSlow' : 'syncDetails.storageSpeedValue', { time: ms(probed.storageProbeMs ?? 0) })}
        />
      )}
      {first?.startNotes && first.appAgeMs !== undefined && (
        <Row
          label={t('syncDetails.firstPass')}
          value={t('syncDetails.firstPassValue', {
            age: ms(first.appAgeMs),
            signedIn: first.startNotes.signedInAt === null ? '?' : ms(first.startNotes.signedInAt),
            engine: first.startNotes.engineAt === null ? '?' : ms(first.startNotes.engineAt),
            late: first.timerLateMs ? t('syncDetails.late', { time: ms(first.timerLateMs) }) : t('syncDetails.onTime'),
            hidden: ms(first.startNotes.hiddenBeforeMs),
          })}
        />
      )}
    </>
  );
}

function MirrorSkips({ skipped, num }: { skipped: Record<(typeof MIRROR_SKIPS)[number], number>; num: (n: number) => string }) {
  const { t } = useTranslation();
  const some = MIRROR_SKIPS.filter((k) => skipped[k] > 0);
  if (some.length === 0) return <>{t('live.mirror.notWrittenNone')}</>;
  return (
    <ul className="flex flex-col items-end gap-0.5">
      {some.map((k) => (
        <li key={k} data-skip={k}>
          {t(`live.mirror.skips.${k}`)}: {num(skipped[k])}
        </li>
      ))}
    </ul>
  );
}

function StageSplitLines({ s, ms }: { s: StageReport; ms: (v: number) => string }) {
  const { t } = useTranslation();
  const x = s.split!;
  const kinds = STORAGE_KINDS.filter((k) => (x.storageKinds[k] ?? 0) > 0).map((k) => `${t(`syncDetails.split.kinds.${k}`)} ${ms(x.storageKinds[k]!)}`);
  const tables = TABLE_GROUPS.filter((g) => (x.storageTables?.[g] ?? 0) > 0).map((g) => `${t(`syncDetails.split.tableNames.${g}`)} ${ms(x.storageTables![g]!)}`);
  const others = Object.entries(x.otherTables ?? {})
    .sort((a, b) => b[1] - a[1])
    .map(([name, v]) => `${name} ${ms(v)}`);
  return (
    <div className="ms-5 text-[12.5px] text-ink-3" data-split>
      <p>{t('syncDetails.split.main', { internet: ms(x.internet), storage: ms(x.storage), waiting: ms(x.waiting) })}</p>
      {x.beforeSent !== null && x.beforeSent >= 100 && (
        <p>
          {t('syncDetails.split.before', { time: ms(x.beforeSent) })}
          {x.connecting !== null && x.connecting >= 100 && ` · ${t('syncDetails.split.connecting', { time: ms(x.connecting) })}`}
          {x.worker !== null && x.worker >= 100 && ` · ${t('syncDetails.split.worker', { time: ms(x.worker) })}`}
        </p>
      )}
      {kinds.length > 0 && <p>{t('syncDetails.split.busy', { list: kinds.join(', ') })}</p>}
      {tables.length > 0 && <p data-split-tables>{t('syncDetails.split.tables', { list: tables.join(' · ') })}</p>}
      {others.length > 0 && <p data-split-other>{t('syncDetails.split.otherTables', { list: others.join(', ') })}</p>}
      {x.slowestStorage && x.slowestStorage.ms >= 1_000 && <p>{t('syncDetails.split.slowStorage', { kind: t(`syncDetails.split.kinds.${x.slowestStorage.kind}`), time: ms(x.slowestStorage.ms) })}</p>}
      {x.refreshLock >= 100 && <p>{t('syncDetails.split.refreshLock', { time: ms(x.refreshLock) })}</p>}
      {x.paused >= 1_000 && <p className="text-warn">{t('syncDetails.split.paused', { time: ms(x.paused) })}</p>}
    </div>
  );
}

function PassNotes({ p, ms }: { p: PassReport; ms: (v: number) => string }) {
  const { t } = useTranslation();
  const lines: { key: string; text: string; warn?: boolean }[] = [];
  if (typeof p.storageProbeMs === 'number') {
    const slow = p.storageProbeMs >= SLOW_STORAGE_MS;
    const busy = p.storageProbeBusy?.length ? ` (${t('syncDetails.note.storageBusy', { list: p.storageProbeBusy.map((k) => t(`syncDetails.split.kinds.${k}`)).join(', ') })})` : '';
    lines.push({ key: 'storage', text: t(slow ? 'syncDetails.note.storageSlow' : 'syncDetails.note.storageOk', { time: ms(p.storageProbeMs) }) + (slow ? busy : ''), warn: slow });
  }
  if (p.pauses || p.hiddenMs !== undefined) {
    lines.push(
      p.pauses
        ? { key: 'paused', text: t('syncDetails.note.paused', { count: p.pauses.count, total: ms(p.pauses.totalMs), longest: ms(p.pauses.longestMs) }), warn: true }
        : { key: 'paused', text: t('syncDetails.note.notPaused') },
    );
    lines.push(p.hiddenMs ? { key: 'hidden', text: t('syncDetails.note.hidden', { time: ms(p.hiddenMs) }), warn: true } : { key: 'hidden', text: t('syncDetails.note.onScreen') });
    if (p.froze) lines.push({ key: 'froze', text: t('syncDetails.note.froze', { count: p.froze }), warn: true });
  }
  if (p.swInstallMs) lines.push({ key: 'sw', text: t('syncDetails.note.sw', { time: ms(p.swInstallMs) }), warn: true });
  if (p.timerLateMs && p.timerLateMs >= 1_000) lines.push({ key: 'late', text: t('syncDetails.note.timerLate', { time: ms(p.timerLateMs) }), warn: true });
  if (lines.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-col gap-0.5 text-[12.5px]" data-pass-notes>
      {lines.map((l) => (
        <li key={l.key} className={l.warn ? 'text-warn' : 'text-ink-3'}>
          {l.text}
        </li>
      ))}
    </ul>
  );
}
