import { useEffect, useState } from 'react';
import { cx } from '@/ui/primitives';
import { motionIsOff } from '@/features/engagement/celebrate';

/** False for the first frame, then true: a bar then slides from empty to its width (instantly only when Motion is Off; gentle motion grows it more slowly). */
export function useGrown(): boolean {
  const [grown, setGrown] = useState(() => motionIsOff());
  useEffect(() => {
    if (grown) return;
    const raf = typeof requestAnimationFrame === 'function';
    const id = raf ? requestAnimationFrame(() => setGrown(true)) : window.setTimeout(() => setGrown(true), 16);
    return () => (raf ? cancelAnimationFrame(id) : window.clearTimeout(id));
  }, [grown]);
  return grown;
}

export type HeroTone = 'glass' | 'primary' | 'solid' | 'onGold';

/** Each tone owns ALL of its colours (text, fill, ring, hover), so `clsx` never emits two classes that fight. */
const TONES: Record<HeroTone, string> = {
  glass: 'bg-rail/45 text-white ring-1 ring-white/50 hover:bg-rail/70',
  primary: 'bg-white text-rail hover:bg-white/90',
  solid: 'bg-rail text-white hover:bg-rail-active',
  onGold: 'bg-white/35 text-on-reward ring-1 ring-on-reward/40 hover:bg-white/55',
};

/**
 * The look of a small pill button inside the box. It looks 28px tall, but the invisible ::after makes the touch target 44px.
 * `glass` (the default): dark glass with a white ring, readable on both ends of the gradient. `primary`: filled white. `solid`: dark navy
 * fill, for the "Got it" on the amber gift row. `onGold`: a quiet outlined pill with the dark on-reward text, the second button next to it.
 */
export const heroPill = (tone: HeroTone = 'glass', className?: string): string =>
  cx(
    'relative inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3 text-[12.5px] font-semibold',
    "after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-['']",
    TONES[tone],
    'transition-[background-color,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-60',
    className,
  );

export function HeroAction({
  children,
  onClick,
  disabled,
  title,
  ariaLabel,
  testId,
  tone = 'glass',
  haspopup = false,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  testId?: string;
  tone?: HeroTone;
  /** The button opens a pop-up. */
  haspopup?: boolean;
}) {
  return (
    <button type="button" data-testid={testId} data-pill={tone} onClick={onClick} disabled={disabled} title={title} aria-label={ariaLabel} aria-haspopup={haspopup ? 'dialog' : undefined} className={heroPill(tone)}>
      {children}
    </button>
  );
}
