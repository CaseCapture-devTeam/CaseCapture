/**
 * Treatments for the problems that are NOT tied to a tooth ("Increased overjet", "Gummy smile"), as pure functions over a case: choosing one writes what a treatment chosen at a
 * tooth writes (its line in the plan row it belongs to, its step in a stage, a reason on request) and remembers which problem it is for (`problemPlans`, see problemPlans.ts).
 * One problem takes several treatments. No React, no storage, no clock: the editor wrappers are in `otherPlanActions.ts`, the pop-up in `OtherPlanDialog.tsx`.
 */
import type { CaseRecord, ProblemPlanItem } from '@/domain/types';
import { justifyKey } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { matchPlanRow } from '@/features/templates/identity';
import { chipKey, sameChip } from '@/lib/chipAlias';
import { eqi, uid } from '@/lib/text';
import { problemPicks } from '@/features/learning/engine';
import { addStepFor, deriveJourney, markKey, setStepFor, stagePresets, stepForOf, writeJourney, type StageView, type StepView } from '../journey';
import { addTextStep, isClosed, matchStage, withoutStep } from '../planSteps';
import { joinReasons } from '../justifyText';
import { itemsOf, itemsOfAny, parseProblemPlans, setProblemItems, usedByOther } from '../problemPlans';
import { starterFor, type Growth, type ProblemRef } from './problemTreatments';

/** One treatment of a plan row: the row's label and the treatment's words. */
export interface OtherPick {
  row: string;
  value: string;
}

export const samePick = (a: OtherPick, b: OtherPick): boolean => sameChip(a.row, b.row) && sameChip(a.value, b.value);

/* ------------------------------ where the step is ------------------------------ */

/** The step a treatment made, wherever it sits now (a step moved to another stage with a counter in its words is still found). */
export function locateStep(stages: readonly StageView[], item: Pick<ProblemPlanItem, 'step'>): { stage: StageView; step: StepView } | undefined {
  if (!item.step) return undefined;
  const key = chipKey(item.step);
  for (const stage of stages) {
    const step = stage.steps.find((x) => x.key === key);
    if (step) return { stage, step };
  }
  for (const stage of stages) {
    const step = stage.steps.find((x) => x.key.startsWith(`${key} (`));
    if (step) return { stage, step };
  }
  return undefined;
}

/** The words of a text as lower-case tokens (letters and digits), the way chips are compared. */
export const tokensOf = (text: string): string[] => chipKey(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Words that turn the phrase after them round ("Non-extraction" is not "Extraction", "No need for extraction" neither). */
const NEGATORS: ReadonlySet<string> = new Set(['no', 'non', 'not', 'without', 'never', 'avoid', 'لا', 'بدون', 'بلا', 'دون', 'عدم', 'غير']);

/**
 * Do the tokens `hay` hold the tokens `needle` as one phrase, whole words in a row? A phrase with a negator in the one or two words just before it ("non extraction", "no need for extraction") is the opposite of
 * the needle, so it does not count (unless the needle itself starts with that negator).
 */
export function holdsPhrase(hay: readonly string[], needle: readonly string[]): boolean {
  const own = needle.length > 0 && NEGATORS.has(needle[0]!);
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (!needle.every((w, j) => hay[i + j] === w)) continue;
    if (!own && (NEGATORS.has(hay[i - 1] ?? '') || NEGATORS.has(hay[i - 2] ?? ''))) continue;
    return true;
  }
  return false;
}

/** Every treatment of every problem (a step another treatment names word for word is that treatment's, see `findStep`). */
export const allPlanItems = (pp: unknown): ProblemPlanItem[] => Object.values(parseProblemPlans(pp) ?? {}).flatMap((p) => p.items);

/**
 * The step a treatment made, even when its words have changed since ('Bolton IPR' became 'Bolton IPR for lowers'): the exact step first (see `locateStep`); else the ONE step of the journey whose
 * words start with the treatment's words, or hold them as a whole-word phrase. Two such steps, or a step another treatment names word for word (`others`), mean no answer: a guess is never a link.
 */
