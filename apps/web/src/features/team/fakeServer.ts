import {
  TEAM_ACCOUNT_DEVICE_ID,
  TEAM_BLOBS_MAX,
  TEAM_BLOBS_MAX_BYTES,
  TEAM_BLOB_MAX_BYTES,
  TEAM_BODY_MAX_BYTES,
  TEAM_CASES_LIVE_MAX,
  TEAM_CASE_DAYS,
  TEAM_CASE_ID_RE,
  TEAM_CONTRIBUTOR_BLOBS_PER_DAY,
  TEAM_BOXES_PER_CALL_MAX,
  TEAM_DEVICES_MAX,
  TEAM_DEVICE_HEADER,
  TEAM_DEVICE_ID_RE,
  TEAM_ENTRIES_MAX,
  TEAM_ENTRIES_PAGE,
  TEAM_ENTRIES_PER_DAY,
  TEAM_EMAIL_INVITES_LIVE_MAX,
  TEAM_EMAIL_INVITES_PER_DAY,
  TEAM_EMAIL_INVITE_DAYS,
  TEAM_ENTRY_KINDS_BY_ROLE,
  TEAM_LINK_ENTRY_KINDS,
  TEAM_ERROR,
  TEAM_ERROR_FIELD,
  TEAM_INVITE_MAX_USES,
  TEAM_MEMBERS_MAX,
  TEAM_SUGGESTIONS_OPEN_MAX,
  addTeamMemberBodySchema,
  appendTeamEntryBodySchema,
  createTeamCaseBodySchema,
  createTeamInviteBodySchema,
  patchTeamCaseBodySchema,
  patchTeamMemberBodySchema,
  teamAccountLockSchema,
  putTeamBoxesBodySchema,
  teamDevicePublicSchema,
  teamCaseEndsAt,
  teamEmailInviteBodySchema,
  teamInviteEndsAt,
  teamSuggestionBodySchema,
  teamTurnBodySchema,
  type TeamAccountLock,
  type TeamCaseDto,
  type TeamEmailInviteDto,
  type TeamMySuggestion,
  type TeamSuggestionDto,
  type TeamSuggestionStatus,
  type TeamDevicePublic,
  type TeamEntryKind,
  type TeamInviteDto,
  type TeamMemberDto,
  type TeamNeedsBox,
  type TeamRole,
} from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import type { TeamApi, TeamBodyAnswer } from './api';
import { currentDeviceId } from './device';

/**
 * An in-memory stand-in for the team-case routes of the server (design section 4), for tests. It enforces the same rules the real routes do:
 * membership and roles, "every not-a-member answer is the SAME 404", single-use invites that expire, `If-Match` on the body (412 / 428), de-duplicated
 * entries, the size and count caps, the 20-member cap, the per-day caps, and the 402 for a case that was never paid for.
 * It is deliberately a little STRICTER than the real server where that catches a mistake of the web code: bodies, blobs and entries must be "CCS1" frames
 * (so sending a readable value by accident fails a test at once), and bodies of requests must pass the shared Zod schemas.
 *
 * It also holds the device locks (route 'device' of the design): public keys per account (at most 8, the stalest dropped), and the boxes (the case key locked
 * for one device) per case: stored only for a member's own devices unless the lead stores them, handed back as `box` to the device that names itself in the
 * `X-Team-Device` header, listed as `needsBoxes` to a caller who may fill them, and dropped when a member leaves or is removed or the case ends. It stores
 * boxes as opaque text and never opens one.
 *
 * And the ACCOUNT lock (`GET/PUT /me/team-account`): one locked-private-key + public-key per account. The public half is mirrored among the account's devices under
 * the reserved id `TEAM_ACCOUNT_DEVICE_ID` (first in "the devices of dentist X", never evicted by the 8-device cap, refused by the device routes), so every rule
 * about boxes covers it; a box stored for that id is the case's `accountBox`, handed back with or without the device header. A different public key drops the
 * account's old boxes; a new device or a different key bumps the change time of the account's alive cases (so everyone's pulse fingerprint moves).
 * `POST /me/password-check` answers against the password the test gave the person (5 tries per 10 minutes).
 *
 * Use `server.as('user-id')` to get the `TeamApi` of one signed-in person (the device that person's requests name is `currentDeviceId()` at call time, the
 * way the real client reads it). The clock is `server.clock`; `server.offline` makes calls fail like a dead network.
 */

const DAY = 86_400_000;
/** The password check answers 429 after this many tries in this window. */
const PASSWORD_TRIES = 5;
const PASSWORD_WINDOW_MS = 10 * 60_000;
const PASSWORD_MAX_CHARS = 200;
/** The account lock may be put this often per hour (refused bodies count too). */
const ACCOUNT_PUTS_PER_HOUR = 10;

interface UserRow {
  id: string;
  name: string;
  specialty: string | null;
  password: string | null;
  email: string | null;
}
interface SuggestionRow {
  id: string;
  caseId: string;
  byId: string;
  targetUserId: string | null;
  targetEmail: string | null;
  status: TeamSuggestionStatus;
  createdAt: number;
}
interface EmailInviteRow {
  id: string;
  caseId: string;
  email: string;
  role: 'contributor' | 'viewer';
  stageGrant: string | null;
  byId: string;
  createdAt: number;
  expiresAt: number;
  acceptedUserId: string | null;
  revokedAt: number | null;
}
interface CaseRow {
  id: string;
  leadId: string;
  chargeRef: string;
  body: Uint8Array | null;
  bodyRev: number;
  teaser: string | null;
  allowExport: boolean;
  entryCount: number;
  createdAt: number;
  activeAt: number;
  changedAt: number;
}
interface MemberRow {
  caseId: string;
  userId: string;
  role: 'contributor' | 'viewer';
  stageGrant: string | null;
  inviteId: string | null;
  joinedAt: number;
  removedAt: number | null;
}
interface InviteRow {
  id: string;
  caseId: string;
  role: 'contributor' | 'viewer';
  stageGrant: string | null;
  forUserId: string | null;
  maxUses: number;
  uses: number;
  createdAt: number;
  expiresAt: number;
  revokedAt: number | null;
}
interface DeviceRow {
  userId: string;
  deviceId: string;
  publicKey: string;
  seenAt: number;
}
interface BoxRow {
  caseId: string;
  userId: string;
  deviceId: string;
  box: string;
}
interface BlobRow {
  caseId: string;
  id: string;
  bytes: Uint8Array;
  addedBy: string | null;
  createdAt: number;
}
interface EntryRow {
  seq: number;
  caseId: string;
  id: string;
  authorId: string;
  kind: TeamEntryKind;
  data: string;
  createdAt: number;
}
export interface FakeNotice {
  to: string;
  type: 'shared_joined' | 'shared_activity' | 'shared_removed' | 'shared_invited' | 'shared_turn' | 'shared_mention' | 'shared_suggested';
  teamCaseId: string;
  fromName: string;
  kind?: TeamEntryKind;
  /** `shared_mention` only: the stage the mention belongs to. */
  stageId?: string;
  /** `shared_invited` only: the one-use invite the recipient must accept. */
  inviteId?: string;
}
/** A readable look at one suggestion row, for assertions. */
export interface FakeSuggestion {
  id: string;
  byId: string;
  targetUserId: string | null;
  targetEmail: string | null;
  status: TeamSuggestionStatus;
}

const err = (status: number, code: string, fields: Record<string, string> = {}): ApiError => new ApiError(status, code, code, fields);
const gone = () => err(404, TEAM_ERROR.caseGone);
const inviteGone = () => err(404, TEAM_ERROR.inviteGone);

