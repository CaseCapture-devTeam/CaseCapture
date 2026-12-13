import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Ellipsis, ExternalLink, FileText, FolderDown, Globe, HardDriveDownload, Image as ImageIcon, Info, Link2, Presentation, Share2 } from 'lucide-react';
import type { CaseRecord, OutputFormat } from '@/domain/types';
import { DriveFileButton, DriveFileStatus, DriveSaveSection, type DriveExport } from '@/features/drive/ExportToDrive';
import {
  detectPlatform,
  isDelivered,
  openMode,
  releaseFor,
  resolveStrategy,
  runAction,
  type Action,
  type DeliverEnv,
  type DeliverResult,
} from '@/features/export/deliver';
import { saveAllToFolder, type GeneratedFile } from '@/features/export/generate';
import { Button, Card, IconButton, SectionTitle, cx } from '@/ui/primitives';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { Menu, type MenuItem } from '@/ui/overlays';
import { trackFeature } from '@/features/sync/caseEvents';
import { ExportNudge } from './ExportNudge';
import { HtmlViewer } from './HtmlViewer';

const FORMAT_ICON: Record<OutputFormat | 'image', typeof Presentation> = { pptx: Presentation, pdf: FileText, html: Globe, image: ImageIcon };

/** A finished file: an export (PowerPoint, PDF, web page) or, on the export check page, a single picture. */
export type ResultFile = Omit<GeneratedFile, 'format'> & { format: OutputFormat | 'image' };
const isExportFile = (f: ResultFile): f is GeneratedFile => f.format !== 'image';

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ACTION_ICON: Record<Action, typeof Download> = { save: HardDriveDownload, share: Share2, download: Download, open: ExternalLink };

export interface ExportResultsProps {
  files: ResultFile[];
  /** The case, for the Google Drive buttons (left out where nothing is saved to Drive, like the check page). */
  c?: CaseRecord;
  drive?: DriveExport;
  /** The dentist took a file out of the app (saved, shared, downloaded, opened): the checklist's last step. */
  onDelivered?: () => void;
  /** The files came back after the dentist connected Google Drive. */
  restored?: boolean;
  /** The files were made before the case's last changes. */
  stale?: boolean;
  /** The device refused to store the files: they stay only while this page is open. */
  memoryOnly?: boolean;
  title?: ReactNode;
  /** Extra content under a file's buttons (the check page's "Did the file arrive?"). */
  rowExtra?: (file: ResultFile) => ReactNode;
  /** The browser, replaced in tests. */
  env?: DeliverEnv;
  /** Offer the calm "Invite a colleague" line under the files (a real export; left out on the check page). It draws nothing when invites are off or it was closed in the last 7 days. */
  inviteOffer?: boolean;
  /** Show the "Share a link" button under the files; it opens the share dialog (left out where sharing a link is not offered). */
  onShareLink?: () => void;
  /** The "Picture for social media" card, shown under the share button (left out where the picture is not offered). */
  social?: ReactNode;
  /** The card after the fifth case has a "Share your work" button: it takes the dentist to the social picture card (only given when that card is on screen). */
  onShareWork?: () => void;
}

/**
 * The finished files: per file one clear row with ONE main button chosen for this device (see `STRATEGIES` in deliver.ts), a "More"
 * menu with the other ways, and a line under it that says what happened. Nothing is counted as shared before it really was.
 */
