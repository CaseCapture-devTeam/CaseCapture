import {
  TEAM_BLOB_MAX_BYTES,
  TEAM_ENTRY_DATA_MAX,
  TEAM_ERROR,
  TEAM_MENTIONS_MAX,
  TEAM_PHOTOS_MAX,
  TEAM_PHOTO_PX,
  TEAM_PHOTO_QUALITY,
  TEAM_STAGE_ID_RE,
  TEAM_TURN_MAX_RECIPIENTS,
  type TeamBoxIn,
  type TeamMemberDto,
  type TeamCaseDto,
  type TeamEmailInviteDto,
  type TeamInviteDto,
} from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { listPhotos } from '@/features/cases/repo';
import { parseJourney, putMark, writeJourney } from '@/features/cases/journey';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { canRead } from '@/features/photos/health/probe';
import { requestHealthCheck } from '@/features/photos/health/signal';
import { trackFeature } from '@/features/sync/caseEvents';
import { isApiError } from '@/features/auth/api';
import { teamApi, isGone, isOffline, type TeamApi } from './api';
import { caseFromBody, parseSharedBody, specialtyOf, toSharedBody, type BodyPhotoInput, type SharedBody } from './body';
import { getCaseRow, listCaseRows, nudgeTeam, patchCaseRow, putPhotoRow, readableCachedPhoto, wipeMissing, wipeTeamCase } from './cache';
import { fillBoxes } from './boxes';
import { blobBytes, openBytes, openJson, sealBytes, sealJsonText } from './crypto';
import { openAccountBox } from './accountLock';
import { boxFor, openBox } from './device';
import { readChartCore } from './charts/read';
import type { ChartEditDraft } from './charts/types';
import { DECISION_NOTE_MAX, acceptJournal, makeEntry, mergeJournals, teamView, type Author, type JournalEntry, type ProposalView, type TeamMember } from './journal';
import { importTeamKey, ledCaseOf, saveTeamKey, teamKeyText } from './keys';
import { importedPhotoId } from './lead/apply';
import { currentCase, mutateCaseQuietly } from './lead/commit';
import { defaultDeps, syncCase } from './lead/engine';
import { findingWordsOf, pointWordsOf } from './lead/pointWords';
import { planPhotos, realImageTools, type ImageTools } from './lead/publish';
import { setOptions as leadSetOptions, share as leadShare, stop as leadStop, type ShareDeps } from './lead/share';
import { enqueue, flushOutbox, pendingFor } from './outbox';
import { uid } from '@/lib/text';
import { activityJournalsOf, journalsOf, kindOfEntry, pullCase, readGrant, rosterView, type Pulled, type StampedRow } from './pull';
import {
  TeamChartError,
  TeamInviteError,
  TeamLocked,
  TeamNotFound,
  TeamSuggestError,
  inviteUrl,
  summarize,
  type DentistInvite,
  type EmailInvite,
  type Invite,
  type InviteOptions,
  type InvitePreview,
  type ShareOptions,
  type SharedCase,
  type SharedCaseSummary,
  type SharedPhoto,
  type TeamStore,
} from './store';

/**
 * The real team store: the one every signed-in dentist uses. It talks to the server only through `TeamApi` (ciphertext in, ciphertext out), keeps what it
 * decrypted on this device (`cache.ts`), and writes a colleague's entries through the offline queue (`outbox.ts`).
 *
 * For the LEAD of a case the shared copy is built from the lead's REAL local case (always fresh), and the entries come from the server. For everybody else
 * the body is the one the lead published, read as untrusted input.
 */

const ROLE_OF: Record<'b' | 'd' | 'a', 'before' | 'during' | 'after'> = { b: 'before', d: 'during', a: 'after' };
const CODE_OF = { before: 'b', during: 'd', after: 'a' } as const;

export interface ServerStoreOptions {
  viewer: Author;
  api?: TeamApi;
  now?: () => number;
  /** The address the invite and unlock links start with. Default: this page's origin. */
  origin?: () => string;
  /** What the lead-side work (sharing, the engine) uses: the charge step, the image tools, the picture importer. */
  deps?: Partial<ShareDeps>;
}

/** How long a case whose cached summary is still fresh is left alone before the list looks once more for devices that wait for a box. */
export const NEEDS_CHECK_MS = 15_000;

const rowsOf = (raw: unknown): StampedRow[] => (Array.isArray(raw) ? (raw as StampedRow[]).filter((r) => r && typeof r.seq === 'number' && typeof r.authorId === 'string' && r.entry) : []);

/** A readable name for the case in a list: the specialty and case type, with the patient's name in front when the lead shared it. */
export function titleOf(body: SharedBody): { title: string; titleAr?: string } {
  const type = body.content.casetype.trim();
  const who = body.showPatient ? (body.content.patient.name ?? '').trim() : '';
  const make = (name: string) => [who, `${name}${type ? ` · ${type}` : ''}`].filter(Boolean).join(' · ');
  const sp = body.specialty;
  return { title: make(sp.name), ...(sp.nameAr ? { titleAr: make(sp.nameAr) } : {}) };
}

export class ServerTeamStore implements TeamStore {
  private readonly api: TeamApi;
  private readonly now: () => number;
  private readonly origin: () => string;
  private readonly deps: ShareDeps;
  private readonly images: ImageTools;
  private readonly thumbs = new Map<string, string>();
  /** When each case was last asked about devices that wait for a box (a case whose cached summary is fresh is otherwise not opened by the list). */
  private readonly needsAsked = new Map<string, number>();

  constructor(private readonly opts: ServerStoreOptions) {
    this.api = opts.api ?? teamApi;
    this.now = opts.now ?? (() => Date.now());
    this.origin = opts.origin ?? (() => (publicOrigin()));
    this.deps = { ...defaultDeps(), api: this.api, now: this.now, ...(opts.deps ?? {}) };
    this.images = this.deps.images ?? realImageTools;
  }

  private get viewer(): Author {
    return this.opts.viewer;
  }

  /* ------------------------------ reading ------------------------------ */