/** The first four bytes of every sealed frame ("CCS1"). */
const isFrame = (b: Uint8Array): boolean => b.length >= 32 && b[0] === 0x43 && b[1] === 0x43 && b[2] === 0x53 && b[3] === 0x31;

export class FakeTeamServer {
  clock = 1_800_000_000_000;
  /** Every call from these user ids (or from everyone when it holds '*') fails like a dead network. */
  readonly offline = new Set<string>();
  readonly notices: FakeNotice[] = [];
  /** Every blob key that was deleted ("trash"), to check nothing is left behind. */
  readonly deletedBlobs: string[] = [];

  private readonly users = new Map<string, UserRow>();
  private readonly cases = new Map<string, CaseRow>();
  private readonly members: MemberRow[] = [];
  private readonly invites = new Map<string, InviteRow>();
  private readonly blobs: BlobRow[] = [];
  private readonly entries: EntryRow[] = [];
  private readonly devices: DeviceRow[] = [];
  private readonly boxes: BoxRow[] = [];
  /** The leads the real server would nudge (`team`) because a member's new lock came in for a case of theirs (what the live line carries: ids only, in order). */
  readonly woken: string[] = [];
  private readonly accounts = new Map<string, TeamAccountLock>();
  /** When (the server's clock) each notice was written: the one-notice-an-hour guard of `turn` reads it. */
  private readonly noticeAt = new WeakMap<FakeNotice, number>();
  private readonly suggestions: SuggestionRow[] = [];
  private readonly emailInvites: EmailInviteRow[] = [];
  /** The e-mails the server would have queued for "it is your turn" (at most one per recipient per case per day), for assertions. */
  readonly turnMails: Array<{ to: string; teamCaseId: string }> = [];
  private readonly tries = new Map<string, number[]>();
  private readonly accountPuts = new Map<string, number[]>();
  private readonly paid = new Set<string>();
  private seq = 0;
  private counter = 0;

  addUser(id: string, name: string, specialty: string | null = null, password: string | null = null, email: string | null = null): this {
    this.users.set(id, { id, name, specialty, password, email: email ? email.toLowerCase() : null });
    return this;
  }

  /** The suggestions the server holds for a case (every state), for assertions. */
  suggestionsOf(caseId: string): FakeSuggestion[] {
    return this.suggestions.filter((x) => x.caseId === caseId).map((x) => ({ id: x.id, byId: x.byId, targetUserId: x.targetUserId, targetEmail: x.targetEmail, status: x.status }));
  }

  /** The invitations by e-mail the server holds for a case (live or not), for assertions. */
  emailInvitesOf(caseId: string): Array<{ id: string; email: string; role: 'contributor' | 'viewer'; revoked: boolean; accepted: boolean; stageGrant: string | null }> {
    return this.emailInvites.filter((x) => x.caseId === caseId).map((x) => ({ id: x.id, email: x.email, role: x.role, revoked: x.revokedAt !== null, accepted: x.acceptedUserId !== null, stageGrant: x.stageGrant }));
  }

  /** The lead's `team_case` charge row for a case (what a successful `ensureTeamCharged` leaves on the real server). */
  markPaid(userId: string, chargeRef: string): this {
    this.paid.add(`${userId}|${chargeRef.toLowerCase()}`);
    return this;
  }

  advance(ms: number): void {
    this.clock += ms;
  }

  /**
   * The calls of the LINK FOR ANOTHER APP of the case `caseId` led by `leadId` (what `/v1/public/team-link/...` does on the real server): the case as a contributor sees it (no boxes, no lead-only lists), the
   * sealed body and pictures, and writes under the lead's account within the kinds a link may write. Credentials are not modelled here (the API tests cover them).
   */
  asLink(leadId: string, caseId: string): Pick<TeamApi, 'open' | 'getBody' | 'getBlob' | 'addBlob' | 'appendEntry'> {
    const lead = new FakeTeamClient(this, leadId, () => null);
    return {
      // (A link's address names the link, not the case: the id the page passes is ignored, like the real routes do.)
      open: async (_id, after) => {
        const full = await lead.open(caseId, after);
        const { box: _box, accountBox: _accountBox, ...rest } = full.case;
        void _box;
        void _accountBox;
        return { case: { ...rest, role: 'contributor' }, role: 'contributor', members: full.members, entries: full.entries, more: full.more };
      },
      getBody: (_id, haveRev) => lead.getBody(caseId, haveRev),
      getBlob: (_id, blobId) => lead.getBlob(caseId, blobId),
      addBlob: (_id, bytes) => lead.addBlob(caseId, bytes),
      appendEntry: (_id, body) => lead.appendEntryAsLink(caseId, body),
    };
  }

  /** Every request the server ever saw is made through one of these. */
  as(userId: string, device: () => string | null = currentDeviceId): TeamApi {
    return new FakeTeamClient(this, userId, device);
  }

  /** What the pulse's `team` fingerprint would say for this person (count : latest change : revisions + entries). */
  fingerprint(userId: string): string {
    const mine = [...this.cases.values()].filter((c) => this.canSee(c, userId));
    const latest = mine.reduce((m, c) => Math.max(m, c.changedAt), 0);
    const sum = mine.reduce((s, c) => s + c.bodyRev + c.entryCount, 0);
    // A box stored for (or removed from) this account's devices moves it too, so the device that just got its box looks again.
    const boxes = this.boxes.filter((b) => b.userId === userId).length;
    return `${mine.length}:${latest}:${sum}${boxes ? `:${boxes}` : ''}`;
  }

  /** The devices an account registered (what the server holds; the account lock's mirror row is not counted), for assertions. */
  devicesOf(userId: string): TeamDevicePublic[] {
    return this.devices.filter((d) => d.userId === userId && d.deviceId !== TEAM_ACCOUNT_DEVICE_ID).map((d) => ({ deviceId: d.deviceId, publicKey: d.publicKey }));
  }

  /** The account lock the server holds for an account (locked private half, public half), for assertions. */
  accountOf(userId: string): TeamAccountLock | null {
    return this.accounts.get(userId) ?? null;
  }

  /** Change the password the check route compares with (what a password reset does), for tests. */
  setPassword(userId: string, password: string): void {
    const u = this.users.get(userId);
    if (u) u.password = password;
  }

  /** The boxes the server holds for a case (opaque text it cannot open), for assertions. */
  boxesOf(caseId: string): Array<{ userId: string; deviceId: string; box: string }> {
    return this.boxes.filter((b) => b.caseId === caseId).map((b) => ({ userId: b.userId, deviceId: b.deviceId, box: b.box }));
  }

  /** Peeking, for assertions (what the server holds). */
  peek(id: string): { case: CaseRow; blobs: BlobRow[]; entries: EntryRow[]; members: MemberRow[] } | null {
    const c = this.cases.get(id);
    return c ? { case: c, blobs: this.blobs.filter((b) => b.caseId === id), entries: this.entries.filter((e) => e.caseId === id), members: this.members.filter((m) => m.caseId === id) } : null;
  }

  /** Expire a case the way 180 quiet days do. */
  expire(id: string): void {
    const c = this.cases.get(id);
    if (c) c.activeAt = this.clock - (TEAM_CASE_DAYS + 1) * DAY;
  }

  /* ------------------------------ internals the client uses ------------------------------ */

