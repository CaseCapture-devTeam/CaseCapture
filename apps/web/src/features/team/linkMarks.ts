import type { JournalEntry } from './journal';

/**
 * The small, pure facts about the LINK FOR ANOTHER APP that the journal and the Activity feed share (no storage, no network): the ids of the lead's own entries about a link's changes.
 * The engine's side (what is applied to the real case) is `lead/link.ts`.
 */

/** The lead's "accepted" entry for a link's plan edit has an id made from it, so a second write (the other device, a retry) is the same entry, never two. */
export const linkDecisionEntryId = (proposalId: string): string => `l${proposalId.slice(0, 11)}`;

/** The marker that says "this change of the link was undone": a lead entry about a suggestion that does not exist, with an id and a `proposalId` made from the undone entry. */
export const undoMarkerEntryId = (entryId: string): string => `u${entryId.slice(0, 11)}`;
export const undoMarkerProposalId = (entryId: string): string => `u-${entryId}`;
export const UNDO_NOTE = 'undone';

/** The ids of the link's entries that were undone (from the markers among the entries). */
export function undoneIds(entries: readonly JournalEntry[]): Set<string> {
  const out = new Set<string>();
  for (const entry of entries) {
    if (entry.type === 'proposal_decision' && entry.decision === 'declined' && entry.note === UNDO_NOTE && entry.proposalId.startsWith('u-')) out.add(entry.proposalId.slice(2));
  }
  return out;
}
