import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * Before and after as ONE picture with a divider the visitor moves: drag it (a finger or a mouse) or use the arrow keys on the slider. The picture the divider
 * uncovers is the "after"; the "before" is under it. Vertical scrolling still works over it (only a sideways drag moves the divider), and it never moves on its own.
 * The slider itself is always drawn left to right (the "before" on the left) in both languages, so the picture does not flip; the labels are words, set by the page.
 */
export interface CompareSliderProps {
  before: string;
  after: string;
  beforeLabel: string;
  afterLabel: string;
  /** The accessible name of the slider ("Compare before and after"). */
  label: string;
  /** Percent of the picture that shows the "after" at first. */
  start?: number;
  className?: string;
}

export const COMPARE_STEP = 5;
export const clampPct = (n: number): number => Math.min(100, Math.max(0, Math.round(n)));

export function CompareSlider({ before, after, beforeLabel, afterLabel, label, start = 50, className }: CompareSliderProps) {
  const [pct, setPct] = useState(clampPct(start));
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const fromX = useCallback((clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    setPct(clampPct(((clientX - r.left) / r.width) * 100));
  }, []);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    fromX(e.clientX);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) fromX(e.clientX);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? COMPARE_STEP * 2 : COMPARE_STEP;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') setPct((p) => clampPct(p - step));
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') setPct((p) => clampPct(p + step));
    else if (e.key === 'Home') setPct(0);
    else if (e.key === 'End') setPct(100);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={box}
      dir="ltr"
      data-compare
      className={['relative aspect-[4/3] w-full select-none overflow-hidden bg-surface-3', className].filter(Boolean).join(' ')}
      // Only a sideways drag is ours; the page keeps scrolling up and down under a finger.
      style={{ touchAction: 'pan-y' }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <img src={before} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
      <img src={after} alt="" draggable={false} className="absolute inset-0 size-full object-cover" style={{ clipPath: `inset(0 0 0 ${pct}%)` }} data-after />
      <span className="pointer-events-none absolute start-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">{beforeLabel}</span>
      <span className="pointer-events-none absolute end-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">{afterLabel}</span>
      <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.25)]" style={{ left: `${pct}%` }} aria-hidden />
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct}%`}
        aria-orientation="horizontal"
        onKeyDown={key}
        data-handle
        className="absolute top-1/2 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-[#0b3c7d] shadow-md outline-none ring-1 ring-black/15 focus-visible:ring-[3px] focus-visible:ring-accent"
        style={{ left: `${pct}%` }}
      >
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" />
        </svg>
      </div>
    </div>
  );
}