  async listShared(): Promise<SharedCaseSummary[]> {
    let list;
    try {
      list = await this.api.list();
    } catch {
      // Offline (or the server is down): what this device already knows. Nothing is wiped on a failed list.
      return this.knownShared();
    }
    const all: Array<{ dto: TeamCaseDto }> = [...list.led, ...list.joined].map((dto) => ({ dto }));
    // A case the server no longer lists is one this person was removed from, left, or that ended: nothing about it stays on this device.
    const wiped = await wipeMissing(new Set(all.map((x) => x.dto.id)));
    if (wiped.length) nudgeTeam();
    const out: SharedCaseSummary[] = [];
    let unlocked = false;
    for (const { dto } of all) {
      let key = await teamKeyText(dto.id);
      // No key here, but the server holds the case key locked for THIS device or for the dentist's account (a colleague added by name, no link): open it and carry on as an unlocked case.
      if (!key && (await this.unlock(dto))) {
        key = await teamKeyText(dto.id);
        unlocked = true;
      }
      if (!key) {
        out.push(this.lockedSummary(dto));
        continue;
      }
      const row = await getCaseRow(dto.id);
      const cachedSummary = row?.summary as SharedCaseSummary | undefined;
      // A summary cached before cards had a cover (no picture count) is read again once, so the cover appears.
      if (cachedSummary && row?.bodyRev === dto.bodyRev && row.lastSeq === dto.lastSeq && !cachedSummary.locked && cachedSummary.photoCount !== undefined) {
        out.push({ ...cachedSummary, endsAt: dto.endsAt });
        await this.lookForNeeds(dto.id, key);
        continue;
      }
      try {
        const { c, since } = await this.load(dto.id, false);
        out.push(summarize(c, this.viewer.userId, since));
      } catch (e) {
        if (e instanceof TeamNotFound) continue;
        if (cachedSummary) out.push(cachedSummary);
      }
    }
    // Other screens (the case page that said "almost ready", the team button) learn about a case that has just opened by itself.
    if (unlocked) nudgeTeam();
    return out;
  }

  /**
   * The case key the server holds for this device (its own box), else for the dentist's ACCOUNT (opened with the account lock this device holds after a sign-in),
   * opened and kept on this device. False when there is no box, or none opens (the case stays "almost ready").
   */
  private async unlock(dto: Pick<TeamCaseDto, 'id' | 'box' | 'accountBox'>): Promise<boolean> {
    let key = dto.box ? await openBox(dto.box) : null;
    if (!key && dto.accountBox) key = await openAccountBox(dto.accountBox);
    if (!key) return false;
    try {
      await saveTeamKey(dto.id, key);
      return true;
    } catch {
      return false;
    }
  }

  /** Lock the case key for devices that wait for it (this device must hold the key): one attempt, the next natural look tries again. Never throws. */
  private async fill(id: string, keyText: string, pulled: Pick<Pulled, 'role' | 'needsBoxes'>): Promise<void> {
    await fillBoxes(this.api, id, keyText, pulled.needsBoxes, { userId: this.viewer.userId, isLead: pulled.role === 'lead' });
  }

  /** For a case the list does not open (its cached summary is fresh): ask now and then whether a device waits for a box. */
  private async lookForNeeds(id: string, keyText: string): Promise<void> {
    const now = this.now();
    const last = this.needsAsked.get(id);
    if (last !== undefined && now - last < NEEDS_CHECK_MS) return;
    this.needsAsked.set(id, now);
    try {
      const res = await this.api.open(id, Number.MAX_SAFE_INTEGER);
      await this.fill(id, keyText, { role: res.role, needsBoxes: res.needsBoxes });
    } catch {
      /* offline, or no longer on the case: the list says so itself */
    }
  }

  private lockedSummary(dto: TeamCaseDto): SharedCaseSummary {
    return {
      id: dto.id,
      title: '',
      sample: false,
      lead: { userId: dto.leadId, name: dto.leadName },
      specialtyId: '',
      role: dto.role,
      stepsDone: 0,
      stepsTotal: 0,
      commentCount: 0,
      openProposals: 0,
      lastActivity: dto.changedAt,
      locked: true,
      endsAt: dto.endsAt,
      unread: 0,
    };
  }

  /** What this device already knows about the shared cases (the cards it showed last time), without asking the server. */
  async knownShared(): Promise<SharedCaseSummary[]> {
    const out: SharedCaseSummary[] = [];
    for (const row of await listCaseRows()) {
      const s = row.summary as SharedCaseSummary | undefined;
      if (s && typeof s.id === 'string') out.push(s);
    }
    return out;
  }

  async open(id: string): Promise<SharedCase> {
    const { c, since } = await this.load(id, true);
    return { ...c, seenAt: since };
  }

  /**
   * There is no key on this device: the server may hold it locked for this device (it is opened and kept: the case goes on as an unlocked one), else the person
   * is not on the case (not found), or has not opened the invite link here / no device of theirs has handed it over yet (locked).
   */
  private async whyNoKey(id: string): Promise<string> {
    try {
      const list = await this.api.list();
      const dto = [...list.led, ...list.joined].find((d) => d.id === id);
      if (dto) {
        if (await this.unlock(dto)) {
          const key = await teamKeyText(id);
          if (key) {
            nudgeTeam();
            return key;
          }
        }
        throw new TeamLocked(id);
      }
    } catch (e) {
      if (e instanceof TeamLocked) throw e;
      // Offline: nothing can be said about the case; a case this device holds a row for is a locked one.
      if (await getCaseRow(id)) throw new TeamLocked(id);
      if (isOffline(e)) throw new TeamLocked(id);
      throw e;
    }
    throw new TeamNotFound(id);
  }

