/**
 * WHICH recorded items are KEY findings (the few important ones that go on the cover and the first slide), as opposed to the problem list, which holds
 * everything recorded. Pure; no React, no storage. The rules, in the order they are applied (the highest rank of all that apply wins):
 *
 *  (a) the SEVERITY TABLE below: an option id (or the whole branch under it) with a rank from 0 to 100. The most specific entry wins (`caries.deep` over `caries`).
 *      Rank 90 and up is "severe": the key finding is flagged red. Rank 60 up to 89 is "important". Below 60 an option is never key by itself.
 *  (b) an option the table does not list that leads to a MAJOR treatment (the plan suggestions of `smartSuggest.ts`: root canal, retreatment, extraction, implant, bridge,
 *      gum surgery) gets rank 60. A row of the table is the last word, so "slight mobility" stays a plain record.
 *  (c) a finding a clinical tool proposes for the key findings (the tool says so itself): rank 70, or 92 (red) when the tool flags it.
 *  (d) the dentist's own taught choice: an option he starred before ("on") is lifted to at least rank 65 plus a nudge so it wins a tie; one he took out ("off")
 *      is never key by itself again. A choice made by hand IN THIS CASE (the star) beats all of it and is never dropped.
 *
 * At most `AUTO_KEY_MAX` (5) key findings are chosen by the rules per case, highest rank first (a tie goes to the item recorded first). The owner's review
 * document is generated from `SEVERITY_TABLE`: keep one line of `why` per row, in plain words.
 */
import { ancestorsOf, rootOf } from '@casecapture/shared';
import { SUGGEST_RULES } from '../../specialties/widgets/teeth/smartSuggest';

export const KEY_THRESHOLD = 60;
export const SEVERE_FROM = 90;
export const AUTO_KEY_MAX = 5;

export interface SeverityRow {
  /** An option id of the findings tree; the rank applies to it and to everything under it unless a more specific row says otherwise. */
  id: string;
  rank: number;
  /** Plain words for the owner's review. */
  why: string;
}

/** The severity table. Anything not listed here (and not a major treatment) is recorded in the problem list only. */
export const SEVERITY_TABLE: readonly SeverityRow[] = [
  // ---- pulp and periapical: anything under "pulp" is key, the infected ones are red
  { id: 'pulp', rank: 80, why: 'Any pulp or periapical disease.' },
  { id: 'pulp.acuteAbscess', rank: 99, why: 'Acute abscess: urgent.' },
  { id: 'pulp.sinusTract', rank: 97, why: 'Sinus tract: a chronic infection draining.' },
  { id: 'pulp.necrosis', rank: 95, why: 'Dead pulp.' },
  { id: 'pulp.apicalPeriodontitis', rank: 95, why: 'Apical periodontitis.' },
  { id: 'pulp.irreversible', rank: 93, why: 'Irreversible pulpitis.' },
  // ---- caries and restorations
  { id: 'caries.deep', rank: 85, why: 'Deep caries, close to the pulp.' },
  { id: 'rct.periapical', rank: 96, why: 'Root canal treated tooth with a lesion at the root tip.' },
  { id: 'rct.perforation', rank: 90, why: 'A perforation in a root canal treated tooth.' },
  { id: 'rct.inadequate', rank: 78, why: 'An inadequate root filling.' },
  { id: 'rct.missedCanal', rank: 78, why: 'A missed canal.' },
  { id: 'rct.separated', rank: 76, why: 'A separated instrument.' },
  { id: 'crown.defective', rank: 72, why: 'A defective crown.' },
  { id: 'abutment.defective', rank: 78, why: 'A defective bridge abutment: the bridge is at risk.' },
  { id: 'pontic.defective', rank: 70, why: 'A defective bridge pontic.' },
  { id: 'restoration.defective', rank: 62, why: 'A defective filling.' },
  { id: 'restoration.lost', rank: 62, why: 'A lost filling.' },
  // ---- fractures
  { id: 'fractured', rank: 64, why: 'A fractured tooth.' },
  { id: 'fractured.crown.noPulp', rank: 70, why: 'A crown fracture without pulp exposure.' },
  { id: 'fractured.crown.pulp', rank: 97, why: 'A crown fracture with the pulp exposed.' },
  { id: 'fractured.enamel', rank: 40, why: 'A small enamel chip: recorded, not key.' },
  { id: 'fractured.cusp', rank: 66, why: 'A fractured cusp.' },
  { id: 'fractured.cracked', rank: 66, why: 'A cracked tooth.' },
  { id: 'fractured.root', rank: 96, why: 'A root fracture.' },
  { id: 'fractured.verticalRoot', rank: 98, why: 'A vertical root fracture: usually hopeless.' },
  // ---- implants
  { id: 'implant.failing', rank: 96, why: 'A failing implant.' },
  { id: 'implant.periImplantitis', rank: 92, why: 'Peri-implantitis: bone loss around an implant.' },
  { id: 'implant.mucositis', rank: 66, why: 'Peri-implant mucositis.' },
  // ---- teeth that will not stay, or cannot come in
  { id: 'impacted', rank: 75, why: 'An impacted tooth.' },
  { id: 'impacted.pericoronitis', rank: 90, why: 'An impacted tooth with pericoronitis.' },
  { id: 'extraction', rank: 85, why: 'An extraction is planned.' },
  { id: 'mobile', rank: 62, why: 'A mobile tooth.' },
  { id: 'mobile.grade1', rank: 40, why: 'Slight mobility: recorded, not key.' },
  { id: 'mobile.grade2', rank: 72, why: 'Mobility grade 2.' },
  { id: 'mobile.grade3', rank: 92, why: 'Mobility grade 3: the tooth is nearly lost.' },
  // ---- gums and bone
  { id: 'periodontal', rank: 62, why: 'Periodontal disease.' },
  { id: 'periodontal.pocket6', rank: 80, why: 'Deep pockets of 6 mm or more.' },
  { id: 'periodontal.vertical', rank: 90, why: 'Vertical bone loss.' },
  { id: 'periodontal.furcation', rank: 80, why: 'Furcation involvement.' },
  { id: 'periodontal.furcation.grade3', rank: 93, why: 'Furcation grade 3: through and through.' },
  { id: 'periodontal.abscess', rank: 95, why: 'A periodontal abscess.' },
  { id: 'recession.class1', rank: 40, why: 'Mild gum recession: recorded, not key.' },
  { id: 'recession.class3', rank: 66, why: 'Gum recession class 3.' },
  { id: 'recession.class2', rank: 60, why: 'Gum recession class 2.' },
  // ---- trauma
  { id: 'trauma', rank: 85, why: 'Trauma to a tooth.' },
  { id: 'trauma.concussion', rank: 62, why: 'A concussion: no movement, tender.' },
  { id: 'trauma.subluxation', rank: 80, why: 'A subluxation.' },
  { id: 'trauma.lateral', rank: 90, why: 'A lateral luxation.' },
  { id: 'trauma.extrusion', rank: 90, why: 'An extrusion.' },
  { id: 'trauma.intrusion', rank: 94, why: 'An intrusion.' },
  { id: 'trauma.avulsion', rank: 96, why: 'A knocked-out tooth.' },
];

