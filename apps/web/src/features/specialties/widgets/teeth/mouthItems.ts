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

/** One treatment as a plan row writes it. */
export interface MouthPick {
  row: string;
  value: string;
}

export const sameMouthPick = (a: MouthPick, b: MouthPick): boolean => sameChip(a.row, b.row) && sameChip(a.value, b.value);

interface ItemSeed {
  /** The last word of the id. */
  id: string;
  en: string;
  ar: string;
  /** What the plan line says when it is not the name (English, as the plan rows are). */
  value?: string;
  /** Another plan row than the group's. */
  row?: string;
  mark: ToothMark;
}
interface RootSeed {
  id: string;
  en: string;
  ar: string;
  /** The plan row the items write into (unless an item says otherwise). */
  row: string;
  mark: ToothMark;
  items: readonly ItemSeed[];
}

const sh = (shape: MarkShape, color?: MarkColorId): ToothMark => ({ shape, ...(color ? { color } : {}) });
const bd = (badge: string): ToothMark => ({ badge });

/** The Orthodontics catalogue, in the order the group shows it (the order of the specialty's plan rows, then the extras). */
export const ORTHO_SEEDS: readonly RootSeed[] = [
  {
    id: 'mAppliance', en: 'Appliance', ar: 'الجهاز', row: 'Appliance', mark: sh('bar', 'cyan'),
    items: [
      { id: 'roth', en: 'Roth', ar: 'روث', mark: sh('square') },
      { id: 'mbt', en: 'MBT', ar: 'إم بي تي', mark: bd('MBT') },
      { id: 'selfLigating', en: 'Self-ligating', ar: 'ذاتي الربط', mark: sh('ring') },
      { id: 'damon', en: 'Damon', ar: 'داعون', mark: sh('diamond') },
      { id: 'lingual', en: 'Lingual', ar: 'لساني', mark: sh('triangle') },
      { id: 'aligners', en: 'Clear aligners', ar: 'مصففات شفافة', value: 'Clear aligners', mark: sh('hatch') },
    ],
  },
  {
    id: 'mExtraction', en: 'Extraction pattern', ar: 'نمط الخلع', row: 'Extractions', mark: sh('extraction', 'red'),
    items: [
      { id: 'none', en: 'Non-extraction', ar: 'بدون خلع', value: 'Non-extraction', mark: sh('ring') },
      { id: 'fours', en: 'Upper & lower 4s', ar: 'الرابعات العلوية والسفلية', value: 'UR4 / UL4 / LR4 / LL4', mark: bd('4s') },
      { id: 'upperFours', en: 'Upper 4s only', ar: 'الرابعات العلوية فقط', value: 'Upper 4s only', mark: bd('U4') },
      { id: 'upperFives', en: 'Upper 5s', ar: 'الخامسات العلوية', value: 'UR5 / UL5', mark: bd('U5') },
      { id: 'therapeutic', en: 'Therapeutic extraction', ar: 'خلع علاجي', value: 'Therapeutic extraction', mark: sh('extraction') },
    ],
  },
  {
    id: 'mAnchorage', en: 'Anchorage', ar: 'الارتكاز', row: 'Anchorage', mark: sh('bar', 'violet'),
    items: [
      { id: 'minimum', en: 'Minimum', ar: 'ارتكاز أدنى', value: 'Minimum', mark: sh('dot') },
      { id: 'moderate', en: 'Moderate', ar: 'ارتكاز متوسط', value: 'Moderate', mark: sh('diamond') },
      { id: 'maximum', en: 'Maximum', ar: 'ارتكاز أقصى', value: 'Maximum', mark: sh('star') },
      { id: 'tad', en: 'TAD / miniscrew', ar: 'ميني سكرو (TAD)', value: 'TAD / miniscrew', mark: bd('TAD') },
      { id: 'headgear', en: 'Headgear', ar: 'هيد جير', value: 'Headgear', mark: bd('HG') },
      { id: 'tpaReinforced', en: 'TPA reinforced', ar: 'قوس حنكي معزّز', value: 'TPA reinforced', mark: bd('TPA') },
    ],
  },
  {
    id: 'mExpansion', en: 'Expansion & appliances', ar: 'التوسيع والأجهزة', row: 'Special procedure', mark: sh('bar', 'green'),
    items: [
      { id: 'rme', en: 'Rapid Maxillary Expansion', ar: 'توسيع الفك العلوي السريع', value: 'Rapid Maxillary Expansion', mark: bd('RME') },
      { id: 'quadHelix', en: 'Quad Helix', ar: 'كواد هيليكس', value: 'Quad Helix', mark: bd('QH') },
      { id: 'tpa', en: 'TPA', ar: 'قوس حنكي (TPA)', value: 'TPA', mark: bd('TPA') },
      { id: 'lipBumper', en: 'Lip bumper', ar: 'ممتص الشفة', value: 'Lip bumper', mark: bd('LB') },
      { id: 'functional', en: 'Functional appliance', ar: 'جهاز وظيفي', value: 'Functional appliance', mark: bd('FA') },
    ],
  },
  {
    id: 'mElastics', en: 'Elastics', ar: 'المطاط', row: 'Special procedure', mark: sh('bar', 'amber'),
    items: [
      { id: 'class2', en: 'Class II', ar: 'الصنف الثاني', value: 'Class II elastics', mark: bd('II') },
      { id: 'class3', en: 'Class III', ar: 'الصنف الثالث', value: 'Class III elastics', mark: bd('III') },
    ],
  },
  {
    id: 'mSurgical', en: 'Surgical', ar: 'جراحي', row: 'Special procedure', mark: sh('triangle', 'coral'),
    items: [
      { id: 'exposure', en: 'Surgical exposure', ar: 'كشف جراحي', value: 'Surgical exposure', mark: sh('triangle') },
      { id: 'miniscrew', en: 'Miniscrew', ar: 'ميني سكرو', value: 'Miniscrew', mark: sh('dot') },
      { id: 'orthognathic', en: 'Orthognathic referral', ar: 'تحويل لجراحة الفكين', value: 'Orthognathic referral', row: 'Additional dental TTT', mark: bd('OG') },
    ],
  },
  {
    id: 'mRetention', en: 'Retention', ar: 'التثبيت', row: 'Retention', mark: sh('bar', 'slate'),
    items: [
      { id: 'hawley', en: 'Hawley', ar: 'هاولي', value: 'Hawley retainer', mark: sh('square') },
      { id: 'essix', en: 'Essix', ar: 'إيسكس', value: 'Essix / vacuum-formed', mark: sh('hatch') },
      { id: 'bonded', en: 'Fixed bonded retainer', ar: 'مثبّت ثابت ملصوق', value: 'Fixed bonded retainer', mark: sh('bar') },
    ],
  },
  {
    id: 'mAdditional', en: 'Additional treatment', ar: 'علاج إضافي', row: 'Additional dental TTT', mark: sh('bar', 'slate'),
    items: [
      { id: 'composite', en: 'Composite build-up', ar: 'ترميم بالكمبوزيت', value: 'Composite build-up', mark: bd('CB') },
      { id: 'perioReferral', en: 'Perio referral', ar: 'تحويل لعلاج اللثة', value: 'Perio referral', mark: bd('PR') },
      { id: 'restorativeReferral', en: 'Restorative referral', ar: 'تحويل للعلاج التحفظي', value: 'Restorative referral', mark: bd('RR') },
    ],
  },
];

/** The specialties that share the Orthodontics catalogue. */
const ORTHO_LIKE = new Set(['ortho', 'aligner']);

/** The roots a specialty's catalogue lists first, in order (the same lists the tooth tree keeps as `firstBySpecialty`). */
export const MOUTH_FIRST: Readonly<Record<string, readonly string[]>> = { ortho: ORTHO_SEEDS.map((r) => r.id), aligner: ORTHO_SEEDS.map((r) => r.id) };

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
  const seeds = ORTHO_LIKE.has(base) ? ORTHO_SEEDS : [];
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
  for (const s of seeds) {
    const row = rowName(s.row);
    addRoot(
      {
        id: s.id,
        label: { en: s.en, ar: s.ar },
        mark: s.mark,
        children: s.items.map((i) => {
          const id = `${s.id}.${i.id}`;
          targets.set(id, { row: i.row ? rowName(i.row) : row, value: i.value ?? i.en });
          return { id, label: { en: i.en, ar: i.ar }, mark: i.mark };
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