  /** The case as the viewer sees it. `markSeen` stamps "opened now" (the list reads without it). `since` is the time of the visit before this one. */
  private async load(id: string, markSeen: boolean): Promise<{ c: SharedCase; since: number }> {
    const keyText = (await teamKeyText(id)) ?? (await this.whyNoKey(id));
    const key = await importTeamKey(keyText);
    const led = await ledCaseOf(id);
    const row = await getCaseRow(id);
    const cachedRows = rowsOf(row?.entries);

    let pulled: Pulled;
    try {
      pulled = await pullCase(this.api, id, key, row ? { lastSeq: row.lastSeq ?? 0, rows: cachedRows } : undefined);
    } catch (e) {
      if (isGone(e)) {
        // Not on the case any more (removed, left, stopped, expired): nothing about it stays on this device.
        await wipeTeamCase(id);
        nudgeTeam();
        throw new TeamNotFound(id);
      }
      const dto = row?.dto as TeamCaseDto | undefined;
      const cachedBody = parseSharedBody(row?.body);
      if (isOffline(e) && row && dto && Array.isArray(row.roster) && (cachedBody || led?.team)) {
        pulled = { dto, role: row.role ?? dto.role, roster: row.roster as Pulled['roster'], rows: cachedRows, lastSeq: row.lastSeq ?? 0 };
        // Offline the lead still sees the real case; a colleague sees the last copy this device read.
        const body = led?.team ? await this.leadBody(led, led.team.key, key, row.body, pulled) : cachedBody!;
        return this.finish(id, key, pulled, body, led, row.seenAt ?? 0, false);
      }
      throw e;
    }

    // A device that holds the key lets the devices that wait for it in (one attempt; a failure waits for the next look).
    this.needsAsked.set(id, this.now());
    await this.fill(id, keyText, pulled);

    let body: SharedBody | null;
    if (led?.team) {
      body = await this.leadBody(led, led.team.key, key, row?.body, pulled);
    } else {
      body = parseSharedBody(row?.body);
      if (pulled.dto.bodyRev >= 1 && (pulled.dto.bodyRev !== row?.bodyRev || !body)) {
        const ans = await this.api.getBody(id, body && row?.bodyRev ? row.bodyRev : undefined);
        if (ans.status === 'ok') body = parseSharedBody(await openJson(ans.bytes, key));
      }
      if (!body) throw new Error('team_body_unreadable');
    }
    return this.finish(id, key, pulled, body, led, row?.seenAt ?? 0, markSeen);
  }

  /** Put the pieces together, keep them on this device, and (when asked) remember that the viewer looked. */
  private async finish(id: string, key: CryptoKey, pulled: Pulled, body: SharedBody, led: CaseRecord | undefined, seenBefore: number, markSeen: boolean): Promise<{ c: SharedCase; since: number }> {
    const isLead = !!led?.team;
    const roster = await rosterView(pulled.roster, pulled.rows, key);
    const pending = await this.pendingEntries(id, key);
    const foldedSeq = isLead ? Math.max(led!.team!.appliedSeq, body.foldedSeq) : body.foldedSeq;
    const journals = journalsOf(pulled.rows, { foldedSeq, ...(isLead ? { dropStepsOf: this.viewer.userId } : {}) }, roster.events, pending);
    const bodyCase = caseFromBody(body, id);
    const spec = specialtyOf(body);
    const rejected = new Set(teamView(bodyCase, spec, [roster.lead], mergeJournals(journals), this.viewer.userId).rejected.map((x) => x.entry.id));
    const photos = await this.photosOf(id, key, body, journals, rejected);
    const { title, titleAr } = titleOf(body);
    const shared: SharedCase = {
      id,
      title,
      ...(titleAr ? { titleAr } : {}),
      sample: false,
      lead: { userId: roster.lead.userId, name: roster.lead.name },
      body: bodyCase,
      specialty: spec,
      photos,
      ...(body.content.pointPhotos ? { pointPhotos: body.content.pointPhotos } : {}),
      ...(body.content.findingWords ? { findingWords: body.content.findingWords } : {}),
      members: [roster.lead],
      journals,
      activityJournals: activityJournalsOf(pulled.rows, roster.events, pending),
      allowExport: pulled.dto.allowExport,
      showPatient: body.showPatient,
      endsAt: pulled.dto.endsAt,
      ...(pulled.suggestions ? { suggestions: pulled.suggestions } : {}),
      ...(pulled.mySuggestions ? { mySuggestions: pulled.mySuggestions } : {}),
      ...(pulled.emailInvites ? { emailInvites: pulled.emailInvites } : {}),
    };
    const now = this.now();
    // What is new is counted from the visit before this one; once the viewer has opened the case nothing in it is new any more.
    const counted = summarize(shared, this.viewer.userId, seenBefore);
    const summary: SharedCaseSummary = { ...counted, unread: markSeen ? 0 : counted.unread };
    const prev = await getCaseRow(id);
    await patchCaseRow(id, {
      role: pulled.role,
      // For the lead the cached body and revision are what THIS device last published (the engine keeps them): the lead's screen is built from the real case, and
      // taking the server's revision here would make the engine think it had already read the body another lead device published.
      ...(isLead ? {} : { body, bodyRev: pulled.dto.bodyRev }),
      roster: pulled.roster,
      entries: pulled.rows,
      lastSeq: pulled.lastSeq,
      summary,
      dto: pulled.dto,
      fetchedAt: now,
      seenAt: markSeen ? now : (prev?.seenAt ?? seenBefore),
    });
    return { c: shared, since: seenBefore };
  }

