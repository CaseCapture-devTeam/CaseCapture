/**
 * The team store contract (`TeamStore`) and the SAMPLE store.
 *
 * `TeamStore` is the only thing the team screens know. The real one is `ServerTeamStore` (`serverStore.ts`, the locked copy on our server); the sample store
 * below is made-up data that tests plug in (`setTeamStore`): two invented shared cases, with what the viewer does (a tick, a comment, a suggestion, a
 * decision) kept in memory and on this device, in the per-user `kv` table under `team.sample.<id>`. The `team.` start keeps those rows out of every backup
 * (`isDeviceOnlyKey`). Nothing here leaves the device, and no real screen ever shows it.
 */

import type { TeamEmailInviteDto, TeamMySuggestion, TeamSuggestionDto } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { db } from '@/storage/db';
import { isThumbUrl } from './body';
import type { ChartEditDraft } from './charts/types';
import { acceptJournal, applyDecision, makeEntry, mergeJournals, teamView, type Author, type EntryDraft, type JournalEntry, type ProposalView, type TeamMember, type TeamRole } from './journal';
import { SAMPLE_INVITE_ID, OMAR, SARA, sampleCases } from './sampleData';

export const TEAM_KV_PREFIX = 'team.sample.';

/** One picture of a shared case as the screens see it: a small preview now, the full picture on demand (`TeamStore.photo`). */
export interface SharedPhoto {
  /** The photo's id inside the shared copy (opaque: never the file name). */
  id: string;
  /** The id of the encrypted picture on the server (what `TeamStore.photo` downloads). */
  blobId: string;
  w: number;
  h: number;
  /** The lead's photo category id. */
  category: string;
  /** A small preview as a data URL (decrypted on this device). */
  thumb: string;
  /** The treatment stage / step the picture is linked to, when it is. */
  stageId?: string;
  stepKey?: string;
  role?: 'before' | 'during' | 'after';
  cover?: boolean;
  /** A colleague's picture the lead's device has not taken into the shared copy yet (it shows at once, from the server). */
  waiting?: true;
}

/** A shared case as a store hands it over: the lead's case body, the team, and every member's own journal. */
export interface SharedCase {
  id: string;
  title: string;
  titleAr?: string;
  /** Made-up data: the screens say so. */
  sample: boolean;
  lead: Author;
  /**
   * The shared copy of the case. For a member it is a sanitised, untrusted copy (see features/team/body.ts); for the lead it is built from the
   * lead's real local case.
   */
  body: CaseRecord;
  /** The lead's specialty as it was when the case was last published (labels, columns, plan rows, photo categories): a member has no copy of it. */
  specialty: Specialty;
  /** The pictures of the case (empty when none were shared). */
  photos: SharedPhoto[];
  /** The photos of the diagnosis points: `c:<words>` of a key finding or problem chip to the ids of `photos` on it (read-only: nobody but the lead links photos). Absent = none. */
  pointPhotos?: PointPhotos;
  /** The words of the diagnosis points that are findings, not problems (the lead's split, see body.ts). Absent = every point is a problem. */
  findingWords?: string[];
  /** The team as the store knows it (joins and removals written in the journals are applied by `teamView`). */
  members: TeamMember[];
  /** One list per member. */
  journals: JournalEntry[][];
  /**
   * Every row the server holds, for the Activity feed only (`journals` leaves out the ticks and pictures a checkpoint of the case body already holds, so that they
   * are not applied twice; the feed still tells them). Absent = the feed reads `journals`.
   */
  activityJournals?: JournalEntry[][];
  /** Colleagues may export the shared case. */
  allowExport: boolean;
  /** The patient's name and details are in the shared copy. */
  showPatient: boolean;
  /** ms epoch the case stops being reachable if nothing happens before; null when there is no end (the sample cases). */
  endsAt: number | null;
  /** ms epoch the viewer last opened this case before now (0 / missing: never): what the screens pass to `teamView` as `since` to show what is new. */
  seenAt?: number;
  /** Round 7, LEAD only: the colleague suggestions that wait for an answer (absent on an older server = none). */
  suggestions?: TeamSuggestionDto[];
  /** Round 7, a MEMBER: what the viewer suggested and where it stands (absent = none). */
  mySuggestions?: TeamMySuggestion[];
  /** Round 7, LEAD only: the invitations by e-mail that still wait (absent = none). */
  emailInvites?: TeamEmailInviteDto[];
}

