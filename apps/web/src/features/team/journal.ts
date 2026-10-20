import { TEAM_CASE_ID_RE, TEAM_LINK_AUTHOR_ID } from '@casecapture/shared';
import type { CaseJourney, CaseRecord, Tag } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { addStage, deriveJourney, parseJourney, pruneMarks, restoreSlots, setAddedSteps, writeJourney, type DeriveOptions, type JourneyView, type StepStatus } from '@/features/cases/journey';
import { chipKey } from '@/lib/chipAlias';
import { uid } from '@/lib/text';
import { readChartLayer, readChartCore, isChartSide } from './charts/read';
import { CHART_ID_RE, CHART_LIMITS, type ChartBatch, type ChartEditCore, type ChartSide } from './charts/types';

/**
 * The team journal: how several dentists work on ONE case without ever overwriting each other.
 *
 * The idea: nobody edits a shared file. Each member keeps their OWN append-only list of entries ("I ticked this step", "I wrote this
 * comment", "I suggest this change"), and everyone reads all the lists together. Two people can never conflict because two people never write
 * to the same list. What the case looks like to a viewer is `teamView`: the lead's case body with the merged journal folded on top.
 *
 * Everything here is pure (no React, no storage, no clock): the same entries in any order give the same answer, on every device. Where the
 * lists are kept (a Google Drive folder, or something else) is not this file's business: see `store.ts`.
 */

export type TeamRole = 'lead' | 'contributor' | 'viewer';

export interface TeamMember {
  userId: string;
  name: string;
  /** The member's own specialty id, as a label only. */
  specialty?: string;
  role: TeamRole;
  joinedAt: number;
  /** The stages this contributor owns: only they (and the lead) may tick the steps of those stages. */
  stageIds?: string[];
  /**
   * The lead lets this contributor edit the two tooth charts (the edit waits for the lead's approval). Sealed in the stage grant beside `stageIds`; a viewer never
   * has it. Missing = false.
   */
  charts?: boolean;
  /** False while none of the member's devices holds the case key yet (they were added by name and no device of theirs has come online); missing = unknown. */
  keyReady?: boolean;
}

/** The stage id that means "every stage" in a member's `stageIds`: the pseudo colleague a link for another app writes as owns them all (a colleague's own grant never holds it, see `parseMember` callers). */
export const ALL_STAGES = '*';

/** Does this contributor own the stage? */
export const ownsStage = (m: Pick<TeamMember, 'stageIds'>, stageId: string): boolean => !!m.stageIds && (m.stageIds.includes(stageId) || m.stageIds.includes(ALL_STAGES));

export interface Author {
  userId: string;
  name: string;
}

export const COMMENT_MAX = 500;
export const REASON_MAX = 300;
export const PROPOSAL_NOTE_MAX = 300;
export const DECISION_NOTE_MAX = 300;
export const STEP_TEXT_MAX = 80;
export const CHANGE_ITEMS_MAX = 20;
const NAME_MAX = 80;

export type ProposalTarget = { kind: 'stage_steps'; stageId: string } | { kind: 'plan_row'; rowId: string } | { kind: 'new_stage'; specialty: string; title: string };

export interface ProposalChange {
  add?: string[];
  remove?: string[];
  note?: string;
}

