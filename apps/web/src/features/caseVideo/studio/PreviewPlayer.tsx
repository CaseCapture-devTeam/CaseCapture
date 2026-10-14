import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { PhotoRecord } from '@/domain/types';
import { createPreview, type Preview } from '@/features/export/video/preview';
import type { Storyboard } from '@/features/export/video/types';
import { thumbBlob } from '@/features/photos/thumbUrl';
import { IconButton, cx } from '@/ui/primitives';

/**
 * The live preview at the top of the studio: the real storyboard drawn frame by frame on a small canvas (no recording), with play / pause and a bar to move through it.
 * Built to be light on a phone: it draws at half size, at most thirty times a second, only while it is playing or being moved, and it stops by itself when it is scrolled
 * out of sight, when the page is hidden, and while the video is being made (`held`). When the dentist changes something the film is redrawn at the same moment, so the
 * change shows at once. It is the page's own drawing, driven by the clock, so it moves only when the dentist presses play (and keeps doing so under "less motion").
 */

/** The moment the preview starts on: past the first second, where the clinic name is on screen. */
export const START_AT = 1.4;
/** The preview is drawn at most this often while playing (milliseconds between frames). */
export const FRAME_MS = 33;

const clock = (s: number): string => {
  const total = Math.max(0, Math.round(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export function PreviewPlayer({ board, photos, logo, held, maxHeight = '40dvh', className }: { board: Storyboard | null; photos: readonly PhotoRecord[]; logo: string | null; held: boolean; maxHeight?: string; className?: string }) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const preview = useRef<Preview | null>(null);
  const time = useRef(0);
  const duration = useRef(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [playing, setPlaying] = useState(false);
  const [shown, setShown] = useState(0);
  const [total, setTotal] = useState(board?.duration ?? 0);
  const visible = useRef(true);
  const first = useRef(true);
  const byId = useRef(new Map<string, PhotoRecord>());
  byId.current = new Map(photos.map((p) => [p.id, p]));

  // ---- the drawing machine, made once for this canvas
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const p = createPreview(el, {
      loadPhoto: async (id) => {
        const rec = byId.current.get(id);
        return rec ? thumbBlob(rec) : null;
      },
      logo,
    });
    preview.current = p;
    return () => {
      p.dispose();
      preview.current = null;
    };
    // the logo does not change while the studio is open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- a new film (any change the dentist makes): bring it in, then show the same moment of it
  useEffect(() => {
    const p = preview.current;
    if (!p || !board) return;
    let dead = false;
    duration.current = board.duration;
    setTotal(board.duration);
    p.show(board)
      .then(() => {
        if (dead) return;
        if (first.current) {
          first.current = false;
          time.current = Math.min(START_AT, board.duration);
          setPlaying(true);
        }
        time.current = Math.min(time.current, board.duration);
        p.paint(time.current);
        setShown(time.current);
        setStatus('ready');
      })
      .catch(() => {
        if (!dead) setStatus('error');
      });
    return () => {
      dead = true;
    };
  }, [board]);

  // ---- the clock
  useEffect(() => {
    if (!playing || held || status !== 'ready') return;
    let raf = 0;
    let last = performance.now();
    let lastPaint = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible.current || document.visibilityState === 'hidden') {
        last = now;
        return;
      }
      time.current = Math.min(duration.current, time.current + (now - last) / 1000);
      last = now;
      if (now - lastPaint < FRAME_MS && time.current < duration.current) return;
      lastPaint = now;
      preview.current?.paint(time.current);
      setShown(time.current);
      if (time.current >= duration.current) {
        cancelAnimationFrame(raf);
        setPlaying(false);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, held, status]);

  // ---- stops when it cannot be seen
  useEffect(() => {
    const el = wrap.current;
    const onHidden = () => {
      if (document.visibilityState === 'hidden') setPlaying(false);
    };
    document.addEventListener('visibilitychange', onHidden);
    const io =
      el && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            const e = entries[entries.length - 1];
            if (!e) return;
            visible.current = e.isIntersecting;
            if (!e.isIntersecting) setPlaying(false);
          })
        : null;
    if (el) io?.observe(el);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      io?.disconnect();
    };
  }, []);

  const toggle = useCallback(() => {
    if (status !== 'ready') return;
    if (!playing && time.current >= duration.current - 0.05) {
      time.current = 0;
      preview.current?.paint(0);
      setShown(0);
    }
    setPlaying((p) => !p);
  }, [playing, status]);

  const seek = (value: number) => {
    time.current = Math.min(duration.current, Math.max(0, value));
    preview.current?.paint(time.current);
    setShown(time.current);
  };

  const ratio = board ? board.width / board.height : 9 / 16;
  const ended = !playing && shown >= total - 0.05 && total > 0;
  return (
    <div ref={wrap} className={cx('flex flex-col items-center gap-2', className)} data-testid="studio-preview" data-status={status} data-playing={playing}>
      <div className="relative flex w-full justify-center">
        <canvas
          ref={canvas}
          role="img"
          aria-label={t('caseVideo.studio.previewLabel')}
          data-testid="preview-canvas"
          className={cx('block h-auto w-auto max-w-full rounded-xl bg-[var(--stage)] shadow-md transition-opacity duration-200', status === 'ready' ? 'opacity-100' : 'opacity-0')}
          style={{ aspectRatio: String(ratio), maxHeight }}
          onClick={toggle}
        />
        {status !== 'ready' && (
          <div className="absolute inset-0 grid place-items-center">
            <p className={cx('rounded-lg bg-surface/90 px-3 py-2 text-center text-[13px] leading-snug', status === 'error' ? 'text-warn' : 'text-ink-2')} role="status" data-testid="preview-state">
              {t(status === 'error' ? 'caseVideo.studio.previewError' : 'caseVideo.studio.previewLoading')}
            </p>
          </div>
        )}
      </div>
      <div className="flex w-full max-w-[420px] items-center gap-2">
        <IconButton label={t(ended ? 'caseVideo.studio.replay' : playing ? 'caseVideo.studio.pause' : 'caseVideo.studio.play')} variant="soft" size="md" onClick={toggle} disabled={status !== 'ready'} data-testid="preview-toggle">
          {ended ? <RotateCcw className="size-[18px]" aria-hidden /> : playing ? <Pause className="size-[18px] fill-current" aria-hidden /> : <Play className="size-[18px] fill-current" aria-hidden />}
        </IconButton>
        <input
          type="range"
          min={0}
          max={Math.max(0.1, total)}
          step={0.05}
          value={Math.min(shown, total)}
          disabled={status !== 'ready'}
          aria-label={t('caseVideo.studio.scrub')}
          aria-valuetext={t('caseVideo.studio.time', { now: clock(shown), total: clock(total) })}
          data-testid="preview-scrub"
          className="h-11 min-w-0 flex-1 cursor-pointer accent-[var(--accent)]"
          onChange={(e) => {
            setPlaying(false);
            seek(Number(e.target.value));
          }}
        />
        <span className="w-[76px] shrink-0 text-end text-[12.5px] text-ink-3 tnum" dir="ltr" aria-hidden>
          {clock(shown)} / {clock(total)}
        </span>
      </div>
    </div>
  );
}