export function findStep(stages: readonly StageView[], item: Pick<ProblemPlanItem, 'step'>, others: ReadonlyArray<Pick<ProblemPlanItem, 'step'>> = []): { stage: StageView; step: StepView } | undefined {
  const exact = locateStep(stages, item);
  if (exact || !item.step) return exact;
  const words = tokensOf(item.step);
  if (!words.length) return undefined;
  const theirs = others.flatMap((o) => (o.step && o !== item ? [chipKey(o.step)] : []));
  const named = (key: string) => theirs.some((k) => key === k || key.startsWith(`${k} (`));
  const found: Array<{ stage: StageView; step: StepView }> = [];
  for (const stage of stages) {
    for (const step of stage.steps) if (!named(step.key) && holdsPhrase(tokensOf(step.text), words)) found.push({ stage, step });
  }
  return found.length === 1 ? found[0] : undefined;
}

/** The stage a treatment's step is best suggested for: the stage whose title or preset steps share its words, else a guess by position (`sure: false`). */
export function defaultStage(stages: readonly StageView[], sp: Pick<Specialty, 'steps'>, specialtyOf: (id: string) => Pick<Specialty, 'steps'>, pick: OtherPick): { stage: StageView; sure: boolean } | undefined {
  return matchStage(stages, 'other', [pick.value, pick.row], (stage) => stagePresets(stage, sp, specialtyOf));
}

/* ------------------------------ writing ------------------------------ */

/**
 * The treatment `pick` chosen for the problem `key`, its step going into `stageId`. The line goes into its plan row once (a value already there is not added again), the step is
 * made like a tooth's (nothing merges into an existing step; the same treatment already open for another problem is that step), and the problem remembers the link.
 * `guess`: the stage is only the app's guess ("check stage"). The same case when the problem has it already.
 */
export function chooseOther(c: CaseRecord, sp: Pick<Specialty, 'steps'>, key: string, pick: OtherPick, how: { stageId: string; guess: boolean; at: number; about?: { label?: string; group?: string } }): CaseRecord {
  const have = itemsOf(c.problemPlans, key);
  if (have.some((i) => samePick(i, pick))) return c;
  const written = writeTreatment(c, sp, pick, how);
  const out: CaseRecord = { ...written.c, problemPlans: setProblemItems(c.problemPlans, key, [...have, written.item], how.at, how.about) };
  // the step this choice made (or the one it shares with another problem) is for this problem: said straight away, so it shows under the problem without waiting for anybody
  const at = locateStep(deriveJourney(out, sp).stages, written.item);
  if (at) writeJourney(out, addStepFor(out.journey, at.stage.id, at.step.text, key));
  return out;
}

/**
 * The plan line of the treatment `pick` (once: a value already in its row is not added again) and its step, made like a tooth's, with no problem remembering it. `item` is what a
 * problem would keep as its link. This is also what a WHOLE-MOUTH treatment chosen from a tooth's pop-up writes when no problem is named.
 */
export function writeTreatment(c: CaseRecord, sp: Pick<Specialty, 'steps'>, pick: OtherPick, how: { stageId: string; guess: boolean }): { c: CaseRecord; item: ProblemPlanItem } {
  const plan = c.plan.map((r) => ({ ...r, values: [...r.values] }));
  let row = matchPlanRow(plan, pick.row);
  if (!row) {
    row = { id: uid(6), label: pick.row, values: [] };
    plan.push(row);
  }
  const written = row.values.find((v) => sameChip(v, pick.value)) ?? pick.value.trim();
  if (!row.values.some((v) => sameChip(v, written))) row.values.push(written);
  let next: CaseRecord = { ...c, plan };
  const made = addTextStep(next, sp, how.stageId, written);
  if (made) next = made.c;
  // the same treatment already open for another problem is that step: no new step, so no new guess either
  const reused = !!made && made.c === next && !!locateStep(deriveJourney(c, sp).stages, { step: made.text });
  const item: ProblemPlanItem = { row: row.label, value: written, ...(made ? { step: made.text } : {}), ...(made && how.guess && !reused ? { guess: true as const } : {}) };
  return { c: next, item };
}

