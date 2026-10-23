import type { CaseJourney, CasePatientPage, CaseRecord, ChipLog, Finding, PlanRow, PointPhotos, Tag } from '@/domain/types';
import { justifyKey } from '@/domain/types';
import { newerCharge } from '@/domain/charge';
import { editedOf, setEditedAt } from '@/domain/edited';
import { chipKeysOf, makeChipLog, parseChipLog, rowLogKey, stageLogKey } from '@/features/cases/chipLog';
import { capCleared, parseJourney } from '@/features/cases/journey';
import { parsePointPhotos } from '@/features/cases/pointPhotos';
import { mergePointKinds } from '@/features/cases/pointKinds';
import { mergeProblemPlans } from '@/features/cases/problemPlans';
import { mergeOrthoGrowth } from '@/features/cases/orthoGrowth';
import { mergeTeam, mergeTeamCharge } from '@/features/team/model';
import { mergeVideoCharge, mergeVideoStudio } from '@/features/caseVideo/model';
import { chipKey } from '@/lib/chipAlias';
import { mergeVisits } from '@/features/photos/phase/phases';
import { mergePatientPageCharge, mergeTrash } from './merge';

/**
 * The owner's rule: "every action of one account must be the same on all its devices". When two devices both changed a case since they last matched, the newer copy
 * used to win as a WHOLE and the other device's actions were dropped. This is the merge that keeps both: a pure function of two copies of the case, used ONLY
 * for that conflict (a plain newer copy, with no change here, still replaces the case as it always did).
 *
 *  - `winner` is the copy with the newer `updatedAt`; both devices pick the same one, so both compute the same result.
 *  - What the dentist TYPED (patient, chief complaint, notes, widget data, the wording of chips that both copies have, rationale) is the winner's, as before.
 *  - What a dentist DID is added up: ticks (the newer one wins per step; an un-tick is remembered in `journey.cleared`), steps, stages, findings,
 *    problems, plan values, photo links, teeth that only the other copy has, the patient link, the team sharing, the charges.
 *  - What a dentist REMOVED is taken away on both: the editor remembers, per step / finding / problem chip / plan value, when it appeared (`chipLog.born`) and when it was
 *    removed (`chipLog.gone`). A chip only the other copy has is NOT added when this copy removed it after the other copy's version of it was made; a chip this copy has is
 *    removed when the other copy removed it and this copy did not add it again afterwards. The ticks, photo links and teeth of a removed step leave with it.
 *    A whole ADDED STAGE (`g:<stageId>`) and a whole PLAN ROW (`r:<rowId>`) are judged the same way; a stage that goes takes its steps, ticks, un-tick memories,
 *    step photos, step teeth and settings with it.
 *
 * What remains, on purpose: a time decides (the later of "added" and "removed" for one chip), so two devices whose clocks are wrong settle on the later time, like ticks do;
 * a chip, stage or row removed before the memory existed (an older app version) or pushed out of it (it keeps the newest 300 of each) can still come back once; and a built-in
 * stage HIDDEN on one device (`journey.hidden`) is a different thing: hiding is a setting of the case, which follows the winner like the order and the stage notes do.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTag = (t: unknown): t is Tag => isObj(t) && typeof t.text === 'string' && t.text.trim() !== '';
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The two memories of a merge: the winner's and the loser's (an empty one when a copy has none). */
interface Logs {
  w: ChipLog;
  l: ChipLog;
}
const NO_LOG: ChipLog = { v: 1 };
/** The winner removed this chip after the loser's copy of it was made (`wk` / `lk`: the chip's key in the winner's / the loser's copy). */
const winnerRemoved = (logs: Logs, wk: string, lk: string): boolean => (logs.w.gone?.[wk] ?? 0) > (logs.l.born?.[lk] ?? 0);
/** The loser removed this chip after the winner's copy of it was made, and the winner did not add it again since. */
const loserRemoved = (logs: Logs, wk: string, lk: string): boolean => (logs.l.gone?.[lk] ?? 0) > (logs.w.born?.[wk] ?? 0);

