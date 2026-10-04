import { useCallback, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ChevronDown, CloudCheck, CloudOff, CloudUpload, FolderOpen, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import type { CaseRecord, OutputFormat } from '@/domain/types';
import type { GeneratedFile } from '@/features/export/generate';
import { useSession } from '@/features/auth/session';
import { useRelativeTime, useTick } from '@/lib/hooks';
import { Button, IconButton, cx } from '@/ui/primitives';
import { Menu, confirmDialog, toast } from '@/ui/overlays';
import { useDriveAvailable } from './available';
import { DriveSaveError, discardStash, saveExportsToDrive, stashExports, useExportRecords, type DriveSaveFailure } from './exports';
import { recordDismissal, shouldShowExportOffer, useOfferState } from './offer';
import { isConnectedStatus, useDrive } from './store';

/**
 * Saving the files of "Your files are ready" to the dentist's own Google Drive: one folder per patient, made automatically.
 *  - `useDriveExport` runs the save (all files, or one) and keeps what the screen shows: progress, success, the reason it failed.
 *  - `DriveSaveSection` is the button under the list of files (connect / save / progress with Cancel / saved with Open folder /
 *    the problem with Try again). It renders nothing when Drive is not available for this dentist.
 *  - `DriveFileButton` and `DriveFileStatus` are the small per-file icon and the line under a file's name.
 * Saving never makes or charges an export: it only copies files that already exist.
 */

export interface FileSave {
  status: 'waiting' | 'saving' | 'saved' | 'error';
  savedAt?: number;
  error?: DriveSaveFailure;
}

export interface DriveSaveRun {
  /** 1-based number of the file being uploaded, of `total`. */
  index: number;
  total: number;
  /** 0 to 100, of the file being uploaded. */
  pct: number;
}

export function useDriveExport() {
  const [files, setFiles] = useState<Partial<Record<OutputFormat, FileSave>>>({});
  const [run, setRun] = useState<DriveSaveRun | null>(null);
  const [failure, setFailure] = useState<{ reason: DriveSaveFailure; format: OutputFormat | null } | null>(null);
  const [folderLink, setFolderLink] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<string[] | null>(null);
  /** Kinds the automatic save left out of this round because the dentist did not tick them (Settings > Data). */
  const [skipped, setSkipped] = useState<OutputFormat[]>([]);
  const abort = useRef<AbortController | null>(null);
  const running = useRef(false);

  const reset = useCallback(() => {
    abort.current?.abort();
    setFiles({});
    setRun(null);
    setFailure(null);
    setFolderLink(null);
    setFolderPath(null);
    setSkipped([]);
  }, []);

  /** Remembers which kinds the automatic save left out (empty when it left none out), so the screen can say so. */
  const noteSkipped = useCallback((kinds: readonly OutputFormat[]) => setSkipped([...kinds]), []);

  /** Saves `list` (in order). Files already saved in this round are skipped, so "Try again" only does what is left. */
  const save = useCallback(
    async (c: CaseRecord, list: readonly GeneratedFile[], opts: { keepBoth?: readonly OutputFormat[]; onSaved?: () => void } = {}): Promise<boolean> => {
      if (running.current || list.length === 0) return false;
      running.current = true;
      const controller = new AbortController();
      abort.current = controller;
      setFailure(null);
      setFolderLink(null);
      setFolderPath(null);
      setFiles((prev) => {
        const next = { ...prev };
        for (const f of list) next[f.format] = { status: 'waiting' };
        return next;
      });
      setRun({ index: 1, total: list.length, pct: 0 });
      try {
        const result = await saveExportsToDrive(c, list, {
          keepBoth: opts.keepBoth,
          signal: controller.signal,
          onProgress: (p) => {
            setRun({ index: p.index, total: p.total, pct: p.size > 0 ? Math.min(100, Math.round((p.sent / p.size) * 100)) : 0 });
            setFiles((prev) => ({ ...prev, [p.format]: { ...prev[p.format], status: 'saving' } }));
          },
          onFileSaved: (format, saved) => setFiles((prev) => ({ ...prev, [format]: { status: 'saved', savedAt: saved.savedAt } })),
        });
        setFolderLink(result.folderLink);
        setFolderPath(result.folderPath);
        opts.onSaved?.();
        return true;
      } catch (e) {
        const err = e instanceof DriveSaveError ? e : new DriveSaveError('failed');
        setFiles((prev) => {
          const next = { ...prev };
          for (const f of list) {
            const now = next[f.format];
            if (now?.status === 'saved') continue;
            if (err.reason === 'cancelled') delete next[f.format];
            else next[f.format] = f.format === err.format ? { status: 'error', error: err.reason } : { status: 'waiting' };
          }
          return next;
        });
        setFailure(err.reason === 'cancelled' ? { reason: 'cancelled', format: null } : { reason: err.reason, format: err.format });
        return false;
      } finally {
        running.current = false;
        abort.current = null;
        setRun(null);
      }
    },
    [],
  );

  const cancel = useCallback(() => abort.current?.abort(), []);
  return { files, run, failure, folderLink, folderPath, skipped, noteSkipped, save, cancel, reset, busy: run !== null };
}
export type DriveExport = ReturnType<typeof useDriveExport>;

/** What decides whether the Drive buttons show at all: available for this dentist and a connection that can be offered. */
function useDriveMode(): 'hidden' | 'connect' | 'reconnect' | 'save' {
  const available = useDriveAvailable();
  const ready = useDrive((s) => s.ready);
  const status = useDrive((s) => s.status);
  if (!available || !ready) return 'hidden';
  if (status === 'disconnected') return 'connect';
  if (status === 'error_auth') return 'reconnect';
  return isConnectedStatus(status) ? 'save' : 'hidden';
}

export function DriveSaveSection({ c, files, drive, onSaved, restored }: { c: CaseRecord; files: GeneratedFile[]; drive: DriveExport; onSaved: () => void; restored?: boolean }) {
  const { t } = useTranslation();
  const mode = useDriveMode();
  const online = useSession((s) => s.online);
  const connect = useDrive((s) => s.connect);
  const record = useExportRecords((s) => s.records[c.id] ?? null);
  const [connecting, setConnecting] = useState(false);
  const offer = useOfferState();
  if (mode === 'hidden') return null;
  // ONE offer covers both "back up my cases" and "save these files": a small card, as long as the shared offer rules allow it
  // (see offer.ts). Otherwise it is just the button, so these files can still be saved to Drive.
  const showOffer = mode === 'connect' && !!offer && shouldShowExportOffer({ available: true, ready: true, status: 'disconnected', state: offer, now: Date.now() });

  const existing = files.filter((f) => record?.files[f.format]).map((f) => f.format);
  const savedAll = files.length > 0 && files.every((f) => drive.files[f.format]?.status === 'saved');
  const link = drive.folderLink ?? record?.folderLink ?? null;
  const path = drive.folderPath ?? record?.folderPath ?? null;
  const hasHtml = files.some((f) => f.format === 'html');
  // Kinds left out of the automatic save by the dentist's choice (one saved by hand since is no longer "left out"), and the kinds that did get saved.
  const leftOut = drive.skipped.filter((fmt) => files.some((f) => f.format === fmt) && drive.files[fmt]?.status !== 'saved');
  const savedKinds = files.filter((f) => drive.files[f.format]?.status === 'saved').map((f) => f.format);

  const onConnect = async () => {
    setConnecting(true);
    try {
      // The page is replaced while the dentist is at Google: the files are kept on this device for a moment so they are still here afterwards.
      const kept = await stashExports(c.id, files);
      const ok = await confirmDialog({
        title: t('drive.export.connectTitle'),
        body: t(kept ? 'drive.export.connectKept' : 'drive.export.connectLost'),
        confirmLabel: t('drive.export.connectConfirm'),
      });
      if (!ok) {
        if (kept) await discardStash(c.id);
        return;
      }
      try {
        await connect();
      } catch {
        if (kept) await discardStash(c.id);
        toast(t('drive.connectFailed'), { tone: 'error' });
      }
    } finally {
      setConnecting(false);
    }
  };

  const doSave = (keepBoth?: OutputFormat[]) => void drive.save(c, files, { keepBoth, onSaved });

  return (
    <div className="mt-3 flex flex-col gap-2.5" data-drive-save>
      {restored && !drive.busy && !savedAll && (
        <p className="flex items-start gap-2 rounded-xl bg-accent-soft p-3 text-[13px] leading-snug text-accent-text" role="status">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('drive.export.restored')}
        </p>
      )}

      {mode !== 'save' ? (
        showOffer ? (
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface-2 p-3.5" data-drive-offer>
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                <CloudUpload className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-[14.5px] font-bold leading-snug text-ink">{t('drive.offer.title')}</h3>
                <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('drive.offer.body')}</p>
              </div>
            </div>
            <div className="flex flex-col gap-1.5 sm:flex-row-reverse sm:items-center">
              <Button variant="primary" size="lg" className="w-full sm:flex-1" icon={<CloudUpload className="size-5" aria-hidden />} loading={connecting} onClick={() => void onConnect()}>
                {t('drive.export.connectToSave')}
              </Button>
              <Button variant="ghost" size="lg" className="w-full sm:w-auto" disabled={connecting} onClick={() => void recordDismissal().catch(() => undefined)}>
                {t('drive.offer.notNow')}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="primary" size="lg" className="w-full" icon={<CloudUpload className="size-5" aria-hidden />} loading={connecting} onClick={() => void onConnect()}>
            {t(mode === 'reconnect' ? 'drive.export.reconnectToSave' : 'drive.export.connectToSave')}
          </Button>
        )
      ) : drive.busy && drive.run ? (
        <SavingBlock run={drive.run} onCancel={drive.cancel} />
      ) : savedAll ? (
        <SavedBlock link={link} path={path} />
      ) : (
        <>
          {leftOut.length > 0 && savedKinds.length > 0 && !drive.failure && <SavedBlock link={link} path={path} kinds={savedKinds} />}
          {drive.failure && drive.failure.reason !== 'cancelled' && <FailureBlock reason={drive.failure.reason} />}
          {drive.failure?.reason === 'cancelled' && <p className="text-[12.5px] text-ink-3">{t('drive.export.cancelled')}</p>}
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="lg"
              className="min-w-0 flex-1"
              icon={drive.failure && drive.failure.reason !== 'cancelled' ? undefined : <CloudUpload className="size-5" aria-hidden />}
              disabled={!online}
              onClick={() => doSave()}
            >
              {drive.failure && drive.failure.reason !== 'cancelled' ? t('drive.export.retry') : t('drive.export.save')}
            </Button>
            {existing.length > 0 && (
              <Menu
                trigger={
                  <IconButton label={t('drive.export.moreWays')} variant="secondary" size="lg" disabled={!online}>
                    <ChevronDown className="size-5" aria-hidden />
                  </IconButton>
                }
                items={[
                  { label: t('drive.export.saveAllReplace'), icon: <CloudUpload />, onSelect: () => doSave() },
                  { label: t('drive.export.saveAllKeepBoth'), icon: <CloudUpload />, onSelect: () => doSave(existing) },
                ]}
              />
            )}
          </div>
          {!online && (
            <p className="flex items-start gap-2 text-[12.5px] leading-snug text-warn" role="status">
              <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('drive.export.offline')}
            </p>
          )}
        </>
      )}

      {mode === 'save' && leftOut.length > 0 && !drive.busy && <LeftOutLine kinds={leftOut} />}

      {hasHtml && mode === 'save' && <p className="text-[12px] leading-snug text-ink-3">{t('drive.export.htmlNote')}</p>}
    </div>
  );
}

