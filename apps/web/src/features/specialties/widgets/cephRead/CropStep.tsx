/**
 * Crop step (pictures only): the picture with a frame the dentist moves and resizes over the table of values, then "Read this area" or
 * "Read the whole picture" (one tap to skip). Dragging works with a finger, a pen or a mouse (pointer events); the arrow keys work
 * on the frame and on each handle. The picture is physical: the frame is never mirrored in right-to-left languages, only the text
 * around it follows the reading direction.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, ScanSearch, Maximize } from 'lucide-react';
import type { DocPage } from '@/features/reader/types';
import type { CephSurvey } from '@/features/photos/ceph/types';
import { Button, cx } from '@/ui/primitives';
import {
  HANDLES,
  clampRect,
  handlePoint,
  initialRect,
  isArrowKey,
  minSide,
  moveRect,
  nudgeRect,
  nudgeStep,
  pictureScale,
  resizeRect,
  roundRect,
  toPercent,
  type Handle,
  type Rect,
  type Size,
  type View,
} from './geometry';

export interface CropStepProps {
  /** The opened picture page (its size is the picture's pixel space; its raster cuts the preview). */
  page: DocPage;
  /** The picture as it was opened: shown when the raster cannot cut a preview. */
  blob: Blob;
  survey: CephSurvey;
  onRead: (rect: Rect) => void;
  onReadAll: () => void;
}

const CURSOR: Record<Handle, string> = { nw: 'cursor-nwse-resize', se: 'cursor-nwse-resize', ne: 'cursor-nesw-resize', sw: 'cursor-nesw-resize', n: 'cursor-ns-resize', s: 'cursor-ns-resize', e: 'cursor-ew-resize', w: 'cursor-ew-resize' };

type Drag = { kind: 'move' | Handle; startX: number; startY: number; origin: Rect };

/** The URL of a preview of the whole picture: cut by the raster (at most 1200 wide), else the picture itself. */
function usePicture(page: DocPage, blob: Blob): { url: string | null; loading: boolean } {
  const [state, setState] = useState<{ url: string | null; loading: boolean }>({ url: null, loading: true });
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    const canUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    const show = (b: Blob) => {
      if (!canUrl) return false;
      made = URL.createObjectURL(b);
      if (live) setState({ url: made, loading: false });
      return true;
    };
    void (async () => {
      try {
        const cut = await page.raster?.strip({ x: 0, y: 0, w: page.width, h: page.height }, 1200);
        if (live && cut && show(cut)) return;
      } catch {
        /* fall back to the picture itself */
      }
      if (live && !show(blob)) setState({ url: null, loading: false });
    })();
    return () => {
      live = false;
      if (made && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(made);
    };
  }, [page, blob]);
  return state;
}

