import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageOff, Loader2, RotateCw } from 'lucide-react';
import type { SupportAttachmentDto, SupportContextMeta } from '@casecapture/shared';
import { useLightbox } from '@/ui/Lightbox';
import { cx } from '@/ui/primitives';

/** Where a chat gets its pictures from: a protected download (needs the sign-in header), and an optional cache of finished object URLs. */
export interface ImageSource {
  load: (attachmentId: string) => Promise<Blob>;
  /** Shared by id; the owner of the cache revokes the URLs. Without a cache each picture revokes its own URL when it leaves the screen. */
  cache?: Map<string, string>;
}

type UrlState = { url: string | null; failed: boolean };

function useAttachmentUrl(id: string | null, source: ImageSource | undefined, attempt: number): UrlState {
  const [state, setState] = useState<UrlState>(() => ({ url: id ? (source?.cache?.get(id) ?? null) : null, failed: false }));
  useEffect(() => {
    if (!id || !source) return;
    const cached = source.cache?.get(id);
    if (cached) {
      setState({ url: cached, failed: false });
      return;
    }
    let dead = false;
    let own: string | null = null;
    setState({ url: null, failed: false });
    source
      .load(id)
      .then((blob) => {
        if (dead) return;
        const url = URL.createObjectURL(blob);
        if (source.cache) source.cache.set(id, url);
        else own = url;
        setState({ url, failed: false });
      })
      .catch(() => {
        if (!dead) setState({ url: null, failed: true });
      });
    return () => {
      dead = true;
      if (own) URL.revokeObjectURL(own);
    };
    // `source` is a stable object per chat; a new attempt number means "try the download again"
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt]);
  return state;
}

/** The picture inside a chat bubble: keeps its shape while loading, opens the lightbox on tap, offers "try again" when it cannot load. */
export function ChatImage({ attachment, localUrl, source, onDark }: { attachment?: SupportAttachmentDto; localUrl?: string; source?: ImageSource; onDark?: boolean }) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const remote = useAttachmentUrl(localUrl ? null : (attachment?.id ?? null), source, attempt);
  const url = localUrl ?? remote.url;
  const ratio = attachment && attachment.width > 0 && attachment.height > 0 ? `${attachment.width} / ${attachment.height}` : '4 / 3';
  const frame = cx('relative block w-[min(260px,100%)] overflow-hidden rounded-xl border border-line bg-surface-3', onDark && 'border-white/20');

  if (!url && remote.failed) {
    return (
      <div className={cx(frame, 'grid place-items-center p-4 text-center')} style={{ aspectRatio: ratio }} role="alert">
        <span className="flex flex-col items-center gap-2 text-[12.5px] text-ink-3">
          <ImageOff className="size-5" aria-hidden />
          {t('support.imageFailed')}
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 font-semibold text-accent-text underline underline-offset-2">
            <RotateCw className="size-3.5" aria-hidden />
            {t('support.retry')}
          </button>
        </span>
      </div>
    );
  }
  if (!url) {
    return (
      <div className={cx(frame, 'grid place-items-center')} style={{ aspectRatio: ratio }} role="status" aria-label={t('support.imageLoading')}>
        <Loader2 className="size-5 animate-spin text-ink-3" aria-hidden />
      </div>
    );
  }
  return (
    <button type="button" onClick={() => useLightbox.getState().open([{ src: url }])} className={cx(frame, 'cursor-zoom-in')} style={{ aspectRatio: ratio }} aria-label={t('support.imageEnlarge')} title={t('support.imageEnlarge')}>
      <img src={url} alt={t('support.imageAlt')} className="size-full object-cover" draggable={false} />
    </button>
  );
}

/** A small, muted line for staff: where the dentist was when they sent the picture (no personal data). */
export function ContextLine({ meta }: { meta: SupportContextMeta }) {
  const { t } = useTranslation();
  return (
    <p dir="ltr" className="mt-1 max-w-full break-words text-[11.5px] leading-snug text-ink-3" aria-label={t('support.contextLabel')}>
      <span className="font-semibold">{t('support.contextLabel')}:</span> {meta.path} · v{meta.appVersion} · {meta.lang.toUpperCase()} · {meta.theme} · {meta.viewport} · {meta.online ? t('support.contextOnline') : t('support.contextOffline')} · {meta.plan}
    </p>
  );
}