export function ExportResults({ files, c, drive, onDelivered, restored, stale, memoryOnly, title, rowExtra, env, inviteOffer = false, onShareLink, social, onShareWork }: ExportResultsProps) {
  const { t } = useTranslation();
  const platform = useMemo(() => detectPlatform(env), [env]);
  const [status, setStatus] = useState<Record<string, DeliverResult>>({});
  const [folderStatus, setFolderStatus] = useState<DeliverResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewing, setViewing] = useState<ResultFile | null>(null);
  const exportFiles = useMemo(() => files.filter(isExportFile), [files]);
  const alive = useRef(true);

  // The files' temporary addresses live while the results are on screen and go when they are replaced or the step is left.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      releaseFor(files);
    };
  }, [files]);
  // A new set of files starts with clean lines.
  useEffect(() => {
    setStatus({});
    setFolderStatus(null);
  }, [files]);

  const say = (key: string, r: DeliverResult) => {
    if (alive.current) setStatus((s) => ({ ...s, [key]: r }));
    if (isDelivered(r)) onDelivered?.();
  };

  const act = async (action: Action, f: ResultFile) => {
    if (busy) return;
    if (action === 'open' && openMode(platform) === 'viewer') {
      setViewing(f);
      say(f.format, { how: 'opened' });
      return;
    }
    setBusy(f.format);
    const r = await runAction(action, f, env);
    // The phone's share sheet really took the file (a cancel or a download fallback is not counted); the check page has no case.
    if (action === 'share' && r.how === 'shared' && c) void trackFeature('export_share_sheet', c.specialty);
    if (alive.current) setBusy(null);
    say(f.format, r);
  };

  const saveAll = async () => {
    try {
      await saveAllToFolder(files);
      if (alive.current) setFolderStatus({ how: 'saved' });
      onDelivered?.();
    } catch (e) {
      if (!alive.current) return;
      setFolderStatus((e as Error)?.name === 'AbortError' ? { how: 'cancelled' } : { how: 'failed' });
    }
  };

  const actionLabel = (a: Action) =>
    a === 'share' ? t(platform.os === 'ios' ? 'exportDelivery.action.shareIos' : 'exportPage.share') : a === 'save' ? t('exportDelivery.action.save') : a === 'open' ? t('exportPage.openPage') : t('exportPage.download');

  const lineOf = (r: DeliverResult) => (r.hint ? t(r.hint) : t(`exportDelivery.status.${r.how}`));

  return (
    <Card className="p-4 sm:p-5" data-testid="export-results">
      <SectionTitle title={title ?? t('exportPage.readyTitle')} />
      {stale && (
        <p className="mb-3 flex items-start gap-1.5 rounded-lg bg-warn-soft px-3 py-2 text-[12.5px] leading-snug text-warn" role="status" data-testid="results-stale">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('exportDelivery.stale')}
        </p>
      )}
      {/* PROTOTYPE (simple screens): sending comes first: one big button (the link dialog has WhatsApp and Copy), then the files to save */}
      {readDiagnoseProto() && onShareLink && (
        <div className="mb-3 flex flex-col gap-1.5">
          <Button className="w-full" variant="primary" size="lg" icon={<Link2 className="size-4" aria-hidden />} onClick={onShareLink} data-testid="share-link-button">
            {pt('Send a link (WhatsApp or copy)', 'إرسال رابط (واتساب أو نسخ)')}
          </Button>
          <p className="text-[12.5px] leading-snug text-ink-3">{pt('The link opens the web page in any phone. Or save the files below.', 'الرابط يفتح صفحة الويب على أي هاتف. أو احفظ الملفات بالأسفل.')}</p>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {files.map((f) => {
          const Icon = FORMAT_ICON[f.format];
          const plan = resolveStrategy(platform, f);
          const PrimaryIcon = ACTION_ICON[plan.primary];
          const moreActions: Action[] = f.format === 'html' ? ['open', ...plan.more] : plan.more;
          const items: MenuItem[] = moreActions.map((a) => {
            const AIcon = ACTION_ICON[a];
            return { label: actionLabel(a), icon: <AIcon />, onSelect: () => void act(a, f) };
          });
          const line = status[f.format];
          const working = busy === f.format;
          return (
            <li key={f.format} data-file={f.format} className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
              <div className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text">
                  <Icon className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold text-ink">{f.name}</div>
                  <div className="text-[12.5px] text-ink-3">{formatSize(f.data.size)}</div>
                  {c && drive && isExportFile(f) && <DriveFileStatus c={c} file={f} drive={drive} />}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  className="min-w-0 flex-1 sm:flex-none"
                  aria-label={`${actionLabel(plan.primary)}: ${f.name}`}
                  icon={<PrimaryIcon className="size-4" aria-hidden />}
                  loading={working}
                  disabled={!!busy && !working}
                  data-primary-action={plan.primary}
                  onClick={() => void act(plan.primary, f)}
                >
                  {actionLabel(plan.primary)}
                </Button>
                {c && drive && isExportFile(f) && <DriveFileButton c={c} file={f} drive={drive} onSaved={() => onDelivered?.()} />}
                {items.length > 0 && (
                  <Menu
                    trigger={
                      <IconButton label={t('exportDelivery.action.more', { name: f.name })} variant="secondary" disabled={!!busy}>
                        <Ellipsis className="size-[18px]" aria-hidden />
                      </IconButton>
                    }
                    items={items}
                  />
                )}
              </div>
              <p className={cx('min-h-0 text-[12.5px] leading-snug empty:hidden', line?.how === 'failed' ? 'text-warn' : line?.how === 'cancelled' ? 'text-ink-3' : 'text-ok')} role="status" aria-live="polite">
                {line ? lineOf(line) : ''}
              </p>
              {rowExtra?.(f)}
            </li>
          );
        })}
      </ul>
      {onShareLink && !readDiagnoseProto() && (
        <Button className="mt-3 w-full sm:w-auto" variant="secondary" icon={<Link2 className="size-4" aria-hidden />} onClick={onShareLink} data-testid="share-link-button">
          {t('share.menu')}
        </Button>
      )}
      {social}
      {memoryOnly && <p className="mt-3 text-[12.5px] leading-snug text-ink-3">{t('exportDelivery.memoryOnly')}</p>}
      {c && drive && <DriveSaveSection c={c} files={exportFiles} drive={drive} onSaved={() => onDelivered?.()} restored={restored} />}
      {files.length > 1 && platform.canPickFolder && (
        <>
          <Button className="mt-3 w-full" variant="secondary" icon={<FolderDown className="size-4" aria-hidden />} onClick={() => void saveAll()}>
            {t('exportPage.saveAll')}
          </Button>
          <p className="mt-1.5 min-h-0 text-[12.5px] text-ink-2 empty:hidden" role="status" aria-live="polite">
            {folderStatus ? lineOf(folderStatus) : ''}
          </p>
        </>
      )}
      {inviteOffer && <ExportNudge caseId={c?.id ?? ''} onShareWork={onShareWork} />}
      <HtmlViewer file={viewing} onClose={() => setViewing(null)} />
    </Card>
  );
}