/** The same, before the viewer's own entries are added (what a seed file holds); the sample store fills in the rest. */
export interface SharedCaseSeed extends Omit<SharedCase, 'journals' | 'sample' | 'specialty' | 'photos' | 'allowExport' | 'showPatient' | 'endsAt'> {
  journals: Record<string, JournalEntry[]>;
}

export interface SharedCaseSummary {
  id: string;
  title: string;
  titleAr?: string;
  sample: boolean;
  lead: Author;
  specialtyId: string;
  /** The viewer's role in this case. */
  role: TeamRole;
  stepsDone: number;
  stepsTotal: number;
  commentCount: number;
  openProposals: number;
  lastActivity: number | null;
  /** This device has no key for the case (a colleague has not opened the invite link here, or the lead shared it from another device): the card says what to do. */
  locked: boolean;
  /** ms epoch the case stops being reachable if nothing happens before; null when there is no end. */
  endsAt: number | null;
  /** Entries by other people since the viewer last opened the case. */
  unread: number;
  /** The case's small picture for its card (a data URL decrypted on this device and kept only in this device's cached summary); none when it has no usable picture or is locked. */
  cover?: string;
  /** How many pictures the shared case has (missing in a summary cached before the cover existed). */
  photoCount?: number;
  /** Tooth-chart edits of colleagues that wait for the lead (missing = none). */
  chartsWaiting?: number;
}

/** What the lead decides when sharing a case. */
export interface ShareOptions {
  /** The patient's name and details (name, age, date of birth, file number) go in the shared copy. Off by default. */
  showPatient: boolean;
  /** Colleagues may export the shared case. */
  allowExport: boolean;
}

export interface InviteOptions {
  role: 'viewer' | 'contributor';
  /** The stages the colleague owns (a contributor only). */
  stageIds: string[];
  /** The colleague may edit the two tooth charts; the edits wait for the lead's approval (a contributor only). */
  charts?: boolean;
  /** Only this colleague (picked from the Specialist field) may accept, and they get a notice. */
  forUser?: { userId: string; name: string };
  /** Round 7: the colleague suggestion this invitation approves. */
  suggestionId?: string;
}

/** A dentist picked by name inside the app: a named invitation they must accept (`TeamStore.inviteDentist`). */
export interface DentistInvite {
  userId: string;
  /** Only for the words (the toast); the server knows the name. */
  name: string;
  role: 'viewer' | 'contributor';
  /** The stages the colleague owns (a contributor only). */
  stageIds: string[];
  /** The colleague may edit the two tooth charts; the edits wait for the lead's approval (a contributor only). */
  charts?: boolean;
  /** Round 7: the colleague suggestion this approves (the server marks it approved in the same step). */
  suggestionId?: string;
}

/** An invitation by e-mail (`TeamStore.inviteByEmail`). */
export interface EmailInvite {
  email: string;
  role: 'viewer' | 'contributor';
  /** The stages the colleague owns (a contributor only). */
  stageIds: string[];
  /** The colleague may edit the two tooth charts; the edits wait for the lead's approval (a contributor only). */
  charts?: boolean;
  /** The colleague suggestion this approves. */
  suggestionId?: string;
}

export interface Invite {
  inviteId: string;
  /** The link, with the case key after the `#`. */
  url: string;
  /** False while there is nowhere to keep the case: the link is shown but does nothing. */
  ready: boolean;
  /** What the link gives. */
  role?: 'viewer' | 'contributor';
  /** ms epoch the link stops working. */
  expiresAt?: number;
  forUser?: { userId: string; name: string };
  /** The link was used: who joined with it and when (ms epoch). Only the lead's list carries it. */
  usedBy?: { userId: string; name: string; joinedAt: number };
  /** What the link gave (stages, tooth charts): a new link can be made with the same terms in one tap. */
  terms?: Pick<InviteOptions, 'role' | 'stageIds' | 'charts'>;
}

