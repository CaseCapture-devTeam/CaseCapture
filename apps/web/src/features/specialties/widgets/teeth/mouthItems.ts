/**
 * The WHOLE-MOUTH treatments: the choices of the "Choose a treatment" pop-up for problems that are not on a tooth ("Increased overjet", "Gummy smile"). They are catalogue items of the
 * same kind as the tooth options (a root with kinds, a mark, a name in English and Arabic), kept in their own small built-in tree, so the very same `OptionPicker` shows them: "On this problem",
 * "You use most", search, "Browse all by specialty" (Orthodontics first), "Add your own".
 *
 * DESIGN. The option trees that the console publishes and every device syncs (`ToothOptionTree`) hold only the findings and the plan of a TOOTH, and stay exactly as they were: this tree is NOT
 * part of them, so no published tree, saved chart or server rule changes. An item here is never stored by id: choosing one writes its plan-row target (`row` + `value`, English, exactly the
 * words the plan rows use) as round 31 and 32 do, so a case keeps reading the same. The ids below (`mAppliance.mbt`) only live while the pop-up is open.
 * Only Orthodontics (and the aligner specialty, which shares it) has a catalogue so far. Any other specialty gets the same kind of items made from its own plan rows (a row = a root, its
 * presets = its kinds), so nothing a specialty offered before is lost; a specialty can get its own catalogue later by adding a seed list here.
 * The dentist's own treatments (`mine.whole`, made with "Add your own") are root items of the same tree, in "My own".
 */
import { type ToothMark, type ToothOption, type ToothOptionLabels, type ToothOptionTree, type MarkColorId, type MarkShape, GENERIC_SHAPES } from '@casecapture/shared';
import { sameChip } from '@/lib/chipAlias';
import { suggestBadge } from '@/features/toothOptions/markBits';
import type { OwnWholeOption } from '../toothOptionsConfig';
import { groupOfSpecialty, type GroupId } from './groups';
import { OWN_COLORS } from './ownItems';
import { ALIGNER_FIRST_GROUPS, ALIGNER_FIRST_ITEMS, ORTHO_GROUPS, type OrthoGroup } from './orthoMouthCatalog';

/** One treatment as a plan row writes it. */
export interface MouthPick {
  row: string;
  value: string;
}

export const sameMouthPick = (a: MouthPick, b: MouthPick): boolean => sameChip(a.row, b.row) && sameChip(a.value, b.value);

const sh = (shape: MarkShape, color?: MarkColorId): ToothMark => ({ shape, ...(color ? { color } : {}) });

/** The specialties that share the Orthodontics catalogue (). */
const ORTHO_LIKE = new Set(['ortho', 'aligner']);

/** The catalogue's groups for a specialty, in the order they are shown: the clear-aligner specialty puts its own mechanics, the appliance system and space gaining (IPR) first. */
export function orthoGroupsFor(base: string): OrthoGroup[] {
  const groups = ORTHO_GROUPS.filter((g) => !g.alignerOnly || base === 'aligner').map((g) => ({
    ...g,
    items: base === 'aligner' && ALIGNER_FIRST_ITEMS[g.id] ? [...g.items].sort((a, b) => Number(!ALIGNER_FIRST_ITEMS[g.id]!.includes(a.id)) - Number(!ALIGNER_FIRST_ITEMS[g.id]!.includes(b.id))) : g.items,
  }));
  if (base !== 'aligner') return groups;
  const rank = (id: string) => (ALIGNER_FIRST_GROUPS.includes(id) ? ALIGNER_FIRST_GROUPS.indexOf(id) : ALIGNER_FIRST_GROUPS.length);
  return [...groups].sort((a, b) => rank(a.id) - rank(b.id));
}

/** The roots a specialty's catalogue lists first, in order (the same kind of list the tooth tree keeps as firstBySpecialty). */
export const MOUTH_FIRST: Readonly<Record<string, readonly string[]>> = { ortho: orthoGroupsFor('ortho').map((g) => g.id), aligner: orthoGroupsFor('aligner').map((g) => g.id) };

export interface MouthCatalog {
  /** Every root: the catalogue's, the plan rows' the catalogue does not cover, then the dentist's own. */
  nodes: ToothOption[];
  /** Names and marks of the picks the case holds that no item stands for (written by hand in an older round). */
  labels: ToothOptionLabels;
  /** The same nodes as a plan tree, for the marks' drawing. */
  tree: ToothOptionTree;
  /** The roots each Browse group lists, in order (own items are not in it). */
  groups: Partial<Record<GroupId, string[]>>;
  groupOf: (rootId: string) => GroupId;
  ownIds: ReadonlySet<string>;
  /** The plan rows an own item can go in. */
  rows: string[];
  /** The plan row an own item goes in when it names none. */
  fallbackRow: string;
  rowOfOwn: (id: string) => string;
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
  specialty: string;
  plan: ReadonlyArray<{ label: string; presets: readonly string[] }>;
  own: readonly OwnWholeOption[];
  /** Treatments that must be nameable even when no item stands for them (the case holds them, or they are suggested). */
  extra: readonly MouthPick[];
}

