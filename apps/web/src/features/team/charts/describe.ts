import type { ToothOptionTree } from '@casecapture/shared';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { pathOf } from '@/features/specialties/widgets/teeth/model';
import { compareFdi, toothText, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { planPathOf } from '@/features/specialties/widgets/teeth/planModel';
import type { ChartEditCore, ChartSide } from './types';

/**
 * A batch in words the lead and the colleague can read: which options it sets, which it clears, and the notes, each with its teeth. The names come from the
 * chart's own option tree (and the names the batch carries for a dentist's own items), never from the batch's ids. Pure.
 */

export interface BatchLine {
  /** The option's name with its path ("Crown · zirconia"), in the reader's language. */
  name: string;
  /** FDI numbers, in chart order. */
  teeth: string[];
  /** The same teeth in the chart's numbering system, one text each. */
  chips: string[];
}

export interface BatchText {
  added: BatchLine[];
  removed: BatchLine[];
  notes: Array<{ fdi: string; chip: string; text: string }>;
}

function lines(side: ChartSide, core: Pick<ChartEditCore, 'ops' | 'labels'>, on: boolean, tree: ToothOptionTree, lang: Lang, system: NumberingSystem): BatchLine[] {
  const byId = new Map<string, string[]>();
  for (const o of core.ops) if (o.on === on) byId.set(o.id, [...(byId.get(o.id) ?? []), o.fdi]);
  return [...byId].map(([id, fdis]) => {
    const teeth = [...new Set(fdis)].sort(compareFdi);
    const path = side === 'plan' ? planPathOf(tree, core.labels, id) : pathOf(tree, core.labels, id);
    return { name: pick(path, lang), teeth, chips: teeth.map((f) => toothText(f, system)) };
  });
}

export function describeBatch(side: ChartSide, core: Pick<ChartEditCore, 'ops' | 'labels' | 'note'>, tree: ToothOptionTree, lang: Lang, system: NumberingSystem): BatchText {
  return {
    added: lines(side, core, true, tree, lang, system),
    removed: lines(side, core, false, tree, lang, system),
    notes: (core.note ?? []).map((n) => ({ fdi: n.fdi, chip: toothText(n.fdi, system), text: n.text })).sort((a, b) => compareFdi(a.fdi, b.fdi)),
  };
}