function SavingBlock({ run, onCancel }: { run: DriveSaveRun; onCancel: () => void }) {
  const { t } = useTranslation();
  // Move one file's worth along the whole bar: finished files count in full.
  const whole = Math.round(((run.index - 1 + run.pct / 100) / run.total) * 100);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-2 p-3" role="status" aria-live="polite">
      <div className="flex items-center gap-2">
        <LoaderCircle className="size-4 shrink-0 animate-spin text-accent-text motion-reduce:animate-none" aria-hidden />
        <span className="min-w-0 flex-1 text-[14px] font-semibold text-ink tnum">{t('drive.export.uploading', { done: run.index, total: run.total, pct: run.pct })}</span>
        <Button size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />} onClick={onCancel}>
          {t('drive.export.cancel')}
        </Button>
      </div>
      <div role="progressbar" aria-label={t('drive.export.save')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={whole} className="h-2 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full bg-accent transition-[width] duration-200 ease-out motion-reduce:transition-none" style={{ width: `${whole}%` }} />
      </div>
    </div>
  );
}

/** "CaseCapture › Orthodontics › Ahmed Mohamed Ali": where the files are, from the top (an isolated run, so a mixed-direction name reads in order). */
export const pathLabel = (path: readonly string[]): string => path.join(' › ');