  /** @internal */
  guard(userId: string): void {
    if (this.offline.has('*') || this.offline.has(userId)) throw new ApiError(0, 'offline', 'Network unavailable');
  }
  private id(prefix: string): string {
    return `${prefix}${String(++this.counter).padStart(16 - prefix.length, '0')}`;
  }
  private alive(c: CaseRow): boolean {
    return c.activeAt > this.clock - TEAM_CASE_DAYS * DAY;
  }
  private activeMember(caseId: string, userId: string): MemberRow | undefined {
    return this.members.find((m) => m.caseId === caseId && m.userId === userId && m.removedAt === null);
  }
  private roleOf(c: CaseRow, userId: string): TeamRole | null {
    if (c.leadId === userId) return 'lead';
    return this.activeMember(c.id, userId)?.role ?? null;
  }
  private canSee(c: CaseRow, userId: string): boolean {
    return this.alive(c) && this.roleOf(c, userId) !== null;
  }
  private userName(id: string): string {
    return this.users.get(id)?.name ?? 'Dr. Unknown';
  }
  private requireUser(userId: string): void {
    if (!this.users.has(userId)) throw err(401, 'unauthorized');
  }
  private caseFor(userId: string, id: string, roles?: readonly TeamRole[]): { c: CaseRow; role: TeamRole } {
    this.requireUser(userId);
    const c = TEAM_CASE_ID_RE.test(id) ? this.cases.get(id) : undefined;
    if (!c || !this.alive(c)) throw gone();
    const role = this.roleOf(c, userId);
    // Not a member, removed, or the wrong role where existence would leak: the same answer.
    if (!role || (roles && !roles.includes(role))) throw gone();
    return { c, role };
  }
  private touch(c: CaseRow, opts: { active?: boolean } = {}): void {
    c.changedAt = this.clock;
    if (opts.active !== false) c.activeAt = this.clock;
  }
  private lastSeq(caseId: string): number {
    return this.entries.reduce((m, e) => (e.caseId === caseId ? Math.max(m, e.seq) : m), 0);
  }
  private notify(n: FakeNotice): void {
    this.notices.push(n);
    this.noticeAt.set(n, this.clock);
  }
  /** A uuid the route schemas accept (version 4, variant 8). */
  private uuid(): string {
    return `00000000-0000-4000-8000-${String(++this.counter).padStart(12, '0')}`;
  }
  private dropBlobs(caseId: string, ids?: readonly string[]): number {
    let n = 0;
    for (let i = this.blobs.length - 1; i >= 0; i--) {
      const b = this.blobs[i]!;
      if (b.caseId === caseId && (!ids || ids.includes(b.id))) {
        this.deletedBlobs.push(`${caseId}/${b.id}`);
        this.blobs.splice(i, 1);
        n++;
      }
    }
    return n;
  }
  private dropBoxes(match: (b: BoxRow) => boolean): void {
    for (let i = this.boxes.length - 1; i >= 0; i--) if (match(this.boxes[i]!)) this.boxes.splice(i, 1);
  }
  /** A new device, a new account lock or a different key: the account's alive cases change "now", so every member's pulse fingerprint moves and a key holder looks again. */
  private bumpCasesOf(userId: string): void {
    this.clock += 1;
    for (const c of this.cases.values()) {
      if (!this.canSee(c, userId)) continue;
      c.changedAt = this.clock;
      if (this.roleOf(c, userId) !== 'lead') this.woken.push(c.leadId);
    }
  }
  private boxOf(caseId: string, userId: string, deviceId: string): BoxRow | undefined {
    return this.boxes.find((b) => b.caseId === caseId && b.userId === userId && b.deviceId === deviceId);
  }
  /** The devices of `userId` that have no box for the case yet, as a key holder needs them. `except` is the calling device. */
  private waiting(caseId: string, userId: string, except?: string | null): TeamNeedsBox[] {
    return this.devices
      .filter((d) => d.userId === userId && d.deviceId !== except && !this.boxOf(caseId, userId, d.deviceId))
      .map((d) => ({ userId, deviceId: d.deviceId, publicKey: d.publicKey }));
  }
  /** What `needsBoxes` says to a caller: the lead fills every active member's devices and their own other devices; a member only their own other devices. */
  private needsFor(c: CaseRow, role: TeamRole, caller: string, device: string): TeamNeedsBox[] {
    if (role !== 'lead') return this.waiting(c.id, caller, device).slice(0, TEAM_BOXES_PER_CALL_MAX);
    const active = this.members.filter((m) => m.caseId === c.id && m.removedAt === null).map((m) => m.userId);
    return [...this.waiting(c.id, caller, device), ...active.flatMap((id) => this.waiting(c.id, id))].slice(0, TEAM_BOXES_PER_CALL_MAX);
  }
  private purge(caseId: string): void {
    this.dropBlobs(caseId);
    this.dropBoxes((b) => b.caseId === caseId);
    this.cases.delete(caseId);
    for (let i = this.members.length - 1; i >= 0; i--) if (this.members[i]!.caseId === caseId) this.members.splice(i, 1);
    for (let i = this.entries.length - 1; i >= 0; i--) if (this.entries[i]!.caseId === caseId) this.entries.splice(i, 1);
    for (const [k, inv] of this.invites) if (inv.caseId === caseId) this.invites.delete(k);
  }
  private dto(c: CaseRow, role: TeamRole, caller?: string, device?: string | null): TeamCaseDto {
    const box = caller && device ? this.boxOf(c.id, caller, device)?.box : undefined;
    // The account's box does not depend on which device asks (or whether it names itself).
    const accountBox = caller ? this.boxOf(c.id, caller, TEAM_ACCOUNT_DEVICE_ID)?.box : undefined;
    return {
      id: c.id,
      leadId: c.leadId,
      leadName: this.userName(c.leadId),
      role,
      allowExport: c.allowExport,
      bodyRev: c.bodyRev,
      bodySize: c.body?.length ?? 0,
      entryCount: c.entryCount,
      memberCount: this.members.filter((m) => m.caseId === c.id && m.removedAt === null).length,
      createdAt: c.createdAt,
      activeAt: c.activeAt,
      changedAt: c.changedAt,
      endsAt: teamCaseEndsAt(c.activeAt),
      lastSeq: this.lastSeq(c.id),
      ...(box ? { box } : {}),
      ...(accountBox ? { accountBox } : {}),
    };
  }
  private inviteDto(i: InviteRow): TeamInviteDto {
    const used = this.members.filter((m) => m.caseId === i.caseId && m.inviteId === i.id).sort((x, y) => x.joinedAt - y.joinedAt)[0];
    return {
      id: i.id,
      role: i.role,
      stageGrant: i.stageGrant,
      forUserId: i.forUserId,
      uses: i.uses,
      maxUses: i.maxUses,
      createdAt: i.createdAt,
      expiresAt: i.expiresAt,
      revokedAt: i.revokedAt,
      ...(used ? { usedBy: { userId: used.userId, name: this.userName(used.userId), joinedAt: used.joinedAt } } : {}),
    };
  }
  private openSuggestions(caseId: string): TeamSuggestionDto[] {
    return this.suggestions
      .filter((x) => x.caseId === caseId && x.status === 'open')
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((x) => {
        const target = x.targetUserId ? this.users.get(x.targetUserId) : null;
        return {
          id: x.id,
          by: { userId: x.byId, name: this.userName(x.byId) },
          target: x.targetUserId ? { userId: x.targetUserId, name: this.userName(x.targetUserId), specialty: target?.specialty ?? null, governorate: null } : { email: x.targetEmail! },
          createdAt: x.createdAt,
        };
      });
  }
  private suggestionsOfMember(caseId: string, userId: string): TeamMySuggestion[] {
    return this.suggestions
      .filter((x) => x.caseId === caseId && x.byId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((x) => ({ id: x.id, status: x.status }));
  }
  private liveEmailInvites(caseId: string): TeamEmailInviteDto[] {
    return this.emailInvites
      .filter((x) => x.caseId === caseId && x.revokedAt === null && x.acceptedUserId === null && x.expiresAt > this.clock)
      .map((x) => ({ id: x.id, email: x.email, role: x.role, createdAt: x.createdAt, expiresAt: x.expiresAt }));
  }
  private approve(caseId: string, suggestionId: string | undefined, forUserId?: string | null): void {
    if (!suggestionId) return;
    const s = this.suggestions.find((x) => x.id === suggestionId && x.caseId === caseId && (!forUserId || x.targetUserId === forUserId));
    if (s && s.status === 'open') s.status = 'approved';
  }
  private memberDto(m: MemberRow): TeamMemberDto {
    const u = this.users.get(m.userId);
    return { userId: m.userId, name: u?.name ?? 'Dr. Unknown', specialty: u?.specialty ?? null, role: m.role, stageGrant: m.stageGrant, joinedAt: m.joinedAt, removedAt: m.removedAt, keyReady: this.boxes.some((b) => b.caseId === m.caseId && b.userId === m.userId) };
  }

  /* ------------------------------ the routes ------------------------------ */

  /** @internal */
  r = {
    list: (u: string, device: string | null = null) => {
      this.requireUser(u);
      for (const c of [...this.cases.values()]) if (c.leadId === u && !this.alive(c)) this.purge(c.id);
      const led = [...this.cases.values()].filter((c) => c.leadId === u).map((c) => this.dto(c, 'lead', u, device));
      const joined = this.members
        .filter((m) => m.userId === u && m.removedAt === null)
        .map((m) => this.cases.get(m.caseId))
        .filter((c): c is CaseRow => !!c && this.alive(c))
        .map((c) => this.dto(c, this.roleOf(c, u)!, u, device));
      return { led, joined };
    },

    create: (u: string, raw: unknown) => {
      this.requireUser(u);
      const parsed = createTeamCaseBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const body = parsed.data;
      const ref = body.chargeFor.toLowerCase();
      for (const c of [...this.cases.values()]) if (c.leadId === u && !this.alive(c)) this.purge(c.id);
      const existing = [...this.cases.values()].find((c) => c.leadId === u && c.chargeRef === ref);
      if (!this.paid.has(`${u}|${ref}`)) throw err(402, TEAM_ERROR.caseUnpaid);
      if (existing) throw err(409, TEAM_ERROR.caseExists, { [TEAM_ERROR_FIELD.existingId]: existing.id });
      if ([...this.cases.values()].filter((c) => c.leadId === u).length >= TEAM_CASES_LIVE_MAX) throw err(429, TEAM_ERROR.caseLimit);
      const c: CaseRow = { id: this.id('case'), leadId: u, chargeRef: ref, body: null, bodyRev: 0, teaser: body.teaser ?? null, allowExport: body.allowExport ?? true, entryCount: 0, createdAt: this.clock, activeAt: this.clock, changedAt: this.clock };
      this.cases.set(c.id, c);
      return this.dto(c, 'lead');
    },

    open: (u: string, id: string, after: number, device: string | null = null) => {
      const { c, role } = this.caseFor(u, id);
      const all = this.entries.filter((e) => e.caseId === id && e.seq > after).sort((a, b) => a.seq - b.seq);
      const page = all.slice(0, TEAM_ENTRIES_PAGE);
      const lead = this.users.get(c.leadId);
      const roster: TeamMemberDto[] = [
        { userId: c.leadId, name: lead?.name ?? 'Dr. Unknown', specialty: lead?.specialty ?? null, role: 'lead', stageGrant: null, joinedAt: c.createdAt, removedAt: null, keyReady: true },
        ...this.members.filter((m) => m.caseId === id).map((m) => this.memberDto(m)),
      ];
      return {
        case: this.dto(c, role, u, device),
        role,
        members: roster,
        entries: page.map((e) => ({ seq: e.seq, id: e.id, authorId: e.authorId, kind: e.kind, data: e.data, createdAt: e.createdAt })),
        more: all.length > page.length,
        ...(device ? { needsBoxes: this.needsFor(c, role, u, device) } : {}),
        ...(role === 'lead'
          ? {
              blobs: this.blobs.filter((b) => b.caseId === id).map((b) => ({ id: b.id, size: b.bytes.length, addedBy: b.addedBy, createdAt: b.createdAt })),
              invites: [...this.invites.values()].filter((i) => i.caseId === id).map((i) => this.inviteDto(i)),
              suggestions: this.openSuggestions(id),
              emailInvites: this.liveEmailInvites(id),
            }
          : { mySuggestions: this.suggestionsOfMember(id, u) }),
      };
    },

    getBody: (u: string, id: string, haveRev?: number): TeamBodyAnswer => {
      const { c } = this.caseFor(u, id);
      if (!c.body || c.bodyRev === 0) throw gone();
      if (haveRev !== undefined && haveRev === c.bodyRev) return { status: 'not_modified' };
      return { status: 'ok', bytes: c.body.slice(), rev: c.bodyRev };
    },

    putBody: (u: string, id: string, bytes: Uint8Array, ifMatch: number | undefined) => {
      const { c } = this.caseFor(u, id, ['lead']);
      if (ifMatch === undefined || !Number.isInteger(ifMatch)) throw err(428, TEAM_ERROR.bodyPrecondition);
      if (bytes.length > TEAM_BODY_MAX_BYTES) throw err(413, 'payload_too_large');
      if (!isFrame(bytes)) throw err(422, 'team_bytes_invalid');
      if (ifMatch !== c.bodyRev) throw err(412, TEAM_ERROR.bodyConflict, { [TEAM_ERROR_FIELD.rev]: String(c.bodyRev) });
      c.body = bytes.slice();
      c.bodyRev += 1;
      this.touch(c);
      return { rev: c.bodyRev };
    },

    patch: (u: string, id: string, raw: unknown) => {
      const { c } = this.caseFor(u, id, ['lead']);
      const parsed = patchTeamCaseBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      if (parsed.data.allowExport !== undefined) c.allowExport = parsed.data.allowExport;
      if (parsed.data.teaser !== undefined) c.teaser = parsed.data.teaser;
      this.touch(c);
      return this.dto(c, 'lead');
    },

    remove: (u: string, id: string) => {
      this.requireUser(u);
      const c = this.cases.get(id);
      if (!c) return; // idempotent for whoever led it; nobody else can tell
      if (c.leadId !== u) throw gone();
      for (const m of this.members.filter((x) => x.caseId === id && x.removedAt === null)) this.notify({ to: m.userId, type: 'shared_removed', teamCaseId: id, fromName: this.userName(u) });
      this.purge(id);
    },

    addBlob: (u: string, id: string, bytes: Uint8Array) => {
      const { c, role } = this.caseFor(u, id);
      if (role === 'viewer') throw err(403, TEAM_ERROR.readOnly);
      if (bytes.length > TEAM_BLOB_MAX_BYTES) throw err(413, 'payload_too_large');
      if (!isFrame(bytes)) throw err(422, 'team_bytes_invalid');
      const mine = this.blobs.filter((b) => b.caseId === id);
      if (mine.length >= TEAM_BLOBS_MAX || mine.reduce((s, b) => s + b.bytes.length, 0) + bytes.length > TEAM_BLOBS_MAX_BYTES) throw err(429, TEAM_ERROR.blobLimit);
      if (role === 'contributor' && mine.filter((b) => b.addedBy === u && b.createdAt > this.clock - DAY).length >= TEAM_CONTRIBUTOR_BLOBS_PER_DAY) throw err(429, TEAM_ERROR.blobLimit);
      const b: BlobRow = { caseId: id, id: this.id('blob'), bytes: bytes.slice(), addedBy: u, createdAt: this.clock };
      this.blobs.push(b);
      void c;
      return { id: b.id };
    },

    getBlob: (u: string, id: string, blobId: string) => {
      this.caseFor(u, id);
      const b = this.blobs.find((x) => x.caseId === id && x.id === blobId);
      if (!b) throw gone();
      return b.bytes.slice();
    },

    deleteBlobs: (u: string, id: string, ids: string[]) => {
      this.caseFor(u, id, ['lead']);
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 40) throw err(422, 'validation_failed');
      return this.dropBlobs(id, ids);
    },

    appendEntry: (u: string, id: string, raw: unknown, leadKinds?: readonly TeamEntryKind[]) => {
      const { c, role } = this.caseFor(u, id);
      const parsed = appendTeamEntryBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const body = parsed.data;
      if (role === 'viewer') throw err(403, TEAM_ERROR.readOnly);
      if (!(role === 'lead' && leadKinds ? leadKinds : TEAM_ENTRY_KINDS_BY_ROLE[role]).includes(body.kind)) throw err(403, TEAM_ERROR.kindForbidden);
      const dup = this.entries.find((e) => e.caseId === id && e.id === body.id);
      if (dup) return { seq: dup.seq, duplicate: true as const };
      // Round 7: the people a comment mentions must be active members of the case (the lead included) and not the writer.
      const activeIds = new Set([c.leadId, ...this.members.filter((m) => m.caseId === id && m.removedAt === null).map((m) => m.userId)]);
      for (const to of body.mentions ?? []) if (to === u || !activeIds.has(to)) throw err(422, 'team_mentions_invalid');
      if (c.entryCount >= TEAM_ENTRIES_MAX || this.entries.filter((e) => e.caseId === id && e.authorId === u && e.createdAt > this.clock - DAY).length >= TEAM_ENTRIES_PER_DAY) throw err(429, TEAM_ERROR.entryLimit);
      // Every write has its own moment (the real clock moves between two requests), so entries keep their order.
      this.clock += 1;
      const e: EntryRow = { seq: ++this.seq, caseId: id, id: body.id, authorId: u, kind: body.kind, data: body.data, createdAt: this.clock };
      this.entries.push(e);
      c.entryCount += 1;
      this.touch(c);
      const recipients = [c.leadId, ...this.members.filter((m) => m.caseId === id && m.removedAt === null).map((m) => m.userId)].filter((x) => x !== u);
      for (const to of recipients) this.notify({ to, type: 'shared_activity', teamCaseId: id, fromName: this.userName(u), kind: body.kind });
      for (const to of body.mentions ?? []) this.notify({ to, type: 'shared_mention', teamCaseId: id, fromName: this.userName(u), ...(body.stageId ? { stageId: body.stageId } : {}) });
      return { seq: e.seq };
    },

    createInvite: (u: string, id: string, raw: unknown) => {
      const { c } = this.caseFor(u, id, ['lead']);
      const parsed = createTeamInviteBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      if (c.bodyRev < 1) throw err(409, TEAM_ERROR.caseNotReady);
      const b = parsed.data;
      if (b.forUserId && (b.forUserId === u || !this.users.has(b.forUserId))) throw err(404, 'dentist_not_found');
      if (b.forUserId && this.members.some((m) => m.caseId === id && m.userId === b.forUserId && m.removedAt === null)) throw err(409, TEAM_ERROR.memberExists);
      if (b.forUserId && this.members.filter((m) => m.caseId === id && m.removedAt === null).length >= TEAM_MEMBERS_MAX) throw err(409, TEAM_ERROR.full);
      const inv: InviteRow = {
        id: this.id('invt'),
        caseId: id,
        role: b.role,
        stageGrant: b.stageGrant ?? null,
        forUserId: b.forUserId ?? null,
        maxUses: TEAM_INVITE_MAX_USES,
        uses: 0,
        createdAt: this.clock,
        expiresAt: teamInviteEndsAt(this.clock),
        revokedAt: null,
      };
      this.invites.set(inv.id, inv);
      if (b.forUserId) {
        const at = this.notices.findIndex((n) => n.to === b.forUserId && n.type === 'shared_invited' && n.teamCaseId === id);
        if (at >= 0) this.notices.splice(at, 1);
        this.notify({ to: b.forUserId, type: 'shared_invited', teamCaseId: id, fromName: this.userName(u), inviteId: inv.id });
      }
      this.approve(id, b.suggestionId, b.forUserId);
      return this.inviteDto(inv);
    },

    revokeInvite: (u: string, id: string, inviteId: string) => {
      this.caseFor(u, id, ['lead']);
      const inv = this.invites.get(inviteId);
      if (inv && inv.caseId === id && inv.revokedAt === null) inv.revokedAt = this.clock;
    },

    acceptInvite: (u: string, inviteId: string) => {
      this.requireUser(u);
      const inv = TEAM_CASE_ID_RE.test(inviteId) ? this.invites.get(inviteId) : undefined;
      const c = inv ? this.cases.get(inv.caseId) : undefined;
      if (!inv || !c || !this.alive(c)) throw inviteGone();
      if (c.leadId === u) throw inviteGone();
      const mine = this.members.find((m) => m.caseId === c.id && m.userId === u);
      // An active member opening a used-up, expired or revoked link of their own case: the link still unlocks the case for them.
      if (mine && mine.removedAt === null) return { teamCaseId: c.id, role: mine.role, already: true };
      if (inv.revokedAt !== null || inv.expiresAt <= this.clock || inv.uses >= inv.maxUses || (inv.forUserId && inv.forUserId !== u) || c.bodyRev < 1) throw inviteGone();
      if (mine && mine.removedAt !== null && mine.removedAt > inv.createdAt) throw inviteGone();
      if (this.members.filter((m) => m.caseId === c.id && m.removedAt === null).length >= TEAM_MEMBERS_MAX) throw err(409, TEAM_ERROR.full);
      if (mine) {
        mine.role = inv.role;
        mine.stageGrant = inv.stageGrant;
        mine.inviteId = inv.id;
        mine.joinedAt = this.clock;
        mine.removedAt = null;
      } else {
        this.members.push({ caseId: c.id, userId: u, role: inv.role, stageGrant: inv.stageGrant, inviteId: inv.id, joinedAt: this.clock, removedAt: null });
      }
      inv.uses += 1;
      this.notify({ to: c.leadId, type: 'shared_joined', teamCaseId: c.id, fromName: this.userName(u) });
      this.touch(c);
      return { teamCaseId: c.id, role: inv.role, already: false };
    },

    patchMember: (u: string, id: string, target: string, raw: unknown) => {
      this.caseFor(u, id, ['lead']);
      const parsed = patchTeamMemberBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const m = this.activeMember(id, target);
      if (!m) throw gone();
      if (parsed.data.role !== undefined) m.role = parsed.data.role;
      if (parsed.data.stageGrant !== undefined) m.stageGrant = parsed.data.stageGrant;
      this.touch(this.cases.get(id)!, { active: false });
      const { keyReady: _unknown, ...dto } = this.memberDto(m);
      void _unknown;
      return dto;
    },

    removeMember: (u: string, id: string, target: string) => {
      this.requireUser(u);
      const c = this.cases.get(id);
      if (!c || !this.alive(c)) throw gone();
      const who = target === 'me' ? u : target;
      const isLead = c.leadId === u;
      if (!isLead && who !== u) throw gone();
      const m = this.activeMember(id, who);
      if (!isLead && !m) throw gone();
      if (m) {
        m.removedAt = this.clock;
        this.dropBoxes((b) => b.caseId === id && b.userId === who);
        if (isLead && who !== u) this.notify({ to: who, type: 'shared_removed', teamCaseId: id, fromName: this.userName(u) });
        this.touch(c, { active: false });
      }
    },

    putDevice: (u: string, raw: unknown) => {
      this.requireUser(u);
      const parsed = teamDevicePublicSchema.safeParse(raw);
      if (!parsed.success) throw err(400, TEAM_ERROR.deviceInvalid);
      const { deviceId, publicKey } = parsed.data;
      // The reserved id belongs to the account lock alone.
      if (deviceId === TEAM_ACCOUNT_DEVICE_ID) throw err(422, 'validation_failed');
      // A device id belongs to one account for good: someone else's id is refused.
      if (this.devices.some((d) => d.deviceId === deviceId && d.userId !== u)) throw err(400, TEAM_ERROR.deviceInvalid);
      const mine = this.devices.find((d) => d.userId === u && d.deviceId === deviceId);
      if (mine) {
        // A new key for a known device: whatever was locked for the old key can no longer be opened by it.
        if (mine.publicKey !== publicKey) {
          this.dropBoxes((b) => b.userId === u && b.deviceId === deviceId);
          this.bumpCasesOf(u);
        }
        mine.publicKey = publicKey;
        mine.seenAt = this.clock;
      } else {
        // The account lock's mirror row is not one of the 8: it is never the stalest to go.
        const own = this.devices.filter((d) => d.userId === u && d.deviceId !== TEAM_ACCOUNT_DEVICE_ID).sort((a, b) => a.seenAt - b.seenAt);
        while (own.length >= TEAM_DEVICES_MAX) {
          const stale = own.shift()!;
          this.devices.splice(this.devices.indexOf(stale), 1);
          this.dropBoxes((b) => b.userId === u && b.deviceId === stale.deviceId);
        }
        this.devices.push({ userId: u, deviceId, publicKey, seenAt: this.clock });
        this.bumpCasesOf(u);
      }
      return { deviceId };
    },

    deleteDevice: (u: string, deviceId: string) => {
      this.requireUser(u);
      if (!TEAM_DEVICE_ID_RE.test(deviceId) || deviceId === TEAM_ACCOUNT_DEVICE_ID) throw err(422, 'validation_failed');
      const at = this.devices.findIndex((d) => d.userId === u && d.deviceId === deviceId);
      if (at >= 0) this.devices.splice(at, 1);
      this.dropBoxes((b) => b.userId === u && b.deviceId === deviceId);
    },

    dentistDevices: (u: string, userId: string): TeamDevicePublic[] => {
      this.requireUser(u);
      if (userId === u || !this.users.has(userId)) return [];
      // The account lock's row comes first, then the most recently seen devices (8 entries at most).
      const mirror = this.devices.filter((d) => d.userId === userId && d.deviceId === TEAM_ACCOUNT_DEVICE_ID);
      return [...mirror, ...this.devices.filter((d) => d.userId === userId && d.deviceId !== TEAM_ACCOUNT_DEVICE_ID).sort((a, b) => b.seenAt - a.seenAt)]
        .slice(0, TEAM_DEVICES_MAX)
        .map((d) => ({ deviceId: d.deviceId, publicKey: d.publicKey }));
    },

    addMember: (u: string, id: string, raw: unknown) => {
      const { c } = this.caseFor(u, id, ['lead']);
      const parsed = addTeamMemberBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const b = parsed.data;
      if (b.userId === c.leadId || !this.users.has(b.userId)) throw err(422, TEAM_ERROR.memberNotDentist);
      const mine = this.members.find((m) => m.caseId === id && m.userId === b.userId);
      if (mine && mine.removedAt === null) throw err(409, TEAM_ERROR.memberExists);
      if (this.members.filter((m) => m.caseId === id && m.removedAt === null).length >= TEAM_MEMBERS_MAX) throw err(409, TEAM_ERROR.full);
      let row: MemberRow;
      if (mine) {
        // A removed colleague is brought back.
        mine.role = b.role;
        mine.stageGrant = b.stageGrant ?? null;
        mine.inviteId = null;
        mine.joinedAt = this.clock;
        mine.removedAt = null;
        row = mine;
      } else {
        row = { caseId: id, userId: b.userId, role: b.role, stageGrant: b.stageGrant ?? null, inviteId: null, joinedAt: this.clock, removedAt: null };
        this.members.push(row);
      }
      // A box for a device the server does not know is skipped; the others are kept as they are (the server cannot open them).
      for (const x of b.boxes) {
        if (!this.devices.some((d) => d.userId === x.userId && d.deviceId === x.deviceId)) continue;
        this.dropBoxes((o) => o.caseId === id && o.userId === x.userId && o.deviceId === x.deviceId);
        this.boxes.push({ caseId: id, userId: x.userId, deviceId: x.deviceId, box: x.box });
      }
      // One notice per case: a newer one replaces the older (unread) one.
      for (let i = this.notices.length - 1; i >= 0; i--) {
        const n = this.notices[i]!;
        if (n.to === b.userId && n.type === 'shared_invited' && n.teamCaseId === id) this.notices.splice(i, 1);
      }
      this.notify({ to: b.userId, type: 'shared_invited', teamCaseId: id, fromName: this.userName(u) });
      this.approve(id, b.suggestionId);
      this.touch(c);
      return this.memberDto(row);
    },

    turn: (u: string, id: string, raw: unknown) => {
      const { c } = this.caseFor(u, id);
      const parsed = teamTurnBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'team_turn_invalid');
      const active = new Set([c.leadId, ...this.members.filter((m) => m.caseId === id && m.removedAt === null).map((m) => m.userId)]);
      let notified = 0;
      // Like the real server: an id that is not an active member (or is the caller) is silently left out.
      for (const to of parsed.data.userIds.filter((x) => x !== u && active.has(x))) {
        // One unread notice per recipient per case per hour; one e-mail per recipient per case per day.
        const lately = this.notices.some((n) => n.to === to && n.type === 'shared_turn' && n.teamCaseId === id && (this.noticeAt.get(n) ?? 0) > this.clock - 3_600_000);
        if (lately) continue;
        this.notify({ to, type: 'shared_turn', teamCaseId: id, fromName: this.userName(u) });
        if (!this.turnMails.some((m) => m.to === to && m.teamCaseId === id)) this.turnMails.push({ to, teamCaseId: id });
        notified += 1;
      }
      return { notified };
    },