/** What a colleague without an account may see before signing up: no patient data, only who invited them and how many photos there are. */
export interface InvitePreview {
  inviteId: string;
  leadName: string;
  specialtyId: string;
  photoCount: number;
  /** The link was already used (nobody else can join with it). */
  used?: boolean;
  /** Small blurred previews (data URLs), decrypted from the teaser in this browser; only when the link's key opened it. */
  thumbs?: string[];
  /** The teaser could not be opened (no key, or the wrong one): `specialtyId` is then '' and `photoCount` 0. */
  locked?: true;
}

export class TeamNotFound extends Error {
  constructor(what: string) {
    super(`Not found: ${what}`);
    this.name = 'TeamNotFound';
  }
}

/** Why adding a dentist by name did not work, in the screen's words: already on the case, not a dentist who can be added, the case is full, no connection, or something else. */
export class TeamInviteError extends Error {
  constructor(readonly why: 'exists' | 'not_dentist' | 'full' | 'offline' | 'error' | 'email_full' | 'email_daily') {
    super(`Invite failed: ${why}`);
    this.name = 'TeamInviteError';
  }
}

/** Why a colleague suggestion did not go: that colleague is already suggested or on the case, the case holds too many open suggestions, no connection, or something else. */
export class TeamSuggestError extends Error {
  constructor(readonly why: 'exists' | 'full' | 'offline' | 'error') {
    super(`Suggestion failed: ${why}`);
    this.name = 'TeamSuggestError';
  }
}

/**
 * Why a tooth-chart batch was not written or answered: this person may not edit the charts of this case (the lead did not allow it, or they only view), the batch says
 * nothing (no valid op), it is too big for one entry, or the lead's answer is not for a batch that waits.
 */
export class TeamChartError extends Error {
  constructor(readonly why: 'not_allowed' | 'empty' | 'too_big' | 'not_waiting') {
    super(`Chart edit failed: ${why}`);
    this.name = 'TeamChartError';
  }
}

/** This device has no key for the case (the invite link was never opened here). */
export class TeamLocked extends Error {
  constructor(what: string) {
    super(`Locked: ${what}`);
    this.name = 'TeamLocked';
  }
}