/**
 * A problem told by several keys (a reading it joined, the chip it was before a tool wrote it) keeps its treatments under ONE key: the older keys' treatments move to `key` (each once)
 * and their lists are emptied (an emptied list stays as a note, so the move travels to the other devices). The same case when there is nothing to move.
 */
export function foldOther(c: CaseRecord, key: string, also: readonly string[] | undefined, at: number): CaseRecord {
  const parsed = parseProblemPlans(c.problemPlans);
  const moving = (also ?? []).filter((k) => k !== key && (parsed?.[k]?.items.length ?? 0) > 0);
  if (!moving.length) return c;
  let pp = c.problemPlans;
  const items = [...itemsOf(pp, key)];
  for (const k of moving) {
    for (const i of itemsOf(pp, k)) if (!items.some((x) => samePick(x, i))) items.push(i);
    pp = setProblemItems(pp, k, [], at);
  }
  return { ...c, problemPlans: setProblemItems(pp, key, items, at) };
}

/**
 * The problem no longer has this treatment. `orphan`: no other problem uses its plan line, so the line (and its step) could go too. The same case when the problem had not chosen it.
 * A LINK to a step that already existed (`item.link`) never orphans anything (nothing was written for it); with `sp` the problem also stops being said to be what that step is for.
 */
export function unchooseOther(c: CaseRecord, key: string, pick: OtherPick, at: number, sp?: Pick<Specialty, 'steps'>): { c: CaseRecord; orphan: boolean; item?: ProblemPlanItem } {
  const have = itemsOf(c.problemPlans, key);
  const item = have.find((i) => samePick(i, pick));
  if (!item) return { c, orphan: false };
  const problemPlans = setProblemItems(c.problemPlans, key, have.filter((i) => i !== item), at);
  let out: CaseRecord = { ...c, problemPlans };
  if (item.link && sp) out = withoutStepFor(out, sp, item, key, have);
  return { c: out, orphan: !item.link && !usedByOther(problemPlans, item.row, item.value, key), item };
}

/** The problem `key` is no longer said to be what the step of `item` is for (the step stays). The same case when the step is not found or did not name it. */
function withoutStepFor(c: CaseRecord, sp: Pick<Specialty, 'steps'>, item: Pick<ProblemPlanItem, 'step'>, key: string, others: readonly ProblemPlanItem[]): CaseRecord {
  const at = findStep(deriveJourney(c, sp).stages, item, [...allPlanItems(c.problemPlans), ...others]);
  if (!at) return c;
  const mark = markKey(at.stage.id, at.step.text);
  const said = stepForOf(c.journey, mark);
  if (!said?.includes(key)) return c;
  const rest = said.filter((k) => k !== key);
  const next = { ...c };
  writeJourney(next, setStepFor(c.journey, at.stage.id, at.step.text, rest.length ? rest : null));
  return next;
}

/**
 * "Treated by steps already planned": the step `ref` (a step the case already has) is what answers the problem `key`, so the problem counts as planned and the step is for it too. Nothing new is
 * written to the plan or the journey: no plan line, no step. The problem keeps a LINK (`problemPlans`, `link: true`) that names the same plan line as the step's own treatment when another problem
 * has one (so a plan line is still one line for several problems), else the step's words under `rowLabel`. The same case when the step is not found or the problem is linked to it already.
 */
export function linkStepToProblem(c: CaseRecord, sp: Pick<Specialty, 'steps'>, key: string, ref: { stageId: string; text: string }, how: { at: number; rowLabel: string; about?: { label?: string; group?: string } }): CaseRecord {
  const stages = deriveJourney(c, sp).stages;
  const stage = stages.find((s) => s.id === ref.stageId);
  const step = stage?.steps.find((x) => x.key === chipKey(ref.text));
  if (!stage || !step) return c;
  const all = allPlanItems(c.problemPlans);
  const have = itemsOf(c.problemPlans, key);
  // the plan line another problem already has for this very step: this problem shares it
  const lent = all.find((i) => {
    const at = findStep(stages, i, all);
    return at?.stage.id === stage.id && at.step.key === step.key;
  });
  const item: ProblemPlanItem = { row: lent?.row ?? how.rowLabel, value: lent?.value ?? step.text, step: lent?.step ?? step.text, link: true };
  let out = c;
  if (!have.some((i) => samePick(i, item))) out = { ...c, problemPlans: setProblemItems(c.problemPlans, key, [...have, item], how.at, how.about) };
  const next = { ...out };
  writeJourney(next, addStepFor(next.journey, stage.id, step.text, key));
  return JSON.stringify(next.journey) === JSON.stringify(c.journey) && out === c ? c : next;
}