    suggest: (u: string, id: string, raw: unknown) => {
      const { c, role } = this.caseFor(u, id);
      if (role === 'lead') throw err(403, TEAM_ERROR.kindForbidden);
      const parsed = teamSuggestionBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const target = parsed.data;
      const userId = 'userId' in target ? target.userId : null;
      const email = 'email' in target ? target.email : null;
      if (userId && !this.users.has(userId)) throw err(422, TEAM_ERROR.memberNotDentist);
      const alreadyMember = userId !== null && (userId === c.leadId || !!this.activeMember(id, userId));
      const dup = this.suggestions.some((x) => x.caseId === id && x.status === 'open' && (userId ? x.targetUserId === userId : x.targetEmail === email));
      if (alreadyMember || dup) throw err(409, TEAM_ERROR.suggestionExists);
      if (this.suggestions.filter((x) => x.caseId === id && x.status === 'open').length >= TEAM_SUGGESTIONS_OPEN_MAX) throw err(429, TEAM_ERROR.suggestionsFull);
      this.clock += 1;
      const row: SuggestionRow = { id: this.uuid(), caseId: id, byId: u, targetUserId: userId, targetEmail: email, status: 'open', createdAt: this.clock };
      this.suggestions.push(row);
      this.notify({ to: c.leadId, type: 'shared_suggested', teamCaseId: id, fromName: this.userName(u) });
      this.touch(c, { active: false });
      return { id: row.id };
    },