/** The names of the export kinds, as one phrase in the app's language ("PowerPoint and PDF"). */
function kindsPhrase(kinds: readonly OutputFormat[], t: TFunction, lang: string): string {
  const names = kinds.map((k) => t(`exportPage.${k}`));
  try {
    return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

function SavedBlock({ link, path, kinds }: { link: string | null; path: readonly string[] | null; kinds?: readonly OutputFormat[] }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-ok-soft p-3 text-ok" role="status">
      <CloudCheck className="size-5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold">
          {t('drive.export.savedTitle')}
          {kinds && kinds.length > 0 && (
            <>
              : <bdi>{kindsPhrase(kinds, t, i18n.language)}</bdi>
            </>
          )}
        </span>
        {path && path.length > 0 && (
          <span className="mt-0.5 block break-words text-[12.5px] font-normal leading-snug" data-drive-path>
            {t('drive.export.savedIn')} <bdi>{pathLabel(path)}</bdi>
          </span>
        )}
      </span>
      {link && (
        <Button size="sm" variant="secondary" icon={<FolderOpen className="size-4" aria-hidden />} onClick={() => window.open(link, '_blank', 'noopener')}>
          {t('drive.export.openFolder')}
        </Button>
      )}
    </div>
  );
}

/** One quiet line: these kinds were not sent to Google Drive because of the dentist's own choice in Settings, with a link to that choice. */
function LeftOutLine({ kinds }: { kinds: readonly OutputFormat[] }) {
  const { t, i18n } = useTranslation();
  const inRouter = useInRouterContext();
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-[12px] leading-snug text-ink-3" data-drive-left-out>
      <span>{t('drive.export.skipped', { kinds: kindsPhrase(kinds, t, i18n.language), interpolation: { escapeValue: false } })}</span>
      {inRouter && (
        <Link to="/settings/data" className="inline-flex min-h-11 items-center font-semibold text-accent-text underline underline-offset-2">
          {t('drive.export.skippedLink')}
        </Link>
      )}
    </p>
  );
}

