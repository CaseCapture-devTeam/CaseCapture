import type { CaseJourney, CasePatientPage, CaseRecord, Finding, PlanRow, PointPhotos, Tag } from '@/domain/types';
import { justifyKey } from '@/domain/types';
import { newerCharge } from '@/domain/charge';
import { capCleared, parseJourney } from '@/features/cases/journey';
import { parsePointPhotos } from '@/features/cases/pointPhotos';
import { mergeTeam, mergeTeamCharge } from '@/features/team/model';
import { chipKey } from '@/lib/chipAlias';
import { mergePatientPageCharge, mergeTrash } from './merge';

/**
 * The owner's rule: "every action of one account must be the same on all its devices". When two devices both changed a case since they last matched, the newer copy
 * used to win as a WHOLE and the other device's actions were dropped. This is the merge that keeps both: a pure function of two copies of the case, used ONLY
 * for that conflict (a plain newer copy, with no change here, still replaces the case as it always did).
 *
 *  - `winner` is the copy with the newer `updatedAt`; both devices pick the same one, so both compute the same result.
 *  - What the dentist TYPED (patient, chief complaint, notes, widget data, the wording of chips that both copies have, rationale) is the winner's, as before.
 *  - What a dentist DID is added up, never subtracted: ticks (the newer one wins per step; an un-tick is remembered in `journey.cleared`), steps, stages, findings,
 *    problems, plan values, photo links, teeth that only the other copy has, the patient link, the team sharing, the charges.
 *
 * THE ONE LIMIT, on purpose: without a history, a step (or finding, or plan value) that the winner REMOVED since the two last matched cannot be told apart from one the
 * other device ADDED, so it comes back. Nothing a dentist added is ever lost; something removed in the middle of a conflict may need removing once more.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTag = (t: unknown): t is Tag => isObj(t) && typeof t.text === 'string' && t.text.trim() !== '';
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The winner's list, then the other copy's entries that the winner does not have (by `key`), in the other copy's order. */
function appendMissing<T>(mine: readonly T[], theirs: readonly T[], key: (x: T) => string): T[] {
  const seen = new Set(mine.map(key));
  const out = [...mine];
  for (const x of theirs) {
    const k = key(x);
    if (seen.has(k)) continue;
    seen.add(k);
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

function mergeJourney(winnerRaw: unknown, loserRaw: unknown, mergedSteps: CaseRecord['steps']): CaseJourney | undefined {
  const lj = parseJourney(loserRaw);
  const wj = isObj(winnerRaw) && winnerRaw.v === 1 ? (structuredClone(winnerRaw) as unknown as CaseJourney) : undefined;
  if (!lj) return wj;
  if (!wj) {
    // Only the other copy has a journey: it comes in whole, but its marks still need their steps.
    return pruneToLive(lj, liveStepKeys(mergedSteps, lj));
  }
  const out = wj;

  // Stages added from another specialty: the winner's, then the ones only the other copy has; a stage both have gets the steps the other copy added to it.
  if (lj.added?.length) {
    const added = [...(out.added ?? [])];
    for (const a of lj.added) {
      const mine = added.find((x) => x.id === a.id);
      if (!mine) {
        added.push(structuredClone(a));
        const settings = lj.stages?.[a.id];
        if (settings && !out.stages?.[a.id]) out.stages = { ...(out.stages ?? {}), [a.id]: structuredClone(settings) };
      } else {
        mine.steps = appendMissing(tagList(mine.steps), a.steps, tagKey);
      }
    }
    out.added = added;
  }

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
  // order, hidden, stage owners and notes, next visit: the winner's.
  return out;
}

/** A journey that came in whole: drop what points to a step that is not there. */
function pruneToLive(j: CaseJourney, live: Set<string>): CaseJourney {
  for (const field of ['marks', 'photos', 'teeth', 'cleared'] as const) {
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

function mergePlan(winner: PlanRow[], loser: PlanRow[]): PlanRow[] {
  const out = winner.map((r) => ({ ...r, values: [...(r.values ?? [])] }));
  for (const row of loser) {
    if (!isObj(row) || !Array.isArray(row.values)) continue;
    const mine = out.find((r) => r.id === row.id) ?? out.find((r) => chipKey(r.label) === chipKey(row.label));
    if (mine) mine.values = appendMissing(mine.values, row.values, chipKey);
    else out.push({ ...row, values: [...row.values] });
  }
  return out;
}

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
  if (!added) return winner;
  const next: Record<string, unknown> = { ...winner, teeth };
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

  // Steps of the case's own phases.
  const steps: CaseRecord['steps'] = { ...(out.steps ?? {}) };
  for (const [slot, raw] of Object.entries(loser.steps ?? {})) {
    const theirs = tagList(raw);
    if (!theirs.length) continue;
    const mine = tagList(steps[slot]);
    steps[slot] = appendMissing(mine, theirs, tagKey);
  }
  out.steps = steps;

  // The journey: ticks, added stages, step photos and teeth.
  const journey = mergeJourney(winner.journey, loser.journey, out.steps);
  if (journey) out.journey = journey;
  else delete out.journey;
  const pointPhotos = mergePointPhotos(winner.pointPhotos, loser.pointPhotos);
  if (pointPhotos) out.pointPhotos = pointPhotos;
  else delete out.pointPhotos;

  // Findings, problems and the plan: what only the other copy has is added.
  out.findings = appendMissing<Finding>(out.findings ?? [], (loser.findings ?? []).filter((f) => isObj(f) && typeof f.text === 'string' && f.text.trim() !== ''), (f) => chipKey(f.text));
  const problem: CaseRecord['problem'] = { ...(out.problem ?? {}) };
  for (const [col, raw] of Object.entries(loser.problem ?? {})) {
    const theirs = tagList(raw);
    if (theirs.length) problem[col] = appendMissing(tagList(problem[col]), theirs, tagKey);
  }
  out.problem = problem;
  const plan = mergePlan(out.plan ?? [], loser.plan ?? []);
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

  out.updatedAt = Math.max(winner.updatedAt, loser.updatedAt) + 1;
  return out;
}

/** JSON with the keys in order, so two copies with the same content compare equal whatever order their keys were written in. */
function stable(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
}

/** Do two copies of a case hold the same content? Their `updatedAt` and the Drive bookkeeping (which are about the device) are not compared. */
export function sameCaseContent(a: CaseRecord, b: CaseRecord): boolean {
  const strip = ({ updatedAt: _u, driveFolderId: _f, driveSyncedAt: _s, ...rest }: CaseRecord) => rest;
  return stable(strip(a)) === stable(strip(b));
}