    declineSuggestion: (u: string, id: string, suggestionId: string) => {
      this.caseFor(u, id, ['lead']);
      const s = this.suggestions.find((x) => x.id === suggestionId && x.caseId === id);
      if (s && s.status === 'open') s.status = 'declined';
      this.touch(this.cases.get(id)!, { active: false });
    },

    inviteByEmail: (u: string, id: string, raw: unknown) => {
      const { c } = this.caseFor(u, id, ['lead']);
      const parsed = teamEmailInviteBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const b = parsed.data;
      const live = this.emailInvites.filter((x) => x.caseId === id && x.revokedAt === null && x.acceptedUserId === null && x.expiresAt > this.clock);
      const today = this.emailInvites.filter((x) => x.byId === u && x.createdAt > this.clock - DAY).length;
      if (today >= TEAM_EMAIL_INVITES_PER_DAY) throw err(429, TEAM_ERROR.emailInviteDaily);
      if (live.length >= TEAM_EMAIL_INVITES_LIVE_MAX && !live.some((x) => x.email === b.email)) throw err(429, TEAM_ERROR.emailInvitesFull);
      const known = [...this.users.values()].find((x) => x.email === b.email);
      this.clock += 1;
      if (known && known.id !== c.leadId && !this.activeMember(id, known.id)) {
        // An account has that address: the colleague is added at once (no key box yet), exactly as a name pick without devices.
        const old = this.members.find((m) => m.caseId === id && m.userId === known.id);
        if (old) Object.assign(old, { role: b.role, stageGrant: b.stageGrant ?? null, inviteId: null, joinedAt: this.clock, removedAt: null });
        else this.members.push({ caseId: id, userId: known.id, role: b.role, stageGrant: b.stageGrant ?? null, inviteId: null, joinedAt: this.clock, removedAt: null });
        this.notify({ to: known.id, type: 'shared_invited', teamCaseId: id, fromName: this.userName(u) });
      } else if (!known) {
        const mine = live.find((x) => x.email === b.email);
        if (mine) {
          mine.role = b.role;
          mine.stageGrant = b.stageGrant ?? null;
        } else {
          this.emailInvites.push({ id: this.uuid(), caseId: id, email: b.email, role: b.role, stageGrant: b.stageGrant ?? null, byId: u, createdAt: this.clock, expiresAt: this.clock + TEAM_EMAIL_INVITE_DAYS * DAY, acceptedUserId: null, revokedAt: null });
        }
      }
      this.approve(id, b.suggestionId);
      this.touch(c);
      return { sent: true as const };
    },

