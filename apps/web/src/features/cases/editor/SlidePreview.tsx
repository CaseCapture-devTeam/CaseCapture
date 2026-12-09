import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import * as RDialog from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useInView } from '@/features/export/preview/hooks';
import { SlideSvg } from '@/features/export/preview/renderSvg';
import { flattenPages, type PreviewDeck, type PreviewPage, type PreviewSection } from '@/features/export/preview/types';
import { useMediaQuery } from '@/lib/hooks';
import { Button, IconButton, Switch, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';

/* ------------------------------------------------------------------ thumbnail */

/**
 * A 16:9 miniature of a slide. Draws only once it scrolls near the screen; multi-page entries show their first
 * page with a "1/3" badge. The slide keeps its own colours; the frame uses the app tokens.
 */
export function SlideThumb({
  section,
  loading,
  label,
  className,
  page = 0,
  badge,
}: {
  section?: PreviewSection;
  loading: boolean;
  label: string;
  className?: string;
  /** Which page of the entry to draw (the list shows the first). */
  page?: number;
  /** Show "n/total" on multi-page entries. */
  badge?: boolean;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true });
  const slide = section?.slides[page];
  const pages = section?.slides.length ?? 0;
  return (
    <div
      ref={ref}
      data-slide-thumb=""
      className={cx('relative aspect-video w-[72px] shrink-0 overflow-hidden rounded-md border border-line bg-surface-2 sm:w-24', className)}
    >
      {slide && inView ? <SlideSvg slide={slide} label={label} /> : <div className={cx('size-full', loading && 'animate-pulse bg-surface-3')} />}
      {badge !== false && pages > 1 && (
        <span
          data-testid="thumb-pages"
          aria-label={t('exportPage.previewPageBadge', { page: page + 1, pages })}
          className="tnum pointer-events-none absolute bottom-0.5 end-0.5 rounded bg-[rgb(8_12_18/0.72)] px-1 text-[10px] font-semibold leading-4 text-white"
        >
          {page + 1}/{pages}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ large preview */

interface BodyProps {
  pages: PreviewPage[];
  currentKey: string | null;
  setCurrentKey: (k: string) => void;
  status: 'loading' | 'ready' | 'error';
  retry: () => void;
  includeHidden: boolean;
  setIncludeHidden: (v: boolean) => void;
  hasHidden: boolean;
  /** CSS length the slide's height must stay under, so the whole dialog fits the screen. */
  room: string;
  compact: boolean;
}

function PreviewBody({ pages, currentKey, setCurrentKey, status, retry, includeHidden, setIncludeHidden, hasHidden, room, compact }: BodyProps) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.dir() === 'rtl';
  const found = currentKey ? pages.findIndex((p) => p.key === currentKey) : 0;
  const idx = pages.length ? Math.max(0, found) : -1;
  const current = idx >= 0 ? pages[idx] : null;

  const go = useCallback(
    (delta: number) => {
      if (idx < 0) return;
      const next = pages[idx + delta];
      if (next) setCurrentKey(next.key);
    },
    [idx, pages, setCurrentKey],
  );

  // Arrow keys: the arrow that points the way the text runs goes forward.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (e.key === 'ArrowRight') go(rtl ? -1 : 1);
      else if (e.key === 'ArrowLeft') go(rtl ? 1 : -1);
      else if (e.key === 'Home' && pages.length) setCurrentKey(pages[0].key);
      else if (e.key === 'End' && pages.length) setCurrentKey(pages[pages.length - 1].key);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, rtl, pages, setCurrentKey]);

  // Swipe on touch screens: a mostly horizontal drag of 50px or more.
  const start = useRef<{ x: number; y: number } | null>(null);
  const onDown = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') return;
    start.current = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: ReactPointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(e.clientY - s.y) * 1.5) return;
    go((dx < 0 ? 1 : -1) * (rtl ? -1 : 1));
  };

  // Keep the current thumbnail in view in the strip.
  const stripRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const el = stripRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [currentKey, pages.length]);

  const stageWidth = `min(100%, max(16rem, calc((${room}) * 16 / 9)))`;
  const around = [-1, 0, 1].map((d) => (idx >= 0 ? pages[idx + d] : undefined));

  return (
    <div className="flex flex-col gap-3">
      {hasHidden && (
        <div className="flex">
          <Switch checked={includeHidden} onChange={setIncludeHidden} label={t('exportPage.previewIncludeHidden')} />
        </div>
      )}

      <div className="mx-auto w-full" style={{ maxWidth: stageWidth }} data-preview-stage="">
        <div
          className="relative aspect-video touch-pan-y select-none overflow-hidden rounded-lg border border-line bg-surface-2 shadow-sm"
          onPointerDown={onDown}
          onPointerUp={onUp}
          onPointerCancel={() => (start.current = null)}
        >
          {current ? (
            // Only the current slide and its two neighbours exist in the page; the neighbours are drawn ahead of time, hidden.
            around.map((p, i) =>
              p ? (
                <div key={p.key} className={i === 1 ? 'absolute inset-0' : 'hidden'} aria-hidden={i === 1 ? undefined : true} data-preview-slide={i === 1 ? 'current' : 'near'}>
                  <SlideSvg slide={p.slide} label={p.entry.title} />
                </div>
              ) : null,
            )
          ) : status === 'loading' ? (
            <div className="size-full animate-pulse bg-surface-3" data-testid="preview-skeleton" />
          ) : (
            <div className="grid size-full place-items-center p-4 text-center text-[13.5px] text-ink-3">{t('exportPage.previewEmpty')}</div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <IconButton label={t('common.previous')} onClick={() => go(-1)} disabled={idx <= 0} variant="secondary">
          <ChevronLeft className="size-5 rtl:rotate-180" />
        </IconButton>
        <div className="min-w-0 flex-1 text-center" role="status" aria-live="polite">
          {current && (
            <>
              <div className="truncate text-[14px] font-semibold text-ink" data-testid="preview-title">
                {current.entry.title}
                {current.pages > 1 && <span className="tnum font-normal text-ink-3"> · {current.page + 1}/{current.pages}</span>}
              </div>
              <div className="tnum text-[12.5px] text-ink-3" data-testid="preview-position">
                {t('exportPage.previewPage', { current: idx + 1, total: pages.length })}
                {current.entry.hidden && ` · ${t('exportPage.hidden')}`}
              </div>
            </>
          )}
        </div>
        <IconButton label={t('common.next')} onClick={() => go(1)} disabled={idx < 0 || idx >= pages.length - 1} variant="secondary">
          <ChevronRight className="size-5 rtl:rotate-180" />
        </IconButton>
      </div>

      {pages.length > 1 && (
        <ul ref={stripRef} role="list" aria-label={t('exportPage.previewStrip')} className="scroll-thin -mx-1 flex gap-2 overflow-x-auto px-1 py-1" data-testid="preview-strip">
          {pages.map((p, i) => (
            <li key={p.key} className="shrink-0">
              <button
                type="button"
                onClick={() => setCurrentKey(p.key)}
                aria-current={i === idx ? 'true' : undefined}
                aria-label={t('exportPage.previewGoTo', { n: i + 1, title: p.entry.title })}
                className={cx(
                  'relative block rounded-md transition-[box-shadow,opacity] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  i === idx ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : 'hover:ring-2 hover:ring-line-strong',
                  p.entry.hidden && 'opacity-50',
                )}
              >
                <StripThumb page={p} compact={compact} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {status === 'error' && <ErrorLine retry={retry} />}
    </div>
  );
}

function StripThumb({ page, compact }: { page: PreviewPage; compact: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  return (
    <span ref={ref} className={cx('relative block aspect-video overflow-hidden rounded-md border border-line bg-surface-2', compact ? 'w-20' : 'w-24')}>
      {inView && <SlideSvg slide={page.slide} />}
      {page.pages > 1 && (
        <span className="tnum pointer-events-none absolute bottom-0.5 end-0.5 rounded bg-[rgb(8_12_18/0.72)] px-1 text-[10px] font-semibold leading-4 text-white">
          {page.page + 1}/{page.pages}
        </span>
      )}
    </span>
  );
}

/** The build threw: say so plainly, offer a retry, and leave the rest of the page alone. */
export function ErrorLine({ retry, className }: { retry: () => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className={cx('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn', className)}>
      <span className="flex min-w-0 flex-1 items-start gap-1.5 leading-snug">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t('exportPage.previewFailed')}
      </span>
      <Button size="sm" variant="secondary" onClick={retry}>
        {t('common.retry')}
      </Button>
    </div>
  );
}

export interface SlidePreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deck: PreviewDeck | null;
  status: 'loading' | 'ready' | 'error';
  retry: () => void;
  /** Plan entry to open on (a tapped thumbnail); the first slide when omitted. */
  startEntryId?: string | null;
}

/** The large preview: a dialog on wide screens, a full-screen sheet on phones and tablets. */
export function SlidePreviewDialog({ open, onOpenChange, deck, status, retry, startEntryId }: SlidePreviewDialogProps) {
  const { t } = useTranslation();
  const wide = useMediaQuery('(min-width: 1024px)');
  const [includeHidden, setIncludeHidden] = useState(false);
  const [currentKey, setCurrentKey] = useState<string | null>(null);

  // Each time it opens: start where the dentist tapped (showing hidden slides if that one is hidden).
  useEffect(() => {
    if (!open) return;
    const sec = startEntryId ? deck?.sections.find((s) => s.entry.id === startEntryId) : undefined;
    setIncludeHidden(!!sec?.entry.hidden);
    setCurrentKey(startEntryId ? `${startEntryId}#0` : null);
    // Only when it opens: a rebuilt deck must not jump the dentist back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startEntryId]);

  const pages = useMemo(() => flattenPages(deck, includeHidden), [deck, includeHidden]);
  const hasHidden = !!deck?.sections.some((s) => s.entry.hidden && s.slides.length);
  const body = (compact: boolean, room: string) => (
    <PreviewBody
      pages={pages}
      currentKey={currentKey}
      setCurrentKey={setCurrentKey}
      status={status}
      retry={retry}
      includeHidden={includeHidden}
      setIncludeHidden={setIncludeHidden}
      hasHidden={hasHidden}
      room={room}
      compact={compact}
    />
  );
  const note = <p className="text-[12.5px] leading-snug text-ink-3">{t('exportPage.previewNote')}</p>;

  if (wide) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange} title={t('exportPage.previewTitle')} size="xl">
        <div className="flex flex-col gap-3">
          {body(false, '92dvh - 20rem')}
          {note}
        </div>
      </Dialog>
    );
  }
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-[var(--z-modal)] bg-[rgb(8_12_18/0.55)]" />
        <RDialog.Content
          aria-describedby={undefined}
          className="safe-bottom fixed inset-0 z-[var(--z-modal)] flex flex-col bg-surface outline-none"
          data-preview-sheet=""
        >
          <div className="flex items-center gap-3 border-b border-line px-4 py-2">
            <RDialog.Title className="min-w-0 flex-1 truncate text-[16px] font-bold text-ink">{t('exportPage.previewTitle')}</RDialog.Title>
            <RDialog.Close asChild>
              <IconButton label={t('common.close')} size="sm">
                <X className="size-[18px]" />
              </IconButton>
            </RDialog.Close>
          </div>
          <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
            {body(true, '100dvh - 17rem')}
            {note}
          </div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