/**
 * The winner's list, then the other copy's entries that the winner does not have (by `key`), in the other copy's order, without the entries one copy removed after the
 * other copy's version of them was made (see the top of the file). `wPrefix` / `lPrefix` start the chip keys in the winner's / the loser's log (they differ only for a plan
 * row that has another id in the other copy). The keys of the winner's entries that were taken out go into `removed`.
 */
function mergeChips<T>(mine: readonly T[], theirs: readonly T[], key: (x: T) => string, logs: Logs, wPrefix: string, lPrefix: string = wPrefix, removed?: Set<string>): T[] {
  const theirKeys = new Set(theirs.map(key));
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of mine) {
    const k = key(x);
    if (!theirKeys.has(k) && loserRemoved(logs, `${wPrefix}|${k}`, `${lPrefix}|${k}`)) {
      removed?.add(`${wPrefix}|${k}`);
      continue;
    }
    seen.add(k);
    out.push(x);
  }
  for (const x of theirs) {
    const k = key(x);
    if (seen.has(k)) continue;
    seen.add(k);
    if (winnerRemoved(logs, `${wPrefix}|${k}`, `${lPrefix}|${k}`)) continue;
    out.push(structuredClone(x));
  }
  return out;
}

const tagKey = (t: Tag): string => chipKey(t.text);
const tagList = (raw: unknown): Tag[] => (Array.isArray(raw) ? raw.filter(isTag) : []);

/* ------------------------------ the journey ------------------------------ */

/** The marks a stage list can hold: `p:<slot>` for every slot with a step, `x:<id>` for an added stage; a hidden phase shows nothing. */
function liveStepKeys(steps: CaseRecord['steps'], j: CaseJourney | undefined): Set<string> {
  const live = new Set<string>();
  const hidden = new Set(j?.hidden ?? []);
  for (const [slot, raw] of Object.entries(steps ?? {})) {
    if (hidden.has(`p:${slot}`)) continue;
    for (const t of tagList(raw)) live.add(`p:${slot}|${chipKey(t.text)}`);
  }
  for (const a of j?.added ?? []) for (const t of a.steps) live.add(`${a.id}|${chipKey(t.text)}`);
  return live;
}

/** The mark key of a chip key: the steps of the case's own phases are `s:<slot>|k` in the chip memory and `p:<slot>|k` everywhere else. */
const markKeyOfChip = (k: string): string => (k.startsWith('s:') ? `p:${k.slice(2)}` : k);

/** A stage that is gone leaves nothing behind in the journey's settings and order (its steps' ticks, photos and teeth are taken away by the caller's pruning). */
function forgetStages(j: CaseJourney, ids: ReadonlySet<string>): void {
  if (!ids.size) return;
  for (const field of ['marks', 'cleared', 'photos', 'teeth', 'for', 'careKind'] as const) {
    const m = j[field] as Record<string, unknown> | undefined;
    if (!m) continue;
    for (const k of Object.keys(m)) if (ids.has(k.slice(0, Math.max(0, k.indexOf('|'))))) delete m[k];
    if (!Object.keys(m).length) delete j[field];
  }
  if (j.stages) {
    for (const id of ids) delete j.stages[id];
    if (!Object.keys(j.stages).length) delete j.stages;
  }
  if (j.order) {
    j.order = j.order.filter((id) => !ids.has(id));
    if (!j.order.length) delete j.order;
  }
}

