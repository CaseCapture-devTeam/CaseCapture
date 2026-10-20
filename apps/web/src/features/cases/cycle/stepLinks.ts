/**
 * Which PROBLEM each treatment step is for. Pure: it reads the case and what the plan already says, and never writes anything.
 *
 * A step is linked to problems from these places, in this order, and the first one that has an answer for the step wins:
 *  1. `stored`: the dentist said so (`journey.for`, see `setStepFor` in journey.ts): problem keys, or `['*']` for "the whole treatment";
 *  2. `plan`: a treatment chosen for a problem named this step (`problemPlans[problem].items[].step`, found again by its words in any stage, even when the step was reworded since: see `findStep`);
 *  3. `chart`: the planned-treatment chart made the step for a treatment that answers the problem, on teeth the problem is about (`CoverageRow.stepKeys`).
 * Nothing else is ever linked by itself. A step the app could only GUESS a problem for (`guessProblem`) stays unlinked until the dentist taps "Link".
 *
 * The dots: a problem that has a treatment or a linked step wears a colour from a short palette of tokens (`--pdot-1` .. `--pdot-8` in styles/index.css), by its place among those problems in
 * the problem list's order (`dotOrder`), so the same dot stands in front of the problem on Diagnose, Plan and the team page and under every step that is for it; any other problem wears a hollow ring.
 */
import type { CaseRecord } from '@/domain/types';
import { STEP_FOR_WHOLE, type JourneyView, type StepView } from '../journey';
import { parseProblemPlans } from '../problemPlans';
import { withRowLinks } from '../rowLinks';
import type { CoverageRow } from './coverage';
import { allPlanItems, findStep, holdsPhrase, tokensOf } from './otherPlan';

export type StepLinkSource = 'stored' | 'plan' | 'chart';

export interface StepLink {
  /** The problems (their point keys, as the coverage rows key them), in the problem list's order; `['*']` = the whole treatment. */
  keys: string[];
  source: StepLinkSource;
}

/** `<stageId>|<chipKey(text)>` -> what the step is for. A step with no entry is linked to nothing. */
export type StepLinks = Map<string, StepLink>;

/** The problems of the case, in their order: what a step can be for. A finding waits for no treatment, so no step is for it. */
export const problemRows = (rows: readonly CoverageRow[]): CoverageRow[] => rows.filter((r) => r.kind === 'problem');

/** The problem list's order: key -> place. */
export type ProblemOrder = ReadonlyMap<string, number>;

/**
 * The problem list's order as a lookup: every problem's key (and the older keys it was told by) -> its place (0-based). The dot colour and the order of the cards in "By problem"
 * both follow it, so adding a problem at the end never recolours the others.
 */
export function problemOrder(rows: readonly CoverageRow[]): ProblemOrder {
  const out = new Map<string, number>();
  problemRows(rows).forEach((r, i) => {
    out.set(r.key, i);
    for (const k of r.alsoKeys ?? []) if (!out.has(k)) out.set(k, i);
  });
  return out;
}

/**
 * The place each problem has among the problems that WEAR a colour: only a problem that has at least one treatment, or at least one step linked to it, gets one; the colours go to them in the problem
 * list's order, so a normal case never repeats a colour and a problem that still waits for its treatment is a plain hollow ring (see `Dot`). `links` are the steps' links (`stepProblems`); without
 * them only the treatments count. The same key of an older spelling reads the same place, like `problemOrder`.
 */
export function dotOrder(rows: readonly CoverageRow[], links?: StepLinks): ProblemOrder {
  const linked = new Set<string>();
  for (const l of links?.values() ?? []) for (const k of l.keys) linked.add(k);
  const out = new Map<string, number>();
  let n = 0;
  for (const r of problemRows(rows)) {
    const active = r.treatments.length > 0 || (r.otherPlans?.length ?? 0) > 0 || r.steps > 0 || linked.has(r.key) || (r.alsoKeys ?? []).some((k) => linked.has(k));
    if (!active) continue;
    out.set(r.key, n);
    for (const k of r.alsoKeys ?? []) if (!out.has(k)) out.set(k, n);
    n++;
  }
  return out;
}

/** How many dot colours there are (`--pdot-1` .. `--pdot-8`). A ninth problem starts again at the first. */
export const DOT_COLOURS = 8;

/** The colour number (1..8) of a problem, or null for a key that is no problem of the list (a finding has no dot). */
export function problemDot(key: string, order: ProblemOrder): number | null {
  const at = order.get(key);
  return at === undefined ? null : (at % DOT_COLOURS) + 1;
}

/** Look a problem up by any of its keys. */
function canonOf(rows: readonly CoverageRow[]): Map<string, CoverageRow> {
  const out = new Map<string, CoverageRow>();
  for (const r of problemRows(rows)) {
    out.set(r.key, r);
    for (const k of r.alsoKeys ?? []) if (!out.has(k)) out.set(k, r);
  }
  return out;
}

