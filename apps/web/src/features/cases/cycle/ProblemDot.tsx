import { cx } from '@/ui/primitives';
import { problemDot } from './stepLinks';
import type { ProblemOrder } from './stepLinks';

/**
 * The small coloured dot in front of a problem (and in front of its name under every step that is for it). The colour is the problem's place in the problem list (`problemDot`), from the
 * eight `--pdot-*` tokens. It is a graphic only: the problem's words are always beside it, so nothing depends on the colour. `null` (a finding, an unknown key) draws nothing.
 */
export function Dot({ n, className }: { n: number | null; className?: string }) {
  if (!n) return null;
  return <span aria-hidden data-problem-dot={n} className={cx('inline-block size-2.5 shrink-0 rounded-full align-middle', className)} style={{ backgroundColor: `var(--pdot-${n})` }} />;
}

/** The dot of a problem, by its key and the problem list's order (see `useProblemOrder`). */
export function ProblemDot({ k, order, className }: { k: string; order: ProblemOrder | undefined; className?: string }) {
  return order ? <Dot n={problemDot(k, order)} className={className} /> : null;
}