/** The opposite of `linkStepToProblem`: the link to this step comes off the problem (a treatment the problem chose itself for the step stays). The same case when there was no such link. */
export function unlinkStepFromProblem(c: CaseRecord, sp: Pick<Specialty, 'steps'>, key: string, ref: { stageId: string; text: string }, at: number): CaseRecord {
  const stages = deriveJourney(c, sp).stages;
  const all = allPlanItems(c.problemPlans);
  const have = itemsOf(c.problemPlans, key);
  const mine = have.filter((i) => {
    if (!i.link) return false;
    const hit = findStep(stages, i, all);
    return hit?.stage.id === ref.stageId && hit.step.key === chipKey(ref.text);
  });
  if (!mine.length) return c;
  let out: CaseRecord = { ...c, problemPlans: setProblemItems(c.problemPlans, key, have.filter((i) => !mine.includes(i)), at) };
  out = withoutStepFor(out, sp, mine[0]!, key, mine);
  return out;
}

/**
 * The plan line of a treatment comes out of the plan (with its reason), and its step too when the step is still as the app made it: open, no photo. A line that another problem
 * still uses stays. The same case when there is nothing to take out.
 */
export function dropLine(c: CaseRecord, sp: Pick<Specialty, 'steps'>, item: ProblemPlanItem): CaseRecord {
  if (usedByOther(c.problemPlans, item.row, item.value, '')) return c;
  let next = c;
  const row = matchPlanRow(c.plan, item.row);
  const value = row?.values.find((v) => sameChip(v, item.value));
  if (row && value) {
    const justify = { ...c.justify };
    delete justify[justifyKey(row.label, value)];
    next = { ...next, plan: c.plan.map((r) => (r === row ? { ...r, values: r.values.filter((v) => !sameChip(v, item.value)) } : r)), justify };
  }
  const at = locateStep(deriveJourney(next, sp).stages, item);
  if (at && !isClosed(at.step) && !at.step.photos.length) next = withoutStep(next, sp, at.stage.id, at.step.text);
  return next;
}

/** The reasons of a treatment's plan line replaced (an empty list takes the reason away). The same case when nothing changes. */
export function setOtherReasons(c: CaseRecord, item: Pick<ProblemPlanItem, 'row' | 'value'>, reasons: readonly string[]): CaseRecord {
  const row = matchPlanRow(c.plan, item.row);
  const value = row?.values.find((v) => sameChip(v, item.value));
  if (!row || !value) return c;
  const key = justifyKey(row.label, value);
  const text = joinReasons(reasons);
  if ((c.justify[key] ?? '') === text) return c;
  const justify = { ...c.justify };
  if (text) justify[key] = text;
  else delete justify[key];
  return { ...c, justify };
}

/** The stage the dentist confirmed for a guessed step: the "check stage" mark goes. */
export function confirmOtherStage(c: CaseRecord, key: string, pick: OtherPick, at: number): CaseRecord {
  const have = itemsOf(c.problemPlans, key);
  if (!have.some((i) => samePick(i, pick) && i.guess)) return c;
  return { ...c, problemPlans: setProblemItems(c.problemPlans, key, have.map((i) => {
        if (!samePick(i, pick)) return i;
        const { guess: _guess, ...kept } = i;
        return kept;
      }), at) };
}

/* ------------------------------ suggesting ------------------------------ */

export interface OtherSuggestion extends OtherPick {
  /** It comes from the dentist's own earlier choices (else from the starter list). */
  learned: boolean;
}