function mergeJourney(winnerRaw: unknown, loserRaw: unknown, mergedSteps: CaseRecord['steps'], logs: Logs, removed: Set<string>): CaseJourney | undefined {
  const realLoser = parseJourney(loserRaw);
  const lj = realLoser ?? { v: 1 as const };
  const wj = isObj(winnerRaw) && winnerRaw.v === 1 ? (structuredClone(winnerRaw) as unknown as CaseJourney) : undefined;
  if (!wj) {
    if (!realLoser) return undefined;
    // Only the other copy has a journey: it comes in whole, but without the stages and steps this copy removed, and its marks still need their steps.
    const goneStages = new Set((lj.added ?? []).filter((a) => winnerRemoved(logs, stageLogKey(a.id), stageLogKey(a.id))).map((a) => a.id));
    if (goneStages.size) {
      lj.added = (lj.added ?? []).filter((a) => !goneStages.has(a.id));
      if (!lj.added.length) delete lj.added;
      forgetStages(lj, goneStages);
    }
    for (const a of lj.added ?? []) a.steps = mergeChips([], tagList(a.steps), tagKey, logs, a.id);
    return pruneToLive(lj, liveStepKeys(mergedSteps, lj));
  }
  const out = wj;

  // Stages added from another specialty: the winner's, then the ones only the other copy has; a stage both have gets the steps the other copy added to it.
  // The steps one copy removed are out of the stage on both (a stage that only one copy has is judged the same way, so the result does not depend on which is the winner).
  // A WHOLE stage that the other copy removed after this copy's version of it was made is out too (its steps go into `removed`, which takes their ticks, photo links and teeth away below);
  // a stage only the other copy has comes in unless this copy removed it after the other copy's version was made.
  const added: NonNullable<CaseJourney['added']> = [];
  const goneStages = new Set<string>();
  for (const mine of out.added ?? []) {
    const theirs = lj.added?.find((x) => x.id === mine.id);
    if (!theirs && loserRemoved(logs, stageLogKey(mine.id), stageLogKey(mine.id))) {
      goneStages.add(mine.id);
      for (const t of tagList(mine.steps)) removed.add(`${mine.id}|${tagKey(t)}`);
      continue;
    }
    const before = removed.size;
    const list = mergeChips(tagList(mine.steps), theirs ? tagList(theirs.steps) : [], tagKey, logs, mine.id, mine.id, removed);
    if (theirs || removed.size !== before) mine.steps = list;
    added.push(mine);
  }
  for (const a of lj.added ?? []) {
    if (added.some((x) => x.id === a.id) || goneStages.has(a.id)) continue;
    if (winnerRemoved(logs, stageLogKey(a.id), stageLogKey(a.id))) continue;
    added.push({ ...structuredClone(a), steps: mergeChips([], tagList(a.steps), tagKey, logs, a.id) });
    const settings = lj.stages?.[a.id];
    if (settings && !out.stages?.[a.id]) out.stages = { ...(out.stages ?? {}), [a.id]: structuredClone(settings) };
  }
  if (added.length) out.added = added;
  else delete out.added;
  forgetStages(out, goneStages);

  // What points to a step the other copy removed leaves with it: its tick, the memory of its un-tick, its photo links and its teeth (the winner's own included).
  if (removed.size) {
    const gone = new Set([...removed].map(markKeyOfChip));
    for (const field of ['marks', 'cleared', 'photos', 'teeth', 'for'] as const) {
      const m = out[field] as Record<string, unknown> | undefined;
      if (!m) continue;
      for (const k of Object.keys(m)) if (gone.has(k)) delete m[k];
      if (!Object.keys(m).length) delete out[field];
    }
  }
  if (!realLoser) return out;

  const live = liveStepKeys(mergedSteps, out);

  // Ticks: per step, the newer one wins; a step that one copy un-ticked after the other's tick stays un-ticked.
  const winnerMarks = out.marks ?? {};
  const loserMarks = lj.marks ?? {};
  const winnerCleared = out.cleared ?? {};
  const loserCleared = lj.cleared ?? {};
  const marks: NonNullable<CaseJourney['marks']> = { ...winnerMarks };
  const cleared: Record<string, number> = { ...winnerCleared };
  for (const [k, at] of Object.entries(loserCleared)) cleared[k] = Math.max(cleared[k] ?? 0, at);
  for (const [k, m] of Object.entries(loserMarks)) {
    const mine = marks[k];
    if (mine) {
      if (num(m.at) > num(mine.at)) marks[k] = { ...m };
    } else if (live.has(k)) {
      marks[k] = { ...m };
    }
  }
  for (const k of Object.keys(marks)) {
    const gone = cleared[k];
    if (gone !== undefined && gone > num(marks[k]!.at)) delete marks[k];
    else delete cleared[k]; // a mark that is newer than its un-tick makes the memory of the un-tick unnecessary
  }
  // The memory of an un-tick is kept for steps that still exist (a copy of the winner's own memory is never judged).
  for (const k of Object.keys(cleared)) if (!(k in winnerCleared) && !live.has(k)) delete cleared[k];
  if (Object.keys(marks).length) out.marks = marks;
  else delete out.marks;
  if (Object.keys(cleared).length) out.cleared = capCleared(cleared);
  else delete out.cleared;

  // Photos and teeth of a step: by step, the winner's list when both have the step; one photo belongs to one step.
  if (lj.photos) {
    const photos = { ...(out.photos ?? {}) };
    const claimed = new Set(Object.values(photos).flatMap((list) => list.map((x) => x.id)));
    for (const [k, list] of Object.entries(lj.photos)) {
      if (k in photos || !live.has(k)) continue;
      const free = list.filter((x) => !claimed.has(x.id));
      if (!free.length) continue;
      for (const x of free) claimed.add(x.id);
      photos[k] = free.map((x) => ({ ...x }));
    }
    if (Object.keys(photos).length) out.photos = photos;
  }
  if (lj.teeth) {
    const teeth = { ...(out.teeth ?? {}) };
    for (const [k, list] of Object.entries(lj.teeth)) if (!(k in teeth) && live.has(k)) teeth[k] = [...list];
    if (Object.keys(teeth).length) out.teeth = teeth;
  }
  // Which problem a step is for: per step, the winner's answer when both copies gave one (a "Not now" is an answer too); a step only the other copy linked keeps its links.
  if (lj.for) {
    const links = { ...(out.for ?? {}) };
    for (const [k, list] of Object.entries(lj.for)) if (!(k in links) && live.has(k)) links[k] = [...list];
    if (Object.keys(links).length) out.for = links;
  }
  // What care follows a step: same rule, per step the winner's answer; a step only the other copy answered keeps it.
  if (lj.careKind) {
    const care = { ...(out.careKind ?? {}) };
    for (const [k, v] of Object.entries(lj.careKind)) if (!(k in care) && live.has(k)) care[k] = v;
    if (Object.keys(care).length) out.careKind = care;
  }
  // "Show what each step is for": on when either copy switched it on (the winner's choice never loses it), like the other things a dentist did.
  if (lj.showFor) out.showFor = true;
  // order, hidden, stage owners and notes, next visit: the winner's.
  return out;
}

