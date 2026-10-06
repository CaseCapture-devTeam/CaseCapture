import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, CircleAlert, Info, MinusCircle, Play, WifiOff, X } from 'lucide-react';
import { useSession } from '@/features/auth/session';
import { isConnectedStatus, useDrive } from '@/features/drive/store';
import { Badge, Button, Card, Input, PageHeader } from '@/ui/primitives';
import { createDriveCaller, type DriveCaller } from './driveCall';
import { cleanUp, createTestFolder, isDriveId, makeEditable, readAsOtherAccount, readWithoutSignIn, shareAsReader, writeAsOtherAccount, type Line, type StepResult } from './driveTest';

type StepKey = 'create' | 'share' | 'read' | 'public' | 'editable' | 'write' | 'cleanup';

function Outcome({ r }: { r: StepResult }) {
  const { t } = useTranslation();
  if (r.outcome === 'pass')
    return (
      <Badge tone="ok">
        <Check className="size-3" aria-hidden />
        {t('team.test.pass')}
      </Badge>
    );
  if (r.outcome === 'skipped')
    return (
      <Badge tone="neutral">
        <MinusCircle className="size-3" aria-hidden />
        {t('team.test.skipped')}
      </Badge>
    );
  return (
    <Badge tone="danger">
      <X className="size-3" aria-hidden />
      {t('team.test.fail')}
    </Badge>
  );
}

/** "Create the folder: HTTP 200", or "HTTP 403 · insufficientFilePermissions". Never anything secret: only the status and Google's reason word. */
function LineRow({ l }: { l: Line }) {
  const { t } = useTranslation();
  const what = t(`team.test.call.${l.call}`);
  const how = l.status === 0 ? t(`team.test.noAnswer.${l.reason === 'not_connected' || l.reason === 'sign_in_failed' ? l.reason : 'offline'}`) : `HTTP ${l.status}${l.reason ? ` · ${l.reason}` : ''}`;
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-[13px]" data-call={l.call} data-ok={l.ok}>
      {l.ok ? <Check className="size-3.5 translate-y-0.5 self-center text-ok" aria-hidden /> : <X className="size-3.5 translate-y-0.5 self-center text-danger" aria-hidden />}
      <span className="font-semibold text-ink-2">{what}</span>
      <span dir="ltr" className="text-ink-3">
        {how}
      </span>
    </li>
  );
}