export interface TeamStore {
  /** The cases other dentists shared with the viewer, and the cases the viewer leads that have a team. */
  listShared(): Promise<SharedCaseSummary[]>;
  /** The same list as this device last saw it, read from the device only (no network): shown at once while `listShared` looks. A store may leave it out. */
  knownShared?(): Promise<SharedCaseSummary[]>;
  /** Throws `TeamNotFound`; throws `TeamLocked` when this device has no key for the case. */
  open(id: string): Promise<SharedCase>;
  /** Adds one entry to the VIEWER'S OWN journal (throws when the entry is by someone else). */
  append(id: string, entry: JournalEntry, extra?: { mentions?: string[] }): Promise<void>;
  /**
   * The lead accepted a suggestion (throws unless the viewer is the lead): the change is applied to the lead's REAL local case, then published.
   * (It replaces `saveBody` on purpose: with a real store the shared body is a sanitised copy, and writing it back would wipe the lead's real case.)
   */
  applyAccepted(id: string, proposal: ProposalView): Promise<void>;
  /** The lead shares a case: charge (once per case) -> create -> first publish. */
  share(caseId: string, opts: ShareOptions): Promise<{ teamCaseId: string }>;
  /** The lead stops sharing a case. */
  stop(caseId: string): Promise<void>;
  /**
   * The lead stops a shared copy by its TEAM case id when this device does not hold the lead's case (it was shared from another device): the copy is taken
   * off the server and nothing about it stays here. When this device does hold the case, this is the same as `stop`, so the case stops saying it is shared.
   */
  stopRemote(teamCaseId: string): Promise<void>;
  /** The lead changes what colleagues may do / see. */
  setOptions(caseId: string, opts: Partial<ShareOptions>): Promise<void>;
  invite(caseId: string, opts: InviteOptions): Promise<Invite>;
  /**
   * Invite a dentist picked by name: a one-use named invitation and a notice, which they must accept before they join. The case key is locked for each of their
   * devices (a box only that device can open); a dentist with no device yet gets theirs later. Throws `TeamInviteError` / `TeamNotFound`.
   */
  inviteDentist(caseId: string, opts: DentistInvite): Promise<Invite>;
  /** Round 7: invite a dentist by e-mail (with or without an account). The screen never learns whether the address has an account. Throws `TeamInviteError` (`email_full` / `email_daily` / `offline` / `error`) or `TeamNotFound`. */
  inviteByEmail(caseId: string, opts: EmailInvite): Promise<void>;
  /** The invitations by e-mail of a case the viewer leads that still wait. */
  listEmailInvites(caseId: string): Promise<TeamEmailInviteDto[]>;
  /** Cancel one invitation by e-mail. */
  revokeEmailInvite(caseId: string, inviteId: string): Promise<void>;
  /** Round 7 (the TEAM case id): tell these colleagues it is their turn. Fire and forget: never throws; resolves whether the server took it. */
  turn(id: string, userIds: string[]): Promise<boolean>;
  /** Round 7 (the TEAM case id): a member suggests a colleague, by account or by e-mail. Resolves the suggestion's id. Throws `TeamSuggestError`. */
  suggest(id: string, target: { userId: string } | { email: string }): Promise<string>;
  /** Round 7 (the TEAM case id): the lead declines a suggestion. */
  declineSuggestion(id: string, suggestionId: string): Promise<void>;
  /** The invite links of a case the viewer leads that can still be used. */
  listInvites(caseId: string): Promise<Invite[]>;
  revokeInvite(caseId: string, inviteId: string): Promise<void>;
  /** The colleagues of a case the viewer leads (not the lead). */
  listMembers(caseId: string): Promise<TeamMember[]>;
  /** The lead takes a colleague off the case. */
  revoke(caseId: string, userId: string): Promise<void>;
  /** The lead's device looks for news now (the shared copy and what colleagues did): the dialog's "Update now". The default engine is used when a store has none. */
  syncNow?(caseId: string): Promise<void>;
  /** The lead changes what a colleague may do (`stageIds` replaces the stages they own; a viewer owns none; `charts` lets a contributor edit the tooth charts, edits that wait for the lead). A change of one keeps the other. */
  updateMember(caseId: string, userId: string, change: { role?: 'viewer' | 'contributor'; stageIds?: string[]; charts?: boolean }): Promise<void>;
  /**
   * A colleague the lead allowed to edit the tooth charts writes ONE batch (everything of one pop-up session: ops, notes, the names of their own options, and on the
   * plan side the stage and steps for it). It shows at once for the whole team as "waiting for the lead" and changes nothing in the case until the lead approves.
   * Works offline (the entry waits in the outbox). Resolves the batch's `chartId`. Throws `TeamChartError` (`not_allowed`, `empty`, `too_big`) or `TeamLocked`.
   */
  writeChartEdit(id: string, batch: ChartEditDraft): Promise<{ chartId: string }>;
  /**
   * The lead answers a batch (throws unless the viewer is the lead): `accepted` puts it into the real case (the chart, the plan chips, the steps in the colleague's
   * stage), `declined` takes it off; either way the colleague is told through the journal. The first answer is the only one: answering again changes nothing.
   * Throws `TeamNotFound` for a batch the case does not know.
   */
  decideChartEdit(id: string, chartId: string, decision: 'accepted' | 'declined', note?: string): Promise<void>;
  /**
   * The lead takes back ONE change that was made through the link for another app (a tick, a plan edit, a picture): the real case goes back and the Activity shows it as undone on every
   * device. Resolves false for a change that cannot be taken back. Throws unless the viewer is the lead. A store may leave it out.
   */
  undoLinkChange?(id: string, entryId: string): Promise<boolean>;
  /** A member leaves a case. */
  leave(id: string): Promise<void>;
  /** The full shared picture: downloads, decrypts and caches it. */
  photo(id: string, photoId: string): Promise<Blob>;
  /** A contributor adds a picture to one of their stages. */
  addPhoto(id: string, input: { stageId: string; stepKey?: string; role: 'before' | 'during' | 'after'; file: Blob }): Promise<void>;
  /** Accept the invitation the teaser page just kept (a signed-in visitor's "Open the case"). The default accept step is used when a store has none. */
  acceptStashed?(): Promise<import('./invite/acceptCore').AcceptOutcome>;
  /** What the teaser page shows, or null for an unknown invite. With the link's key it also returns what the teaser says (decrypted in this browser). */
  previewInvite(inviteId: string, key?: string): Promise<InvitePreview | null>;
}

