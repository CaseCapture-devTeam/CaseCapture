import { TEAM_LINK_AUTHOR_ID } from '@casecapture/shared';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { parseJourney, pruneMarks, putMark, writeJourney } from '@/features/cases/journey';
import { addPointPhoto, parsePointPhotos, pointPhotoRoom, writePointPhotos } from '@/features/cases/pointPhotos';
import type { Specialty } from '@/features/specialties/catalog';
import { applyDecision, teamView, type JournalEntry, type PhotoAddedEntry, type StepStatusEntry, type TeamMember } from '../journal';
import { undoneIds } from '../linkMarks';
import type { StampedRow } from '../pull';

/**
 * The lead's device absorbs what colleagues did into the lead's REAL case. Pure: no storage, no network, no clock (`now` is passed in).
 *
 * What is absorbed, in server order, from the rows ABOVE the floor (everything at or below it was absorbed before, by this device or by another one):
 *  - a contributor's step ticks, but only on the stages they own (the same rules `teamView` applies: the roster and the time of each entry decide);
 *  - an accepted suggestion (`applyDecision`, which is idempotent: absorbing it twice changes nothing);
 *  - a colleague's picture: it becomes a photo of the case with a deterministic id (`importedPhotoId`), linked under its step. The picture itself is
 *    downloaded by the engine; this file only says which ones to bring (`imports`).
 * Comments and suggestions that are still open are not absorbed: they stay in the journal.
 */

/** The local id of a colleague's picture once it is in the case: `tp` + the first 10 characters of its server id (12 characters in all, the longest a journey link allows). */
export const importedPhotoId = (blobId: string): string => `tp${blobId.slice(0, 10)}`;

/** One picture to bring into the case. */
export interface PhotoImport {
  /** The id the photo gets in the lead's case. */
  localId: string;
  blobId: string;
  w: number;
  h: number;
  stageId: string;
  /** Present when the picture belongs to one step (`chipKey(step text)`); a picture of a whole stage is kept in the case's step-photo category without a link. */
  stepKey?: string;
  /** Present when the picture belongs to one line of the diagnosis (the link for another app): its point key. */
  pointKey?: string;
  role: 'b' | 'd' | 'a';
  /** The entry's sequence number: the engine does not go past an import it could not finish. */
  seq: number;
  /** The server's time of the entry. */
  at: number;
}

export interface ApplyContext {
  /** Local photo ids that are in the case already. */
  have: ReadonlySet<string>;
  /** Local photo ids the dentist deleted for good (a tombstone): never brought back. */
  tombstones: ReadonlySet<string>;
  /** The roster at the start (the lead). */
  lead: TeamMember;
  /** Stop BEFORE this sequence number (the engine could not bring the picture of that entry yet). */
  until?: number;
  now: number;
}

export interface ApplyResult {
  c: CaseRecord;
  /** The highest sequence number looked at: the floor for the next pass. */
  appliedSeq: number;
  imports: PhotoImport[];
  /** Whether the case's content changed (a tick, an accepted suggestion, a link). */
  changed: boolean;
}

const stageStepKey = (e: Pick<StepStatusEntry, 'stageId' | 'stepKey'>): string => `${e.stageId}|${e.stepKey}`;

/**
 * `rows` holds every entry this device knows (the old ones too: who was on the team when decides what counts), with the roster's joins and removals
 * among them (they have `seq` 0). Only rows with a `seq` above `floor` change the case.
 */