export function buildMouthCatalog({ specialty, plan, own, extra }: MouthInput): MouthCatalog {
  const base = specialty.split('~')[0] ?? '';
  const caseGroup: GroupId = groupOfSpecialty(specialty) ?? 'other';
  const seeds = ORTHO_LIKE.has(base) ? orthoGroupsFor(base) : [];
  const rowsOfPlan = plan.map((r) => r.label.trim()).filter(Boolean);
  const targets = new Map<string, MouthPick>();
  const ownRow = new Map<string, string>();
  const nodes: ToothOption[] = [];
  const groups: Partial<Record<GroupId, string[]>> = {};
  const groupOfRoot = new Map<string, GroupId>();
  const addRoot = (n: ToothOption, g: GroupId) => {
    nodes.push(n);
    (groups[g] ??= []).push(n.id);
    groupOfRoot.set(n.id, g);
  };

  // the catalogue: the plan rows it writes into are the template's own label when the template has that row
  const rowName = (row: string) => rowsOfPlan.find((r) => sameChip(r, row)) ?? row;
  for (const g of seeds) {
    const groupRow = rowName(g.row);
    addRoot(
      {
        id: g.id,
        label: { en: g.en, ar: g.ar },
        mark: sh('bar', g.color),
        children: g.items.map((i, n) => {
          const id = `${g.id}.${i.id}`;
          targets.set(id, { row: i.row ? rowName(i.row) : groupRow, value: i.value ?? i.en });
          return { id, label: { en: i.en, ar: i.ar }, mark: i.badge ? { badge: i.badge } : sh(i.shape ?? GENERIC_SHAPES[n % GENERIC_SHAPES.length] ?? 'dot') };
        }),
      },
      'ortho',
    );
  }

  // the plan rows the catalogue does not write into: one root each, the presets as its items
  const covered = new Set<string>();
  for (const t of targets.values()) covered.add(t.row.toLowerCase());
  rowsOfPlan.forEach((row, ri) => {
    if (covered.has(row.toLowerCase())) return;
    const spec = plan.find((r) => r.label.trim() === row);
    const presets = (spec?.presets ?? []).map((p) => p.trim()).filter((p) => p && !sameChip(p, 'None'));
    if (!presets.length) return;
    const color = OWN_COLORS[ri % OWN_COLORS.length] ?? 'cyan';
    const id = `mr${ri}`;
    addRoot(
      {
        id,
        label: { en: row, ar: row },
        mark: { shape: GENERIC_SHAPES[ri % GENERIC_SHAPES.length] ?? 'dot', color },
        children: presets.map((p, pi) => {
          const cid = `${id}.p${pi}`;
          targets.set(cid, { row, value: p });
          return { id: cid, label: { en: p, ar: p }, mark: { shape: GENERIC_SHAPES[pi % GENERIC_SHAPES.length] ?? 'dot', color } };
        }),
      },
      caseGroup,
    );
  });

  // where an own item goes when it names no row (or one the plan lacks): the last plan row
  const rows = [...rowsOfPlan];
  for (const t of targets.values()) if (!rows.some((r) => sameChip(r, t.row))) rows.push(t.row);
  const fallbackRow = rows[rows.length - 1] ?? '';

  // the dentist's own treatments (retired ones only while a pick still uses them)
  const wanted = (name: string) => extra.some((p) => sameChip(p.value, name));
  const ownIds = new Set<string>();
  for (const o of own) {
    const name = o.label.en || o.label.ar;
    if (!name || (o.retired && !wanted(name))) continue;
    const row = (o.row && rows.find((r) => r.toLowerCase() === o.row!.toLowerCase())) || fallbackRow;
    ownRow.set(o.id, row);
    targets.set(o.id, { row, value: name });
    ownIds.add(o.id);
    nodes.push({ id: o.id, label: { en: o.label.en || name, ar: o.label.ar || name }, ...(o.mark ? { mark: o.mark } : {}) });
  }

  // picks that no item stands for: nameable through the label snapshot, drawn as letters
  const labels: ToothOptionLabels = {};
  const orphans = new Map<string, string>();
  const keyOf = (p: MouthPick) => `${p.row.toLowerCase()}|${p.value.toLowerCase()}`;
  const idOf = (pick: MouthPick): string => {
    for (const [id, t] of targets) if (sameMouthPick(t, pick)) return id;
    const id = `mz${hash(keyOf(pick))}`;
    if (!orphans.has(id)) {
      orphans.set(id, pick.row);
      const color = OWN_COLORS[parseInt(hash(pick.value), 36) % OWN_COLORS.length] ?? 'cyan';
      labels[id] = { en: pick.value, ar: pick.value, mark: { badge: /^[\p{L}\p{N}]{1,3}$/u.test(suggestBadge(pick.value)) ? suggestBadge(pick.value) : '·', color } };
      targets.set(id, { row: pick.row, value: pick.value });
    }
    return id;
  };
  for (const p of extra) idOf(p);

  return {
    nodes,
    labels,
    tree: { v: 1, findings: [], plan: nodes, firstBySpecialty: {} },
    groups,
    groupOf: (rootId) => groupOfRoot.get(rootId) ?? 'other',
    ownIds,
    rows,
    fallbackRow,
    rowOfOwn: (id) => ownRow.get(id) ?? fallbackRow,
    pickOf: (id) => targets.get(id),
    idOf,
    rowOf: (id) => targets.get(id)?.row ?? '',
  };
}