/** The link a colleague gets: the invite id in the path and, when given, the case key after the `#` (a browser never sends it to a server). */
export const inviteUrl = (origin: string, inviteId: string, key?: string): string => `${origin.replace(/\/+$/, '')}/j/${inviteId}${key ? `#k=${key}` : ''}`;

/* ------------------------------ summaries ------------------------------ */

/** The picture a card shows: the lead's cover, else the first picture that is not in "Don't use". Only a plain image data URL counts (the same check the shared copy's previews pass). */
export function coverOf(photos: readonly Pick<SharedPhoto, 'thumb' | 'category' | 'cover'>[]): string | undefined {
  const usable = photos.filter((p) => isThumbUrl(p.thumb));
  return (usable.find((p) => p.cover) ?? usable.find((p) => p.category !== 'unused'))?.thumb;
}

export function summarize(c: SharedCase, viewerId: string, since?: number): SharedCaseSummary {
  const cover = coverOf(c.photos);
  const v = teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), viewerId, since === undefined ? {} : { since });
  const waiting = v.chartBatches.filter((b) => b.state === 'waiting').length;
  return {
    id: c.id,
    title: c.title,
    titleAr: c.titleAr,
    sample: c.sample,
    lead: c.lead,
    specialtyId: c.body.specialty,
    role: v.viewerRole ?? 'viewer',
    stepsDone: v.journey.stepsDone,
    stepsTotal: v.journey.stepsTotal,
    commentCount: v.commentCount,
    openProposals: v.openProposals,
    lastActivity: v.lastActivity,
    locked: false,
    endsAt: c.endsAt,
    unread: v.unread,
    ...(cover ? { cover } : {}),
    photoCount: c.photos.length,
    ...(waiting ? { chartsWaiting: waiting } : {}),
  };
}

/* ------------------------------ the sample store ------------------------------ */

export interface KvLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

const deviceKv: KvLike = {
  get: async (key) => (await db.kv.get(key))?.value,
  set: async (key, value) => void (await db.kv.put({ key, value })),
};

interface Row {
  v: 1;
  entries: JournalEntry[];
  /** The case body after the viewer (as lead) accepted something. */
  body?: CaseRecord;
}
interface OwnRow {
  v: 1;
  removed: string[];
}

const isBody = (v: unknown): v is CaseRecord => typeof v === 'object' && v !== null && typeof (v as CaseRecord).id === 'string' && Array.isArray((v as CaseRecord).plan);

export interface SampleStoreOptions {
  now?: () => number;
  kv?: KvLike;
}

export class SampleTeamStore implements TeamStore {
  private readonly now: () => number;
  private readonly kv: KvLike;
  private readonly seeds: Map<string, SharedCaseSeed>;
  /** What the viewer did in each case (and the case body after they accepted something as the lead). */
  private readonly rows = new Map<string, Row>();
  private loaded = false;
  private readonly started: number;
  /** What the viewer suggested in this session (the made-up cases keep it in memory only). */
  private readonly mySuggested: TeamMySuggestion[] = [];

  constructor(
    private readonly viewer: Author,
    opts: SampleStoreOptions = {},
  ) {
    this.now = opts.now ?? (() => Date.now());
    this.kv = opts.kv ?? deviceKv;
    this.started = this.now();
    this.seeds = new Map(sampleCases(viewer, this.started).map((s) => [s.id, s]));
  }

  /** The viewer's saved entries (and body) are read once, then served from memory. A broken or missing row is simply "nothing yet". */
  private async load(): Promise<void> {
    if (this.loaded) return;
    for (const id of this.seeds.keys()) {
      let raw: unknown;
      try {
        raw = await this.kv.get(TEAM_KV_PREFIX + id);
      } catch {
        raw = undefined;
      }
      const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Row>;
      this.rows.set(id, { v: 1, entries: acceptJournal(this.viewer.userId, r.entries), ...(isBody(r.body) ? { body: r.body } : {}) });
    }
    this.loaded = true;
  }

  private async persist(id: string): Promise<void> {
    await this.kv.set(TEAM_KV_PREFIX + id, this.rows.get(id));
  }

