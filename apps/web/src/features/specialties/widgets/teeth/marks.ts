/**
 * Which mark an option draws: its own, else its parent's, up to its root's ("a child without a mark of its own draws exactly like its
 * root"). Pure; shared by the findings and the plan drawings.
 */
import { MARK_COLORS, ancestorsOf, type MarkColorId, type MarkShape, type ToothMark, type ToothOptionLabels, type ToothOptionTree } from '@casecapture/shared';
import { BUILTIN_TREE } from './builtinTree';
import { ownMark, type OptionSide } from './optionIds';

/** The tree (and the chart's label snapshot) a drawing reads marks from. Default: the built-in tree, no snapshot. */
export interface MarkContext {
  tree?: ToothOptionTree;
  labels?: ToothOptionLabels;
}

export type ResolvedMark = { shape: MarkShape; color?: MarkColorId } | { badge: string; color?: MarkColorId };

const FALLBACK: ResolvedMark = { shape: 'dot' };

/** The mark of an option, resolved: the first mark found from the option itself up to its root; its colour falls back the same way. */
export function markOf(side: OptionSide, id: string, ctx?: MarkContext): ResolvedMark {
  const nodes = (ctx?.tree ?? BUILTIN_TREE)[side];
  const chain = ancestorsOf(id).reverse(); // the option first, its root last
  let found: ToothMark | undefined;
  let color: MarkColorId | undefined;
  for (const a of chain) {
    const m = ownMark(nodes, ctx?.labels, a);
    if (!m) continue;
    if (!found) found = m;
    if (m.color) {
      color = m.color;
      break;
    }
  }
  if (!found) return FALLBACK;
  return { ...found, ...(color ? { color } : {}) } as ResolvedMark;
}

/** The theme token / print colour of a palette colour name. */
export const colorEntry = (id: string | undefined) => MARK_COLORS.find((c) => c.id === id);

/** Is this option's drawing a built-in shape or a plain generic one? (A badge has no shape.) */
export const shapeName = (m: ResolvedMark): MarkShape | undefined => ('shape' in m ? m.shape : undefined);
