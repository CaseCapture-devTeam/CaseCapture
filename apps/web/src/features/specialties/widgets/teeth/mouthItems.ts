/**
 * The WHOLE-MOUTH treatments, folded into the ONE treatment catalogue. A treatment of the plan tree is either for teeth (a crown, an extraction), for the whole mouth (a rapid expander,
 * a Hawley retainer) or both (scaling, whitening); the option carries that as its `scope`. The two pop-ups, the one of a tooth and the one of a problem that is not on a tooth ("Increased
 * overjet"), choose from the same tree and browse the same specialty tiles: this file makes the whole-mouth part of that tree, `appTree.ts` puts it in.
 *
 * DESIGN. The trees the console publishes and every device syncs (`ToothOptionTree`) stay exactly as they were: the whole-mouth groups are put into the tree BY CODE, after the published
 * tree is read (`APP_BASE_TREE`), never into the published document. So an older app, which would refuse an option field it does not know, never meets them, and the console never
 * publishes them. An item here is never stored by id: choosing one writes its plan-row target (`row` + `value`, English, exactly the words the plan rows use), so a case keeps reading
 * the same. The ids below (`mAppliance.mbt`) only live while a pop-up is open.
 * The dentist's own whole-mouth treatments (`mine.whole`, made with "Add your own" in a problem pop-up) are root items of the same tree (`wholeRootsOf`), in "My own".
 * A plan row of a specialty that no item stands for (written by hand in an older round, or a suggestion) is named by the label snapshot (`buildMouthPicks`).
 */
import { type OptionScope, type ToothMark, type ToothOption, type ToothOptionLabels, type ToothOptionTree, type MarkColorId, type MarkShape, GENERIC_SHAPES } from '@casecapture/shared';
import { chipKey, sameChip } from '@/lib/chipAlias';
import { suggestBadge } from '@/features/toothOptions/markBits';
import type { OwnWholeOption } from '../toothOptionsConfig';
import { ORTHO_GROUPS, ALIGNER_FIRST_GROUPS } from './orthoMouthCatalog';

/** One treatment as a plan row writes it. */
export interface MouthPick {
  row: string;
  value: string;
}

export const sameMouthPick = (a: MouthPick, b: MouthPick): boolean => sameChip(a.row, b.row) && sameChip(a.value, b.value);

let arabicOf: Map<string, string | null> | undefined;
/**
 * The Arabic name of a whole-mouth treatment from the words a plan line stores it with (its English plan-row `value`, or its English name), for what is PRINTED when the app is in Arabic:
 * the plan row keeps the English words, so old cases and learned habits still match. Undefined when no item has those words, or when two items share them under different Arabic names.
 */
export function mouthArabic(text: string): string | undefined {
  if (!arabicOf) {
    arabicOf = new Map();
    const add = (words: string, ar: string) => {
      const key = chipKey(words);
      const have = arabicOf!.get(key);
      arabicOf!.set(key, have === undefined || have === ar ? ar : null);
    };
    for (const g of ORTHO_GROUPS) for (const i of g.items) {
      add(i.value ?? i.en, i.ar);
      if (i.value && i.value !== i.en) add(i.en, i.ar);
    }
  }
  return arabicOf.get(chipKey(text)) ?? undefined;
}

/** The colours the letters of a pick no item stands for are drawn in (the same as the dentist's own items; not imported from `ownItems`, which reads the option store). */
const OWN_COLORS: readonly MarkColorId[] = ['red', 'amber', 'green', 'cyan', 'violet', 'slate'];

const sh = (shape: MarkShape, color?: MarkColorId): ToothMark => ({ shape, ...(color ? { color } : {}) });

/** The whole-mouth groups as roots of the plan tree (each item a kind of its group), and the plan-row words each item writes. Static: built once. */
const targets = new Map<string, MouthPick>();
export const MOUTH_ROOTS: readonly ToothOption[] = ORTHO_GROUPS.map((g) => ({
  id: g.id,
  label: { en: g.en, ar: g.ar },
  mark: sh('bar', g.color),
  scope: 'mouth' as OptionScope,
  children: g.items.map((i, n) => {
    const id = `${g.id}.${i.id}`;
    targets.set(id, { row: i.row ?? g.row, value: i.value ?? i.en });
    return { id, label: { en: i.en, ar: i.ar }, mark: i.badge ? { badge: i.badge } : sh(i.shape ?? GENERIC_SHAPES[n % GENERIC_SHAPES.length] ?? 'dot') };
  }),
}));
/** The plan-row words of each whole-mouth item (the plan row's name as the Orthodontics plan spells it). */
export const MOUTH_TARGETS: ReadonlyMap<string, MouthPick> = targets;
export const MOUTH_ROOT_IDS: readonly string[] = MOUTH_ROOTS.map((r) => r.id);

/** The roots of the built-in tree that make sense for the whole mouth as well as for a tooth (a full-mouth scaling, a night guard, a whitening of both arches). The rest are tooth treatments. */
export const BOTH_ROOT_IDS: readonly string[] = ['scaling', 'fluoride', 'sealant', 'whitening', 'splint', 'denture', 'occlusalAdjust', 'observe'];

/**
 * The order of the Orthodontics tile's items for a specialty. The clear-aligner specialty lists its own mechanics, the appliance system and space gaining (IPR) first; every other
 * specialty lists the aligner mechanics last (it is the one group that only matters when aligners are used).
 */
export function orderForSpecialty<T extends { id: string }>(items: readonly T[], specialty: string | undefined): T[] {
  const aligner = (specialty ?? '').split('~')[0] === 'aligner';
  const rank = (id: string) => (aligner ? (ALIGNER_FIRST_GROUPS.includes(id) ? ALIGNER_FIRST_GROUPS.indexOf(id) : ALIGNER_FIRST_GROUPS.length) : id === 'mAligner' ? 1 : 0);
  return items.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x.id) - rank(b.x.id) || a.i - b.i).map((v) => v.x);
}