/** A journey that came in whole: drop what points to a step that is not there. */
function pruneToLive(j: CaseJourney, live: Set<string>): CaseJourney {
  for (const field of ['marks', 'photos', 'teeth', 'cleared', 'for', 'careKind'] as const) {
    const m = j[field] as Record<string, unknown> | undefined;
    if (!m) continue;
    for (const k of Object.keys(m)) if (!live.has(k)) delete m[k];
    if (!Object.keys(m).length) delete j[field];
  }
  return j;
}

/* ------------------------------ points, plan, charts ------------------------------ */

function mergePointPhotos(winnerRaw: unknown, loserRaw: unknown): PointPhotos | undefined {
  const lp = parsePointPhotos(loserRaw);
  const wp = isObj(winnerRaw) && winnerRaw.v === 1 ? (structuredClone(winnerRaw) as unknown as PointPhotos) : undefined;
  if (!lp || !Object.keys(lp.points).length) return wp;
  if (!wp) return lp;
  const points = { ...(wp.points ?? {}) };
  for (const [k, list] of Object.entries(lp.points)) if (!(k in points)) points[k] = list.map((x) => ({ ...x }));
  return { ...wp, points };
}

function mergePlan(winner: PlanRow[], loser: PlanRow[], logs: Logs): PlanRow[] {
  const out = winner.map((r) => ({ ...r, values: [...(r.values ?? [])] }));
  const winnerRows = [...out];
  const matched = new Set<PlanRow>();
  for (const row of loser) {
    if (!isObj(row) || !Array.isArray(row.values)) continue;
    const mine = out.find((r) => r.id === row.id) ?? out.find((r) => chipKey(r.label) === chipKey(row.label));
    if (mine) {
      matched.add(mine);
      mine.values = mergeChips(mine.values, row.values, chipKey, logs, `v:${mine.id}`, `v:${row.id}`);
    } else if (!winnerRemoved(logs, rowLogKey(row.id), rowLogKey(row.id))) {
      // (a row this copy removed after the other copy's version of it was made does not come back)
      out.push({ ...row, values: mergeChips([], row.values, chipKey, logs, `v:${row.id}`) });
    }
  }
  // A row the other copy does not have at all: when it removed the row (after this copy's version was made) the whole row is out here too; without that memory
  // (an older app version) the values it removed from it are out and the row stays.
  const goneRows = new Set<PlanRow>();
  for (const mine of winnerRows) {
    if (matched.has(mine)) continue;
    if (loserRemoved(logs, rowLogKey(mine.id), rowLogKey(mine.id))) goneRows.add(mine);
    else mine.values = mergeChips(mine.values, [], chipKey, logs, `v:${mine.id}`);
  }
  return goneRows.size ? out.filter((r) => !goneRows.has(r)) : out;
}