  /** The lead's shared copy as it is NOW: built from the real local case (the pictures that are already on the server; new ones appear after the next publish). */
  private async leadBody(led: CaseRecord, keyText: string, key: CryptoKey, lastBody: unknown, pulled: Pulled): Promise<SharedBody> {
    void key;
    const team = led.team!;
    const sp = getSpecialty(led.specialty);
    const photos = await listPhotos(led.id);
    const last = parseSharedBody(lastBody)?.photos ?? [];
    const named = [...last.map((p) => p.blobId), ...pulled.rows.flatMap((r) => (r.entry.type === 'photo_added' ? [r.entry.blobId] : []))];
    const pseudo = [...new Set(named)].map((id) => ({ id, size: 1, addedBy: null, createdAt: 0 }));
    // The lead's own screen shows the photo links too; a failure to work them out only leaves them off THIS screen (a publish never goes out without them, see pointWords.ts).
    const pointWords = await pointWordsOf(led, sp).catch(() => undefined);
    const findingWords = await findingWordsOf(led, sp).catch(() => undefined);
    const plan = planPhotos(led, sp, photos, last, pseudo, keyText, pointWords);
    const inputs: BodyPhotoInput[] = [];
    for (const p of plan.order) {
      const kept = plan.reuse.get(p.id);
      if (!kept) continue;
      inputs.push(kept.thumb ? kept : { ...kept, thumb: await this.thumbOf(`${p.id}:${p.thumb.size}`, p.thumb) });
    }
    return toSharedBody(led, sp, inputs, { showPatient: team.showPatient, foldedSeq: team.appliedSeq, caseUpdatedAt: led.updatedAt, salt: team.key, ...(pointWords ? { pointWords } : {}), ...(findingWords ? { findingWords } : {}) });
  }

  private async thumbOf(memo: string, blob: Blob): Promise<string> {
    const hit = this.thumbs.get(memo);
    if (hit !== undefined) return hit;
    const url = await this.images.thumbUrl(blob).catch(() => '');
    // A preview that failed because the picture cannot be read is not remembered: the next call tries again (the picture reads again after a restart).
    if (!url && !(await canRead(blob))) return '';
    this.thumbs.set(memo, url);
    return url;
  }

  /** The viewer's own entries that are still waiting for the network. */
  private async pendingEntries(id: string, key: CryptoKey): Promise<JournalEntry[]> {
    const out: JournalEntry[] = [];
    for (const row of await pendingFor(id)) {
      try {
        if (typeof row.data !== 'string') continue;
        out.push(...acceptJournal(this.viewer.userId, [await openJson(row.data, key)]));
      } catch {
        /* a damaged waiting entry is simply not shown */
      }
    }
    return out;
  }

  /** The pictures of the case: the manifest's, then the colleagues' pictures the lead has not absorbed yet (they show at once, from the server). */
  private async photosOf(id: string, key: CryptoKey, body: SharedBody, journals: readonly (readonly JournalEntry[])[], rejected: ReadonlySet<string>): Promise<SharedPhoto[]> {
    const links = new Map<string, { stageId: string; stepKey: string; role: 'before' | 'during' | 'after' }>();
    for (const [k, list] of Object.entries(body.content.journey?.photos ?? {})) {
      const cut = k.indexOf('|');
      if (cut <= 0) continue;
      for (const x of list) links.set(x.id, { stageId: k.slice(0, cut), stepKey: k.slice(cut + 1), role: ROLE_OF[x.r] });
    }
    const out: SharedPhoto[] = body.photos.map((p) => {
      const link = links.get(p.id);
      return { id: p.id, blobId: p.blobId, w: p.w, h: p.h, category: p.category, thumb: p.thumb, ...(link ?? {}), ...(p.cover ? { cover: true } : {}) };
    });
    const have = new Set(body.photos.map((p) => p.blobId));
    for (const e of journals.flat()) {
      if (e.type !== 'photo_added' || rejected.has(e.id) || have.has(e.blobId) || out.length >= TEAM_PHOTOS_MAX + 20) continue;
      have.add(e.blobId);
      const thumb = await this.pendingThumb(id, key, e.blobId);
      if (thumb === null) continue;
      out.push({ id: importedPhotoId(e.blobId), blobId: e.blobId, w: e.w, h: e.h, category: 'steps', thumb, stageId: e.stageId, ...(e.stepKey ? { stepKey: e.stepKey } : {}), role: ROLE_OF[e.r], waiting: true });
    }
    return out;
  }

  /** A preview of a colleague's picture that is not in the shared copy yet (null when it cannot be had now: it is left out until it can). */
  private async pendingThumb(id: string, key: CryptoKey, blobId: string): Promise<string | null> {
    const memo = `${id}:${blobId}`;
    const hit = this.thumbs.get(memo);
    if (hit) return hit;
    try {
      const blob = await this.fullPicture(id, key, importedPhotoId(blobId), blobId);
      const url = await this.thumbOf(memo, blob);
      return url || null;
    } catch {
      return null;
    }
  }

  /** A full picture, from the device when it is there, else from the server (decrypted, forced to a JPEG, kept on the device). */
  private async fullPicture(id: string, key: CryptoKey, photoId: string, blobId: string): Promise<Blob> {
    const cached = await readableCachedPhoto(id, photoId);
    if (cached) return cached;
    const bytes = await openBytes(await this.api.getBlob(id, blobId), key);
    const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' });
    await putPhotoRow(id, photoId, blob, this.now());
    return blob;
  }

  async photo(id: string, photoId: string): Promise<Blob> {
    const keyText = await teamKeyText(id);
    if (!keyText) throw new TeamLocked(id);
    const key = await importTeamKey(keyText);
    // The lead's own pictures are on this device: no download.
    const led = await ledCaseOf(id);
    if (led?.team) {
      const { opaquePhotoId } = await import('./body');
      const mine = (await listPhotos(led.id)).find((p) => opaquePhotoId(led.team!.key, p.id) === photoId || p.id === photoId);
      if (mine && !mine.pending) {
        if (!(await canRead(mine.blob))) {
          requestHealthCheck('team-photo');
          throw new PicturesUnreadableError([mine.id]);
        }
        return mine.blob;
      }
    }
    const cached = await readableCachedPhoto(id, photoId);
    if (cached) return cached;
    const row = await getCaseRow(id);
    const body = parseSharedBody(row?.body);
    let blobId = body?.photos.find((p) => p.id === photoId)?.blobId;
    if (!blobId) {
      // A colleague's picture that is not in the shared copy yet: its id says which server picture it is.
      blobId = rowsOf(row?.entries)
        .map((r) => (r.entry.type === 'photo_added' ? r.entry.blobId : ''))
        .find((b) => b && importedPhotoId(b) === photoId);
    }
    if (!blobId) throw new TeamNotFound('photo');
    try {
      return await this.fullPicture(id, key, photoId, blobId);
    } catch (e) {
      if (isGone(e)) throw new TeamNotFound('photo');
      throw e;
    }
  }

