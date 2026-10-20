import { dateText } from '@/lib/dates';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudAlert, CloudOff, Download, ExternalLink, FileText, FolderOpen, Globe, LoaderCircle, Presentation } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { trackFeature } from '@/features/sync/caseEvents';
import { detectPlatform, resolveStrategy, runAction } from '@/features/export/deliver';
import type { OutputFormat } from '@/domain/types';
import { DriveFilesError, downloadDriveExport, ensureCaseFolder, listDriveExports, useExportRecords, type DriveFilesFailure } from './exports';
import type { DriveExportFile } from './provider';

const MIME: Record<OutputFormat, string> = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  html: 'text/html',
};
const ICON: Record<OutputFormat, typeof FileText> = { pdf: FileText, pptx: Presentation, html: Globe };

/** "1.4 MB", "230 KB" (what the dentist needs to know before downloading over a phone connection). */
export function formatSize(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

type View = { kind: 'loading' } | { kind: 'ready'; files: DriveExportFile[] } | { kind: 'error'; reason: DriveFilesFailure };

/**
 * "Files in Google Drive": every file exported for this case that is in the dentist's Drive, on any device (a case restored here has nothing
 * saved on this device, yet its files are in Drive). Each file opens in Drive or downloads to this device through the app's own delivery
 * (save, share or download, whichever the device does best). Loading, empty, error and offline each have their own text.
 */
export function DriveFilesDialog({ caseId, open, onOpenChange }: { caseId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const online = useSession((s) => s.online);
  const folderLink = useExportRecords((s) => s.records[caseId]?.folderLink ?? null);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [downloading, setDownloading] = useState<string | null>(null);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      setView({ kind: 'ready', files: await listDriveExports(caseId) });
    } catch (e) {
      setView({ kind: 'error', reason: e instanceof DriveFilesError ? e.reason : 'failed' });
    }
  }, [caseId]);

  // One anonymous count per opening of the dialog.
  const counted = useRef(false);
  useEffect(() => {
    if (!open) {
      counted.current = false;
      return;
    }
    if (counted.current) return;
    counted.current = true;
    void trackFeature('drive_files_open');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    void load();
    // The folder link of a restored case (so "Open Drive folder" works here too).
    void ensureCaseFolder({ id: caseId, driveFolderId: null });
  }, [open, load, caseId]);

  const download = async (f: DriveExportFile) => {
    if (downloading) return;
    setDownloading(f.fileId);
    try {
      const data = await downloadDriveExport(f.fileId);
      const file = { name: f.name || `case.${f.format}`, mime: data.type || MIME[f.format], data };
      const result = await runAction(resolveStrategy(detectPlatform(), file).primary, file);
      if (result.how === 'failed') toast(t('drive.files.downloadFailed'), { tone: 'error' });
      else if (result.hint) toast(t(result.hint));
    } catch {
      toast(t('drive.files.downloadFailed'), { tone: 'error' });
    } finally {
      setDownloading(null);
    }
  };

  const date = (ms: number) => dateText(ms, i18n.language, { day: 'numeric', month: 'short', year: 'numeric' });

  const errorText = (reason: DriveFilesFailure): string => {
    switch (reason) {
      case 'offline':
        return t('drive.files.offline');
      case 'not_connected':
        return t('drive.files.notConnected');
      case 'auth':
        return t('drive.errorAuthBody');
      default:
        return t('drive.files.error');
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('drive.files.title')}
      size="md"
      footer={
        folderLink ? (
          <Button variant="ghost" icon={<FolderOpen className="size-4" aria-hidden />} onClick={() => window.open(folderLink, '_blank', 'noopener')} data-drive-files-folder>
            {t('drive.files.openFolder')}
          </Button>
        ) : undefined
      }
    >
      <div className="pt-1" data-drive-files data-drive-files-state={view.kind}>
        {view.kind === 'loading' ? (
          <p className="flex items-center gap-2 py-6 text-[14px] text-ink-3" role="status">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            {t('drive.files.loading')}
          </p>
        ) : view.kind === 'error' ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center" role="alert">
            <span className="grid size-12 place-items-center rounded-2xl bg-warn-soft text-warn">
              {view.reason === 'offline' ? <CloudOff className="size-6" aria-hidden /> : <CloudAlert className="size-6" aria-hidden />}
            </span>
            <p className="max-w-sm text-[14px] leading-relaxed text-ink-2">{errorText(view.reason)}</p>
            {view.reason !== 'not_connected' && view.reason !== 'auth' && (
              <Button variant="secondary" disabled={!online} onClick={() => void load()}>
                {t('drive.files.retry')}
              </Button>
            )}
          </div>
        ) : view.files.length === 0 ? (
          <div className="flex flex-col items-center gap-1 py-6 text-center">
            <p className="text-[15px] font-semibold text-ink">{t('drive.files.empty')}</p>
            <p className="max-w-sm text-[13.5px] leading-relaxed text-ink-3">{t('drive.files.emptyHint')}</p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {view.files.map((f) => {
              const Icon = ICON[f.format];
              const meta = [formatSize(f.size), date(f.modifiedAt)].filter(Boolean).join(' · ');
              return (
                <li key={f.fileId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between" data-drive-file={f.fileId}>
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-semibold text-ink" dir="auto">
                        {f.name}
                      </div>
                      <div className="text-[12.5px] text-ink-3">
                        {meta}
                        {f.copy && <span> · {t('drive.files.olderCopy')}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {f.webViewLink && (
                      <Button size="sm" variant="secondary" icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => window.open(f.webViewLink!, '_blank', 'noopener')} data-drive-file-open>
                        {t('drive.files.open')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={downloading === f.fileId ? undefined : <Download className="size-4" aria-hidden />}
                      loading={downloading === f.fileId}
                      disabled={!!downloading && downloading !== f.fileId}
                      onClick={() => void download(f)}
                      data-drive-file-download
                    >
                      {downloading === f.fileId ? t('drive.files.downloading') : t('drive.files.download')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