/**
 * What every step of the journey is for. `c` is the case (its own problem links, its journey), `view` its journey, `rows` the problems (`coverageOf(...).rows`).
 * Stored links that name a problem that is no longer in the list are ignored (a link is never destroyed, it just waits), and a step that names none that is still there reads as unlinked.
 */
export function stepProblems(c: Pick<CaseRecord, 'problemPlans' | 'journey'>, view: Pick<JourneyView, 'stages'>, rows: readonly CoverageRow[]): StepLinks {
  const out: StepLinks = new Map();
  const canon = canonOf(rows);
  if (!canon.size) {
    // no problem to be for: only "the whole treatment" can still be said
    for (const stage of view.stages) for (const step of stage.steps) if (step.forKeys?.includes(STEP_FOR_WHOLE)) out.set(`${stage.id}|${step.key}`, { keys: [STEP_FOR_WHOLE], source: 'stored' });
    return out;
  }
  const order = problemOrder(rows);
  const byOrder = (keys: Iterable<string>): string[] => [...new Set(keys)].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  // what is stored under a row that is no longer there (an option that used to be one row) is read as if it were already carried to the rows that hold its teeth
  const carried = withRowLinks(c, rows.flatMap((r) => (r.item ? [r.item] : [])));
  const stored = new Map<string, string[]>();
  for (const stage of view.stages) {
    for (const step of stage.steps) {
      const key = `${stage.id}|${step.key}`;
      const list = carried.journey?.for?.[key] ?? step.forKeys;
      if (list?.length) stored.set(key, list);
    }
  }

  // 2. a treatment chosen for a problem named this step
  const plan = new Map<string, Set<string>>();
  const everyItem = allPlanItems(carried.problemPlans);
  for (const [pointKey, p] of Object.entries(parseProblemPlans(carried.problemPlans) ?? {})) {
    const row = canon.get(pointKey);
    if (!row) continue;
    for (const item of p.items) {
      // found again by its words, even when the dentist has reworded the step since (one clear match only): an older case reads as linked without anything being written
      const at = findStep(view.stages, item, everyItem);
      if (!at) continue;
      const key = `${at.stage.id}|${at.step.key}`;
      (plan.get(key) ?? plan.set(key, new Set()).get(key)!).add(row.key);
    }
  }
  // 3. the planned-treatment chart made it for a treatment that answers the problem
  const chart = new Map<string, Set<string>>();
  for (const row of problemRows(rows)) for (const key of row.stepKeys ?? []) (chart.get(key) ?? chart.set(key, new Set()).get(key)!).add(row.key);

  for (const stage of view.stages) {
    for (const step of stage.steps) {
      const key = `${stage.id}|${step.key}`;
      const said = stored.get(key);
      if (said) {
        if (said.includes(STEP_FOR_WHOLE)) {
          out.set(key, { keys: [STEP_FOR_WHOLE], source: 'stored' });
          continue;
        }
        const live = byOrder(said.flatMap((k) => (canon.get(k) ? [canon.get(k)!.key] : [])));
        if (live.length) {
          out.set(key, { keys: live, source: 'stored' });
          continue;
        }
      }
      const fromPlan = plan.get(key);
      if (fromPlan?.size) {
        out.set(key, { keys: byOrder(fromPlan), source: 'plan' });
        continue;
      }
      const fromChart = chart.get(key);
      if (fromChart?.size) out.set(key, { keys: byOrder(fromChart), source: 'chart' });
    }
  }
  return out;
}

/** The step's key in the journey's maps. */
export const stepMarkKey = (stageId: string, step: Pick<StepView, 'key'>): string => `${stageId}|${step.key}`;

/* ------------------------------------------------------------------ the app's guess */

/** Words that say nothing about what a step is for (English and Arabic). */
const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'all', 'your', 'step', 'stage', 'one', 'two', 'per', 'any', 'new', 'old',
  'في', 'من', 'على', 'الى', 'عن', 'مع', 'ثم', 'كل', 'هذا', 'هذه', 'خطوه', 'مرحله',
]);

/** Arabic marks that change nothing about a word: the vowel signs, the stretch letter, and the several shapes of alef, yaa and haa. */
const normaliseWord = (w: string): string => {
  let x = w
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
  // the Arabic "the" in front of a word, and the plain English endings: "elastics" is "elastic", "crowding" is "crowd"
  if (/^[؀-ۿ]/.test(x)) {
    if (x.length > 4 && x.startsWith('ال')) x = x.slice(2);
  } else if (x.length > 5) x = x.replace(/(ing|ed|es|s)$/, '');
  else if (x.length > 4) x = x.replace(/s$/, '');
  return x;
};

/** The words of a text that can tell one thing from another: letters only, at least three of them, no stop word, no number, each once. */
export function wordsOf(...texts: ReadonlyArray<string | undefined>): Set<string> {
  const out = new Set<string>();
  for (const text of texts) {
    for (const raw of (text ?? '').split(/[^\p{L}\p{M}]+/u)) {
      const w = normaliseWord(raw);
      if (w.length >= 3 && !STOP.has(w)) out.add(w);
    }
  }
  return out;
}

