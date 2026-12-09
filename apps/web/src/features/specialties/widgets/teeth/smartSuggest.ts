/**
 * "Suggested for this tooth": what the treatment plan chart offers first, thought out from the FINDINGS recorded on the tooth. A plain rules
 * table (a finding, or its root, to the plan options a dentist usually plans for it), most specific rule first. Pure; no React, no storage.
 *
 * - One tooth: its findings, in the order they are listed, each through the most specific rule that knows it (a kind, else its root).
 * - Several teeth: only the suggestions that fit EVERY selected tooth (the same plan option comes out of each tooth's findings).
 * - A suggestion is skipped when the plan tree does not offer it (hidden, retired, unknown), or when the tooth already holds it (or a kind of it).
 * Nothing recorded on the tooth means no suggestion at all.
 */
import { ancestorsOf, type ToothOption, type ToothOptionTree } from '@casecapture/shared';
import { indexOf } from './optionIds';
import { planIdForFinding } from './planModel';
import { isPrimary, toothType } from './numbering';

/** Finding id (a kind, else its root) → the plan options to suggest, best first. A kind's rule wins over its root's. */
export const SUGGEST_RULES: Readonly<Record<string, readonly string[]>> = {
  'caries.deep': ['rct', 'restoration'],
  caries: ['restoration'],
  'restoration.defective': ['restoration.replace'],
  'restoration.lost': ['restoration.replace'],
  'restoration.overhang': ['restoration.replace'],
  pulp: ['rct'],
  'pulp.openApex': ['rct.apexification'],
  'pulp.reversible': ['rct.pulpCap', 'restoration'],
  'rct.inadequate': ['retreatment'],
  'rct.periapical': ['retreatment'],
  'rct.missedCanal': ['retreatment'],
  'rct.separated': ['retreatment.retrieval'],
  'rct.perforation': ['retreatment.perforationRepair'],
  rct: ['crown'],
  'crown.defective': ['crown'],
  'abutment.defective': ['bridgeAbutment'],
  'pontic.defective': ['bridgePontic'],
  'implant.periImplantitis': ['implant.periTreatment'],
  'implant.mucositis': ['implant.periTreatment'],
  'implant.failing': ['implant.removal'],
  'implant.notRestored': ['crown.implantSupported'],
  missing: ['implant', 'bridgePontic', 'denture'],
  impacted: ['extraction.surgical', 'exposure'],
  // "extraction" is worked out by `planIdForFinding` (the matching kind when the plan tree has it)
  'fractured.root': ['extraction'],
  'fractured.verticalRoot': ['extraction'],
  fractured: ['crown', 'restoration'],
  mobile: ['splint', 'scaling'],
  periodontal: ['scaling'],
  'periodontal.vertical': ['scaling', 'perioSurgery'],
  'periodontal.furcation': ['scaling', 'perioSurgery'],
  recession: ['perioSurgery.rootCoverage'],
  wear: ['crown', 'onlay'],
  discoloured: ['whitening'],
  'discoloured.nonVital': ['whitening.internal'],
  enamelDefect: ['fluoride', 'restoration'],
  malposition: ['orthoMove'],
  'developmental.retainedPrimary': ['extraction'],
  'developmental.supernumerary': ['extraction'],
  trauma: ['splint'],
  sensitive: ['fluoride.desensitising'],
};

/**
 * Rules that depend on WHICH tooth: an impacted permanent canine is usually brought into the arch (surgical exposure and bonding for orthodontic traction),
 * not taken out; extraction stays the second choice. Other impacted teeth (wisdom teeth) keep the table's rule.
 */
function toothRule(findingId: string, fdi: string | undefined): string[] | null {
  if (!fdi || isPrimary(fdi) || toothType(fdi) !== 'canine') return null;
  return ancestorsOf(findingId)[0] === 'impacted' ? ['exposure.bonding', 'exposure', 'extraction.surgical'] : null;
}

/** Suggestions that show as "New bridge" (the bridge part of a failed bridge), and nothing else. */
const NEW_BRIDGE_IDS: ReadonlySet<string> = new Set(['bridgeAbutment', 'bridgePontic']);

export interface PlanSuggestion {
  /** The plan option to apply. */
  id: string;
  /** The finding that led to it (its full id): the reason line names it. */
  because: string;
  /** Shown as "New bridge" instead of its own name. */
  newBridge: boolean;
}

/** The plan options one finding leads to: the most specific rule that knows it. */
function rulesFor(findingId: string, tree: ToothOptionTree, fdi?: string): string[] {
  const own = toothRule(findingId, fdi)?.filter((id) => planOffers(tree, id));
  if (own?.length) return own;
  for (const a of [...ancestorsOf(findingId)].reverse()) {
    if (a === 'extraction') {
      const id = planIdForFinding(findingId, tree);
      return id ? [id] : [];
    }
    const hit = SUGGEST_RULES[a];
    if (hit) return [...hit];
  }
  return [];
}

/** Does the plan tree offer this option? It must exist and neither it nor an ancestor may be retired. */
export function planOffers(tree: ToothOptionTree, id: string): boolean {
  const index = indexOf(tree.plan);
  return ancestorsOf(id).every((a) => {
    const n: ToothOption | undefined = index.get(a);
    return !!n && !n.retired;
  });
}

/** The suggestions for ONE tooth, before any filter on what the plan holds: best first, one per plan option. */
function forTooth(findings: readonly string[], tree: ToothOptionTree, fdi?: string): PlanSuggestion[] {
  const out: PlanSuggestion[] = [];
  const seen = new Set<string>();
  for (const f of findings) {
    for (const id of rulesFor(f, tree, fdi)) {
      if (seen.has(id) || !planOffers(tree, id)) continue;
      seen.add(id);
      out.push({ id, because: f, newBridge: NEW_BRIDGE_IDS.has(id) && (f.startsWith('abutment.') || f.startsWith('pontic.')) });
    }
  }
  return out;
}

export interface SuggestInput {
  /** The findings of each selected tooth (option ids), one list per tooth. */
  teeth: readonly (readonly string[])[];
  tree: ToothOptionTree;
  /** The plan options every selected tooth already holds. */
  held: readonly string[];
  /** The selected teeth (FDI), in the same order as `teeth`: some rules depend on the tooth (an impacted canine). */
  fdis?: readonly string[];
  /** How many chips at most (default 4). */
  limit?: number;
}

/** What to suggest for the selected teeth. Empty when nothing is recorded on one of them. */
export function suggestPlan({ teeth, tree, held, fdis, limit = 4 }: SuggestInput): PlanSuggestion[] {
  if (!teeth.length || teeth.some((f) => !f.length)) return [];
  const lists = teeth.map((f, i) => forTooth(f, tree, fdis?.[i]));
  const [first, ...rest] = lists;
  const covered = (id: string) => held.some((h) => h === id || h.startsWith(`${id}.`));
  return first!.filter((s) => !covered(s.id) && rest.every((l) => l.some((x) => x.id === s.id))).slice(0, limit);
}