/** The dentist's own whole-mouth treatments as roots of the plan tree: whole-mouth items with their own mark; a retired one stays (hidden) so a pick that uses it can still be named. */
export function wholeRootsOf(own: readonly OwnWholeOption[]): ToothOption[] {
  return own
    .map((o): ToothOption | null => {
      const name = o.label.en || o.label.ar;
      return name ? { id: o.id, label: { en: o.label.en || name, ar: o.label.ar || name }, ...(o.mark ? { mark: o.mark } : {}), scope: 'mouth', ...(o.retired ? { retired: true } : {}) } : null;
    })
    .filter((n): n is ToothOption => !!n);
}

export interface MouthPicks {
  /** Names and marks of the picks the case holds that no item stands for (written by hand in an older round). */
  labels: ToothOptionLabels;
  /** The plan rows an own item can go in. */
  rows: string[];
  /** The plan row an own item goes in when it names none. */
  fallbackRow: string;
  rowOfOwn: (id: string) => string;
  /** The plan-row words a whole-mouth item writes in THIS case (the template's own spelling of the row), or undefined for an item that is a tooth treatment. */
  pickOf: (id: string) => MouthPick | undefined;
  idOf: (pick: MouthPick) => string;
  /** The name of an item as a short line under it ("Appliance"). */
  rowOf: (id: string) => string;
}

const hash = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36).slice(0, 7);
};

export interface MouthInput {
  plan: ReadonlyArray<{ label: string; presets: readonly string[] }>;
  own: readonly OwnWholeOption[];
  /** Treatments that must be nameable even when no item stands for them (the case holds them, or they are suggested). */
  extra: readonly MouthPick[];
}

/**
 * Translates between the picker's ids and the plan-row words a whole-mouth treatment is written with, for ONE case (its plan rows spell the row names, its dentist's own treatments
 * name their row). Items of the shared catalogue come from `MOUTH_TARGETS`; the dentist's own from `own`; anything else a case holds is an orphan, named by `labels`.
 */
export function buildMouthPicks({ plan, own, extra }: MouthInput): MouthPicks {
  const rowsOfPlan = plan.map((r) => r.label.trim()).filter(Boolean);
  const rowName = (row: string) => rowsOfPlan.find((r) => sameChip(r, row)) ?? row;
  const picks = new Map<string, MouthPick>();
  for (const [id, t] of MOUTH_TARGETS) picks.set(id, { row: rowName(t.row), value: t.value });

  // where an own item goes when it names no row (or one the plan lacks): the last plan row
  const rows = [...rowsOfPlan];
  for (const t of picks.values()) if (!rows.some((r) => sameChip(r, t.row))) rows.push(t.row);
  const fallbackRow = rows[rows.length - 1] ?? '';
  const ownRow = new Map<string, string>();
  for (const o of own) {
    const name = o.label.en || o.label.ar;
    if (!name) continue;
    const row = (o.row && rows.find((r) => r.toLowerCase() === o.row!.toLowerCase())) || fallbackRow;
    ownRow.set(o.id, row);
    picks.set(o.id, { row, value: name });
  }

  // picks that no item stands for: nameable through the label snapshot, drawn as letters
  const labels: ToothOptionLabels = {};
  const keyOf = (p: MouthPick) => `${p.row.toLowerCase()}|${p.value.toLowerCase()}`;
  const idOf = (pick: MouthPick): string => {
    for (const [id, t] of picks) if (sameMouthPick(t, pick)) return id;
    const id = `mz${hash(keyOf(pick))}`;
    if (!labels[id]) {
      const color = OWN_COLORS[parseInt(hash(pick.value), 36) % OWN_COLORS.length] ?? 'cyan';
      labels[id] = { en: pick.value, ar: mouthArabic(pick.value) ?? pick.value, mark: { badge: /^[\p{L}\p{N}]{1,3}$/u.test(suggestBadge(pick.value)) ? suggestBadge(pick.value) : '·', color } };
      picks.set(id, { row: pick.row, value: pick.value });
    }
    return id;
  };
  for (const p of extra) idOf(p);

  return {
    labels,
    rows,
    fallbackRow,
    rowOfOwn: (id) => ownRow.get(id) ?? fallbackRow,
    pickOf: (id) => picks.get(id),
    idOf,
    rowOf: (id) => picks.get(id)?.row ?? '',
  };
}

/** A plan tree with the whole-mouth groups put in (before "Other", the last root) and the roots that serve both set to `both`. The same tree when it already has them. */
export function withMouthItems(tree: ToothOptionTree): ToothOptionTree {
  if (tree.plan.some((n) => n.id === MOUTH_ROOT_IDS[0])) return tree;
  const marked = tree.plan.map((n) => (BOTH_ROOT_IDS.includes(n.id) && !n.scope ? { ...n, scope: 'both' as OptionScope } : n));
  const at = marked.findIndex((n) => n.id === 'other');
  const plan = at >= 0 ? [...marked.slice(0, at), ...MOUTH_ROOTS, ...marked.slice(at)] : [...marked, ...MOUTH_ROOTS];
  return { ...tree, plan };
}

/** The tree without the whole-mouth groups (a colleague's chart on the team page: a whole-mouth treatment is the lead's own plan line, not a mark on a tooth). */
export function withoutMouthItems(tree: ToothOptionTree): ToothOptionTree {
  return tree.plan.some((n) => n.scope === 'mouth') ? { ...tree, plan: tree.plan.filter((n) => n.scope !== 'mouth') } : tree;
}
