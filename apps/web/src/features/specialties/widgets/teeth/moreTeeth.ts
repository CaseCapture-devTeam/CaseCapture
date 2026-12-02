/**
 * "Also these teeth?": the one-tap chips at the top of the tooth pop-up. Most choices made on several teeth follow a pattern, so the pop-up offers it instead
 * of asking the dentist to select: the same tooth on the other side, the same tooth in all four quarters, and the tooth the pop-up was on just before
 * (so a tap on a second tooth moves the pop-up, and one more tap keeps the first tooth too). Only teeth that are drawn are ever offered.
 */
import { compareFdi, isPrimary, isValidFdi, positionOf } from './numbering';

export type MoreKind = 'mirror' | 'four' | 'prev';
export interface MoreTeeth {
  kind: MoreKind;
  /** The teeth a tap adds to the selection (never one that is selected already). */
  add: string[];
}

/** The quarter across the midline: 1 and 2, 3 and 4 (baby teeth: 5 and 6, 7 and 8). */
const ACROSS: Record<string, string> = { '1': '2', '2': '1', '3': '4', '4': '3', '5': '6', '6': '5', '7': '8', '8': '7' };

/** The same tooth on the other side of the mouth. */
export function mirrorTooth(fdi: string): string {
  return isValidFdi(fdi) ? `${ACROSS[fdi[0]!]}${fdi[1]}` : fdi;
}

/** The same tooth in all four quarters (of its own set: adult or baby). */
export function fourOf(fdi: string): string[] {
  const quarters = isPrimary(fdi) ? ['5', '6', '7', '8'] : ['1', '2', '3', '4'];
  return quarters.map((q) => `${q}${positionOf(fdi)}`).filter(isValidFdi);
}

/** At most this many selected teeth get chips: a quarter or an arch has its own buttons. */
const MAX_SELECTED = 6;

export function moreTeeth(selected: readonly string[], drawn: readonly string[], prev: string | null = null): MoreTeeth[] {
  if (!selected.length || selected.length > MAX_SELECTED) return [];
  const shown = new Set(drawn);
  const has = new Set(selected);
  const free = (teeth: readonly string[]) => [...new Set(teeth)].filter((f) => shown.has(f) && !has.has(f)).sort(compareFdi);
  const out: MoreTeeth[] = [];

  const mirror = free(selected.map(mirrorTooth));
  if (mirror.length) out.push({ kind: 'mirror', add: mirror });

  // one tooth, or the same tooth on two sides: all four of them
  const first = selected[0]!;
  const sameTooth = selected.length <= 2 && selected.every((f) => positionOf(f) === positionOf(first) && isPrimary(f) === isPrimary(first));
  const four = sameTooth ? free(fourOf(first)) : [];
  if (four.length > mirror.length) out.push({ kind: 'four', add: four });

  if (prev && selected.length === 1 && free([prev]).length && !mirror.includes(prev)) out.push({ kind: 'prev', add: [prev] });
  return out;
}
