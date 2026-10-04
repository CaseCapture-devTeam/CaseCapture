import type { CaseRecord, PhotoRecord } from '@/domain/types';

/** The marks a photo carries, as short words, in the order they are shown on its thumbnail. `t` is the app's translate function. */
export function photoMarks(p: PhotoRecord, c: CaseRecord, t: (key: string) => string): string[] {
  return [
    p.cover && t('photos.roleCover'),
    c.heroId === p.id && t('photos.hero'),
    c.beforeIds.includes(p.id) && t('photos.before'),
    c.afterIds.includes(p.id) && t('photos.after'),
    p.composite && t('photoEditor.beforeAfterBadge'),
    p.edit && t('photoEditor.edited'),
  ].filter(Boolean) as string[];
}

/** A rough width (px) of a mark at 11px type: its letters plus the padding of the chip and the gap after it. */
const chipWidth = (label: string) => Math.round(label.length * 6.2 + 12 + 2);
/** The width of a "+N" chip. */
const MORE_WIDTH = 28;
/** The room (px) for marks on the narrowest tile (three to a row on a 360px phone, less the inset). */
const LINE_WIDTH = 88;
/** Marks may use two lines: about the bottom third of a square tile. */
const MAX_LINES = 2;

/** How many lines the chips need when they wrap in a row `LINE_WIDTH` wide. */
function linesFor(widths: number[]): number {
  let lines = 1;
  let used = 0;
  for (const w of widths) {
    if (used > 0 && used + w > LINE_WIDTH) {
      lines++;
      used = 0;
    }
    used += w;
  }
  return lines;
}

/**
 * Which marks fit on a thumbnail without covering more than its bottom third: the first ones, and a "+N" for the rest. At least
 * one mark is always shown (a very long one is cut by the chip itself). It is an estimate, not a measurement, so it behaves the
 * same everywhere and can be tested; it assumes the narrowest tile.
 */
export function fitMarks(labels: readonly string[]): { shown: string[]; more: number } {
  for (let k = labels.length; k >= 1; k--) {
    const widths = labels.slice(0, k).map(chipWidth);
    if (k < labels.length) widths.push(MORE_WIDTH);
    if (linesFor(widths) <= MAX_LINES) return { shown: labels.slice(0, k), more: labels.length - k };
  }
  return { shown: labels.slice(0, 1), more: Math.max(0, labels.length - 1) };
}