export function CropStep({ page, blob, survey, onRead, onReadAll }: CropStepProps) {
  const { t } = useTranslation();
  const size: Size = useMemo(() => ({ w: Math.max(1, page.width), h: Math.max(1, page.height) }), [page.width, page.height]);
  const min = minSide(size);
  const [rect, setRect] = useState<Rect>(() => initialRect(survey.box, size));
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const picture = usePicture(page, blob);

  const view = (): View => {
    const b = wrap.current?.getBoundingClientRect();
    return b ? { left: b.left, top: b.top, width: b.width, height: b.height } : { left: 0, top: 0, width: 0, height: 0 };
  };

  const start = (kind: Drag['kind']) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== undefined && e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.focus();
    drag.current = { kind, startX: e.clientX, startY: e.clientY, origin: rect };
  };
  const move = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const k = pictureScale(view(), size);
    const dx = (e.clientX - d.startX) * k;
    const dy = (e.clientY - d.startY) * k;
    setRect(d.kind === 'move' ? moveRect(d.origin, dx, dy, size) : resizeRect(d.origin, d.kind, dx, dy, size, min));
  };
  const end = (e: React.PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const key = (handle: Handle | null) => (e: React.KeyboardEvent<HTMLElement>) => {
    if (!isArrowKey(e.key)) return;
    e.preventDefault();
    setRect((r) => nudgeRect(r, e.key as Parameters<typeof nudgeRect>[1], { handle, shift: e.shiftKey, step: nudgeStep(view(), size) }, size, min));
  };

  const pct = toPercent(rect, size);

  return (
    <div className="flex flex-col gap-3" data-crop>
      <div>
        <h3 className="text-[15px] font-bold text-ink">{t('cephReader.crop.title')}</h3>
        <p className="text-[13px] text-ink-3">{t('cephReader.crop.hint')}</p>
      </div>

      {/* room around the picture so the handles on its edge can be grabbed */}
      <div className="px-6 py-6">
        <div
          ref={wrap}
          dir="ltr"
          data-crop-picture
          className="relative mx-auto select-none overflow-visible bg-surface-2"
          style={{ aspectRatio: `${size.w} / ${size.h}`, width: `min(100%, ${((62 * size.w) / size.h).toFixed(2)}dvh)` }}
        >
          {picture.url ? (
            <img src={picture.url} alt={t('cephReader.crop.pictureAlt')} draggable={false} className="absolute inset-0 size-full object-fill" />
          ) : (
            <div className="absolute inset-0 grid place-items-center p-4 text-center text-[13px] text-ink-3">
              {picture.loading ? (
                <span role="status" className="inline-flex items-center gap-2">
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  {t('cephReader.crop.loading')}
                </span>
              ) : (
                <span>{t('cephReader.crop.noPicture')}</span>
              )}
            </div>
          )}

          {/* the dimming is clipped to the picture (a huge shadow would otherwise cover the whole dialog) */}
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            <div
              className="absolute shadow-[0_0_0_9999px_rgb(8_12_18/0.5)]"
              style={{ left: `${pct.left}%`, top: `${pct.top}%`, width: `${pct.width}%`, height: `${pct.height}%` }}
            />
          </div>
          {/* the frame: drag to move */}
          <div
            role="group"
            tabIndex={0}
            data-crop-frame
            aria-label={t('cephReader.crop.frame')}
            aria-describedby="ceph-crop-keys"
            onPointerDown={start('move')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onKeyDown={key(null)}
            className="absolute cursor-move border-2 border-accent outline-none focus-visible:ring-[3px] focus-visible:ring-accent/60"
            style={{ left: `${pct.left}%`, top: `${pct.top}%`, width: `${pct.width}%`, height: `${pct.height}%`, touchAction: 'none' }}
          />

          {HANDLES.map((h) => {
            const p = handlePoint(rect, h);
            return (
              <button
                key={h}
                type="button"
                data-handle={h}
                aria-label={t('cephReader.crop.resize', { where: t(`cephReader.crop.where.${h}`) })}
                onPointerDown={start(h)}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
                onKeyDown={key(h)}
                className={cx('group absolute grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full outline-none', CURSOR[h])}
                style={{ left: `${(p.x / size.w) * 100}%`, top: `${(p.y / size.h) * 100}%`, touchAction: 'none' }}
              >
                <span className="size-3.5 rounded-full border-2 border-accent bg-surface shadow-sm group-focus-visible:ring-[3px] group-focus-visible:ring-accent/60" />
              </button>
            );
          })}
        </div>
      </div>

      <p id="ceph-crop-keys" className="hidden text-[12px] text-ink-3 pointer-fine:block">
        {t('cephReader.crop.keys')}
      </p>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="primary" size="lg" className="min-h-12 sm:flex-1" icon={<ScanSearch className="size-4" />} data-testid="ceph-read-area" onClick={() => onRead(roundRect(clampRect(rect, size, min)))}>
          {t('cephReader.crop.readArea')}
        </Button>
        <Button size="lg" className="min-h-12 sm:flex-1" icon={<Maximize className="size-4" />} data-testid="ceph-read-all" onClick={onReadAll}>
          {t('cephReader.crop.readAll')}
        </Button>
      </div>
    </div>
  );
}