  /** The case as it is now: a fresh copy, so a later write never changes what a screen is holding. */
  private build(id: string): SharedCase {
    const s = this.seeds.get(id);
    if (!s) throw new TeamNotFound(id);
    const row = this.rows.get(id)!;
    const others = Object.entries(s.journals)
      .filter(([userId]) => userId !== this.viewer.userId)
      .map(([, j]) => [...j]);
    const mine = [...(s.journals[this.viewer.userId] ?? []), ...row.entries];
    const body = structuredClone(row.body ?? s.body);
    return {
      ...s,
      sample: true,
      body,
      specialty: getSpecialty(body.specialty),
      photos: [],
      members: s.members.map((m) => ({ ...m })),
      journals: [...others, mine],
      allowExport: true,
      showPatient: false,
      endsAt: null,
      ...(this.mySuggested.length ? { mySuggestions: this.mySuggested.map((x) => ({ ...x })) } : {}),
    };
  }

  async listShared(): Promise<SharedCaseSummary[]> {
    await this.load();
    return [...this.seeds.keys()].map((id) => summarize(this.build(id), this.viewer.userId));
  }

  async open(id: string): Promise<SharedCase> {
    await this.load();
    return this.build(id);
  }

  async append(id: string, entry: JournalEntry, _extra?: { mentions?: string[] }): Promise<void> {
    await this.load();
    this.build(id);
    if (entry.by.userId !== this.viewer.userId) throw new Error('A member writes only their own journal.');
    const row = this.rows.get(id)!;
    this.rows.set(id, { ...row, entries: [...row.entries, entry] });
    try {
      await this.persist(id);
    } catch (e) {
      this.rows.set(id, row);
      throw e;
    }
  }

  async applyAccepted(id: string, proposal: ProposalView): Promise<void> {
    await this.load();
    const current = this.build(id);
    if (current.lead.userId !== this.viewer.userId) throw new Error('Only the lead changes the case.');
    const body = applyDecision(current.body, getSpecialty(current.body.specialty), { ...proposal, state: 'accepted' }, this.now());
    const row = this.rows.get(id)!;
    this.rows.set(id, { ...row, body });
    try {
      await this.persist(id);
    } catch (e) {
      this.rows.set(id, row);
      throw e;
    }
  }

  async share(caseId: string, _opts: ShareOptions): Promise<{ teamCaseId: string }> {
    return { teamCaseId: caseId };
  }

  async stop(_caseId: string): Promise<void> {}

  async stopRemote(_teamCaseId: string): Promise<void> {}

  async setOptions(_caseId: string, _opts: Partial<ShareOptions>): Promise<void> {}

  async invite(_caseId: string, _opts: InviteOptions): Promise<Invite> {
    return { inviteId: SAMPLE_INVITE_ID, url: inviteUrl(publicOrigin(), SAMPLE_INVITE_ID), ready: false };
  }

  async inviteDentist(caseId: string, opts: DentistInvite): Promise<Invite> {
    return this.invite(caseId, { role: opts.role, stageIds: opts.stageIds, charts: opts.charts, forUser: { userId: opts.userId, name: opts.name }, suggestionId: opts.suggestionId });
  }

  async inviteByEmail(_caseId: string, _opts: EmailInvite): Promise<void> {}

  async listEmailInvites(_caseId: string): Promise<TeamEmailInviteDto[]> {
    return [];
  }

  async revokeEmailInvite(_caseId: string, _inviteId: string): Promise<void> {}

  async turn(_id: string, _userIds: string[]): Promise<boolean> {
    return true;
  }

  async suggest(_id: string, _target: { userId: string } | { email: string }): Promise<string> {
    const id = `00000000-0000-4000-8000-${String(this.mySuggested.length + 1).padStart(12, '0')}`;
    this.mySuggested.unshift({ id, status: 'open' });
    return id;
  }

  async declineSuggestion(_id: string, _suggestionId: string): Promise<void> {}

  async listInvites(_caseId: string): Promise<Invite[]> {
    return [];
  }

  async revokeInvite(_caseId: string, _inviteId: string): Promise<void> {}

  async leave(_id: string): Promise<void> {}

  async photo(_id: string, _photoId: string): Promise<Blob> {
    throw new TeamNotFound('photo');
  }

  async addPhoto(_id: string, _input: { stageId: string; stepKey?: string; role: 'before' | 'during' | 'after'; file: Blob }): Promise<void> {}