    revokeEmailInvite: (u: string, id: string, inviteId: string) => {
      this.caseFor(u, id, ['lead']);
      const inv = this.emailInvites.find((x) => x.id === inviteId && x.caseId === id);
      if (inv && inv.revokedAt === null) inv.revokedAt = this.clock;
    },

    putBoxes: (u: string, id: string, raw: unknown) => {
      const { c, role } = this.caseFor(u, id);
      const parsed = putTeamBoxesBodySchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const active = new Set([c.leadId, ...this.members.filter((m) => m.caseId === id && m.removedAt === null).map((m) => m.userId)]);
      for (const i of this.invites.values()) {
        if (i.caseId === id && i.forUserId && i.revokedAt === null && i.expiresAt > this.clock && i.uses < i.maxUses) active.add(i.forUserId);
      }
      // All or nothing: a member's box for somebody else (or anybody's box for a person who is not on the case) stores nothing at all.
      for (const x of parsed.data.boxes) {
        if (role !== 'lead' && (x.userId !== u || !this.devices.some((d) => d.userId === u && d.deviceId === x.deviceId))) throw err(403, TEAM_ERROR.boxForbidden);
        if (!active.has(x.userId)) throw err(403, TEAM_ERROR.boxForbidden);
      }
      let stored = 0;
      for (const x of parsed.data.boxes) {
        if (!this.devices.some((d) => d.userId === x.userId && d.deviceId === x.deviceId)) continue;
        this.dropBoxes((o) => o.caseId === id && o.userId === x.userId && o.deviceId === x.deviceId);
        this.boxes.push({ caseId: id, userId: x.userId, deviceId: x.deviceId, box: x.box });
        stored += 1;
      }
      if (stored) this.touch(c, { active: false });
      return { stored };
    },

