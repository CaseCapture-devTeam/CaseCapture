import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { cx } from '@/ui/primitives';
import { ART_H, ART_W } from './Devices';

/**
 * The box the film is shown in. Its size comes from the width it is given (a fixed ratio, so the page does not move when the pictures arrive); the fixed
 * drawing (`ART_W` x `ART_H`) inside it is scaled to fit. The drawing is a picture: it is hidden from screen readers (the caption says what it shows)
 * and it does not mirror in a right-to-left language, only its words and the arrangement of the devices do.
 */
export function Stage({ children, overlay, note, className }: { children: ReactNode; overlay?: ReactNode; note?: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      if (el.clientWidth > 0) setScale(el.clientWidth / ART_W);
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={box}
      data-testid="film-stage"
      style={{ aspectRatio: `${ART_W} / ${ART_H}` }}
      className={cx('relative isolate w-full overflow-hidden rounded-[var(--radius)] bg-grad-hero shadow-lg', className)}
    >
      <div className="pointer-events-none absolute -end-16 -top-20 size-64 rounded-full bg-white/[0.06]" />
      <div className="pointer-events-none absolute -bottom-24 -start-12 size-72 rounded-full bg-white/[0.05]" />
      <div aria-hidden="true" className="absolute left-0 top-0 origin-top-left" style={{ width: ART_W, height: ART_H, transform: `scale(${scale})` } as CSSProperties}>
        <div className="relative size-full" style={{ direction: 'ltr' }}>
          {children}
        </div>
      </div>
      {note && (
        <p aria-hidden="true" className="pointer-events-none absolute inset-x-3 bottom-1.5 text-center text-[11px] font-medium leading-tight text-white/75">
          {note}
        </p>
      )}
      {overlay}
    </div>
  );
}
