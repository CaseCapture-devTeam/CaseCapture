import type { TeamBlobDto, TeamCaseDto, TeamEmailInviteDto, TeamEntryDto, TeamEntryKind, TeamInviteDto, TeamMemberDto, TeamMySuggestion, TeamNeedsBox, TeamRole, TeamSuggestionDto } from '@casecapture/shared';
import { TEAM_LINK_AUTHOR_ID, TEAM_LINK_AUTHOR_NAME } from '@casecapture/shared';
import type { TeamApi } from './api';
import { openJson } from './crypto';
import { ALL_STAGES, acceptJournal, type Author, type JournalEntry, type TeamMember } from './journal';

/**
 * Reading a team case from the server: the entries are fetched page by page, DECRYPTED on this device, and given the only authorship and time the
 * server can vouch for. Every colleague holds the same key, so a name or an id INSIDE an entry proves nothing: the author is the row's `authorId`
 * (from the login token), the name comes from the roster, and the time is the row's `createdAt` (the server's clock). An entry whose own `by` names
 * somebody else, whose `kind` does not match what it says it is, or that does not read, is dropped.
 */

/** One entry as this device holds it after reading: with the server's sequence number, the author and the stamped content. */
export interface StampedRow {
  seq: number;
  authorId: string;
  kind: TeamEntryKind;
  entry: JournalEntry;
}

/** What each entry `kind` (the one readable word of a row) must contain. */
const TYPE_OF_KIND: Record<TeamEntryKind, JournalEntry['type']> = {
  step: 'step_status',
  comment: 'comment',
  proposal: 'proposal',
  decision: 'proposal_decision',
  photo: 'photo_added',
  chart: 'chart_edit',
};
export const kindOfEntry = (e: Pick<JournalEntry, 'type'>): TeamEntryKind | null => {
  for (const [kind, type] of Object.entries(TYPE_OF_KIND)) if (type === e.type) return kind as TeamEntryKind;
  return null;
};

const FALLBACK_NAME = 'Colleague';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const nameIn = (roster: readonly TeamMemberDto[], userId: string): string =>
  userId === TEAM_LINK_AUTHOR_ID ? TEAM_LINK_AUTHOR_NAME : roster.find((m) => m.userId === userId)?.name.trim().slice(0, 80) || FALLBACK_NAME;

/** One row, opened and stamped; null when it cannot be used (damaged, another key, a mismatched kind, a forged author). */
export async function stampRow(row: TeamEntryDto, key: CryptoKey, roster: readonly TeamMemberDto[]): Promise<StampedRow | null> {
  try {
    const raw = await openJson(row.data, key);
    if (!isObj(raw)) return null;
    // A row of the LEAD's own account that says `via: "link"` inside its sealed text was written through the link for another app: it belongs to the pseudo colleague of the link. Only the lead's
    // account can be the row's author of such a row (the server writes link entries under the lead), so no colleague can pass for the link.
    const leadId = roster.find((m) => m.role === 'lead')?.userId;
    const viaLink = raw.via === 'link' && leadId !== undefined && row.authorId === leadId;
    const authorId = viaLink ? TEAM_LINK_AUTHOR_ID : row.authorId;
    const by: Author = { userId: authorId, name: nameIn(roster, authorId) };
    // `acceptJournal` also drops an entry whose own `by` names somebody else: the roster is the only truth, but a forged name is still a damaged entry.
    if (isObj(raw.by) && raw.by.userId !== row.authorId) return null;
    const [entry] = acceptJournal(authorId, [{ ...raw, id: row.id, by, at: row.createdAt }]);
    if (!entry || TYPE_OF_KIND[row.kind] !== entry.type) return null;
    return { seq: row.seq, authorId, kind: row.kind, entry };
  } catch {
    return null;
  }
}

/** The same rows with the names the roster says now (a person may have changed their name). */
export const restamp = (rows: readonly StampedRow[], roster: readonly TeamMemberDto[]): StampedRow[] =>
  rows.map((r) => ({ ...r, entry: { ...r.entry, by: { userId: r.authorId, name: nameIn(roster, r.authorId) } } as JournalEntry }));

export interface Pulled {
  dto: TeamCaseDto;
  role: TeamRole;
  roster: TeamMemberDto[];
  /** Every row this device knows, oldest first (the cached ones and the new ones). */
  rows: StampedRow[];
  /** The highest `seq` received, readable or not (the next ask starts after it). */
  lastSeq: number;
  /** Devices that wait for the case key and that this caller may lock it for (the caller must hold the key to do it: see boxes.ts). */
  needsBoxes?: TeamNeedsBox[];
  /** The lead's view only. */
  blobs?: TeamBlobDto[];
  invites?: TeamInviteDto[];
  /** Round 7 (absent on an older server): the lead's open colleague suggestions, a member's own suggestions, the lead's live invitations by e-mail. */
  suggestions?: TeamSuggestionDto[];
  mySuggestions?: TeamMySuggestion[];
  emailInvites?: TeamEmailInviteDto[];
}

