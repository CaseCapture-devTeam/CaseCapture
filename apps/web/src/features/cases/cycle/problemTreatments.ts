/**
 * The usual treatments for the common problems that are NOT tied to a tooth, per specialty: the starter list "Suggested for this problem" falls back on after the dentist's own
 * habits (see `otherPlan.ts`). Each entry is the problem's words (a problem matches when its text contains one of them, any case) and 2 to 4 treatments, each a plan row of the
 * specialty and one of that row's presets. A treatment whose row or preset the specialty (or the dentist's template) no longer has is left out when the list is shown.
 * Orthodontics first; the owner reviews the list in docs/problem-treatments-review.md.
 */
export type StarterPick = readonly [row: string, value: string];

export interface StarterProblem {
  /** Lower-case words; the problem matches when its text contains any of them. */
  match: readonly string[];
  picks: readonly StarterPick[];
}

const ORTHO: readonly StarterProblem[] = [
  { match: ['increased overjet', 'increased oj'], picks: [['Extractions', 'Upper 4s only'], ['Anchorage', 'Maximum'], ['Anchorage', 'TAD / miniscrew']] },
  { match: ['increased overbite', 'deep bite'], picks: [['Special procedure', 'Miniscrew'], ['Appliance', 'MBT']] },
  { match: ['anterior open bite', 'open bite'], picks: [['Special procedure', 'Miniscrew'], ['Special procedure', 'TPA'], ['Appliance', 'Clear aligners']] },
  { match: ['anterior crossbite'], picks: [['Appliance', 'Clear aligners'], ['Appliance', 'MBT']] },
  { match: ['posterior crossbite'], picks: [['Special procedure', 'Rapid Maxillary Expansion'], ['Special procedure', 'Quad Helix']] },
  { match: ['upper crowding'], picks: [['Extractions', 'Non-extraction'], ['Extractions', 'UR4 / UL4 / LR4 / LL4'], ['Appliance', 'Self-ligating']] },
  { match: ['lower crowding'], picks: [['Extractions', 'Non-extraction'], ['Extractions', 'UR4 / UL4 / LR4 / LL4'], ['Special procedure', 'Lip bumper']] },
  { match: ['crowding'], picks: [['Extractions', 'Non-extraction'], ['Extractions', 'UR4 / UL4 / LR4 / LL4'], ['Appliance', 'Self-ligating']] },
  { match: ['spacing'], picks: [['Appliance', 'Clear aligners'], ['Additional dental TTT', 'Composite build-up'], ['Retention', 'Fixed bonded retainer']] },
  { match: ['midline shift'], picks: [['Extractions', 'Therapeutic extraction'], ['Anchorage', 'TAD / miniscrew'], ['Appliance', 'MBT']] },
  { match: ['impacted canine'], picks: [['Special procedure', 'Surgical exposure'], ['Anchorage', 'TAD / miniscrew']] },
  { match: ['palatally positioned'], picks: [['Appliance', 'Roth'], ['Anchorage', 'Minimum']] },
  { match: ['gummy smile'], picks: [['Additional dental TTT', 'Perio referral'], ['Special procedure', 'Miniscrew']] },
  { match: ['convex profile'], picks: [['Extractions', 'UR4 / UL4 / LR4 / LL4'], ['Anchorage', 'Maximum']] },
  { match: ['concave profile'], picks: [['Special procedure', 'Rapid Maxillary Expansion'], ['Extractions', 'Non-extraction']] },
  { match: ['incompetent lips'], picks: [['Extractions', 'Upper 4s only'], ['Anchorage', 'Maximum']] },
  { match: ['lip trap'], picks: [['Extractions', 'Upper 4s only'], ['Special procedure', 'Lip bumper']] },
  { match: ['class ii skeletal'], picks: [['Anchorage', 'Headgear'], ['Anchorage', 'TAD / miniscrew']] },
  { match: ['class iii skeletal'], picks: [['Special procedure', 'Rapid Maxillary Expansion'], ['Appliance', 'MBT']] },
  { match: ['maxillary deficiency'], picks: [['Special procedure', 'Rapid Maxillary Expansion'], ['Special procedure', 'Quad Helix']] },
  { match: ['mandibular prognathism'], picks: [['Extractions', 'Therapeutic extraction'], ['Appliance', 'MBT']] },
  { match: ['increased fma'], picks: [['Anchorage', 'TAD / miniscrew'], ['Special procedure', 'Miniscrew']] },
  { match: ['digit-sucking', 'digit sucking', 'tongue thrust'], picks: [['Special procedure', 'Quad Helix']] },
  { match: ['active caries'], picks: [['Additional dental TTT', 'Restorative referral'], ['Additional dental TTT', 'Composite build-up']] },
  { match: ['poor oral hygiene', 'gingivitis'], picks: [['Additional dental TTT', 'Perio referral']] },
];

/** The starter lists, by specialty id. */
export const STARTER_TREATMENTS: Readonly<Record<string, readonly StarterProblem[]>> = { ortho: ORTHO };

/** The starter treatments for a problem's words: every entry that matches, the most specific first (the longest matching words), each treatment once. */
export function starterFor(specialty: string, problem: string): StarterPick[] {
  const text = problem.trim().toLowerCase();
  if (!text) return [];
  const hits = (STARTER_TREATMENTS[specialty] ?? [])
    .map((e) => ({ e, len: Math.max(0, ...e.match.filter((m) => text.includes(m)).map((m) => m.length)) }))
    .filter((h) => h.len > 0)
    .sort((a, b) => b.len - a.len);
  const out: StarterPick[] = [];
  for (const { e } of hits) for (const p of e.picks) if (!out.some((x) => x[0] === p[0] && x[1] === p[1])) out.push(p);
  return out;
}