function FailureBlock({ reason }: { reason: DriveSaveFailure }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex min-w-0 items-start gap-3 rounded-xl bg-warn-soft p-3 text-warn">
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <div className="text-[14px] font-bold">{t('drive.export.errorTitle')}</div>
        <p className="mt-0.5 text-[13px] leading-snug">{t(`drive.export.error.${reason === 'cancelled' ? 'failed' : reason}`)}</p>
      </div>
    </div>
  );
}

/** The small Drive icon on one file's row: saves just this file (a menu with "Keep both" when it is already in Drive). */
export function DriveFileButton({ c, file, drive, onSaved }: { c: CaseRecord; file: GeneratedFile; drive: DriveExport; onSaved: () => void }) {
  const { t } = useTranslation();
  const mode = useDriveMode();
  const online = useSession((s) => s.online);
  const record = useExportRecords((s) => s.records[c.id] ?? null);
  if (mode !== 'save') return null;
  const label = t('drive.export.saveFile', { name: file.name });
  const saved = drive.files[file.format]?.status === 'saved';
  const disabled = drive.busy || !online;
  const icon = saved ? <CloudCheck className="size-[18px] text-ok" aria-hidden /> : <CloudUpload className="size-[18px]" aria-hidden />;
  const save = (keepBoth?: OutputFormat[]) => void drive.save(c, [file], { keepBoth, onSaved });
  if (record?.files[file.format]) {
    return (
      <Menu
        trigger={
          <IconButton size="sm" label={label} disabled={disabled}>
            {icon}
          </IconButton>
        }
        items={[
          { label: t('drive.export.replace'), icon: <CloudUpload />, onSelect: () => save() },
          { label: t('drive.export.keepBoth'), icon: <CloudUpload />, onSelect: () => save([file.format]) },
        ]}
      />
    );
  }
  return (
    <IconButton size="sm" label={label} disabled={disabled} onClick={() => save()}>
      {icon}
    </IconButton>
  );
}

/** The line under a file's name: waiting, uploading, saved a while ago, the problem, or "in Google Drive since…". */
export function DriveFileStatus({ c, file, drive }: { c: CaseRecord; file: GeneratedFile; drive: DriveExport }) {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  useTick(30_000);
  const mode = useDriveMode();
  const record = useExportRecords((s) => s.records[c.id] ?? null);
  if (mode !== 'save') return null;
  const state = drive.files[file.format];
  const before = record?.files[file.format];

  let text: string | null = null;
  let tone = 'text-ink-3';
  if (state?.status === 'saving' && drive.run) text = t('drive.export.uploading', { done: drive.run.index, total: drive.run.total, pct: drive.run.pct });
  else if (state?.status === 'waiting') text = t('drive.export.waiting');
  else if (state?.status === 'saved' && state.savedAt) {
    text = t('drive.export.savedFile', { when: rel(state.savedAt) });
    tone = 'text-ok';
  } else if (state?.status === 'error') {
    text = t(`drive.export.error.${state.error === 'cancelled' || !state.error ? 'failed' : state.error}`);
    tone = 'text-warn';
  } else if (before) text = t('drive.export.inDrive', { when: rel(before.savedAt) });
  if (!text) return null;
  return (
    <div className={cx('mt-0.5 flex items-center gap-1 text-[12px] tnum', tone)} data-drive-file-status={state?.status ?? 'known'}>
      {state?.status === 'saved' && <CloudCheck className="size-3.5 shrink-0" aria-hidden />}
      <span className="min-w-0">{text}</span>
    </div>
  );
}
