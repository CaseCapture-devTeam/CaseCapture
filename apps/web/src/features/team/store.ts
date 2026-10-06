/**
 * SAMPLE ONLY. Nothing here leaves the device.
 *
 * This is the only team store that exists today: it serves two made-up shared cases so every team screen can be built and tried before the
 * real storage is decided (the lead's own Google Drive, pending the two-account test on Settings > Data). Once that test is done, a Drive-backed
 * `TeamStore` replaces `SampleTeamStore` and nothing else in the team feature has to change: the screens only know the `TeamStore` interface.
 *
 * What the viewer does in the sample (a tick, a comment, a suggestion, a decision) is kept in memory and on this device, in the per-user `kv`
 * table under `team.sample.<id>`. The `team.` start keeps those rows out of every backup (`isDeviceOnlyKey`).
 */

import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { acceptJournal, makeEntry, mergeJournals, teamView, type Author, type EntryDraft, type JournalEntry, type TeamMember, type TeamRole } from './journal';
import { SAMPLE_INVITE_ID, OMAR, SARA, sampleCases } from './sampleData';

export const TEAM_KV_PREFIX = 'team.sample.';

/** A shared case as a store hands it over: the lead's case body, the team, and every member's own journal. */
export interface SharedCase {
  id: string;
  title: string;
  titleAr?: string;
  /** Made-up data: the screens say so. */
  sample: boolean;
  lead: Author;
  body: CaseRecord;
  /** The team as the store knows it (joins and removals written in the journals are applied by `teamView`). */
  members: TeamMember[];
  /** One list per member. */
  journals: JournalEntry[][];
}

/** The same, before the viewer's own entries are added (what a seed file holds). */
export interface SharedCaseSeed extends Omit<SharedCase, 'journals' | 'sample'> {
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
}

export interface InviteOptions {
  role: 'viewer' | 'contributor';
  /** The stages the colleague owns (a contributor only). */
  stageIds: string[];
}

export interface Invite {
  inviteId: string;
  url: string;
  /** False while there is nowhere to keep the case: the link is shown but does nothing. */
  ready: boolean;
}

/** What a colleague without an account may see before signing up: no patient data, only who invited them and how many photos there are. */
export interface InvitePreview {
  inviteId: string;
  leadName: string;
  specialtyId: string;
  photoCount: number;
}

export class TeamNotFound extends Error {
  constructor(what: string) {
    super(`Not found: ${what}`);
    this.name = 'TeamNotFound';
  }
}

export interface TeamStore {
  /** The cases other dentists shared with the viewer, and the cases the viewer leads that have a team. */
  listShared(): Promise<SharedCaseSummary[]>;
  /** Throws `TeamNotFound`. */
  open(id: string): Promise<SharedCase>;
  /** Adds one entry to the VIEWER'S OWN journal (throws when the entry is by someone else). */
  append(id: string, entry: JournalEntry): Promise<void>;
  /** The lead's device saved the case after accepting a suggestion (throws unless the viewer is the lead). */
  saveBody(id: string, body: CaseRecord): Promise<void>;
  invite(caseId: string, opts: InviteOptions): Promise<Invite>;
  /** The colleagues of a case the viewer leads (not the lead). */
  listMembers(caseId: string): Promise<TeamMember[]>;
  /** The lead takes a colleague off the case. */
  revoke(caseId: string, userId: string): Promise<void>;
  /** What the teaser page shows, or null for an unknown invite. */
  previewInvite(inviteId: string): Promise<InvitePreview | null>;
}

/** The link a colleague would get (nothing answers it yet). */
export const inviteUrl = (origin: string, inviteId: string): string => `${origin}/j/${inviteId}`;

/* ------------------------------ summaries ------------------------------ */

export function summarize(c: SharedCase, viewerId: string): SharedCaseSummary {
  const v = teamView(c.body, getSpecialty(c.body.specialty), c.members, mergeJournals(c.journals), viewerId);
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
    return { ...s, sample: true, body: structuredClone(row.body ?? s.body), members: s.members.map((m) => ({ ...m })), journals: [...others, mine] };
  }

  async listShared(): Promise<SharedCaseSummary[]> {
    await this.load();
    return [...this.seeds.keys()].map((id) => summarize(this.build(id), this.viewer.userId));
  }

  async open(id: string): Promise<SharedCase> {
    await this.load();
    return this.build(id);
  }

  async append(id: string, entry: JournalEntry): Promise<void> {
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

  async saveBody(id: string, body: CaseRecord): Promise<void> {
    await this.load();
    if (this.build(id).lead.userId !== this.viewer.userId) throw new Error('Only the lead changes the case.');
    const row = this.rows.get(id)!;
    this.rows.set(id, { ...row, body });
    try {
      await this.persist(id);
    } catch (e) {
      this.rows.set(id, row);
      throw e;
    }
  }

  async invite(_caseId: string, _opts: InviteOptions): Promise<Invite> {
    return { inviteId: SAMPLE_INVITE_ID, url: inviteUrl(typeof location === 'undefined' ? '' : location.origin, SAMPLE_INVITE_ID), ready: false };
  }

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

  async previewInvite(inviteId: string): Promise<InvitePreview | null> {
    return inviteId === SAMPLE_INVITE_ID ? { inviteId, leadName: 'Dr. Yousef', specialtyId: 'endo', photoCount: 6 } : null;
  }
}