  async listMembers(caseId: string): Promise<TeamMember[]> {
    await this.load();
    const shared = this.seeds.has(caseId) ? this.build(caseId) : null;
    if (shared) {
      const v = teamView(shared.body, getSpecialty(shared.body.specialty), shared.members, mergeJournals(shared.journals), this.viewer.userId);
      return v.members.filter((m) => m.role !== 'lead');
    }
    // One of the dentist's own cases: a made-up team of two, minus whoever was removed here.
    let removed: string[] = [];
    try {
      const raw = (await this.kv.get(`${TEAM_KV_PREFIX}own.${caseId}`)) as Partial<OwnRow> | undefined;
      removed = Array.isArray(raw?.removed) ? raw.removed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      removed = [];
    }
    const demo: TeamMember[] = [
      { ...SARA, role: 'contributor', specialty: 'endo', joinedAt: this.started - 3 * 86_400_000, stageIds: [] },
      { ...OMAR, role: 'viewer', specialty: 'perio', joinedAt: this.started - 2 * 86_400_000 },
    ];
    return demo.filter((m) => !removed.includes(m.userId));
  }

  async updateMember(_caseId: string, _userId: string, _change: { role?: 'viewer' | 'contributor'; stageIds?: string[]; charts?: boolean }): Promise<void> {}

  async writeChartEdit(id: string, batch: ChartEditDraft): Promise<{ chartId: string }> {
    const { readChartCore } = await import('./charts/read');
    const { uid } = await import('@/lib/text');
    await this.load();
    const core = readChartCore(batch as unknown as Record<string, unknown>, batch.side);
    if (!core) throw new TeamChartError('empty');
    const current = this.build(id);
    const me = current.members.find((m) => m.userId === this.viewer.userId);
    if (me?.role !== 'contributor' || !me.charts) throw new TeamChartError('not_allowed');
    const chartId = uid(12);
    await this.append(id, makeEntry(this.viewer, { type: 'chart_edit', chartId, side: batch.side, ...core }, this.now()));
    return { chartId };
  }

  async decideChartEdit(id: string, chartId: string, decision: 'accepted' | 'declined', note?: string): Promise<void> {
    await this.load();
    const current = this.build(id);
    if (current.lead.userId !== this.viewer.userId) throw new Error('Only the lead answers a chart edit.');
    const view = teamView(current.body, current.specialty, current.members, mergeJournals(current.journals), this.viewer.userId);
    const batch = view.chartBatches.find((b) => b.chartId === chartId);
    if (!batch) throw new TeamNotFound('chart');
    if (batch.state !== 'waiting') return;
    const { approveChartBatch, refuseChartBatch } = await import('./charts/approve');
    const { treeFor } = await import('@/features/specialties/widgets/teeth/options.store');
    const now = this.now();
    const body = decision === 'accepted' ? approveChartBatch(current.body, batch, { sp: current.specialty, tree: treeFor(current.body), now }) : refuseChartBatch(current.body, batch, now);
    const row = this.rows.get(id)!;
    this.rows.set(id, { ...row, body });
    await this.append(id, makeEntry(this.viewer, { type: 'proposal_decision', proposalId: chartId, decision, ...(note?.trim() ? { note: note.trim().slice(0, 300) } : {}) }, now));
  }

  async revoke(caseId: string, userId: string): Promise<void> {
    await this.load();
    const shared = this.seeds.has(caseId) ? this.build(caseId) : null;
    if (shared) {
      if (shared.lead.userId !== this.viewer.userId) throw new Error('Only the lead removes a colleague.');
      const draft: EntryDraft = { type: 'member_removed', userId };
      await this.append(caseId, makeEntry(this.viewer, draft, this.now()));
      return;
    }
    const key = `${TEAM_KV_PREFIX}own.${caseId}`;
    const raw = (await this.kv.get(key).catch(() => undefined)) as Partial<OwnRow> | undefined;
    const removed = Array.isArray(raw?.removed) ? raw.removed.filter((x): x is string => typeof x === 'string') : [];
    if (!removed.includes(userId)) await this.kv.set(key, { v: 1, removed: [...removed, userId] } satisfies OwnRow);
  }

  async previewInvite(inviteId: string, _key?: string): Promise<InvitePreview | null> {
    return inviteId === SAMPLE_INVITE_ID ? { inviteId, leadName: 'Dr. Yousef', specialtyId: 'endo', photoCount: 6 } : null;
  }
}