interface EntryBase {
  /** 12 random characters. Entries are told apart (and de-duplicated) by this alone. */
  id: string;
  /** ms since 1970, from the writer's clock. */
  at: number;
  by: Author;
}
export interface StepStatusEntry extends EntryBase {
  type: 'step_status';
  stageId: string;
  /** `chipKey(step text)`: how the step is identified in the journey's marks. */
  stepKey: string;
  status: StepStatus;
  doneAt?: number;
}
export interface CommentEntry extends EntryBase {
  type: 'comment';
  stageId: string;
  text: string;
  /**
   * A DRAFT may carry the account ids the comment mentions; `useSharedCase.write` takes them off before the entry is made. They are never part of a stored or
   * sealed entry (`parseEntry` does not read them): the server learns them only as plain ids beside the ciphertext.
   */
  mentions?: string[];
}
export interface ProposalEntry extends EntryBase {
  type: 'proposal';
  proposalId: string;
  target: ProposalTarget;
  change: ProposalChange;
  /** Why: always required. */
  reason: string;
}
export interface ProposalDecisionEntry extends EntryBase {
  type: 'proposal_decision';
  /** The suggestion's id, or the `chartId` of a colleague's tooth-chart batch (an id that matches no suggestion is looked up among the batches). */
  proposalId: string;
  decision: 'accepted' | 'declined';
  note?: string;
}
export interface MemberJoinedEntry extends EntryBase {
  type: 'member_joined';
  member: TeamMember;
}
export interface MemberRemovedEntry extends EntryBase {
  type: 'member_removed';
  userId: string;
}
/**
 * A colleague added a picture to one of their stages. `blobId` is the id of the encrypted picture on the server (16 URL-safe characters, made by the server),
 * `r` its role in the step (before, during or after), `w` and `h` its size in pixels. The lead's device later imports it into the real case.
 */
export interface PhotoAddedEntry extends EntryBase {
  type: 'photo_added';
  stageId: string;
  blobId: string;
  /** Set when the picture belongs to one step (`chipKey(step text)`) rather than to the stage as a whole. */
  stepKey?: string;
  /**
   * Set when the picture belongs to one line of the diagnosis (the link for another app adds these): the line's point key, `c:<chipKey(words)>` (see `cases/pointPhotos.ts`). Such a picture has
   * no step; its `stageId` is only a placeholder (`DIAGNOSIS_STAGE`).
   */
  pointKey?: string;
  r: 'b' | 'd' | 'a';
  w: number;
  h: number;
}
/**
 * A colleague who may edit the tooth charts chose something on one of them (everything of one pop-up session is one batch). It waits for the lead (kind `chart`
 * on the server): see `charts/types.ts`. `chartId` names the batch, so the lead's answer and a replay find it.
 */
export interface ChartEditEntry extends EntryBase, ChartEditCore {
  type: 'chart_edit';
  chartId: string;
  side: ChartSide;
}
/** The `stageId` of a picture added to a diagnosis line (it belongs to no stage). */
export const DIAGNOSIS_STAGE = 'dx';

export type JournalEntry = StepStatusEntry | CommentEntry | ProposalEntry | ProposalDecisionEntry | MemberJoinedEntry | MemberRemovedEntry | PhotoAddedEntry | ChartEditEntry;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** What a screen hands over to write an entry: everything but the id, the time and the author. */
export type EntryDraft = DistributiveOmit<JournalEntry, 'id' | 'at' | 'by'>;

export function makeEntry(by: Author, draft: EntryDraft, now: number = Date.now(), id: string = uid(12)): JournalEntry {
  return { ...draft, id, at: now, by } as JournalEntry;
}

/* ------------------------------ reading an entry from anywhere ------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);
const nonEmpty = (v: unknown, max: number): string | null => {
  const s = text(typeof v === 'string' ? v.trim() : v, max);
  return s ? s : null;
};
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
/** A picture side in pixels: a whole number from 1 to 20,000 (anything else in a shared entry is a mistake or a forgery). */
const isPixels = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 20_000;

function parseAuthor(raw: unknown): Author | null {
  if (!isObj(raw) || !isId(raw.userId)) return null;
  const name = nonEmpty(raw.name, NAME_MAX);
  return name ? { userId: raw.userId, name } : null;
}

/** A list of step texts: trimmed, blanks dropped, long ones cut, duplicates (same chip) dropped, at most CHANGE_ITEMS_MAX. */
function parseTexts(raw: unknown): string[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== 'string') return null;
    const s = x.trim().slice(0, STEP_TEXT_MAX).trim();
    if (!s || seen.has(chipKey(s))) continue;
    seen.add(chipKey(s));
    if (out.length < CHANGE_ITEMS_MAX) out.push(s);
  }
  return out;
}

