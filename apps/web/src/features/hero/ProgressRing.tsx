import type { ReactNode } from 'react';
import { cx } from '@/ui/primitives';
import { useGrown } from './HeroAction';
import { useGoldSweep } from './useGoldSweep';

/**
 * A progress ring (SVG) for the navy rewards box: a faint track and a GOLD fill (the reward amber, with a soft glow, a brighter small tip at its leading end
 * and one sweep of light when it first appears and each time the value goes up; see `.gold-ring` in index.css) that starts at the top and runs clockwise
 * (anticlockwise in right-to-left languages, the way a reader's eye travels). It fills from empty on first paint, and is drawn at its value at once, with
 * no sweep, when the device asks for reduced motion (the glow stays).
 *
 * Named for assistive technology as a progress bar: `label` is its name and `valueText` is what it means in words (the headline), so the numbers in the
 * middle are not the only carrier of the meaning. With `decorative` it is hidden from them (a ring next to a text that already says it all).
 * `max` of 0 draws an empty track with only the middle (nothing to count). `tone="amber"` (an "almost there" ring) is the same gold, and its glow also
 * breathes a few times; the text around it always says the same thing, so colour and motion are never the only signal.
 */
export function ProgressRing({
  value,
  max,
  size = 64,
  stroke = 6,
  label = '',
  valueText,
  decorative = false,
  tone = 'white',
  className,
  children,
  testId = 'reward-ring',
}: {
  value: number;
  max: number;
  size?: number;
  stroke?: number;
  label?: string;
  valueText?: string;
  decorative?: boolean;
  tone?: 'white' | 'amber';
  className?: string;
  /** What sits in the middle ("22" and "/25", an icon). */
  children?: ReactNode;
  testId?: string;
}) {
  const grown = useGrown();
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const shown = grown ? pct : 0;
  const sweep = useGoldSweep(value, pct > 0);
  // The sweep is a short bright dash that runs along the filled arc, from its start to its end (the component tells the stylesheet where).
  const arc = circumference * pct;
  const dash = Math.min(arc, Math.max(stroke * 2, circumference * 0.12));
  const a11y = decorative
    ? ({ 'aria-hidden': true } as const)
    : ({
        role: 'progressbar',
        'aria-label': label,
        'aria-valuemin': 0,
        'aria-valuemax': max,
        'aria-valuenow': Math.min(value, max),
        'aria-valuetext': valueText ?? label,
      } as const);
  return (
    <div data-testid={testId} data-pct={Math.round(pct * 100)} data-tone={tone} {...a11y} className={cx('relative grid shrink-0 place-items-center', className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden focusable="false" className="absolute inset-0 -rotate-90 rtl:-scale-y-100">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-white/25" />
        {max > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - shown)}
            data-testid="reward-ring-fill"
            className={cx('gold-ring stroke-reward', tone === 'amber' && 'gold-ring-breathe', 'transition-[stroke-dashoffset] duration-[600ms] ease-out motion-reduce:transition-none')}
            style={{ visibility: shown > 0 ? 'visible' : 'hidden' }}
          />
        )}
        {max > 0 && pct > 0 && (
          // The brighter tip at the leading end: a dot at the start of the arc, turned to where the fill ends (the same 600ms as the fill).
          <g data-testid="reward-ring-tip" className="gold-ring-tip" style={{ transform: `rotate(${shown * 360}deg)`, transformOrigin: `${size / 2}px ${size / 2}px`, visibility: shown > 0 ? 'visible' : 'hidden' }}>
            <circle cx={size / 2 + r} cy={size / 2} r={Math.max(stroke * 0.42, 1.2)} />
          </g>
        )}
        {max > 0 && sweep.play && (
          <circle
            key={sweep.key}
            data-testid="reward-ring-sweep"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke * 0.7}
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circumference}`}
            className="gold-ring-sweep"
            style={{ '--sweep-from': dash, '--sweep-to': -(arc - dash) } as React.CSSProperties}
          />
        )}
      </svg>
      <div aria-hidden={decorative ? undefined : true} className="relative grid place-items-center text-center leading-none">
        {children}
      </div>
    </div>
  );
}