/**
 * The teeth that were CHOSEN TOGETHER (a findings chart's `_groups`, see teeth/model.ts): what only the other copy knows comes in, for the teeth that hold the option here and have no group of
 * that option yet; a tooth the winner already grouped keeps the winner's group. Returns the merged value, or undefined when nothing came in.
 */
function mergeGroups(winner: Record<string, unknown>, loser: Record<string, unknown>, teeth: Record<string, unknown>): Record<string, string[][]> | undefined {
  if (!isObj(loser._groups)) return undefined;
  const out: Record<string, string[][]> = {};
  if (isObj(winner._groups)) for (const [o, gs] of Object.entries(winner._groups)) if (Array.isArray(gs)) out[o] = gs.filter(Array.isArray).map((g) => g.filter((f): f is string => typeof f === 'string'));
  let came = false;
  for (const [option, gs] of Object.entries(loser._groups)) {
    if (!Array.isArray(gs)) continue;
    const taken = new Set((out[option] ?? []).flat());
    for (const g of gs) {
      if (!Array.isArray(g)) continue;
      const list = g.filter((f): f is string => typeof f === 'string' && !taken.has(f) && holds(teeth[f], option));
      if (list.length < 2) continue;
      list.forEach((f) => taken.add(f));
      out[option] = [...(out[option] ?? []), list];
      came = true;
    }
  }
  return came ? out : undefined;
}

/** Does this tooth entry of a findings chart hold the option? */
const holds = (entry: unknown, option: string): boolean => isObj(entry) && Array.isArray(entry.status) && entry.status.includes(option);

/** The teeth of a tooth chart (findings or plan) that only the other copy has come in; a tooth both have keeps the winner's entry. */
function mergeChart(winner: unknown, loser: unknown): unknown {
  if (!isObj(loser) || !isObj(loser.teeth)) return winner;
  if (!isObj(winner)) return winner; // a chart the winner does not have at all is not taken over
  const teeth = isObj(winner.teeth) ? { ...winner.teeth } : {};
  let added = false;
  for (const [fdi, entry] of Object.entries(loser.teeth)) {
    if (fdi in teeth) continue;
    teeth[fdi] = structuredClone(entry);
    added = true;
  }
  const groups = mergeGroups(winner, loser, teeth);
  if (!added && !groups) return winner;
  const next: Record<string, unknown> = { ...winner, teeth, ...(groups ? { _groups: groups } : {}) };
  // The names of options outside the built-in tree, for the teeth that came in.
  if (isObj(loser.labels)) next.labels = { ...loser.labels, ...(isObj(winner.labels) ? winner.labels : {}) };
  return next;
}

/* ------------------------------ the patient link ------------------------------ */

/** Two pages of one case (made on two devices): the one the patient may already hold (the older) stays; the same page: the winner's. */
function mergePatientPage(winner: CasePatientPage | undefined, loser: CasePatientPage | undefined): CasePatientPage | undefined {
  if (!winner) return loser;
  if (!loser || loser.id === winner.id) return winner;
  // (Made at the very same moment: the smaller id, so that every device picks the same one.)
  const older = num(loser.createdAt) !== num(winner.createdAt) ? num(loser.createdAt) < num(winner.createdAt) : loser.id < winner.id;
  return older ? loser : winner;
}

/* ------------------------------ the merge ------------------------------ */

