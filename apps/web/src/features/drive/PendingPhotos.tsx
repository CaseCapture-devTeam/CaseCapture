import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudAlert, ImageDown, LoaderCircle } from 'lucide-react';
import { useEditor } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { Button, cx } from '@/ui/primitives';
import { FullPhotosError, ensureFullPhotos } from './fullPhotos';
import { fullPhotosMessage } from './photosMessage';

/**
 * The editor's line about photos that came back from Google Drive as small previews. Opening a case downloads its full-size photos
 * in the background ("Downloading photos 3 of 12…"); offline or on an error it says so, with a "Try again", and tries by itself
 * when the internet is back. Renders nothing when every photo of the case is complete.
 */
export function PendingPhotosNotice() {
  const { t } = useTranslation();
  const caseId = useEditor((s) => s.c?.id);
  const pending = useEditor((s) => s.photos.filter((p) => p.pending).length);
  const online = useSession((s) => s.online);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<FullPhotosError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const has = pending > 0;

  useEffect(() => {
    if (!caseId || !has) return;
    let alive = true;
    setError(null);
    ensureFullPhotos(caseId, { onProgress: (done, total) => alive && setProgress({ done, total }) })
      .catch((e: unknown) => alive && setError(e instanceof FullPhotosError ? e : new FullPhotosError('failed')))
      .finally(() => {
        if (alive) setProgress(null);
        // Show the images that arrived (and clear the "low quality" marks), also when only some did.
        void useEditor.getState().refreshPhotos();
      });
    return () => {
      alive = false;
    };
  }, [caseId, has, attempt, online]);

  if (!caseId || !has) return null;
  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 pt-3 sm:px-6" data-pending-photos>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-warn-soft px-3 py-2.5 text-[13px] leading-snug text-warn">
          <CloudAlert className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 basis-56">{fullPhotosMessage(error, t)}</span>
          {error.reason !== 'not_connected' && error.reason !== 'auth' && (
            <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
              {t('drive.photos.retry')}
            </Button>
          )}
        </div>
      ) : (
        <p role="status" aria-live="polite" className="flex items-center gap-2 rounded-xl bg-accent-soft px-3 py-2 text-[13px] text-accent-text">
          <LoaderCircle className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
          {progress ? t('drive.photos.downloadingProgress', { done: Math.min(progress.done + 1, progress.total), total: progress.total }) : t('drive.photos.downloading')}
        </p>
      )}
    </div>
  );
}

/** A subtle mark on a photo that is still a small preview: "low quality until downloaded". Put it inside a `relative` box. */
export function PendingBadge({ label = false, className }: { label?: boolean; className?: string }) {
  const { t } = useTranslation();
  const text = t('drive.photos.lowQuality');
  return (
    <span
      title={text}
      data-pending-badge
      className={cx(
        'pointer-events-none absolute z-[1] flex items-center gap-1 rounded-full bg-rail/80 text-white backdrop-blur-sm',
        label ? 'bottom-1.5 start-1.5 h-6 px-2 text-[11px] font-semibold' : 'bottom-0.5 end-0.5 size-4 justify-center',
        className,
      )}
    >
      <ImageDown className={label ? 'size-3.5' : 'size-2.5'} aria-hidden />
      {label ? text : <span className="sr-only">{text}</span>}
    </span>
  );
}