const MAX_PAGES = 200;

/**
 * Fetch what is new in a case (everything after `cached.lastSeq`) and fold it into what is already known. Throws the API's errors as they are
 * (404 = this person is not on the case any more, offline = the caller falls back to its cache).
 */
export async function pullCase(api: Pick<TeamApi, 'open'>, id: string, key: CryptoKey, cached?: { lastSeq: number; rows: readonly StampedRow[] }): Promise<Pulled> {
  let after = cached?.lastSeq ?? 0;
  const fresh: TeamEntryDto[] = [];
  let last = await api.open(id, after);
  fresh.push(...last.entries);
  for (let page = 0; last.more && last.entries.length && page < MAX_PAGES; page++) {
    after = last.entries[last.entries.length - 1]!.seq;
    last = await api.open(id, after);
    fresh.push(...last.entries);
  }
  const roster = last.members;
  const opened = (await Promise.all(fresh.map((r) => stampRow(r, key, roster)))).filter((r): r is StampedRow => !!r);
  const known = new Map<number, StampedRow>((cached?.rows ?? []).map((r) => [r.seq, r]));
  for (const r of opened) known.set(r.seq, r);
  const rows = restamp(
    [...known.values()].sort((a, b) => a.seq - b.seq),
    roster,
  );
  const lastSeq = Math.max(cached?.lastSeq ?? 0, ...fresh.map((r) => r.seq), 0);
  return {
    dto: last.case,
    role: last.role,
    roster,
    rows,
    lastSeq,
    ...(last.needsBoxes ? { needsBoxes: last.needsBoxes } : {}),
    ...(last.blobs ? { blobs: last.blobs } : {}),
    ...(last.invites ? { invites: last.invites } : {}),
    ...(last.suggestions ? { suggestions: last.suggestions } : {}),
    ...(last.mySuggestions ? { mySuggestions: last.mySuggestions } : {}),
    ...(last.emailInvites ? { emailInvites: last.emailInvites } : {}),
  };
}

/* ------------------------------ the roster as journal entries ------------------------------ */

/**
 * What the lead sealed for a member (`stageGrant`): the stage ids the member owns, the name an invite link was made for and whether the member may edit the tooth
 * charts. Empty when there is none or it does not read. `charts` is true only when the sealed JSON says exactly `true`.
 */
export async function readGrant(grant: string | null, key: CryptoKey): Promise<{ stageIds: string[]; forName?: string; charts?: true }> {
  if (!grant) return { stageIds: [] };
  try {
    const raw = await openJson(grant, key);
    if (!isObj(raw)) return { stageIds: [] };
    // ("every stage" is only ever the link's own pseudo colleague: a grant can never make a real colleague own it)
    const ids = Array.isArray(raw.stageIds) ? [...new Set(raw.stageIds.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 80 && x !== ALL_STAGES))].slice(0, 60) : [];
    const forName = typeof raw.forName === 'string' && raw.forName.trim() ? raw.forName.trim().slice(0, 80) : undefined;
    return { stageIds: ids, ...(forName ? { forName } : {}), ...(raw.charts === true ? { charts: true as const } : {}) };
  } catch {
    return { stageIds: [] };
  }
}

export interface RosterView {
  /** The lead, as the team's starting roster. */
  lead: TeamMember;
  /** Lead-authored `member_joined` / `member_removed` entries made from the roster, so the existing `teamView` rules work unchanged. */
  events: JournalEntry[];
  /** The members who are on the case now (the lead is not among them). */
  current: TeamMember[];
}

/**
 * The server's roster as the journal's own vocabulary. The server is the authority on who is on a case, so its roster is turned into entries authored by
 * the lead: a join at `joinedAt` (placed just before the member's first entry when the member was removed and invited again, so their earlier work still
 * counts), and a removal at `removedAt`.
 */