const SEVERITY_BY_ID: ReadonlyMap<string, SeverityRow> = new Map(SEVERITY_TABLE.map((r) => [r.id, r]));

/** The plan roots a finding can lead to that count as a MAJOR treatment. */
export const MAJOR_TREATMENT_ROOTS: ReadonlySet<string> = new Set(['rct', 'retreatment', 'extraction', 'implant', 'bridgeAbutment', 'bridgePontic', 'perioSurgery']);
/** The rank of an item that only leads to a major treatment. */
export const MAJOR_RANK = 60;
/** The rank of a finding a clinical tool proposes for the key findings, and of one it flags. */
export const TOOL_RANK = 70;
export const TOOL_FLAGGED_RANK = 92;
/** An option the dentist taught as key: at least this rank, plus a nudge so it wins a tie against the same rank. */
export const TAUGHT_RANK = 65;
const TAUGHT_NUDGE = 0.5;

export type KeyWhy = 'severity' | 'major' | 'tool' | 'taught' | 'none';

export interface KeyRank {
  rank: number;
  /** Red in the key findings. */
  flag: boolean;
  why: KeyWhy;
  /** The dentist took this option out of the key findings in the past: never key by itself. */
  blocked: boolean;
}

/** The most specific severity row that covers this option id. */
export function severityOf(optionId: string): SeverityRow | undefined {
  for (const a of [...ancestorsOf(optionId)].reverse()) {
    const hit = SEVERITY_BY_ID.get(a);
    if (hit) return hit;
  }
  return undefined;
}

/** Does this finding lead to a major treatment by the plan suggestions (`SUGGEST_RULES`)? Uses the most specific rule, exactly as the plan chart does. */
export function leadsToMajor(optionId: string): boolean {
  for (const a of [...ancestorsOf(optionId)].reverse()) {
    if (a === 'extraction') return true; // a planned extraction is itself the major treatment
    const hit = SUGGEST_RULES[a];
    if (hit) return hit.some((planId) => MAJOR_TREATMENT_ROOTS.has(rootOf(planId)));
  }
  return false;
}

/** Rules (a), (b) and (d) for a tooth-chart option. `taught` is what the dentist taught for this option, if anything. */
export function toothKeyRank(optionId: string, taught?: 'on' | 'off'): KeyRank {
  const sev = severityOf(optionId);
  let rank = sev?.rank ?? 0;
  let why: KeyWhy = sev ? 'severity' : 'none';
  // a row of the table is the last word ("slight mobility" stays a plain record even though mobility can lead to a splint); only an option the table does not know is lifted
  if (!sev && leadsToMajor(optionId)) {
    rank = MAJOR_RANK;
    why = 'major';
  }
  if (taught === 'on' && rank < TAUGHT_RANK) {
    rank = TAUGHT_RANK;
    why = 'taught';
  }
  if (taught === 'on') rank += TAUGHT_NUDGE;
  return { rank, flag: rank >= SEVERE_FROM, why, blocked: taught === 'off' };
}

/** Rule (c) for a finding a clinical tool proposes for the key findings. */
export function toolKeyRank(flagged: boolean, taught?: 'on' | 'off'): KeyRank {
  const base = flagged ? TOOL_FLAGGED_RANK : TOOL_RANK;
  return { rank: base + (taught === 'on' ? TAUGHT_NUDGE : 0), flag: base >= SEVERE_FROM, why: 'tool', blocked: taught === 'off' };
}

export interface KeyCandidate {
  /** Any stable reference to the item. */
  ref: string;
  rank: KeyRank;
  /** Where the item came in the records (lower = earlier): the tie-break. */
  order: number;
}

/** The items the rules choose as key: rank at least {@link KEY_THRESHOLD}, not blocked, the best {@link AUTO_KEY_MAX} (a tie goes to the one recorded first). */
export function pickAutoKeys(candidates: readonly KeyCandidate[]): Set<string> {
  return new Set(
    candidates
      .filter((x) => !x.rank.blocked && x.rank.rank >= KEY_THRESHOLD)
      .sort((a, b) => b.rank.rank - a.rank.rank || a.order - b.order)
      .slice(0, AUTO_KEY_MAX)
      .map((x) => x.ref),
  );
}
