/**
 * The DISPLAY groups of the option picker: every root of the findings tree and of the plan tree belongs to ONE specialty group
 * ("Prosthodontics", "Endodontics", ...), so the dentist browses by the branch of dentistry they think in instead of one long flat list.
 * Pure data and pure functions; nothing here changes what a tooth stores (ids never change), it only decides where an option is SHOWN.
 *
 * - A root that is not listed (a dentist's own option, an option the owner added) goes to the last group, "Other".
 * - "Bridge" is a display-only item: it stands for the two real roots "abutment" + "pontic" (findings) or "bridgeAbutment" +
 *   "bridgePontic" (plan). Tapping it asks which of the two; the tooth stores the real ids, so every path printed elsewhere is unchanged.
 * - The group of the CASE's specialty comes first and is marked.
 */
import type { ToothOptionSide } from '@casecapture/shared';
import type { L10nPair } from './builtinRoots';
import { MOUTH_ROOT_IDS } from './mouthItems';

export const GROUP_IDS = ['prostho', 'resto', 'endo', 'perio', 'implant', 'surgery', 'ortho', 'pedo', 'other'] as const;
export type GroupId = (typeof GROUP_IDS)[number];

export interface GroupDef {
  id: GroupId;
  /** The id of the specialty whose icon the group wears (`@/ui/SpecialtyIcon`). */
  icon: string;
  name: L10nPair;
}

export const GROUPS: Readonly<Record<GroupId, GroupDef>> = {
  prostho: { id: 'prostho', icon: 'prostho', name: { en: 'Prosthodontics', ar: 'التركيبات' } },
  resto: { id: 'resto', icon: 'resto', name: { en: 'Restorative', ar: 'العلاج التحفظي' } },
  endo: { id: 'endo', icon: 'endo', name: { en: 'Endodontics', ar: 'علاج الجذور' } },
  perio: { id: 'perio', icon: 'perio', name: { en: 'Periodontics', ar: 'اللثة' } },
  implant: { id: 'implant', icon: 'implant', name: { en: 'Implant', ar: 'الزراعة' } },
  surgery: { id: 'surgery', icon: 'surgery', name: { en: 'Surgery', ar: 'الجراحة' } },
  ortho: { id: 'ortho', icon: 'ortho', name: { en: 'Orthodontics', ar: 'التقويم' } },
  pedo: { id: 'pedo', icon: 'pedo', name: { en: 'Children', ar: 'الأطفال' } },
  other: { id: 'other', icon: 'general', name: { en: 'Other', ar: 'أخرى' } },
};

/** The id of the merged Bridge item. Not a valid option id on purpose (it starts with "@"), so it can never clash with a real root. */
export const BRIDGE = '@bridge';

/** The two real roots behind the Bridge item, per side. */
export const BRIDGE_PARTS: Readonly<Record<ToothOptionSide, { abutment: string; pontic: string }>> = {
  findings: { abutment: 'abutment', pontic: 'pontic' },
  plan: { abutment: 'bridgeAbutment', pontic: 'bridgePontic' },
};

/** Which roots (and the Bridge) each group shows, in the order they are shown. */
const TABLE: Readonly<Record<ToothOptionSide, Readonly<Record<GroupId, readonly string[]>>>> = {
  findings: {
    prostho: ['crown', BRIDGE, 'missing', 'wear'],
    resto: ['caries', 'restoration', 'fractured', 'sensitive', 'discoloured', 'enamelDefect'],
    endo: ['pulp', 'rct'],
    perio: ['periodontal', 'recession', 'mobile'],
    implant: ['implant'],
    surgery: ['impacted', 'extraction', 'trauma'],
    ortho: ['malposition', 'appliance'],
    pedo: ['developmental'],
    other: ['other'],
  },
  plan: {
    prostho: ['crown', BRIDGE, 'veneer', 'onlay', 'postCore', 'denture', 'occlusalAdjust'],
    resto: ['restoration', 'fluoride', 'sealant', 'whitening', 'recontour'],
    endo: ['rct', 'retreatment', 'rootResection'],
    perio: ['scaling', 'perioSurgery', 'splint'],
    implant: ['implant'],
    surgery: ['extraction', 'exposure', 'lesionSurgery', 'replant'],
    // the tooth moves, then the whole-mouth groups of the one catalogue (Appliance system, Extraction pattern, ... Retention), each opening into its treatments
    ortho: ['orthoMove', ...MOUTH_ROOT_IDS],
    pedo: ['pulpotomy', 'ssc', 'spaceMaintainer'],
    other: ['observe', 'other'],
  },
};