export function applyEntries(c: CaseRecord, sp: Pick<Specialty, 'steps'>, rows: readonly StampedRow[], floor: number, ctx: ApplyContext, events: readonly JournalEntry[] = []): ApplyResult {
  const limit = ctx.until ?? Number.POSITIVE_INFINITY;
  const scanned = rows.filter((r) => r.seq < limit);
  const fresh = scanned.filter((r) => r.seq > floor);
  const appliedSeq = fresh.reduce((m, r) => Math.max(m, r.seq), floor);
  if (!fresh.length) return { c, appliedSeq, imports: [], changed: false };

  // Who was on the team, and what each entry means, is decided by the journal's own rules over EVERYTHING known (the old rows set the context).
  const all: JournalEntry[] = [...events, ...scanned.map((r) => r.entry)];
  const view = teamView(c, sp, [ctx.lead], all, ctx.lead.userId);
  const rejected = new Set(view.rejected.map((x) => x.entry.id));
  // A change of the link for another app that the lead took back with Undo must not be absorbed after all (the Undo may come before this device has absorbed the entry).
  const undone = undoneIds(all);
  const valid = (r: StampedRow) => !rejected.has(r.entry.id) && !(r.authorId === TEAM_LINK_AUTHOR_ID && undone.has(r.entry.id));

  const d: CaseRecord = structuredClone(c);
  let changed = false;

  // 1. Ticks of contributors on their own stages. The lead's own ticks are the case itself; a tick of the lead's entry is never replayed over it.
  const marks = new Map<string, StepStatusEntry>();
  for (const r of fresh) {
    if (r.entry.type !== 'step_status' || r.authorId === ctx.lead.userId || !valid(r)) continue;
    const prev = marks.get(stageStepKey(r.entry));
    // The same order `teamView` uses: later wins, the id breaks a tie.
    if (!prev || r.entry.at > prev.at || (r.entry.at === prev.at && r.entry.id > prev.id)) marks.set(stageStepKey(r.entry), r.entry);
  }
  if (marks.size) {
    // `putMark` is the one writer of a step's status: an un-tick is remembered in `journey.cleared` (at the entry's own time, the same on every device),
    // so a copy of the case on the lead's other device that still holds the tick does not bring it back.
    let j: CaseJourney = parseJourney(d.journey) ?? { v: 1 };
    for (const [key, e] of marks) {
      const before = JSON.stringify([j.marks?.[key], j.cleared?.[key]]);
      j = putMark(j, key, e.status === 'planned' ? null : e.status === 'done' ? { s: 'done', at: e.doneAt ?? e.at } : { s: 'skipped' }, e.at);
      if (before !== JSON.stringify([j.marks?.[key], j.cleared?.[key]])) changed = true;
    }
    writeJourney(d, j);
  }

  // 2. Accepted suggestions (the lead's decision, in the order it was made).
  const proposals = new Map(view.proposals.map((p) => [p.proposalId, p]));
  for (const r of fresh) {
    if (r.entry.type !== 'proposal_decision' || r.entry.decision !== 'accepted' || !valid(r)) continue;
    const p = proposals.get(r.entry.proposalId);
    // A plan edit of the link for another app is applied the moment it is seen (`absorbLinkProposals`); the lead's answer to it only tells the screens. Applying it again here would bring back
    // a change the lead took back with Undo.
    if (!p || p.by.userId === TEAM_LINK_AUTHOR_ID) continue;
    const next = applyDecision(d, sp, { ...p, state: 'accepted' });
    // `applyDecision` answers a new case record every time; only a real difference counts (accepting twice changes nothing).
    if (next !== d && JSON.stringify(next) !== JSON.stringify(d)) {
      Object.assign(d, next);
      changed = true;
    }
  }

  // 3. Colleagues' pictures.
  const imports: PhotoImport[] = [];
  const links: Array<{ key: string; id: string; r: 'b' | 'd' | 'a' }> = [];
  const pointLinks: Array<{ key: string; id: string }> = [];
  for (const r of fresh) {
    if (r.entry.type !== 'photo_added' || !valid(r)) continue;
    const e: PhotoAddedEntry = r.entry;
    const localId = importedPhotoId(e.blobId);
    if (ctx.tombstones.has(localId)) continue;
    if (!ctx.have.has(localId) && !imports.some((x) => x.localId === localId)) {
      imports.push({ localId, blobId: e.blobId, w: e.w, h: e.h, stageId: e.stageId, ...(e.stepKey ? { stepKey: e.stepKey } : {}), ...(e.pointKey ? { pointKey: e.pointKey } : {}), role: e.r, seq: r.seq, at: r.entry.at });
    }
    if (e.pointKey) pointLinks.push({ key: e.pointKey, id: localId });
    else if (e.stepKey) links.push({ key: `${e.stageId}|${e.stepKey}`, id: localId, r: e.r });
  }
  if (links.length) {
    const j: CaseJourney = parseJourney(d.journey) ?? { v: 1 };
    const photos = { ...(j.photos ?? {}) };
    for (const l of links) {
      const already = Object.values(photos).some((list) => list.some((x) => x.id === l.id));
      if (already) continue;
      photos[l.key] = [...(photos[l.key] ?? []), { id: l.id, r: l.r }].slice(0, 40);
      changed = true;
    }
    writeJourney(d, { ...j, photos });
  }

  // A picture added to a line of the diagnosis is linked to that point (the same link the lead's own Diagnose screen makes), once.
  if (pointLinks.length) {
    let pp = parsePointPhotos(d.pointPhotos);
    for (const l of pointLinks) {
      if (pp?.points[l.key]?.some((x) => x.id === l.id) || pointPhotoRoom(pp, l.key, l.id) !== 'ok') continue;
      pp = addPointPhoto(pp, l.key, l.id);
      changed = true;
    }
    writePointPhotos(d, pp);
  }

  if (!changed) return { c, appliedSeq, imports, changed: false };
  // A tick on a step that is not there any more is dropped like any other.
  writeJourney(d, pruneMarks(d, sp));
  d.updatedAt = ctx.now;
  return { c: d, appliedSeq, imports, changed: true };
}
