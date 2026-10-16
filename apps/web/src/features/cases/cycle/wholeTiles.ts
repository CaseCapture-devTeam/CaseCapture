/**
 * The tiles of the "Choose a treatment" pop-up for problems that are not on a tooth, as pure data: one group per plan row of the specialty (Appliance, Extractions, Anchorage...) with its
 * presets, then the dentist's own whole-mouth treatments in the group they chose (or "My own" when the specialty lacks that group), then the treatments the case already holds that the
 * lists do not know (written by hand in an older round). Each tile has a small mark like the tooth pop-up's tiles. Search works over the same tiles. No React.
 */
import { BADGE_RE, type ToothMark } from '@casecapture/shared';
import { matchPlanRow } from '@/features/templates/identity';
import { sameChip } from '@/lib/chipAlias';
import { suggestBadge } from '@/features/toothOptions/markBits';
import { normalizeQuery } from '@/features/specialties/widgets/teeth/optionSearch';
import { OWN_COLORS } from '@/features/specialties/widgets/teeth/ownItems';
import type { OwnWholeOption } from '@/features/specialties/widgets/toothOptionsConfig';
import { samePick, type OtherPick } from './otherPlan';

export interface WholeTile {
  pick: OtherPick;
  mark: ToothMark;
  /** The dentist's own item behind it (it can be edited). */
  own?: OwnWholeOption;
}

export interface WholeGroup {
  /** The plan row's label; `null` = "My own". */
  row: string | null;
  tiles: WholeTile[];
}

export function markFor(value: string, rowIndex: number): ToothMark {
  const badge = suggestBadge(value);
  return { badge: BADGE_RE.test(badge) ? badge : '·', color: OWN_COLORS[rowIndex % OWN_COLORS.length] ?? 'cyan' };
}

export function wholeGroups(plan: ReadonlyArray<{ label: string; presets: readonly string[] }>, own: readonly OwnWholeOption[], held: readonly OtherPick[]): WholeGroup[] {
  const rows = plan.filter((r) => r.label.trim());
  const groups: WholeGroup[] = rows.map((r) => ({ row: r.label, tiles: [] }));
  const mine: WholeTile[] = [];
  const has = (tiles: readonly WholeTile[], p: OtherPick) => tiles.some((t) => samePick(t.pick, p));
  rows.forEach((r, i) => {
    for (const v of r.presets) if (v.trim() && !sameChip(v, 'None')) groups[i]!.tiles.push({ pick: { row: r.label, value: v.trim() }, mark: markFor(v, i) });
  });
  const fallback = rows[rows.length - 1]?.label;
  for (const o of own) {
    const name = o.label.en || o.label.ar;
    const at = o.row ? rows.findIndex((r) => matchPlanRow([r], o.row!)) : -1;
    const wanted = held.some((h) => sameChip(h.value, name));
    if (o.retired && !wanted) continue;
    const mark = o.mark ?? markFor(name, Math.max(at, 0));
    if (at >= 0) {
      const tile = { pick: { row: rows[at]!.label, value: name }, mark, own: o };
      if (!has(groups[at]!.tiles, tile.pick)) groups[at]!.tiles.push(tile);
    } else if (fallback) {
      const tile = { pick: { row: fallback, value: name }, mark, own: o };
      if (!has(mine, tile.pick)) mine.push(tile);
    }
  }
  // what the case holds that no list knows (typed by hand earlier): kept as a tile, in its own plan group when the specialty has it
  for (const h of held) {
    const at = rows.findIndex((r) => sameChip(r.label, h.row));
    if (at >= 0) {
      if (!has(groups[at]!.tiles, h) && !has(mine, h)) groups[at]!.tiles.push({ pick: h, mark: markFor(h.value, at) });
    } else if (!has(mine, h)) mine.push({ pick: h, mark: markFor(h.value, 0) });
  }
  return [...groups.filter((g) => g.tiles.length), ...(mine.length ? [{ row: null, tiles: mine }] : [])];
}

/** The tiles that match the words typed in the search field: every word must be somewhere in the treatment's name or its group's name (both languages' forms are normalised alike). */
export function searchTiles(groups: readonly WholeGroup[], query: string, limit = 12): WholeTile[] {
  const words = normalizeQuery(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const scored: Array<{ t: WholeTile; score: number; order: number }> = [];
  let order = 0;
  for (const g of groups) {
    for (const t of g.tiles) {
      const name = normalizeQuery(t.pick.value);
      const hay = `${name} ${normalizeQuery(t.pick.row)}`;
      order++;
      if (!words.every((w) => hay.includes(w))) continue;
      scored.push({ t, order, score: name === words.join(' ') ? 0 : name.startsWith(words[0]!) ? 1 : words.every((w) => name.includes(w)) ? 2 : 3 });
    }
  }
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).slice(0, limit).map((x) => x.t);
}