    getAccount: (u: string): { lock: TeamAccountLock | null } => {
      this.requireUser(u);
      return { lock: this.accounts.get(u) ?? null };
    },

    putAccount: (u: string, raw: unknown): { lock: TeamAccountLock } => {
      this.requireUser(u);
      const puts = (this.accountPuts.get(u) ?? []).filter((t) => t > this.clock - 60 * 60_000);
      this.accountPuts.set(u, [...puts, this.clock]);
      if (puts.length >= ACCOUNT_PUTS_PER_HOUR) throw err(429, 'rate_limited');
      const parsed = teamAccountLockSchema.safeParse(raw);
      if (!parsed.success) throw err(422, 'validation_failed');
      const lock = parsed.data;
      const mirror = this.devices.find((d) => d.userId === u && d.deviceId === TEAM_ACCOUNT_DEVICE_ID);
      this.accounts.set(u, { ...lock });
      if (!mirror) {
        this.devices.push({ userId: u, deviceId: TEAM_ACCOUNT_DEVICE_ID, publicKey: lock.publicKey, seenAt: this.clock });
        this.bumpCasesOf(u);
      } else if (mirror.publicKey !== lock.publicKey) {
        // Another key: whatever was locked for the old one can no longer be opened.
        this.dropBoxes((b) => b.userId === u && b.deviceId === TEAM_ACCOUNT_DEVICE_ID);
        mirror.publicKey = lock.publicKey;
        mirror.seenAt = this.clock;
        this.bumpCasesOf(u);
      } else {
        // The same public half, locked again under a new password: the boxes stay.
        mirror.seenAt = this.clock;
      }
      return { lock: { ...lock } };
    },

    passwordCheck: (u: string, password: unknown): void => {
      this.requireUser(u);
      const recent = (this.tries.get(u) ?? []).filter((t) => t > this.clock - PASSWORD_WINDOW_MS);
      if (recent.length >= PASSWORD_TRIES) {
        this.tries.set(u, recent);
        throw err(429, 'rate_limited');
      }
      this.tries.set(u, [...recent, this.clock]);
      if (typeof password !== 'string' || !password || password.length > PASSWORD_MAX_CHARS) throw err(422, 'validation_failed');
      if (this.users.get(u)?.password !== password) throw err(401, 'invalid_credentials');
    },

    publicInvite: (inviteId: string) => {
      const inv = TEAM_CASE_ID_RE.test(inviteId) ? this.invites.get(inviteId) : undefined;
      const c = inv ? this.cases.get(inv.caseId) : undefined;
      if (!inv || !c || !this.alive(c) || inv.revokedAt !== null || inv.expiresAt <= this.clock) return null;
      return { leadName: this.userName(c.leadId), teaser: c.teaser, used: inv.uses >= inv.maxUses };
    },
  };
}

