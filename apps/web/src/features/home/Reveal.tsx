import { useEffect, useRef, useState, type ElementType, type ReactNode } from 'react';
import { cx } from '@/ui/primitives';

/**
 * A calm entrance for a card as it scrolls into view: it rises a few pixels and fades in, once, a little after its neighbours (`i`). Transform and opacity
 * only. In gentle motion (a phone that asks for less motion) it rises 8 px and takes 1.6 times longer; only Motion = Off drops the rise (see `.reveal` in the stylesheet). Without IntersectionObserver (old browsers, tests) it is simply there.
 */
export function Reveal({ as: Tag = 'div', i = 0, className, children }: { as?: ElementType; i?: number; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (seen || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return (
    <Tag ref={ref} className={cx('reveal', seen && 'reveal-in', className)} style={{ transitionDelay: seen ? `${Math.min(i, 4) * 80}ms` : undefined }}>
      {children}
    </Tag>
  );
}