const LEARNED_MAX = 4;
const STARTER_MAX = 6;
/** The specialties whose starter items come from the whole-mouth catalogue, which may write a row or a value the template's own presets lack. */
const CATALOGUE_SPECIALTIES = new Set(['ortho', 'aligner']);

/**
 * "Suggested for this problem": the dentist's own most-chosen treatments for these words first (up to 4, including the ones he typed), then the starter list's treatments for the
 * specialty that are not shown yet (up to 4 more). A treatment whose plan row the specialty does not have is left out; a starter treatment must still be a preset of its row.
 */
export function otherSuggestions(sp: Pick<Specialty, 'id' | 'plan'>, problem: string | ProblemRef, learning: Parameters<typeof problemPicks>[0], growth?: Growth): OtherSuggestion[] {
  const out: OtherSuggestion[] = [];
  const text = typeof problem === 'string' ? problem : problem.text;
  const rowOf = (key: string) => sp.plan.find((r) => r.label.trim() && (eqi(r.key ?? r.label, key) || eqi(r.label, key)));
  for (const p of problemPicks(learning, sp.id, text)) {
    const row = rowOf(p.rowKey);
    if (!row || out.some((x) => samePick(x, { row: row.label, value: p.value }))) continue;
    out.push({ row: row.label, value: p.value, learned: true });
    if (out.length >= LEARNED_MAX) break;
  }
  let starter = 0;
  const open = CATALOGUE_SPECIALTIES.has(sp.id.split('~')[0] ?? '');
  for (const [label, value] of starterFor(sp.id, problem, growth)) {
    if (starter >= STARTER_MAX) break;
    const row = matchPlanRow(sp.plan, label);
    const preset = row?.presets.find((p) => sameChip(p, value));
    // the catalogue's items stand on their own (a new value in a plan row, or a row the case has not got yet); any other list must be a preset of a row the specialty has
    if (!open && (!row || !preset)) continue;
    const pick = { row: row?.label ?? label, value: preset ?? value };
    if (out.some((x) => samePick(x, pick))) continue;
    out.push({ ...pick, learned: false });
    starter++;
  }
  return out;
}

/** The problem's treatments with the title of the stage each step sits in now (what a row tells: "Planned: RME · Initial"). */
export function plannedOf(c: Pick<CaseRecord, 'problemPlans'>, key: string | readonly string[], stages: readonly StageView[]): Array<{ row: string; value: string; stage?: string }> {
  const all = allPlanItems(c.problemPlans);
  return itemsOfAny(c.problemPlans, typeof key === 'string' ? [key] : key).map((i) => {
    const at = findStep(stages, i, all);
    return { row: i.row, value: i.value, ...(at ? { stage: at.stage.title } : {}) };
  });
}

export interface RankedSuggestion extends OtherSuggestion {
  /** How many of the problems asked about this treatment answers (by the dentist's habits and the starter list). */
  answers: number;
}

const MANY_MAX = 6;

/**
 * "Suggested for these problems": the treatments suggested for any of the problems, the ones that answer the most problems first (then the dentist's own habits, then the order of
 * the lists). For one problem it is exactly `otherSuggestions`. Each treatment once.
 */
export function suggestForMany(sp: Pick<Specialty, 'id' | 'plan'>, problems: ReadonlyArray<string | ProblemRef>, learning: Parameters<typeof problemPicks>[0], growth?: Growth): RankedSuggestion[] {
  if (problems.length < 2) return otherSuggestions(sp, problems[0] ?? '', learning, growth).map((s) => ({ ...s, answers: 1 }));
  const seen: RankedSuggestion[] = [];
  for (const p of problems) {
    for (const s of otherSuggestions(sp, p, learning, growth)) {
      const have = seen.find((x) => samePick(x, s));
      if (have) {
        have.answers++;
        have.learned ||= s.learned;
      } else seen.push({ ...s, answers: 1 });
    }
  }
  return seen
    .map((s, order) => ({ s, order }))
    .sort((a, b) => b.s.answers - a.s.answers || Number(b.s.learned) - Number(a.s.learned) || a.order - b.order)
    .slice(0, MANY_MAX)
    .map((x) => x.s);
}