/**
 * Both copies of a case, merged field by field (see the top of the file). Pure: neither copy is changed. The result has `updatedAt` one past the newer of the two
 * (so every device counts it as newer and takes it), and keeps the winner's device bookkeeping; the caller marks it as waiting for upload.
 */
export function mergeCaseFields(winner: CaseRecord, loser: CaseRecord): CaseRecord {
  const out = structuredClone(winner);

  // What each copy remembers about when its chips appeared and were removed (a copy without a memory removed nothing it can prove).
  const logs: Logs = { w: parseChipLog(winner.chipLog) ?? NO_LOG, l: parseChipLog(loser.chipLog) ?? NO_LOG };
  const removedSteps = new Set<string>();

  // Steps of the case's own phases: the other copy's new ones are added, the ones it removed are taken out.
  const steps: CaseRecord['steps'] = { ...(out.steps ?? {}) };
  for (const slot of new Set([...Object.keys(steps), ...Object.keys(loser.steps ?? {})])) {
    const theirs = tagList((loser.steps ?? {})[slot]);
    const before = removedSteps.size;
    const list = mergeChips(tagList(steps[slot]), theirs, tagKey, logs, `s:${slot}`, `s:${slot}`, removedSteps);
    if (theirs.length || removedSteps.size !== before) steps[slot] = list;
  }
  out.steps = steps;

  // The journey: ticks, added stages, step photos and teeth.
  const journey = mergeJourney(winner.journey, loser.journey, out.steps, logs, removedSteps);
  if (journey) out.journey = journey;
  else delete out.journey;
  const pointPhotos = mergePointPhotos(winner.pointPhotos, loser.pointPhotos);
  if (pointPhotos) out.pointPhotos = pointPhotos;
  else delete out.pointPhotos;
  // The finding-or-problem choices: the other copy's first, the winner's on top (a flip always writes a value, so a choice both copies made is the winner's).
  const pointKinds = mergePointKinds(winner.pointKinds, loser.pointKinds);
  if (pointKinds) out.pointKinds = pointKinds;
  else delete out.pointKinds;
  // The treatments chosen for problems that are not tied to a tooth: per problem the list written last wins (an emptied list is a note, so a removal travels too).
  const problemPlans = mergeProblemPlans(winner.problemPlans, loser.problemPlans);
  if (problemPlans) out.problemPlans = problemPlans;
  else delete out.problemPlans;
  // Growing or adult (orthodontics): the answer given later wins.
  const orthoGrowth = mergeOrthoGrowth(winner.orthoGrowth, loser.orthoGrowth);
  if (orthoGrowth) out.orthoGrowth = orthoGrowth;
  else delete out.orthoGrowth;

  // Findings, problems and the plan: what only the other copy has is added, what it removed is taken out.
  out.findings = mergeChips<Finding>(out.findings ?? [], (loser.findings ?? []).filter((f) => isObj(f) && typeof f.text === 'string' && f.text.trim() !== ''), (f) => chipKey(f.text), logs, 'f');
  const problem: CaseRecord['problem'] = { ...(out.problem ?? {}) };
  for (const col of new Set([...Object.keys(problem), ...Object.keys(loser.problem ?? {})])) {
    const theirs = tagList((loser.problem ?? {})[col]);
    const mine = tagList(problem[col]);
    const list = mergeChips(mine, theirs, tagKey, logs, `p:${col}`);
    if (theirs.length || list.length !== mine.length) problem[col] = list;
  }
  out.problem = problem;
  const plan = mergePlan(out.plan ?? [], loser.plan ?? [], logs);
  out.plan = plan;
  // The rationale of a plan value that came from the other copy comes with it (the winner's words always stay).
  const justify = { ...(out.justify ?? {}) };
  for (const row of plan) {
    for (const v of row.values) {
      const k = justifyKey(row.label, v);
      if (!(k in justify) && loser.justify?.[k]) justify[k] = loser.justify[k]!;
    }
  }
  out.justify = justify;

  // The tooth charts: the teeth that only the other copy has.
  if (isObj(winner.widgets) && isObj(loser.widgets)) {
    const widgets: Record<string, unknown> = { ...out.widgets };
    for (const key of ['teeth', 'teethPlan']) {
      if (key in widgets) widgets[key] = mergeChart(widgets[key], loser.widgets[key]);
    }
    out.widgets = widgets;
  }

  if (out.heroId == null && loser.heroId) out.heroId = loser.heroId;
  // The visits made by hand or named on either device are all kept (by id; the winner's name for a visit both have). Where each photo sits travels with the photo (see mergePhoto).
  const visits = mergeVisits(winner.visits, loser.visits);
  if (visits) out.visits = visits;
  else delete out.visits;
  // What was exported: the later of the two.
  const exportedAt = Math.max(num(winner.exportedAt), num(loser.exportedAt));
  out.exportedAt = exportedAt > 0 ? exportedAt : (winner.exportedAt ?? null);
  const sharedAt = Math.max(num(winner.sharedAt), num(loser.sharedAt));
  if (sharedAt) out.sharedAt = sharedAt;

  // The patient link, the team sharing and the memory of what was paid are never lost.
  const page = mergePatientPage(winner.patientPage, loser.patientPage);
  if (page) out.patientPage = page;
  const pageCharge = mergePatientPageCharge(winner.patientPageCharge, loser.patientPageCharge);
  if (pageCharge) out.patientPageCharge = pageCharge;
  const team = mergeTeam(loser.team, winner.team);
  if (team) out.team = team;
  const teamCharge = mergeTeamCharge(loser.teamCharge, winner.teamCharge);
  if (teamCharge) out.teamCharge = teamCharge;
  const videoCharge = mergeVideoCharge(loser.videoCharge, winner.videoCharge);
  if (videoCharge) out.videoCharge = videoCharge;
  const videoCleanCharge = mergeVideoCharge(loser.videoCleanCharge, winner.videoCleanCharge);
  if (videoCleanCharge) out.videoCleanCharge = videoCleanCharge;
  // The studio choices are one thing: the copy changed later wins whole (never a mix of two).
  const videoStudio = mergeVideoStudio(loser.videoStudio, winner.videoStudio);
  if (videoStudio) out.videoStudio = videoStudio;
  const charge = newerCharge(winner.charge, loser.charge);
  if (charge) out.charge = charge;
  out.countedAt = winner.countedAt ?? loser.countedAt ?? null;
  const syncId = winner.syncId ?? loser.syncId;
  if (syncId) out.syncId = syncId;
  const revivedAt = Math.max(num(winner.revivedAt), num(loser.revivedAt));
  if (revivedAt > 0) out.revivedAt = revivedAt;
  const trash = mergeTrash(winner, loser);
  out.deletedAt = trash.deletedAt;
  if (trash.trashAct) out.trashAct = trash.trashAct;
  else delete out.trashAct;

  // The memory of both, for the chips that are in the result (when they appeared) and the ones that are not (when they were removed): the later time per chip.
  const keys = chipKeysOf(out);
  const born: Record<string, number> = {};
  const gone: Record<string, number> = {};
  for (const log of [logs.w, logs.l]) {
    for (const [k, at] of Object.entries(log.born ?? {})) if (keys.has(k)) born[k] = Math.max(born[k] ?? 0, at);
    for (const [k, at] of Object.entries(log.gone ?? {})) if (!keys.has(k)) gone[k] = Math.max(gone[k] ?? 0, at);
  }
  const chipLog = makeChipLog(born, gone);
  if (chipLog) out.chipLog = chipLog;
  else delete out.chipLog;

  out.updatedAt = Math.max(winner.updatedAt, loser.updatedAt) + 1;
  // The merge itself is no edit: the case was last edited when the later of the two copies' last real edits happened.
  setEditedAt(out, Math.max(editedOf(winner), editedOf(loser)));
  return out;
}

/** JSON with the keys in order, so two copies with the same content compare equal whatever order their keys were written in. */
function stable(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
}

/** Do two copies of a case hold the same content? Their `updatedAt` and the Drive bookkeeping (which are about the device) are not compared. */
export function sameCaseContent(a: CaseRecord, b: CaseRecord): boolean {
  const strip = ({ updatedAt: _u, editedAt: _e, autoAt: _a, driveFolderId: _f, driveSyncedAt: _s, dirty: _d, ...rest }: CaseRecord) => rest;
  return stable(strip(a)) === stable(strip(b));
}
