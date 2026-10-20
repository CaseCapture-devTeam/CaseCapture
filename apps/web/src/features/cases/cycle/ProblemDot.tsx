import { cx } from '@/ui/primitives';
import { problemDot } from './stepLinks';
import type { ProblemOrder } from './stepLinks';

/**
 * The small coloured dot in front of a problem (and in front of its name under every step that is for it). The colour is the problem's place among the problems that have a treatment or a linked
 * step (`dotOrder`), from the eight `--pdot-*` tokens. It is a graphic only: the problem's words are always beside it (and its name is the dot's `title`), so nothing depends on the colour.
 * `null` (a finding, an unknown key) draws nothing.
 */
export function Dot({ n, name, className }: { n: number | null; name?: string; className?: string }) {
  if (!n) return null;
  return <span aria-hidden title={name || undefined} data-problem-dot={n} className={cx('inline-block size-2.5 shrink-0 rounded-full align-middle', className)} style={{ backgroundColor: `var(--pdot-${n})` }} />;
}

/** A problem that has no treatment and no linked step wears no colour: a hollow grey ring in the dot's place. */
export function Ring({ name, className }: { name?: string; className?: string }) {
  return <span aria-hidden title={name || undefined} data-problem-dot="none" className={cx('box-border inline-block size-2.5 shrink-0 rounded-full border-[1.5px] border-ink-3 align-middle', className)} />;
}

/** The mark of a PROBLEM by its key and the dot order (see `dotOrder`): its colour, or the hollow ring while it has neither a treatment nor a linked step. `name` is the problem's words (the mark's title). */
export function ProblemMark({ k, order, name, className }: { k: string; order: ProblemOrder; name?: string; className?: string }) {
  const n = problemDot(k, order);
  return n ? <Dot n={n} {...(name ? { name } : {})} {...(className ? { className } : {})} /> : <Ring {...(name ? { name } : {})} {...(className ? { className } : {})} />;
}

/** The mark of a problem in front of its row, or nothing while the dot order is not known yet. */
export function ProblemDot({ k, order, name, className }: { k: string; order: ProblemOrder | undefined; name?: string; className?: string }) {
  return order ? <ProblemMark k={k} order={order} {...(name ? { name } : {})} {...(className ? { className } : {})} /> : null;
}