export interface Guess {
  /** The problem's key. */
  key: string;
  /** How many words the step shares with the problem and its treatments. */
  score: number;
}

interface Ranked extends Guess {
  teeth: number;
  at: number;
}

/** Every problem that shares a word with the step, best first: most shared words, then the problem the step's teeth belong to, then the earlier one in the list. */
function rankProblems(step: { text: string; teeth?: readonly string[] }, rows: readonly CoverageRow[], say: (text: string) => string): Ranked[] {
  const mine = wordsOf(step.text, say(step.text));
  if (!mine.size) return [];
  const out: Ranked[] = [];
  problemRows(rows).forEach((r, at) => {
    const theirs = wordsOf(r.text, say(r.text), ...r.treatments, ...(r.otherPlans ?? []).flatMap((p) => [p.value, p.row]));
    let score = 0;
    for (const w of mine) if (theirs.has(w)) score++;
    if (!score) return;
    out.push({ key: r.key, score, teeth: (step.teeth ?? []).filter((f) => r.teeth.includes(f)).length, at });
  });
  return out.sort((a, b) => b.score - a.score || b.teeth - a.teeth || a.at - b.at);
}

/**
 * The problem a step most likely answers: the one whose words (its text and its planned treatments' words) share the most with the step's words, `at least one`. A tie goes to the problem the
 * step's teeth belong to, then to the one earlier in the list. null when no problem shares a word: the box then simply asks. `say` prints stored words in the language in use (both are compared).
 */
export function guessProblem(step: { text: string; teeth?: readonly string[] }, rows: readonly CoverageRow[], say: (text: string) => string = (t) => t): Guess | null {
  const best = rankProblems(step, rows, say)[0];
  return best ? { key: best.key, score: best.score } : null;
}

/**
 * The problems the window "What is this step for?" puts first: those a treatment chosen for them is this step (its words are the treatment's, or hold them as a phrase), then those that share the
 * most words with the step (the same scoring as the asking box's guess). Each problem once, best first; empty when nothing fits.
 */
export function suggestProblems(step: { text: string; teeth?: readonly string[] }, rows: readonly CoverageRow[], say: (text: string) => string = (t) => t): string[] {
  const words = [tokensOf(step.text), tokensOf(say(step.text))];
  const chosen = new Set(
    problemRows(rows)
      .filter((r) => (r.otherPlans ?? []).some((p) => [p.value, say(p.value)].some((v) => tokensOf(v).length > 0 && words.some((w) => holdsPhrase(w, tokensOf(v))))))
      .map((r) => r.key),
  );
  const ranked = rankProblems(step, rows, say).map((r) => r.key);
  return [...new Set([...problemRows(rows).filter((r) => chosen.has(r.key)).map((r) => r.key), ...ranked])];
}

/* ------------------------------------------------------------------ By problem */

export interface ProblemGroupStep {
  stageId: string;
  stageTitle: string;
  step: StepView;
  /** The other problems the step is also for ("also in …"), in list order. */
  also: string[];
}

export interface ProblemGroup {
  /** The problem's key; `''` is "Not linked yet" and `'*'` is "The whole treatment". */
  key: string;
  row: CoverageRow | null;
  steps: ProblemGroupStep[];
  done: number;
  total: number;
}

/**
 * "By problem": one group for each problem (in the problem list's order) with the steps that are for it; a step for two problems is in both groups and says "also in" the other one. After the problems:
 * "The whole treatment" (the steps said to be for all of it) and "Not linked yet" (every step no problem is known for). A problem no step is for is not listed (nothing to show), except that the steps of
 * a problem that has none are simply absent. Steps keep their order in the journey.
 */
export function groupByProblem(view: Pick<JourneyView, 'stages'>, links: StepLinks, rows: readonly CoverageRow[]): ProblemGroup[] {
  const problems = problemRows(rows);
  const groups = new Map<string, ProblemGroup>(problems.map((r) => [r.key, { key: r.key, row: r, steps: [], done: 0, total: 0 }]));
  const whole: ProblemGroup = { key: STEP_FOR_WHOLE, row: null, steps: [], done: 0, total: 0 };
  const loose: ProblemGroup = { key: '', row: null, steps: [], done: 0, total: 0 };
  const add = (g: ProblemGroup, entry: ProblemGroupStep) => {
    g.steps.push(entry);
    g.total++;
    if (entry.step.status !== 'planned') g.done++;
  };
  for (const stage of view.stages) {
    for (const step of stage.steps) {
      const link = links.get(`${stage.id}|${step.key}`);
      const base = { stageId: stage.id, stageTitle: stage.title, step };
      if (!link) add(loose, { ...base, also: [] });
      else if (link.keys.includes(STEP_FOR_WHOLE)) add(whole, { ...base, also: [] });
      else for (const key of link.keys) add(groups.get(key) ?? loose, { ...base, also: link.keys.filter((k) => k !== key) });
    }
  }
  return [...groups.values(), whole, loose].filter((g) => g.steps.length > 0);
}