function parseChange(raw: unknown): ProposalChange | null {
  if (!isObj(raw)) return null;
  const add = parseTexts(raw.add);
  const remove = parseTexts(raw.remove);
  if (!add || !remove) return null;
  let note: string | undefined;
  if (raw.note !== undefined) {
    const n = text(typeof raw.note === 'string' ? raw.note.trim() : raw.note, PROPOSAL_NOTE_MAX);
    if (n === null) return null;
    if (n) note = n;
  }
  if (!add.length && !remove.length && !note) return null;
  return { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}), ...(note ? { note } : {}) };
}

function parseTarget(raw: unknown): ProposalTarget | null {
  if (!isObj(raw)) return null;
  if (raw.kind === 'stage_steps') return nonEmpty(raw.stageId, 80) ? { kind: 'stage_steps', stageId: raw.stageId as string } : null;
  if (raw.kind === 'plan_row') return nonEmpty(raw.rowId, 80) ? { kind: 'plan_row', rowId: raw.rowId as string } : null;
  if (raw.kind === 'new_stage') {
    const specialty = nonEmpty(raw.specialty, 40);
    const title = nonEmpty(raw.title, 80);
    return specialty && title ? { kind: 'new_stage', specialty, title } : null;
  }
  return null;
}

export function parseMember(raw: unknown): TeamMember | null {
  if (!isObj(raw) || !isId(raw.userId)) return null;
  const name = nonEmpty(raw.name, NAME_MAX);
  if (!name || (raw.role !== 'lead' && raw.role !== 'contributor' && raw.role !== 'viewer') || !isTime(raw.joinedAt)) return null;
  const out: TeamMember = { userId: raw.userId, name, role: raw.role, joinedAt: raw.joinedAt };
  if (typeof raw.specialty === 'string' && raw.specialty.length <= 40 && raw.specialty) out.specialty = raw.specialty;
  if (Array.isArray(raw.stageIds)) out.stageIds = [...new Set(raw.stageIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 80))];
  if (raw.charts === true) out.charts = true;
  return out;
}

/**
 * One entry read from anywhere (a file in Drive, the device): the entry as it should be used, or null when it is damaged, too long, from a
 * newer app that has types this one does not know, or not an object. Never throws: an older app must not break on a newer entry.
 */