/** The group a root is shown in (a root that is not listed is "Other"). The two parts of a bridge belong to Prosthodontics. */
export function groupOfRoot(side: ToothOptionSide, rootId: string): GroupId {
  const parts = BRIDGE_PARTS[side];
  if (rootId === parts.abutment || rootId === parts.pontic || rootId === BRIDGE) return 'prostho';
  for (const g of GROUP_IDS) if (TABLE[side][g].includes(rootId)) return g;
  return 'other';
}

/** The group of the case's specialty, or null when no group stands for it (oral medicine, TMD, sleep, a dentist's own template). */
export function groupOfSpecialty(specialtyId: string | undefined): GroupId | null {
  switch ((specialtyId ?? '').split('~')[0]) {
    case 'prostho':
    case 'fullrehab':
      return 'prostho';
    case 'resto':
    case 'cosmetic':
    case 'general':
      return 'resto';
    case 'endo':
      return 'endo';
    case 'perio':
      return 'perio';
    case 'implant':
      return 'implant';
    case 'surgery':
      return 'surgery';
    case 'ortho':
    case 'aligner':
      return 'ortho';
    case 'pedo':
      return 'pedo';
    default:
      return null;
  }
}

/** The groups in the order they are shown: the case's own first, then the fixed order. */
export function orderedGroups(marked: GroupId | null): GroupId[] {
  return marked ? [marked, ...GROUP_IDS.filter((g) => g !== marked)] : [...GROUP_IDS];
}

/** One thing a group shows: a real root, or the merged Bridge. */
export type GroupItem = { kind: 'root'; id: string } | { kind: 'bridge' };

/**
 * The items of one group. `rootIds` are the roots of the tree (in tree order), `shown` says whether a root may be offered (a retired or hidden
 * root is not, unless the tooth holds it). The Bridge appears when at least one of its two parts may be offered. "Other" also lists every root
 * the table does not know (the dentist's own), in tree order, before the "Other (note)" root.
 */
export function groupItems(side: ToothOptionSide, group: GroupId, rootIds: readonly string[], shown: (rootId: string) => boolean): GroupItem[] {
  const have = new Set(rootIds);
  const parts = BRIDGE_PARTS[side];
  const out: GroupItem[] = [];
  const listed = TABLE[side][group];
  const push = (id: string) => {
    if (id === BRIDGE) {
      if ((have.has(parts.abutment) && shown(parts.abutment)) || (have.has(parts.pontic) && shown(parts.pontic))) out.push({ kind: 'bridge' });
    } else if (have.has(id) && shown(id)) out.push({ kind: 'root', id });
  };
  if (group !== 'other') {
    listed.forEach(push);
    return out;
  }
  const known = new Set(GROUP_IDS.flatMap((g) => TABLE[side][g]));
  known.add(parts.abutment);
  known.add(parts.pontic);
  listed.filter((id) => id !== 'other').forEach(push);
  for (const id of rootIds) if (!known.has(id) && shown(id)) out.push({ kind: 'root', id });
  push('other');
  return out;
}

/** The key of an item in a list or a test: the root's id, or the Bridge's. */
export const itemKey = (i: GroupItem): string => (i.kind === 'bridge' ? BRIDGE : i.id);