  /* ------------------------------ writing ------------------------------ */

  async append(id: string, entry: JournalEntry, extra?: { mentions?: string[] }): Promise<void> {
    if (entry.by.userId !== this.viewer.userId) throw new Error('A member writes only their own journal.');
    const kind = kindOfEntry(entry);
    // Joins and removals are not written by anybody: the server's roster says them.
    if (!kind) throw new Error('team_entry_not_writable');
    const keyText = await teamKeyText(id);
    if (!keyText) throw new TeamLocked(id);
    const key = await importTeamKey(keyText);
    const led = await ledCaseOf(id);
    // A tooth-chart batch needs the lead's permission. The server cannot judge it (the permission is sealed), so this device refuses it, and every device that reads the
    // batch judges it again with the roster of that moment.
    if (entry.type === 'chart_edit' && !(await this.mayEditCharts(id, key))) throw new TeamChartError('not_allowed');
    if (led?.team && entry.type === 'step_status') {
      // The lead's own tick IS the case: it changes the real case and the next publish tells everybody (no entry is written, so nothing can disagree with it).
      await applyLeadStep(led.id, entry);
      void syncCase(led.id, this.deps);
      return;
    }
    // Only the entry's own fields are sealed, and its author is `{ userId, name }` and nothing else: the server's login says who wrote it, not this.
    const data = await sealJsonText({ ...entry, by: { userId: entry.by.userId, name: entry.by.name } }, key);
    if (data.length > TEAM_ENTRY_DATA_MAX) throw entry.type === 'chart_edit' ? new TeamChartError('too_big') : new Error('team_entry_too_large');
    // A comment's @mentions go beside the ciphertext as plain account ids (never the words): at most five, no repeats, never the writer.
    const mentions = entry.type === 'comment' ? [...new Set((extra?.mentions ?? []).filter((x) => typeof x === 'string' && x !== this.viewer.userId))].slice(0, TEAM_MENTIONS_MAX) : [];
    const stageId = entry.type === 'comment' && TEAM_STAGE_ID_RE.test(entry.stageId) ? entry.stageId : undefined;
    await enqueue({ id: entry.id, teamCaseId: id, kind, data, at: entry.at, ...(mentions.length ? { mentions, ...(stageId ? { stageId } : {}) } : {}) });
    // Counted once, here (never again when a waiting entry is sent later). A tick is not one of the counted actions; neither is anything written text.
    const counted = { comment: 'team_comment', proposal: 'team_suggest', proposal_decision: 'team_decide', photo_added: 'team_photo' } as const;
    if (entry.type in counted) void trackFeature(counted[entry.type as keyof typeof counted]);
    const res = await flushOutbox(this.api, id);
    if (res.gone.includes(id)) {
      await wipeTeamCase(id);
      nudgeTeam();
      throw new TeamNotFound(id);
    }
    if (res.dropped.includes(entry.id)) throw new Error('team_entry_refused');
  }

  async applyAccepted(id: string, proposal: ProposalView): Promise<void> {
    const led = await ledCaseOf(id);
    if (!led?.team) throw new Error('Only the lead changes the case.');
    const { applyDecision } = await import('./journal');
    const sp = getSpecialty(led.specialty);
    await mutateCaseQuietly(led.id, (d) => {
      const next = applyDecision(d, sp, { ...proposal, state: 'accepted' }, this.now());
      if (next !== d) Object.assign(d, next);
    });
    void syncCase(led.id, this.deps);
  }

  /**
   * May the viewer write a tooth-chart batch? A contributor whose stage grant (sealed by the lead) says `charts`. Read from the roster this device holds; when that
   * says no, the server's roster is asked once (the lead may just have allowed it). Offline with nothing on the device: no.
   */
  private async mayEditCharts(id: string, key: CryptoKey): Promise<boolean> {
    const allowed = async (roster: readonly TeamMemberDto[]): Promise<boolean> => {
      const me = roster.find((m) => m.userId === this.viewer.userId);
      return me?.role === 'contributor' && (await readGrant(me.stageGrant, key)).charts === true;
    };
    const cached = (await getCaseRow(id))?.roster;
    if (Array.isArray(cached) && (await allowed(cached as TeamMemberDto[]))) return true;
    try {
      return await allowed((await this.api.open(id, Number.MAX_SAFE_INTEGER)).members);
    } catch {
      return false;
    }
  }

  async writeChartEdit(id: string, batch: ChartEditDraft): Promise<{ chartId: string }> {
    // The same clamps every device applies when it reads a batch: what would not survive reading is not written.
    const core = readChartCore(batch as unknown as Record<string, unknown>, batch.side);
    if (!core) throw new TeamChartError('empty');
    const chartId = uid(12);
    await this.append(id, makeEntry(this.viewer, { type: 'chart_edit', chartId, side: batch.side, ...core }, this.now()));
    return { chartId };
  }

