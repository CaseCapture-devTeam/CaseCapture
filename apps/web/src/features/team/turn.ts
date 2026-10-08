import { TEAM_TURN_MAX_RECIPIENTS } from '@casecapture/shared';
import type { StageView } from '@/features/cases/journey';
import { db } from '@/storage/db';
import { mergeJournals, teamView, type JournalEntry, type TeamMember } from './journal';
import type { SharedCase, TeamStore } from './store';

/**
 * "It is your turn" (round 7). When a tick finishes the last step of a stage, the colleagues who work on the NEXT stage are told. Everything here is pure except
 * the small memory `claimTurn` keeps on the device (which stages were already announced, so an undo and a redo, a re-publish or a second device never tells
 * the same colleague twice). Only account ids leave the device: no stage name, no step, no tooth.
 */

/** What `turnRecipients` reads: the journey's stages (in order) and the team. A `TeamView` fits; so does the lead's own case seen through `deriveJourney`. */
export interface TurnInput {
  journey: { stages: ReadonlyArray<Pick<StageView, 'id' | 'done' | 'total'>> };
  members: readonly TeamMember[];
}

const finished = (s: Pick<StageView, 'done' | 'total'>): boolean => s.total > 0 && s.done >= s.total;
const unfinished = (s: Pick<StageView, 'done' | 'total'>): boolean => s.total > 0 && s.done < s.total;

/**
 * The account ids to tell that it is their turn after `justFinishedStageId` was completed by `authorId`.
 *
 * - The next stage is the first stage after the finished one that has steps and still has unfinished steps (a stage with no steps, or one that is already
 *   done, is skipped). When nothing comes after, the first earlier stage that is still open. When no stage is open the journey is complete: nobody is told.
 * - The people are the contributors who may edit that stage; the author is never one of them. When a stage is owned only by the author, nobody is told.
 *   When nobody but the lead may edit it, it is the lead (unless the lead is the author).
 * - At most `TEAM_TURN_MAX_RECIPIENTS`.
 * - Nobody is told when the stage named is not (or not yet) finished.
 */
export function turnRecipients(view: TurnInput, justFinishedStageId: string, authorId: string): string[] {
  const stages = view.journey.stages;
  const at = stages.findIndex((s) => s.id === justFinishedStageId);
  if (at < 0 || !finished(stages[at]!)) return [];
  const next = stages.slice(at + 1).find(unfinished) ?? stages.slice(0, at).find(unfinished);
  if (!next) return [];
  const owners = view.members.filter((m) => m.role === 'contributor' && !!m.stageIds?.includes(next.id));
  if (owners.length > 0) {
    return owners
      .filter((m) => m.userId !== authorId)
      .map((m) => m.userId)
      .slice(0, TEAM_TURN_MAX_RECIPIENTS);
  }
  const lead = view.members.find((m) => m.role === 'lead');
  return lead && lead.userId !== authorId ? [lead.userId] : [];
}

/** The same step ticked on a case: did this entry turn a stage from "not all done" into "all done"? Returns that stage's id, or null. */
export function stageCompletedBy(c: SharedCase, entry: JournalEntry, viewerId: string): { stageId: string; recipients: string[] } | null {
  if (entry.type !== 'step_status' || entry.status === 'planned') return null;
  const before = teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), viewerId);
  const after = teamView(c.body, c.specialty, c.members, mergeJournals([...c.journals, [entry]]), viewerId);
  const was = before.journey.stages.find((s) => s.id === entry.stageId);
  const now = after.journey.stages.find((s) => s.id === entry.stageId);
  if (!now || !finished(now) || (was && finished(was))) return null;
  return { stageId: entry.stageId, recipients: turnRecipients(after, entry.stageId, entry.by.userId) };
}

/* ------------------------------ the memory: one announcement per finished stage ------------------------------ */

const KEY = (teamCaseId: string) => `team.turn.${teamCaseId}`;
const REMEMBER_MAX = 80;

async function read(teamCaseId: string): Promise<string[]> {
  try {
    const raw = (await db.kv.get(KEY(teamCaseId)))?.value;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * True the first time a finished stage of a case is announced from this device, false after (an undo and a redo, a re-publish, a second tick). The key starts with
 * `team.` so it stays on the device and out of every backup.
 */
export async function claimTurn(teamCaseId: string, stageId: string): Promise<boolean> {
  const seen = await read(teamCaseId);
  if (seen.includes(stageId)) return false;
  try {
    await db.kv.put({ key: KEY(teamCaseId), value: [...seen, stageId].slice(-REMEMBER_MAX) });
  } catch {
    /* no storage: the server's own one-notice-an-hour guard still holds */
  }
  return true;
}

/** The announcement did not reach the server (offline): the stage may be announced again by the next tick. */
export async function releaseTurn(teamCaseId: string, stageId: string): Promise<void> {
  try {
    const seen = await read(teamCaseId);
    if (seen.includes(stageId)) await db.kv.put({ key: KEY(teamCaseId), value: seen.filter((x) => x !== stageId) });
  } catch {
    /* nothing to undo */
  }
}

/** Tell `recipients` it is their turn, once per finished stage. Never throws, never shows anything. */
export async function announceTurn(store: Pick<TeamStore, 'turn'>, teamCaseId: string, stageId: string, recipients: readonly string[]): Promise<boolean> {
  if (!recipients.length) return false;
  try {
    if (!(await claimTurn(teamCaseId, stageId))) return false;
    const sent = await store.turn(teamCaseId, [...recipients]);
    if (!sent) await releaseTurn(teamCaseId, stageId);
    return sent;
  } catch {
    return false;
  }
}
