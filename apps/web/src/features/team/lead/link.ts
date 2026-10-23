import { TEAM_LINK_AUTHOR_ID } from '@casecapture/shared';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { parseJourney, putMark, writeJourney } from '@/features/cases/journey';
import type { Specialty } from '@/features/specialties/catalog';
import type { TeamApi } from '../api';
import { sealJsonText } from '../crypto';
import { applyDecision, makeEntry, teamView, type Author, type JournalEntry, type ProposalView } from '../journal';
import type { RosterView, StampedRow } from '../pull';
import { linkDecisionEntryId, undoMarkerEntryId, undoMarkerProposalId, UNDO_NOTE, undoneIds } from '../linkMarks';
import { importedPhotoId } from './apply';
import { currentCase, mutateCaseQuietly } from './commit';

/**
 * The lead's device and the LINK FOR ANOTHER APP (see packages/shared/src/teamLink.ts). What the link does lands in the real case DIRECTLY, with no approval queue:
 *   - ticks and pictures go in through the ordinary rules of the engine (`applyEntries`: the link's pseudo colleague owns every stage);
 *   - plan edits arrive as the link's suggestions; `absorbLinkProposals` applies each one to the real case (idempotent) and writes the lead's "accepted" entry for it, so every
 *     screen (the colleagues', the link's own, the Activity) shows it as accepted;
 *   - `undoLinkEntry` takes one of those changes back and writes a marker entry, so the Activity (on every device) shows "undone".
 * Everything is idempotent by entry id: any number of passes on any number of the lead's devices end in the same case and in one entry each.
 */

/** Make `d` (a draft) the record `next` is: removed keys go, the others are copied over. */
function becomes(d: CaseRecord, next: CaseRecord): void {
  if (next === d) return;
  for (const k of Object.keys(d)) if (!(k in next)) delete (d as unknown as Record<string, unknown>)[k];
  Object.assign(d, next);
}

/** The link's plan edits that nobody has answered yet. */
export function openLinkProposals(c: CaseRecord, sp: Pick<Specialty, 'steps'>, rows: readonly StampedRow[], roster: Pick<RosterView, 'lead' | 'events'>): ProposalView[] {
  if (!rows.some((r) => r.authorId === TEAM_LINK_AUTHOR_ID && r.entry.type === 'proposal')) return [];
  const view = teamView(c, sp, [roster.lead], [...roster.events, ...rows.map((r) => r.entry)], roster.lead.userId);
  return view.proposals.filter((p) => p.by.userId === TEAM_LINK_AUTHOR_ID && p.state === 'open');
}

/**
 * Apply every unanswered plan edit of the link to the real case, then write the lead's "accepted" entry for each (the case first: if the app closes between the two, the next pass writes the
 * entry; a plan edit applies once however often a pass runs, because `applyDecision` adds only what is missing and removes only what is there). Returns whether the case changed.
 * Never throws for an entry that cannot be sent (offline, or the case is gone: the next pass tries again).
 */
export async function absorbLinkProposals(
  api: Pick<TeamApi, 'appendEntry'>,
  teamId: string,
  key: CryptoKey,
  caseId: string,
  sp: Pick<Specialty, 'steps'>,
  rows: readonly StampedRow[],
  roster: RosterView,
  now: number,
): Promise<boolean> {
  const c = await currentCase(caseId);
  if (!c) return false;
  const open = openLinkProposals(c, sp, rows, roster).filter((p) => !undoneIds(rows.map((r) => r.entry)).has(p.proposalId));
  if (!open.length) return false;
  let changed = false;
  await mutateCaseQuietly(caseId, (d) => {
    for (const p of open) {
      const next = applyDecision(d, sp, { ...p, state: 'accepted' }, now);
      if (next !== d && JSON.stringify(next) !== JSON.stringify(d)) {
        becomes(d, next);
        changed = true;
      }
    }
  }, { auto: true });
  const lead: Author = { userId: roster.lead.userId, name: roster.lead.name };
  for (const p of open) {
    try {
      const entry = makeEntry(lead, { type: 'proposal_decision', proposalId: p.proposalId, decision: 'accepted' }, now, linkDecisionEntryId(p.proposalId));
      await api.appendEntry(teamId, { id: entry.id, kind: 'decision', data: await sealJsonText({ ...entry, by: { userId: lead.userId, name: lead.name } }, key) });
    } catch {
      /* the next pass tries again */
    }
  }
  return changed;
}

/* ------------------------------ Undo ------------------------------ */

/** Which kinds of link change can be taken back: a tick, a plan edit of a stage's steps or a plan row, a picture. (A comment and a new stage cannot.) */
export function canUndoLinkEntry(e: JournalEntry): boolean {
  return e.type === 'step_status' || e.type === 'photo_added' || (e.type === 'proposal' && e.target.kind !== 'new_stage');
}

/**
 * Take one change of the link back (the lead, on his own device): a tick goes back to planned (an un-tick to done), a plan edit is done the other way round (what it added is
 * removed, what it removed is added), a picture it added is deleted from the case. Then the marker entry is written, so every screen shows the change as undone. Idempotent: the
 * marker has an id made from the change, a second Undo finds the change already undone. Returns false for a change that cannot be taken back or that is not the link's.
 * The case change comes first; if the marker cannot be sent now it is sent by the next call (the Activity shows "undone" once it is there).
 */
export async function undoLinkEntry(args: {
  api: Pick<TeamApi, 'appendEntry'>;
  teamId: string;
  key: CryptoKey;
  caseId: string;
  sp: Pick<Specialty, 'steps'>;
  lead: Author;
  rows: readonly StampedRow[];
  entryId: string;
  now: number;
}): Promise<boolean> {
  const { api, teamId, key, caseId, sp, lead, rows, entryId, now } = args;
  const target = rows.find((r) => r.authorId === TEAM_LINK_AUTHOR_ID && r.entry.id === entryId)?.entry;
  if (!target || !canUndoLinkEntry(target)) return false;
  const done = undoneIds(rows.map((r) => r.entry)).has(entryId);
  if (!done) {
    if (target.type === 'photo_added') {
      const { deletePhoto } = await import('@/features/photos/service');
      await deletePhoto(importedPhotoId(target.blobId));
    } else {
      await mutateCaseQuietly(caseId, (d) => {
        if (target.type === 'step_status') {
          const stepKey = `${target.stageId}|${target.stepKey}`;
          const j: CaseJourney = parseJourney(d.journey) ?? { v: 1 };
          // A tick goes back to planned; taking an un-tick back marks the step done again (as of now).
          writeJourney(d, putMark(j, stepKey, target.status === 'planned' ? { s: 'done', at: now } : null, now));
          d.updatedAt = now;
        } else if (target.type === 'proposal') {
          const inverse = { add: target.change.remove, remove: target.change.add };
          const next = applyDecision(d, sp, { proposalId: `undo-${target.proposalId}`.slice(0, 64), target: target.target, change: inverse, state: 'accepted' }, now);
          becomes(d, next);
        }
      });
    }
  }
  try {
    const entry = makeEntry(lead, { type: 'proposal_decision', proposalId: undoMarkerProposalId(entryId), decision: 'declined', note: UNDO_NOTE }, now, undoMarkerEntryId(entryId));
    await api.appendEntry(teamId, { id: entry.id, kind: 'decision', data: await sealJsonText({ ...entry, by: { userId: lead.userId, name: lead.name } }, key) });
  } catch {
    /* sent by the next Undo of the same change; the case is already back */
  }
  return true;
}