  async decideChartEdit(id: string, chartId: string, decision: 'accepted' | 'declined', note?: string): Promise<void> {
    const led = await ledCaseOf(id);
    if (!led?.team) throw new TeamChartError('not_allowed');
    const { c } = await this.load(id, false);
    const batch = teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), this.viewer.userId).chartBatches.find((b) => b.chartId === chartId);
    if (!batch) throw new TeamNotFound('chart');
    // Answered already (here, or on another device of the lead): the first answer is the only one.
    if (batch.state !== 'waiting') return;
    const { settleChart, decisionEntryId } = await import('./lead/charts');
    const now = this.now();
    // 1. The real case (quietly, and the undo history keeps it), 2. the answer for the team. If the app closes between the two, the next pass of the engine sends the
    // second (same entry id), and a colleague's screen already sees the answer in the shared copy.
    await settleChart(led.id, batch, decision, { sp: getSpecialty(led.specialty), now });
    const text = note?.trim().slice(0, DECISION_NOTE_MAX);
    await this.append(id, makeEntry(this.viewer, { type: 'proposal_decision', proposalId: chartId, decision, ...(text ? { note: text } : {}) }, now, decisionEntryId(chartId)));
    nudgeTeam();
    void syncCase(led.id, this.deps);
  }

  async undoLinkChange(id: string, entryId: string): Promise<boolean> {
    const led = await ledCaseOf(id);
    if (!led?.team) throw new Error('Only the lead takes a change of the link back.');
    // Read the newest rows first (the change may have arrived a moment ago), then work from this device's copy of them.
    await this.load(id, false);
    const row = await getCaseRow(id);
    const key = await importTeamKey(led.team.key);
    const { undoLinkEntry } = await import('./lead/link');
    const done = await undoLinkEntry({ api: this.api, teamId: id, key, caseId: led.id, sp: getSpecialty(led.specialty), lead: { userId: this.viewer.userId, name: this.viewer.name }, rows: rowsOf(row?.entries), entryId, now: this.now() });
    nudgeTeam();
    void syncCase(led.id, this.deps);
    return done;
  }

  async addPhoto(id: string, input: { stageId: string; stepKey?: string; role: 'before' | 'during' | 'after'; file: Blob }): Promise<void> {
    const keyText = await teamKeyText(id);
    if (!keyText) throw new TeamLocked(id);
    const key = await importTeamKey(keyText);
    // Every picture is made small and re-encoded as a JPEG on this device before it is sealed; the server only ever holds the sealed bytes.
    let made: { sealed: Uint8Array; w: number; h: number } | null = null;
    for (const [px, q] of [
      [TEAM_PHOTO_PX, TEAM_PHOTO_QUALITY],
      [1280, 0.7],
      [1024, 0.6],
      [800, 0.55],
    ] as const) {
      const small = await this.images.shrink(input.file, px, q);
      if (!small) break;
      const sealed = await sealBytes(await blobBytes(small.blob), key);
      if (sealed.length <= TEAM_BLOB_MAX_BYTES) {
        made = { sealed, w: small.w, h: small.h };
        break;
      }
    }
    if (!made) throw new Error('team_photo_unreadable');
    let blobId: string;
    try {
      blobId = (await this.api.addBlob(id, made.sealed)).id;
    } catch (e) {
      if (isGone(e)) {
        await wipeTeamCase(id);
        nudgeTeam();
        throw new TeamNotFound(id);
      }
      throw e;
    }
    const entry = makeEntry(this.viewer, { type: 'photo_added', stageId: input.stageId, blobId, ...(input.stepKey ? { stepKey: input.stepKey } : {}), r: CODE_OF[input.role], w: made.w, h: made.h }, this.now());
    await this.append(id, entry);
  }

  /* ------------------------------ the lead's controls ------------------------------ */

  share(caseId: string, opts: ShareOptions): Promise<{ teamCaseId: string }> {
    return leadShare(caseId, opts, this.deps);
  }
  stop(caseId: string): Promise<void> {
    return leadStop(caseId, this.deps);
  }
  async stopRemote(teamCaseId: string): Promise<void> {
    // This device holds the lead's case after all: stop it the usual way, so the case stops saying it is shared.
    const led = await ledCaseOf(teamCaseId);
    if (led?.team) return this.stop(led.id);
    try {
      await this.api.remove(teamCaseId);
    } catch (e) {
      if (!isGone(e)) throw e;
    }
    await wipeTeamCase(teamCaseId);
    nudgeTeam();
    void trackFeature('team_stop');
  }
  setOptions(caseId: string, opts: Partial<ShareOptions>): Promise<void> {
    return leadSetOptions(caseId, opts, this.deps);
  }

  private async ledTeam(caseId: string): Promise<{ c: CaseRecord; teamId: string; key: CryptoKey; keyText: string } | null> {
    const c = await currentCase(caseId);
    if (!c?.team) return null;
    return { c, teamId: c.team.id, key: await importTeamKey(c.team.key), keyText: c.team.key };
  }

  async invite(caseId: string, opts: InviteOptions): Promise<Invite> {
    const led = await this.ledTeam(caseId);
    if (!led) throw new TeamNotFound(caseId);
    const stageIds = opts.role === 'contributor' ? [...new Set(opts.stageIds)].slice(0, 60) : [];
    const charts = opts.role === 'contributor' && opts.charts === true;
    // The stages the colleague owns, the name this link is for and whether they may edit the tooth charts are sealed with the case key: the server cannot read any of it.
    const grant = stageIds.length || opts.forUser || charts ? await sealGrant(led.key, { stageIds, ...(opts.forUser ? { forName: opts.forUser.name } : {}), charts }) : undefined;
    const dto = await this.api.createInvite(led.teamId, { role: opts.role, ...(grant ? { stageGrant: grant } : {}), ...(opts.forUser ? { forUserId: opts.forUser.userId } : {}) });
    void trackFeature('team_invite', led.c.specialty);
    return this.inviteOf(dto, led.keyText, opts.forUser);
  }

  async inviteDentist(caseId: string, opts: DentistInvite): Promise<TeamMember> {
    const led = await this.ledTeam(caseId);
    if (!led) throw new TeamNotFound(caseId);
    const stageIds = opts.role === 'contributor' ? [...new Set(opts.stageIds)].slice(0, 60) : [];
    const charts = opts.role === 'contributor' && opts.charts === true;
    // The stages the colleague owns (and the tooth chart permission) are sealed with the case key (the server cannot read them), exactly as for a link.
    const grant = stageIds.length || charts ? await sealGrant(led.key, { stageIds, charts }) : undefined;
    try {
      // The case key is locked for each device the colleague has registered: a box only that device can open. No device yet: they get theirs later.
      const devices = await this.api.dentistDevices(opts.userId);
      const boxes: TeamBoxIn[] = [];
      for (const d of devices) {
        try {
          boxes.push({ userId: opts.userId, deviceId: d.deviceId, box: await boxFor(d.publicKey, led.keyText) });
        } catch {
          /* a lock that is not valid is left out: that device stays "waiting" */
        }
      }
      const dto = await this.api.addMember(led.teamId, { userId: opts.userId, role: opts.role, ...(grant ? { stageGrant: grant } : {}), boxes, ...(opts.suggestionId ? { suggestionId: opts.suggestionId } : {}) });
      void trackFeature('team_invite', led.c.specialty);
      nudgeTeam();
      const member: TeamMember = {
        userId: dto.userId,
        name: dto.name,
        role: dto.role === 'contributor' ? 'contributor' : 'viewer',
        joinedAt: dto.joinedAt,
        ...(dto.specialty ? { specialty: dto.specialty.slice(0, 40) } : {}),
        stageIds,
        charts,
        ...(dto.keyReady !== undefined ? { keyReady: dto.keyReady } : {}),
      };
      return member;
    } catch (e) {
      throw inviteErrorOf(e);
    }
  }

  async inviteByEmail(caseId: string, opts: EmailInvite): Promise<void> {
    const led = await this.ledTeam(caseId);
    if (!led) throw new TeamNotFound(caseId);
    const stageIds = opts.role === 'contributor' ? [...new Set(opts.stageIds)].slice(0, 60) : [];
    const charts = opts.role === 'contributor' && opts.charts === true;
    // Only the stages the colleague owns (and the tooth chart permission) travel, sealed with the case key (the server cannot read them). No key and no case words go with the e-mail address.
    const grant = stageIds.length || charts ? await sealGrant(led.key, { stageIds, charts }) : undefined;
    try {
      await this.api.inviteByEmail(led.teamId, { email: opts.email.trim().toLowerCase(), role: opts.role, ...(grant ? { stageGrant: grant } : {}), ...(opts.suggestionId ? { suggestionId: opts.suggestionId } : {}) });
    } catch (e) {
      throw emailInviteErrorOf(e);
    }
    void trackFeature('team_invite', led.c.specialty);
    nudgeTeam();
  }

  async listEmailInvites(caseId: string): Promise<TeamEmailInviteDto[]> {
    const led = await this.ledTeam(caseId);
    if (!led) return [];
    const res = await this.api.open(led.teamId, Number.MAX_SAFE_INTEGER);
    return res.emailInvites ?? [];
  }

  async revokeEmailInvite(caseId: string, inviteId: string): Promise<void> {
    const led = await this.ledTeam(caseId);
    if (!led) return;
    await this.api.revokeEmailInvite(led.teamId, inviteId);
    nudgeTeam();
  }

  async turn(id: string, userIds: string[]): Promise<boolean> {
    if (!userIds.length) return false;
    try {
      await this.api.turn(id, userIds.slice(0, TEAM_TURN_MAX_RECIPIENTS));
      return true;
    } catch {
      return false;
    }
  }

  async suggest(id: string, target: { userId: string } | { email: string }): Promise<string> {
    try {
      const sid = await this.api.suggest(id, 'email' in target ? { email: target.email.trim().toLowerCase() } : { userId: target.userId });
      nudgeTeam();
      return sid;
    } catch (e) {
      if (isApiError(e)) {
        if (e.code === TEAM_ERROR.suggestionExists) throw new TeamSuggestError('exists');
        if (e.code === TEAM_ERROR.suggestionsFull) throw new TeamSuggestError('full');
        if (e.status === 0 || e.code === 'offline') throw new TeamSuggestError('offline');
      }
      throw new TeamSuggestError('error');
    }
  }

  async declineSuggestion(id: string, suggestionId: string): Promise<void> {
    await this.api.declineSuggestion(id, suggestionId);
    nudgeTeam();
  }

  private inviteOf(dto: TeamInviteDto, keyText: string, forUser?: { userId: string; name: string }): Invite {
    return {
      inviteId: dto.id,
      url: inviteUrl(this.origin(), dto.id, keyText),
      ready: true,
      role: dto.role,
      expiresAt: dto.expiresAt,
      ...(forUser ? { forUser } : dto.forUserId ? { forUser: { userId: dto.forUserId, name: '' } } : {}),
    };
  }

  async listInvites(caseId: string): Promise<Invite[]> {
    const led = await this.ledTeam(caseId);
    if (!led) return [];
    // Route 3 hands the lead the invite list; asking after the newest entry keeps the answer small.
    const res = await this.api.open(led.teamId, Number.MAX_SAFE_INTEGER);
    const now = this.now();
    const out: Invite[] = [];
    for (const i of res.invites ?? []) {
      const used = i.uses >= i.maxUses;
      // A link that was used stays in the list for a week, saying who joined with it; one that nobody used and has run out is gone.
      if (i.revokedAt !== null) continue;
      if (used ? !i.usedBy || now - i.usedBy.joinedAt > USED_LINK_SHOWN_MS : i.expiresAt <= now) continue;
      const grant = await readGrant(i.stageGrant, led.key);
      const base = this.inviteOf(i, led.keyText, i.forUserId ? { userId: i.forUserId, name: grant.forName ?? '' } : undefined);
      out.push({
        ...base,
        ...(i.usedBy && used ? { usedBy: { userId: i.usedBy.userId, name: i.usedBy.name, joinedAt: i.usedBy.joinedAt } } : {}),
        terms: { role: i.role === 'viewer' ? 'viewer' : 'contributor', stageIds: grant.stageIds, ...(grant.charts === true ? { charts: true } : {}) },
      });
    }
    return out;
  }

  async revokeInvite(caseId: string, inviteId: string): Promise<void> {
    const led = await this.ledTeam(caseId);
    if (!led) return;
    await this.api.revokeInvite(led.teamId, inviteId);
  }

  async listMembers(caseId: string): Promise<TeamMember[]> {
    const led = await this.ledTeam(caseId);
    if (!led) return [];
    const res = await this.api.open(led.teamId, Number.MAX_SAFE_INTEGER);
    return (await rosterView(res.members, [], led.key)).current;
  }

  async revoke(caseId: string, userId: string): Promise<void> {
    const led = await this.ledTeam(caseId);
    if (!led) return;
    await this.api.removeMember(led.teamId, userId);
    nudgeTeam();
  }

  async acceptStashed(): Promise<import('./invite/acceptCore').AcceptOutcome> {
    const { acceptStashedInvite } = await import('./invite/acceptCore');
    return acceptStashedInvite({ api: this.api });
  }

  async syncNow(caseId: string): Promise<void> {
    await syncCase(caseId, this.deps);
  }

  async updateMember(caseId: string, userId: string, change: { role?: 'viewer' | 'contributor'; stageIds?: string[]; charts?: boolean }): Promise<void> {
    const led = await this.ledTeam(caseId);
    if (!led) throw new TeamNotFound(caseId);
    // The stages a colleague owns and the tooth chart permission are sealed together with the case key (the server cannot read them). A change of role alone leaves
    // them as they were, so "Can only view" and back brings the same ticks (a viewer owns nothing and edits no chart while they view: the role decides, not the list).
    // A change of ONE of the two keeps the other (and the name an invite was made for): the grant is read, merged and sealed again.
    let grant: string | undefined;
    if (change.stageIds || change.charts !== undefined) {
      const res = await this.api.open(led.teamId, Number.MAX_SAFE_INTEGER);
      const now = await readGrant(res.members.find((m) => m.userId === userId)?.stageGrant ?? null, led.key);
      grant = await sealGrant(led.key, { stageIds: change.stageIds ?? now.stageIds, ...(now.forName ? { forName: now.forName } : {}), charts: change.charts ?? now.charts === true });
    }
    await this.api.patchMember(led.teamId, userId, { ...(change.role ? { role: change.role } : {}), ...(grant ? { stageGrant: grant } : {}) });
    nudgeTeam();
  }

  async leave(id: string): Promise<void> {
    try {
      await this.api.removeMember(id, 'me');
    } catch (e) {
      if (!isGone(e)) throw e;
    }
    await wipeTeamCase(id);
    nudgeTeam();
  }

  /* ------------------------------ the public invitation ------------------------------ */

  async previewInvite(inviteId: string, keyText?: string): Promise<InvitePreview | null> {
    const pub = await this.api.publicInvite(inviteId);
    if (!pub) return null;
    const base: InvitePreview = { inviteId, leadName: pub.leadName, specialtyId: '', photoCount: 0, ...(pub.used ? { used: true } : {}) };
    if (!pub.teaser) return base;
    if (!keyText) return { ...base, locked: true };
    try {
      const raw = (await openJson(pub.teaser, await importTeamKey(keyText))) as { specialtyId?: unknown; photoCount?: unknown; thumbs?: unknown } | null;
      const thumbs = Array.isArray(raw?.thumbs) ? raw!.thumbs.filter((x): x is string => typeof x === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(x) && x.length <= 6_000).slice(0, 3) : [];
      return {
        ...base,
        specialtyId: typeof raw?.specialtyId === 'string' ? raw.specialtyId.slice(0, 60) : '',
        photoCount: typeof raw?.photoCount === 'number' && Number.isFinite(raw.photoCount) ? Math.max(0, Math.min(1000, Math.floor(raw.photoCount))) : 0,
        ...(thumbs.length ? { thumbs } : {}),
      };
    } catch {
      return { ...base, locked: true };
    }
  }
}