export async function rosterView(roster: readonly TeamMemberDto[], rows: readonly StampedRow[], key: CryptoKey, opts: { link?: boolean } = {}): Promise<RosterView> {
  const leadDto = roster.find((m) => m.role === 'lead');
  const leadAuthor: Author = { userId: leadDto?.userId ?? 'lead', name: leadDto ? nameIn(roster, leadDto.userId) : FALLBACK_NAME };
  const lead: TeamMember = { ...leadAuthor, role: 'lead', joinedAt: leadDto?.joinedAt ?? 0, ...(leadDto?.specialty ? { specialty: leadDto.specialty.slice(0, 40) } : {}) };
  const events: JournalEntry[] = [];
  const current: TeamMember[] = [];
  for (const m of roster) {
    if (m.role === 'lead') continue;
    const grant = await readGrant(m.stageGrant, key);
    const firstEntry = rows.filter((r) => r.authorId === m.userId).reduce((min, r) => Math.min(min, r.entry.at), Number.POSITIVE_INFINITY);
    const joinedAt = Math.min(m.joinedAt, firstEntry) - 1;
    const member: TeamMember = {
      userId: m.userId,
      name: nameIn(roster, m.userId),
      role: m.role === 'contributor' ? 'contributor' : 'viewer',
      joinedAt: m.joinedAt,
      ...(m.specialty ? { specialty: m.specialty.slice(0, 40) } : {}),
      // A viewer's list is kept too (the lead may switch them back to "Can edit"); only a contributor owns the stages in it.
      stageIds: grant.stageIds,
      // May edit the tooth charts (waiting for the lead's approval): only a contributor can; a viewer's flag, if the grant still holds one, is ignored while they view.
      charts: m.role === 'contributor' && grant.charts === true,
      // The server says whether any device of this colleague can open the case yet (older servers say nothing).
      ...(m.keyReady !== undefined ? { keyReady: m.keyReady } : {}),
    };
    events.push({ id: `mj-${m.userId}`.slice(0, 64), at: Math.max(0, joinedAt), by: leadAuthor, type: 'member_joined', member });
    if (m.removedAt !== null) events.push({ id: `mr-${m.userId}`.slice(0, 64), at: m.removedAt, by: leadAuthor, type: 'member_removed', userId: m.userId });
    else current.push(member);
  }
  // The pseudo colleague of a link for another app: joined before everything, owns every stage (never a person in the lists: `teamView` leaves it out of them). It exists in the roster
  // as soon as one of its rows is known, and always for the link's own screens (`opts.link`).
  if (opts.link || rows.some((r) => r.authorId === TEAM_LINK_AUTHOR_ID)) {
    const member: TeamMember = { userId: TEAM_LINK_AUTHOR_ID, name: TEAM_LINK_AUTHOR_NAME, role: 'contributor', joinedAt: 0, stageIds: [ALL_STAGES], charts: false };
    events.push({ id: 'mj-clinic-link', at: 0, by: leadAuthor, type: 'member_joined', member });
  }
  return { lead, events, current };
}

/**
 * The journals as the screens take them, one list per author. The body is a checkpoint: a tick or a picture at or below `foldedSeq` is already inside
 * the body, so it is left out (the entries above are the delta). A tooth-chart batch (kind `chart`) is NEVER cut by the checkpoint, like a comment or a
 * suggestion: it waits for the lead's answer, which is in no body until it is given, so a lead device that does not know the kind (an older app) and moves
 * `foldedSeq` past it cannot hide it from a newer device. `skip` leaves out whole kinds of one author (the lead's own ticks on the lead's own
 * device: the real case already says them).
 */
export function journalsOf(rows: readonly StampedRow[], opts: { foldedSeq: number; dropStepsOf?: string }, events: readonly JournalEntry[], pending: readonly JournalEntry[] = []): JournalEntry[][] {
  const byAuthor = new Map<string, JournalEntry[]>();
  for (const r of rows) {
    if ((r.kind === 'step' || r.kind === 'photo') && r.seq <= opts.foldedSeq) continue;
    if (r.kind === 'step' && opts.dropStepsOf === r.authorId) continue;
    const list = byAuthor.get(r.authorId) ?? [];
    list.push(r.entry);
    byAuthor.set(r.authorId, list);
  }
  const out = [...byAuthor.values()];
  if (events.length) out.push([...events]);
  if (pending.length) out.push([...pending]);
  return out;
}

/**
 * The same rows for the Activity feed only: NOTHING is left out for the checkpoint or for the lead's own ticks. The body already holds a tick or a picture at or
 * below `foldedSeq`, which is why the screens that apply the journals skip them (see `journalsOf`); but what happened is still worth telling, so the feed
 * reads every row (the merge de-duplicates by entry id, and the team rules still leave out what the journey does not show).
 */
export function activityJournalsOf(rows: readonly StampedRow[], events: readonly JournalEntry[], pending: readonly JournalEntry[] = []): JournalEntry[][] {
  const byAuthor = new Map<string, JournalEntry[]>();
  for (const r of rows) {
    const list = byAuthor.get(r.authorId) ?? [];
    list.push(r.entry);
    byAuthor.set(r.authorId, list);
  }
  const out = [...byAuthor.values()];
  if (events.length) out.push([...events]);
  if (pending.length) out.push([...pending]);
  return out;
}