function Result({ r }: { r: StepResult | undefined }) {
  const { t } = useTranslation();
  if (!r) return null;
  return (
    <div role="status" className="mt-3 flex flex-col gap-2 rounded-xl bg-surface-2 p-3" data-outcome={r.outcome}>
      <div className="flex items-center gap-2">
        <Outcome r={r} />
        {r.note && <span className="text-[12.5px] text-ink-3">{t(`team.test.note.${r.note}`)}</span>}
      </div>
      {r.lines.length > 0 && (
        <ul className="flex flex-col gap-1">
          {r.lines.map((l, i) => (
            <LineRow key={`${l.call}${i}`} l={l} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Step({ n, title, body, children }: { n: number; title: string; body: string; children: ReactNode }) {
  return (
    <li>
      <Card as="section" aria-label={title} data-step-n={n} className="p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[13px] font-bold text-accent-text">{n}</span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-bold text-ink">{title}</h2>
            <p className="mt-1 text-[13.5px] leading-relaxed text-ink-3">{body}</p>
            {children}
          </div>
        </div>
      </Card>
    </li>
  );
}

/**
 * The decisive test for team sharing, on one screen, for the owner to run in ten minutes: can a folder this app made in one Google account be
 * read, and written to, by another account that only has the link? Six steps, each with its own Run button, each saying pass or fail with the
 * raw HTTP status and Google's reason. Nothing runs by itself, and nothing is sent anywhere except to Google's own Drive. It is reached from
 * Settings > Data, only with the team switch on and Google Drive connected on this device.
 */
export function GoogleShareTest({ caller }: { caller?: DriveCaller }) {
  const { t } = useTranslation();
  const drive = useMemo(() => caller ?? createDriveCaller(), [caller]);
  const connected = useDrive((s) => isConnectedStatus(s.status));
  const email = useDrive((s) => s.email);
  const userId = useSession((s) => s.user?.id) ?? 'user';
  const [results, setResults] = useState<Partial<Record<StepKey, StepResult>>>({});
  const [running, setRunning] = useState<StepKey | null>(null);
  const [folderId, setFolderId] = useState('');
  const [permissionId, setPermissionId] = useState('');
  const folderOk = isDriveId(folderId.trim());

  const run = async (key: StepKey, fn: () => Promise<StepResult>) => {
    if (running) return;
    setRunning(key);
    try {
      const r = await fn();
      setResults((cur) => ({ ...cur, [key]: r }));
      if (r.data?.folderId) setFolderId((cur) => cur || r.data!.folderId!);
      if (r.data?.permissionId) setPermissionId(r.data.permissionId);
    } finally {
      setRunning(null);
    }
  };
  const runBtn = (key: StepKey, label: string, fn: () => Promise<StepResult>, disabled = false) => (
    <Button variant="primary" icon={<Play className="size-4" />} loading={running === key} disabled={!connected || disabled || (!!running && running !== key)} onClick={() => void run(key, fn)}>
      {label}
    </Button>
  );
  const id = folderId.trim();

  return (
    <div className="mx-auto w-full max-w-[820px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <Link to="/settings/data" className="-ms-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-[14px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
        <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
        {t('team.test.back')}
      </Link>
      <PageHeader title={t('team.test.title')} subtitle={t('team.test.subtitle')} className="mt-2" />

      <p className="mt-4 flex items-start gap-2 rounded-xl bg-surface-2 px-3.5 py-2.5 text-[13.5px] leading-snug text-ink-2">
        <Info className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        {t('team.test.privacy')}
      </p>
      {!connected && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-warn-soft px-3.5 py-2.5 text-[13.5px] font-semibold leading-snug text-ink">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <span>
            {t('team.test.notConnected')}{' '}
            <Link to="/settings/data" className="underline">
              {t('team.test.openSettings')}
            </Link>
          </span>
        </p>
      )}
      {connected && email && <p className="mt-3 text-[13.5px] text-ink-3">{t('team.test.account', { email })}</p>}
      {typeof navigator !== 'undefined' && navigator.onLine === false && (
        <p role="status" className="mt-3 flex items-center gap-2 text-[13.5px] text-ink-3">
          <WifiOff className="size-4" aria-hidden />
          {t('team.test.offline')}
        </p>
      )}

      <ol className="mt-5 flex flex-col gap-4">
        <Step n={1} title={t('team.test.s1.title')} body={t('team.test.s1.body')}>
          <div className="mt-3">{runBtn('create', t('team.test.run'), () => createTestFolder(drive))}</div>
          <Result r={results.create} />
          {results.create?.data?.folderId && (
            <p className="mt-2 text-[13px] text-ink-2">
              {t('team.test.folderId')} <code dir="ltr" className="select-all break-all rounded bg-surface-2 px-1.5 py-0.5 text-[12.5px]">{results.create.data.folderId}</code>
            </p>
          )}
        </Step>
        <Step n={2} title={t('team.test.s2.title')} body={t('team.test.s2.body')}>
          <div className="mt-3">{runBtn('share', t('team.test.run'), () => shareAsReader(drive, id), !folderOk)}</div>
          <Result r={results.share} />
          {results.share?.data?.role && <p className="mt-2 text-[13px] text-ink-2">{t('team.test.roleNow', { role: results.share.data.role })}</p>}
        </Step>
        <Step n={3} title={t('team.test.s3.title')} body={t('team.test.s3.body')}>
          <div className="mt-3 flex flex-col gap-1.5">
            <label htmlFor="team-test-folder" className="text-[13px] font-semibold text-ink-2">
              {t('team.test.folderField')}
            </label>
            <Input id="team-test-folder" dir="ltr" value={folderId} onChange={(e) => setFolderId(e.target.value)} autoComplete="off" spellCheck={false} />
          </div>
          <div className="mt-3">{runBtn('read', t('team.test.run'), () => readAsOtherAccount(drive, id), !folderOk)}</div>
          <Result r={results.read} />
        </Step>
        <Step n={4} title={t('team.test.s4.title')} body={t('team.test.s4.body')}>
          <div className="mt-3">{runBtn('public', t('team.test.run'), () => readWithoutSignIn(drive, id))}</div>
          <Result r={results.public} />
        </Step>
        <Step n={5} title={t('team.test.s5.title')} body={t('team.test.s5.body')}>
          <div className="mt-3 flex flex-wrap gap-2">
            {runBtn('editable', t('team.test.s5.makeEditable'), () => makeEditable(drive, id, permissionId.trim()), !folderOk || !isDriveId(permissionId.trim()))}
          </div>
          <Result r={results.editable} />
          <div className="mt-3 flex flex-wrap gap-2">{runBtn('write', t('team.test.s5.write'), () => writeAsOtherAccount(drive, id, userId), !folderOk)}</div>
          <Result r={results.write} />
        </Step>
        <Step n={6} title={t('team.test.s6.title')} body={t('team.test.s6.body')}>
          <div className="mt-3">{runBtn('cleanup', t('team.test.run'), () => cleanUp(drive, id, permissionId.trim() || undefined), !folderOk)}</div>
          <Result r={results.cleanup} />
        </Step>
      </ol>
    </div>
  );
}

export default function GoogleShareTestPage() {
  return <GoogleShareTest />;
}