/** A used link stays in the lead's list this long, saying who joined with it. */
const USED_LINK_SHOWN_MS = 7 * 24 * 3_600_000;

/** What went wrong adding a dentist by name, as the screen words it. */
function inviteErrorOf(e: unknown): Error {
  if (e instanceof TeamNotFound || e instanceof TeamInviteError) return e;
  if (isApiError(e)) {
    if (e.code === TEAM_ERROR.memberExists) return new TeamInviteError('exists');
    if (e.code === TEAM_ERROR.memberNotDentist) return new TeamInviteError('not_dentist');
    if (e.code === TEAM_ERROR.full) return new TeamInviteError('full');
    if (e.code === TEAM_ERROR.caseGone) return new TeamNotFound('case');
  }
  return new TeamInviteError(isApiError(e) && (e.status === 0 || e.code === 'offline') ? 'offline' : 'error');
}

/** What went wrong inviting by e-mail, as the screen words it. */
function emailInviteErrorOf(e: unknown): Error {
  if (e instanceof TeamNotFound || e instanceof TeamInviteError) return e;
  if (isApiError(e)) {
    if (e.code === TEAM_ERROR.emailInvitesFull) return new TeamInviteError('email_full');
    if (e.code === TEAM_ERROR.emailInviteDaily) return new TeamInviteError('email_daily');
    if (e.code === TEAM_ERROR.full) return new TeamInviteError('full');
    if (e.code === TEAM_ERROR.caseGone) return new TeamNotFound('case');
    if (e.status === 0 || e.code === 'offline') return new TeamInviteError('offline');
  }
  return new TeamInviteError('error');
}

/** The lead's own tick, applied to the real case (what `teamView` would fold: done / skipped set the mark, planned clears it). */
async function applyLeadStep(caseId: string, e: Extract<JournalEntry, { type: 'step_status' }>): Promise<void> {
  await mutateCaseQuietly(caseId, (d) => {
    const k = `${e.stageId}|${e.stepKey}`;
    // The same writer as the dentist's own tap: an un-tick is remembered, so the lead's other device does not bring the tick back.
    writeJourney(d, putMark(parseJourney(d.journey) ?? { v: 1 as const }, k, e.status === 'planned' ? null : e.status === 'done' ? { s: 'done', at: e.doneAt ?? e.at } : { s: 'skipped' }, e.at));
  });
}

/** The lead's grant for a member, sealed with the case key: the stages they own, the name an invite link was made for, and (true only) the tooth chart permission. */
async function sealGrant(key: CryptoKey, g: { stageIds: readonly string[]; forName?: string; charts?: boolean }): Promise<string> {
  return sealJsonText({ stageIds: [...new Set(g.stageIds)].slice(0, 60), ...(g.forName ? { forName: g.forName.slice(0, 80) } : {}), ...(g.charts ? { charts: true } : {}) }, key);
}