export function parseEntry(raw: unknown): JournalEntry | null {
  try {
    if (!isObj(raw) || !isId(raw.id) || !isTime(raw.at)) return null;
    const by = parseAuthor(raw.by);
    if (!by) return null;
    const base = { id: raw.id, at: raw.at, by };
    switch (raw.type) {
      case 'step_status': {
        const stageId = nonEmpty(raw.stageId, 80);
        const stepKey = nonEmpty(raw.stepKey, 200);
        if (!stageId || !stepKey || (raw.status !== 'planned' && raw.status !== 'done' && raw.status !== 'skipped')) return null;
        return { ...base, type: 'step_status', stageId, stepKey, status: raw.status, ...(isTime(raw.doneAt) ? { doneAt: raw.doneAt } : {}) };
      }
      case 'comment': {
        const stageId = nonEmpty(raw.stageId, 80);
        const body = nonEmpty(raw.text, COMMENT_MAX);
        return stageId && body ? { ...base, type: 'comment', stageId, text: body } : null;
      }
      case 'proposal': {
        const target = parseTarget(raw.target);
        const change = parseChange(raw.change);
        const reason = nonEmpty(raw.reason, REASON_MAX);
        return isId(raw.proposalId) && target && change && reason ? { ...base, type: 'proposal', proposalId: raw.proposalId, target, change, reason } : null;
      }
      case 'proposal_decision': {
        if (!isId(raw.proposalId) || (raw.decision !== 'accepted' && raw.decision !== 'declined')) return null;
        const note = raw.note === undefined ? '' : text(typeof raw.note === 'string' ? raw.note.trim() : raw.note, DECISION_NOTE_MAX);
        if (note === null) return null;
        return { ...base, type: 'proposal_decision', proposalId: raw.proposalId, decision: raw.decision, ...(note ? { note } : {}) };
      }
      case 'member_joined': {
        const member = parseMember(raw.member);
        return member ? { ...base, type: 'member_joined', member } : null;
      }
      case 'member_removed':
        return isId(raw.userId) ? { ...base, type: 'member_removed', userId: raw.userId } : null;
      case 'photo_added': {
        const stageId = nonEmpty(raw.stageId, 80);
        const stepKey = raw.stepKey === undefined ? undefined : nonEmpty(raw.stepKey, 200);
        const pointKey = raw.pointKey === undefined ? undefined : typeof raw.pointKey === 'string' && /^c:.{1,200}$/s.test(raw.pointKey) ? raw.pointKey : null;
        if (!stageId || typeof raw.blobId !== 'string' || !TEAM_CASE_ID_RE.test(raw.blobId) || stepKey === null || pointKey === null) return null;
        if (raw.r !== 'b' && raw.r !== 'd' && raw.r !== 'a') return null;
        if (!isPixels(raw.w) || !isPixels(raw.h)) return null;
        return { ...base, type: 'photo_added', stageId, blobId: raw.blobId, ...(stepKey ? { stepKey } : {}), ...(pointKey ? { pointKey } : {}), r: raw.r, w: raw.w, h: raw.h };
      }
      case 'chart_edit': {
        if (typeof raw.chartId !== 'string' || !CHART_ID_RE.test(raw.chartId) || !isChartSide(raw.side)) return null;
        const core = readChartCore(raw, raw.side);
        return core ? { ...base, type: 'chart_edit', chartId: raw.chartId, side: raw.side, ...core } : null;
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * The journal file of ONE member, read from storage: damaged entries are dropped, and so is every entry that is not by that member (a member
 * only ever writes their own list, so a foreign entry in it is a forgery or a mistake and counts for nothing).
 */
export function acceptJournal(ownerId: string, raw: unknown): JournalEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: JournalEntry[] = [];
  for (const r of raw) {
    const e = parseEntry(r);
    if (e && e.by.userId === ownerId) out.push(e);
  }
  return out;
}

/* ------------------------------ merging ------------------------------ */

const byTime = (a: JournalEntry, b: JournalEntry): number => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Every member's list as one: de-duplicated by `id`, ordered by time and then id. Deterministic: the same entries in any order, in any
 * number of lists, always give the same result (an entry that appears twice with different content keeps the one that sorts first).
 */
export function mergeJournals(journals: readonly (readonly JournalEntry[])[]): JournalEntry[] {
  const all: JournalEntry[] = [];
  for (const j of journals) for (const e of j) all.push(e);
  all.sort((a, b) => byTime(a, b) || (JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0));
  const seen = new Set<string>();
  return all.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
}

/* ------------------------------ the team's view of the case ------------------------------ */

export type ProposalState = 'open' | 'accepted' | 'declined';

export interface ProposalView {
  proposalId: string;
  at: number;
  by: Author;
  target: ProposalTarget;
  change: ProposalChange;
  reason: string;
  state: ProposalState;
  decision?: { at: number; by: Author; note?: string };
}

export interface CommentView {
  id: string;
  at: number;
  by: Author;
  text: string;
}

export interface StageTeamInfo {
  comments: CommentView[];
  commentCount: number;
  /** The members who own this stage. */
  owners: TeamMember[];
  /** The viewer may tick this stage's steps. */
  canEdit: boolean;
  /** The latest valid entry about this stage (ms), or null. */
  lastActivity: number | null;
}

export type RejectReason =
  | 'not_member'
  | 'read_only'
  | 'not_owner'
  | 'not_lead'
  | 'lead_edits_directly'
  | 'duplicate'
  | 'unknown_proposal'
  | 'already_decided'
  | 'second_lead'
  | 'unknown_member'
  /** A chart edit from a contributor the lead has not allowed to edit the tooth charts. */
  | 'no_chart_permission'
  /** The case already has the most chart edits waiting for the lead (20): this one is ignored until one is answered. */
  | 'too_many_waiting';

export interface TeamView {
  /** The lead's journey with the team's step status folded in. */
  journey: JourneyView;
  /** Who is on the team now (after joins and removals), the lead first. */
  members: TeamMember[];
  viewerRole: TeamRole | null;
  /** By stage id (every stage of `journey`). */
  stages: Record<string, StageTeamInfo>;
  /** Oldest first. */
  proposals: ProposalView[];
  openProposals: number;
  commentCount: number;
  /** Comments and suggestions by others that came after `since` (0 when `since` is not given). */
  unread: number;
  lastActivity: number | null;
  /** Entries that were left out, with the reason (for a "why is my tick not showing?" explanation and for tests). */
  rejected: { entry: JournalEntry; reason: RejectReason }[];
  /** The viewer is the lead, or a contributor who owns this stage. */
  canEdit(stageId: string): boolean;
  /** The viewer is a contributor (the lead changes the case directly; a viewer cannot suggest). */
  canPropose: boolean;
  /** The viewer is the lead. */
  canDecide: boolean;
  /**
   * Every valid tooth-chart batch (waiting, approved, refused), oldest first. An approved batch that is not yet part of the shared copy (`applied: false`) is kept so the
   * screens keep drawing it. See `charts/overlay.ts` for the helpers the chart screens use.
   */
  chartBatches: ChartBatch[];
  /** The viewer is a contributor the lead allowed to edit the tooth charts. */
  canEditCharts: boolean;
}

export interface TeamViewOptions extends DeriveOptions {
  /** Count what others wrote after this moment as unread. */
  since?: number;
}

/**
 * The rules, applied to the merged journal in order (so "who was on the team" is judged at the moment of each entry):
 *  - an entry counts only if its author is on the team at that moment (a removed member's later entries are ignored);
 *  - a step is ticked by the lead or by the contributor who owns its stage; the LATEST such entry per step wins;
 *  - comments: lead and contributors; suggestions: contributors only (the lead edits the case directly), always with a reason;
 *  - a decision counts only from the lead, and only the first one on a suggestion;
 *  - joins and removals count only from the lead, and the lead can never be removed or joined twice.
 * Nothing here changes the case itself: accepting a suggestion is `applyDecision`, run on the lead's device.
 */
export function teamView(body: CaseRecord, sp: Pick<Specialty, 'steps'>, members: readonly TeamMember[], entries: readonly JournalEntry[], viewerId: string, opts: TeamViewOptions = {}): TeamView {
  const roster = new Map<string, TeamMember>(members.map((m) => [m.userId, { ...m }]));
  const rejected: TeamView['rejected'] = [];
  const marks = new Map<string, StepStatusEntry>();
  const comments: CommentEntry[] = [];
  const proposals = new Map<string, ProposalView>();
  const charts = new Map<string, ChartBatch & { entry?: ChartEditEntry }>();
  const lastByStage = new Map<string, number>();
  const touch = (stageId: string, at: number) => lastByStage.set(stageId, Math.max(lastByStage.get(stageId) ?? 0, at));
  let lastActivity: number | null = null;
  let unread = 0;
  const since = opts.since;

  for (const e of mergeJournals([entries])) {
    const author = roster.get(e.by.userId);
    const no = (reason: RejectReason) => void rejected.push({ entry: e, reason });
    if (!author) {
      no('not_member');
      continue;
    }
    const isLead = author.role === 'lead';
    const owns = (stageId: string) => isLead || (author.role === 'contributor' && ownsStage(author, stageId));
    const mine = e.by.userId === viewerId;
    switch (e.type) {
      case 'step_status':
        if (!owns(e.stageId)) {
          no(author.role === 'viewer' ? 'read_only' : 'not_owner');
          continue;
        }
        marks.set(`${e.stageId}|${e.stepKey}`, e);
        touch(e.stageId, e.at);
        break;
      case 'photo_added':
        if (!owns(e.stageId)) {
          no(author.role === 'viewer' ? 'read_only' : 'not_owner');
          continue;
        }
        touch(e.stageId, e.at);
        break;
      case 'comment':
        if (author.role === 'viewer') {
          no('read_only');
          continue;
        }
        comments.push(e);
        touch(e.stageId, e.at);
        if (since !== undefined && !mine && e.at > since) unread++;
        break;
      case 'proposal':
        if (author.role !== 'contributor') {
          no(author.role === 'viewer' ? 'read_only' : 'lead_edits_directly');
          continue;
        }
        if (proposals.has(e.proposalId)) {
          no('duplicate');
          continue;
        }
        proposals.set(e.proposalId, { proposalId: e.proposalId, at: e.at, by: e.by, target: e.target, change: e.change, reason: e.reason, state: 'open' });
        if (e.target.kind === 'stage_steps') touch(e.target.stageId, e.at);
        if (since !== undefined && !mine && e.at > since) unread++;
        break;
      case 'proposal_decision': {
        const p = proposals.get(e.proposalId);
        const batch = p ? undefined : charts.get(e.proposalId);
        if (!isLead) {
          no('not_lead');
          continue;
        }
        if (batch) {
          // The lead's answer to a colleague's tooth-chart batch (its `chartId` rides in `proposalId`); the first answer is the only one.
          if (batch.state !== 'waiting') {
            no('already_decided');
            continue;
          }
          batch.state = e.decision === 'accepted' ? 'approved' : 'refused';
          batch.decision = { at: e.at, by: e.by, ...(e.note ? { note: e.note } : {}) };
          if (since !== undefined && !mine && e.at > since) unread++;
          break;
        }
        if (!p) {
          no('unknown_proposal');
          continue;
        }
        if (p.state !== 'open') {
          no('already_decided');
          continue;
        }
        p.state = e.decision;
        p.decision = { at: e.at, by: e.by, ...(e.note ? { note: e.note } : {}) };
        if (since !== undefined && !mine && e.at > since) unread++;
        break;
      }
      case 'chart_edit': {
        // Only a contributor the lead allowed to edit the tooth charts; the lead edits the real charts directly; the roster at this moment decides.
        if (author.role !== 'contributor' || !author.charts) {
          no(author.role === 'viewer' ? 'read_only' : author.role === 'lead' ? 'lead_edits_directly' : 'no_chart_permission');
          continue;
        }
        if (charts.has(e.chartId)) {
          no('duplicate');
          continue;
        }
        const { id: entryId, type: _t, by, at, ...rest } = e;
        void _t;
        charts.set(e.chartId, { ...rest, at, by, state: 'waiting', applied: false, source: 'journal', entryId, entry: e });
        if (e.stageId) touch(e.stageId, e.at);
        if (since !== undefined && !mine && e.at > since) unread++;
        break;
      }
      case 'member_joined':
        if (!isLead) {
          no('not_lead');
          continue;
        }
        if (e.member.role === 'lead') {
          no('second_lead');
          continue;
        }
        roster.set(e.member.userId, { ...e.member });
        break;
      case 'member_removed': {
        const target = roster.get(e.userId);
        if (!isLead) {
          no('not_lead');
          continue;
        }
        if (!target || target.role === 'lead') {
          no(target ? 'second_lead' : 'unknown_member');
          continue;
        }
        roster.delete(e.userId);
        break;
      }
    }
    lastActivity = Math.max(lastActivity ?? 0, e.at);
  }

  const chartBatches = foldChartBatches(body, charts, roster, rejected);

  // Fold the winning step status onto the lead's own marks, then read the journey the usual way.
  const base: CaseJourney = parseJourney(body.journey) ?? { v: 1 };
  const folded = { ...(base.marks ?? {}) };
  for (const [key, e] of marks) {
    if (e.status === 'planned') delete folded[key];
    else folded[key] = e.status === 'done' ? { s: 'done', at: e.doneAt ?? e.at } : { s: 'skipped' };
  }
  const withMarks: CaseJourney = { ...base };
  if (Object.keys(folded).length) withMarks.marks = folded;
  else delete withMarks.marks;
  const journey = deriveJourney({ ...body, journey: withMarks }, sp, opts);

  // The pseudo colleague of a link for another app writes and ticks like a contributor, but it is not a person: it is left out of the lists of people (the roster, mentions, the treatment-team credit).
  const list = [...roster.values()].filter((m) => m.userId !== TEAM_LINK_AUTHOR_ID).sort((a, b) => (a.role === 'lead' ? -1 : 0) - (b.role === 'lead' ? -1 : 0) || a.joinedAt - b.joinedAt || (a.userId < b.userId ? -1 : 1));
  const viewer = roster.get(viewerId);
  const canEdit = (stageId: string): boolean => !!viewer && (viewer.role === 'lead' || (viewer.role === 'contributor' && ownsStage(viewer, stageId)));
  const stages: Record<string, StageTeamInfo> = {};
  for (const s of journey.stages) {
    const own = comments.filter((c) => c.stageId === s.id).map((c) => ({ id: c.id, at: c.at, by: c.by, text: c.text }));
    stages[s.id] = { comments: own, commentCount: own.length, owners: list.filter((m) => m.role === 'contributor' && m.stageIds?.includes(s.id)), canEdit: canEdit(s.id), lastActivity: lastByStage.get(s.id) ?? null };
  }
  const all = [...proposals.values()];
  return {
    journey,
    members: list,
    viewerRole: viewer?.role ?? null,
    stages,
    proposals: all,
    openProposals: all.filter((p) => p.state === 'open').length,
    commentCount: comments.length,
    unread,
    // (A moment of 0 is "unknown", never "1 January 1970": the joins the roster is rebuilt from can carry no time.)
    lastActivity: lastActivity !== null && lastActivity > 0 ? lastActivity : null,
    rejected,
    canEdit,
    canPropose: viewer?.role === 'contributor',
    canDecide: viewer?.role === 'lead',
    chartBatches,
    canEditCharts: viewer?.role === 'contributor' && viewer.charts === true,
  };
}

/**
 * The tooth-chart batches after the journal was read: the lead's `_decided` (in the case body) answers a batch the journal still shows as waiting, a batch only the
 * lead's `_pending` holds (its journal row is not here) is added when its author is still a contributor with the permission, and no more than 20 batches wait at
 * once (the later ones are left out with the reason `too_many_waiting`). Oldest first.
 */
function foldChartBatches(
  body: Pick<CaseRecord, 'widgets'>,
  journal: ReadonlyMap<string, ChartBatch & { entry?: ChartEditEntry }>,
  roster: ReadonlyMap<string, TeamMember>,
  rejected: TeamView['rejected'],
): ChartBatch[] {
  const layer = readChartLayer(body.widgets);
  const all = new Map(journal);
  for (const p of layer.pending) {
    const author = roster.get(p.by.userId);
    if (all.has(p.chartId) || layer.decided.has(p.chartId) || author?.role !== 'contributor' || !author.charts) continue;
    const { chartId, side, by, at, ...core } = p;
    all.set(chartId, { ...core, chartId, side, at, by: { userId: by.userId, name: author.name }, state: 'waiting', applied: false, source: 'body' });
  }
  const list = [...all.values()].sort((a, b) => a.at - b.at || (a.chartId < b.chartId ? -1 : a.chartId > b.chartId ? 1 : 0));
  let waiting = 0;
  const out: ChartBatch[] = [];
  for (const b of list) {
    const answer = layer.decided.get(b.chartId);
    if (b.state === 'waiting' && answer) b.state = answer === 'a' ? 'approved' : 'refused';
    b.applied = answer !== undefined && answer === (b.state === 'approved' ? 'a' : b.state === 'refused' ? 'r' : undefined);
    if (b.state === 'waiting' && ++waiting > CHART_LIMITS.waiting) {
      if (b.entry) rejected.push({ entry: b.entry, reason: 'too_many_waiting' });
      continue;
    }
    const { entry: _entry, ...view } = b;
    void _entry;
    out.push(view);
  }
  return out;
}

/* ------------------------------ what accepting does ------------------------------ */

const clean = (s: string): string => s.trim().slice(0, STEP_TEXT_MAX);

/** The chips a stage holds in a case (a phase's are in `steps`, an added stage's in the journey). */
export function chipsOf(c: Pick<CaseRecord, 'steps' | 'journey'>, stageId: string): Tag[] {
  if (stageId.startsWith('x:')) return c.journey?.added?.find((a) => a.id === stageId)?.steps ?? [];
  return c.steps?.[stageId.slice(2)] ?? [];
}

function withChanges(chips: readonly Tag[], change: ProposalChange): Tag[] {
  const drop = new Set((change.remove ?? []).map((x) => chipKey(x)));
  const out = chips.filter((t) => !drop.has(chipKey(t.text))).map((t) => ({ text: t.text, hl: !!t.hl }));
  const have = new Set(out.map((t) => chipKey(t.text)));
  for (const raw of change.add ?? []) {
    const text = clean(raw);
    if (text && !have.has(chipKey(text))) {
      have.add(chipKey(text));
      out.push({ text, hl: false });
    }
  }
  return out;
}

/** The id of the stage a "new stage" suggestion makes: derived from the suggestion, so applying it twice finds it and does nothing. */
export const stageIdOfProposal = (proposalId: string): string => `x:${proposalId}`;

/**
 * What the LEAD's device does to the case when it accepts a suggestion (a new case record; the input is untouched): add or remove step chips
 * in a stage (through the journey's own functions, so a removed step loses its status), add or remove values in a plan row, or add a stage.
 * A suggestion that is not `accepted` (still open, or declined) changes nothing, and accepting twice changes nothing the second time: adding
 * what is already there and removing what is already gone are no-ops, and a new stage has an id derived from the suggestion. The note of a
 * suggestion is for people to read; it is not written into the case. `now` (when given) becomes the case's `updatedAt`.
 */
export function applyDecision(body: CaseRecord, sp: Pick<Specialty, 'steps'>, proposal: Pick<ProposalView, 'proposalId' | 'target' | 'change' | 'state'>, now?: number): CaseRecord {
  if (proposal.state !== 'accepted') return body;
  const d = structuredClone(body);
  const { target, change } = proposal;
  if (target.kind === 'stage_steps') {
    const next = withChanges(chipsOf(d, target.stageId), change);
    let j: CaseJourney | undefined = d.journey;
    if (target.stageId.startsWith('x:')) {
      if (!j?.added?.some((a) => a.id === target.stageId)) return body;
      j = setAddedSteps(j, target.stageId, next);
    } else {
      // A phase only exists when the specialty has it (or the case still holds chips in that slot).
      d.steps = { ...d.steps, [target.stageId.slice(2)]: next };
      // A colleague's suggestion lands in a stage the lead removed: the stage comes back (nothing is ever written into a stage that is not shown).
      if (next.length) j = restoreSlots(j, [target.stageId.slice(2)]);
    }
    writeJourney(d, pruneMarks({ steps: d.steps, specialty: d.specialty, journey: j }, sp));
  } else if (target.kind === 'plan_row') {
    const row = d.plan.find((r) => r.id === target.rowId);
    if (!row) return body;
    const drop = new Set((change.remove ?? []).map((x) => chipKey(x)));
    const values = row.values.filter((v) => !drop.has(chipKey(v)));
    const have = new Set(values.map((v) => chipKey(v)));
    for (const raw of change.add ?? []) {
      const v = clean(raw);
      if (v && !have.has(chipKey(v))) {
        have.add(chipKey(v));
        values.push(v);
      }
    }
    row.values = values;
  } else {
    const id = stageIdOfProposal(proposal.proposalId);
    if (d.journey?.added?.some((a) => a.id === id)) return body;
    let j = addStage(d.journey, { id: target.specialty, name: target.title }, { title: target.title, newId: () => proposal.proposalId });
    j = setAddedSteps(
      j,
      id,
      (change.add ?? []).map((x) => ({ text: clean(x), hl: false })).filter((t) => t.text),
    );
    writeJourney(d, j);
  }
  if (now !== undefined) d.updatedAt = now;
  return d;
}