/** The `TeamApi` of one signed-in person on a `FakeTeamServer`. */
class FakeTeamClient implements TeamApi {
  constructor(
    private readonly s: FakeTeamServer,
    private readonly u: string,
    /** The device this person's requests name in the `X-Team-Device` header (read at every call, as the real client does). */
    private readonly device: () => string | null,
  ) {}
  /** The device this person names; the reserved account id as a header is ignored (treated as no header), like the real server does. */
  private named(): string | null {
    const id = this.device();
    return id === TEAM_ACCOUNT_DEVICE_ID ? null : id;
  }
  private run<T>(fn: () => T): Promise<T> {
    try {
      this.s.guard(this.u);
      return Promise.resolve(fn());
    } catch (e) {
      return Promise.reject(e);
    }
  }
  list = () => this.run(() => this.s.r.list(this.u, this.named()));
  create: TeamApi['create'] = (body) => this.run(() => this.s.r.create(this.u, body));
  open: TeamApi['open'] = (id, after) => this.run(() => this.s.r.open(this.u, id, after, this.named()));
  getBody: TeamApi['getBody'] = (id, haveRev) => this.run(() => this.s.r.getBody(this.u, id, haveRev));
  putBody: TeamApi['putBody'] = (id, bytes, rev) => this.run(() => this.s.r.putBody(this.u, id, bytes, rev));
  patch: TeamApi['patch'] = (id, body) => this.run(() => this.s.r.patch(this.u, id, body));
  remove: TeamApi['remove'] = (id) => this.run(() => this.s.r.remove(this.u, id));
  addBlob: TeamApi['addBlob'] = (id, bytes) => this.run(() => this.s.r.addBlob(this.u, id, bytes));
  getBlob: TeamApi['getBlob'] = (id, blobId) => this.run(() => this.s.r.getBlob(this.u, id, blobId));
  deleteBlobs: TeamApi['deleteBlobs'] = (id, ids) => this.run(() => this.s.r.deleteBlobs(this.u, id, ids));
  appendEntry: TeamApi['appendEntry'] = (id, body) => this.run(() => this.s.r.appendEntry(this.u, id, body));
  /** The same write, as the link for another app makes it: under the lead's account, within the kinds a link may write. */
  appendEntryAsLink: TeamApi['appendEntry'] = (id, body) => this.run(() => this.s.r.appendEntry(this.u, id, body, TEAM_LINK_ENTRY_KINDS));
  createInvite: TeamApi['createInvite'] = (id, body) => this.run(() => this.s.r.createInvite(this.u, id, body));
  revokeInvite: TeamApi['revokeInvite'] = (id, inviteId) => this.run(() => this.s.r.revokeInvite(this.u, id, inviteId));
  acceptInvite: TeamApi['acceptInvite'] = (inviteId) => this.run(() => this.s.r.acceptInvite(this.u, inviteId));
  patchMember: TeamApi['patchMember'] = (id, userId, body) => this.run(() => this.s.r.patchMember(this.u, id, userId === 'me' ? this.u : userId, body));
  removeMember: TeamApi['removeMember'] = (id, userId) => this.run(() => this.s.r.removeMember(this.u, id, userId));
  /** The public route needs no sign-in, but a dead network still kills it. */
  publicInvite: TeamApi['publicInvite'] = (inviteId) => this.run(() => this.s.r.publicInvite(inviteId));
  putDevice: TeamApi['putDevice'] = async (body) => void (await this.run(() => this.s.r.putDevice(this.u, body)));
  deleteDevice: TeamApi['deleteDevice'] = (deviceId) => this.run(() => this.s.r.deleteDevice(this.u, deviceId));
  dentistDevices: TeamApi['dentistDevices'] = (userId) => this.run(() => this.s.r.dentistDevices(this.u, userId));
  addMember: TeamApi['addMember'] = (id, body) => this.run(() => this.s.r.addMember(this.u, id, body));
  putBoxes: TeamApi['putBoxes'] = (id, boxes) => this.run(() => this.s.r.putBoxes(this.u, id, { boxes }).stored);
  getAccountLock: TeamApi['getAccountLock'] = () => this.run(() => this.s.r.getAccount(this.u).lock);
  putAccountLock: TeamApi['putAccountLock'] = (lock) => this.run(() => this.s.r.putAccount(this.u, lock).lock);
  checkPassword: TeamApi['checkPassword'] = (password) => this.run(() => this.s.r.passwordCheck(this.u, password));
  turn: TeamApi['turn'] = (id, userIds) => this.run(() => this.s.r.turn(this.u, id, { userIds }).notified);
  suggest: TeamApi['suggest'] = (id, target) => this.run(() => this.s.r.suggest(this.u, id, target).id);
  declineSuggestion: TeamApi['declineSuggestion'] = (id, suggestionId) => this.run(() => this.s.r.declineSuggestion(this.u, id, suggestionId));
  inviteByEmail: TeamApi['inviteByEmail'] = async (id, body) => void (await this.run(() => this.s.r.inviteByEmail(this.u, id, body)));
  revokeEmailInvite: TeamApi['revokeEmailInvite'] = (id, inviteId) => this.run(() => this.s.r.revokeEmailInvite(this.u, id, inviteId));
}

/** A request, as the privacy test sees it: the method name and everything it was given, with the bytes spelled out. */
export interface RecordedCall {
  method: string;
  args: unknown[];
  /** Everything the call carried, as one text: JSON for values, the raw bytes as latin-1 text for byte arrays (so a plaintext marker can be searched for in it). */
  text: string;
  /** The same bytes as hex, for searching a key spelled in hex. */
  hex: string;
}

const latin1 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
};
const hexOf = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** Wrap an API so every call (name and arguments) is kept, to check afterwards what left the device. */
export function recordingApi(inner: TeamApi): { api: TeamApi; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const api = {} as Record<string, unknown>;
  const names = ['list', 'create', 'open', 'getBody', 'putBody', 'patch', 'remove', 'addBlob', 'getBlob', 'deleteBlobs', 'appendEntry', 'createInvite', 'revokeInvite', 'acceptInvite', 'patchMember', 'removeMember', 'publicInvite', 'putDevice', 'deleteDevice', 'dentistDevices', 'addMember', 'putBoxes', 'getAccountLock', 'putAccountLock', 'checkPassword', 'turn', 'suggest', 'declineSuggestion', 'inviteByEmail', 'revokeEmailInvite'] as const;
  for (const name of names) {
    api[name] = (...args: unknown[]) => {
      const text: string[] = [name];
      const hex: string[] = [];
      // The header every team request of a device with a lock carries (an id, never a secret): part of what left the device.
      const dev = currentDeviceId();
      if (dev && !['publicInvite', 'putDevice', 'deleteDevice', 'dentistDevices', 'getAccountLock', 'putAccountLock', 'checkPassword'].includes(name)) text.push(`${TEAM_DEVICE_HEADER}: ${dev}`);
      for (const a of args) {
        if (a instanceof Uint8Array) {
          text.push(latin1(a));
          hex.push(hexOf(a));
        } else {
          text.push(JSON.stringify(a) ?? '');
        }
      }
      calls.push({ method: name, args, text: text.join('\n'), hex: hex.join('\n') });
      return (inner[name] as (...a: unknown[]) => unknown)(...args);
    };
  }
  return { api: api as unknown as TeamApi, calls };
}
