import {
  TEAM_BLOB_MAX_BYTES,
  TEAM_ENTRY_DATA_MAX,
  TEAM_LINK_AUTHOR_ID,
  TEAM_LINK_AUTHOR_NAME,
  TEAM_LINK_ENTRY_KINDS,
  TEAM_PHOTOS_MAX,
  TEAM_PHOTO_PX,
  TEAM_PHOTO_QUALITY,
} from '@casecapture/shared';
import { isApiError } from '@/features/auth/api';
import type { PointPhotos } from '@/domain/types';
import { addPointPhoto, parsePointPhotos } from '@/features/cases/pointPhotos';
import { caseFromBody, parseSharedBody, specialtyOf, type SharedBody } from '../body';
import { blobBytes, openBytes, openJson, sealBytes, sealJsonText } from '../crypto';
import { DIAGNOSIS_STAGE, applyDecision, makeEntry, mergeJournals, teamView, type Author, type JournalEntry, type ProposalView } from '../journal';
import { importTeamKey } from '../keys';
import { importedPhotoId } from '../lead/apply';
import { realImageTools, type ImageTools } from '../lead/publish';
import { linkDecisionEntryId } from '../linkMarks';
import { journalsOf, kindOfEntry, pullCase, rosterView, activityJournalsOf, type Pulled, type StampedRow } from '../pull';
import { TeamChartError, TeamLocked, TeamNotFound, type InvitePreview, type SharedCase, type SharedCaseSummary, type SharedPhoto, type TeamStore } from '../store';
import { titleOf } from '../serverStore';
import type { LinkApi } from './api';

/**
 * The team store of the LINK FOR ANOTHER APP (route `/e/:id`, see packages/shared/src/teamLink.ts): the case page inside another company's system reads and writes through it.
 *
 * It keeps NOTHING on the device: no database (a frame has an empty, partitioned one), no queue, no copy of the case. What it decrypted lives in this object, in memory, for as long as the page is
 * open. The case key comes from the link's fragment and is only ever used here to open and seal (the server sees ciphertext). Everything the page writes is sealed with `via: "link"` inside, which
 * is how the apps know the lead's account row belongs to the link (see `pull.ts stampRow`); the viewer is the link's pseudo colleague, who owns every stage.
 *
 * A link edit of the plan is a "suggestion" the lead's device accepts at once. So that the page does not wait for that, this store shows an open plan edit of the link as already accepted (the
 * change applied to the shown copy, the lead's "accepted" entry made up with the id the lead's device will use), exactly what the case will say a moment later.
 */

export const LINK_VIEWER: Author = { userId: TEAM_LINK_AUTHOR_ID, name: TEAM_LINK_AUTHOR_NAME };

const ROLE_OF: Record<'b' | 'd' | 'a', 'before' | 'during' | 'after'> = { b: 'before', d: 'during', a: 'after' };
const CODE_OF = { before: 'b', during: 'd', after: 'a' } as const;

const notAllowed = (): never => {
  throw new Error('team_link_not_allowed');
};

export interface LinkStoreOptions {
  api: LinkApi;
  /** The case key from the link's fragment (43 characters). */
  caseKey: string;
  /** The link's id: the page's case id (`SharedCase.id`). */
  linkId: string;
  now?: () => number;
  images?: ImageTools;
}

/**
 * The links between diagnosis lines and pictures the shared copy holds, plus the ones the link itself added and the lead's device has not folded in yet (so a picture added to a finding shows
 * under it at once). Only pictures that are really on the page count. Undefined when there is nothing to show.
 */
export function pendingPointPhotos(shared: PointPhotos | undefined, journals: readonly (readonly JournalEntry[])[], rejected: ReadonlySet<string>, photos: readonly SharedPhoto[]): PointPhotos | undefined {
  let pp = parsePointPhotos(shared);
  const present = new Map(photos.map((p) => [p.blobId, p.id] as const));
  for (const e of journals.flat()) {
    if (e.type !== 'photo_added' || !e.pointKey || rejected.has(e.id)) continue;
    const id = present.get(e.blobId);
    if (id && !pp?.points[e.pointKey]?.some((x) => x.id === id)) pp = addPointPhoto(pp, e.pointKey, id);
  }
  return pp && Object.keys(pp.points).length ? pp : undefined;
}

export class LinkTeamStore implements TeamStore {
  private readonly api: LinkApi;
  private readonly caseKey: string;
  private readonly linkId: string;
  private readonly now: () => number;
  private readonly images: ImageTools;
  private lead: Author | null = null;
  private cache: { lastSeq: number; rows: StampedRow[]; bodyRev: number; body: SharedBody | null } | null = null;
  private readonly thumbs = new Map<string, string>();
  private readonly pictures = new Map<string, Blob>();

  constructor(opts: LinkStoreOptions) {
    this.api = opts.api;
    this.caseKey = opts.caseKey;
    this.linkId = opts.linkId;
    this.now = opts.now ?? (() => Date.now());
    this.images = opts.images ?? realImageTools;
  }

  /* ------------------------------ reading ------------------------------ */

  async listShared(): Promise<SharedCaseSummary[]> {
    return [];
  }

  async open(_id: string): Promise<SharedCase> {
    void _id;
    const key = await importTeamKey(this.caseKey);
    let pulled: Pulled;
    try {
      pulled = await pullCase(this.api, this.linkId, key, this.cache ? { lastSeq: this.cache.lastSeq, rows: this.cache.rows } : undefined);
    } catch (e) {
      if (isApiError(e) && e.status === 404) throw new TeamNotFound(this.linkId);
      throw e;
    }
    let body = this.cache?.body ?? null;
    if (pulled.dto.bodyRev >= 1 && (pulled.dto.bodyRev !== this.cache?.bodyRev || !body)) {
      const ans = await this.api.getBody(this.linkId, body && this.cache?.bodyRev ? this.cache.bodyRev : undefined);
      if (ans.status === 'ok') body = parseSharedBody(await openJson(ans.bytes, key));
    }
    if (!body) throw new Error('team_body_unreadable');
    this.cache = { lastSeq: pulled.lastSeq, rows: pulled.rows, bodyRev: pulled.dto.bodyRev, body };

    const roster = await rosterView(pulled.roster, pulled.rows, key, { link: true });
    this.lead = { userId: roster.lead.userId, name: roster.lead.name };
    const journals = journalsOf(pulled.rows, { foldedSeq: body.foldedSeq }, roster.events);
    const spec = specialtyOf(body);
    let bodyCase = caseFromBody(body, this.linkId);

    // A plan edit of the link nobody has answered yet is shown as accepted already (see the class note).
    const view = teamView(bodyCase, spec, [roster.lead], mergeJournals(journals), LINK_VIEWER.userId);
    const open = view.proposals.filter((p) => p.by.userId === TEAM_LINK_AUTHOR_ID && p.state === 'open');
    const answers: JournalEntry[] = [];
    for (const p of open as ProposalView[]) {
      bodyCase = applyDecision(bodyCase, spec, { ...p, state: 'accepted' });
      answers.push(makeEntry(this.lead, { type: 'proposal_decision', proposalId: p.proposalId, decision: 'accepted' }, p.at + 1, linkDecisionEntryId(p.proposalId)));
    }
    if (answers.length) journals.push(answers);

    const rejected = new Set(teamView(bodyCase, spec, [roster.lead], mergeJournals(journals), LINK_VIEWER.userId).rejected.map((x) => x.entry.id));
    const photos = await this.photosOf(key, body, journals, rejected);
    const pointPhotos = pendingPointPhotos(body.content.pointPhotos, journals, rejected, photos);
    const { title, titleAr } = titleOf(body);
    return {
      id: this.linkId,
      title,
      ...(titleAr ? { titleAr } : {}),
      sample: false,
      lead: this.lead,
      body: bodyCase,
      specialty: spec,
      photos,
      ...(pointPhotos ? { pointPhotos } : {}),
      ...(body.content.findingWords ? { findingWords: body.content.findingWords } : {}),
      members: [roster.lead],
      journals,
      activityJournals: activityJournalsOf(pulled.rows, roster.events),
      allowExport: false,
      // The patient's name is ALWAYS shown in this view (the lead made the link knowing it: the shared copy carries the name).
      showPatient: true,
      endsAt: pulled.dto.endsAt,
      seenAt: 0,
    };
  }

  /** The pictures of the case: the shared copy's, then the ones added since (they show at once, from the server). */
  private async photosOf(key: CryptoKey, body: SharedBody, journals: readonly (readonly JournalEntry[])[], rejected: ReadonlySet<string>): Promise<SharedPhoto[]> {
    const links = new Map<string, { stageId: string; stepKey: string; role: 'before' | 'during' | 'after' }>();
    for (const [k, list] of Object.entries(body.content.journey?.photos ?? {})) {
      const cut = k.indexOf('|');
      if (cut <= 0) continue;
      for (const x of list) links.set(x.id, { stageId: k.slice(0, cut), stepKey: k.slice(cut + 1), role: ROLE_OF[x.r] });
    }
    const out: SharedPhoto[] = body.photos.map((p) => ({ id: p.id, blobId: p.blobId, w: p.w, h: p.h, category: p.category, thumb: p.thumb, ...(links.get(p.id) ?? {}), ...(p.cover ? { cover: true } : {}) }));
    const have = new Set(body.photos.map((p) => p.blobId));
    for (const e of journals.flat()) {
      if (e.type !== 'photo_added' || rejected.has(e.id) || have.has(e.blobId) || out.length >= TEAM_PHOTOS_MAX + 20) continue;
      have.add(e.blobId);
      const thumb = await this.pendingThumb(key, e.blobId);
      if (thumb === null) continue;
      out.push({ id: importedPhotoId(e.blobId), blobId: e.blobId, w: e.w, h: e.h, category: 'steps', thumb, stageId: e.stageId, ...(e.stepKey ? { stepKey: e.stepKey } : {}), role: ROLE_OF[e.r], waiting: true });
    }
    return out;
  }

  private async pendingThumb(key: CryptoKey, blobId: string): Promise<string | null> {
    const hit = this.thumbs.get(blobId);
    if (hit) return hit;
    try {
      const blob = await this.fullPicture(key, blobId);
      const url = await this.images.thumbUrl(blob).catch(() => '');
      if (!url) return null;
      this.thumbs.set(blobId, url);
      return url;
    } catch {
      return null;
    }
  }

  /** A full picture, downloaded and opened once and kept in memory only. */
  private async fullPicture(key: CryptoKey, blobId: string): Promise<Blob> {
    const hit = this.pictures.get(blobId);
    if (hit) return hit;
    const blob = new Blob([(await openBytes(await this.api.getBlob(this.linkId, blobId), key)) as BlobPart], { type: 'image/jpeg' });
    this.pictures.set(blobId, blob);
    return blob;
  }

  async photo(_id: string, photoId: string): Promise<Blob> {
    void _id;
    const key = await importTeamKey(this.caseKey);
    const cache = this.cache;
    let blobId = cache?.body?.photos.find((p) => p.id === photoId)?.blobId;
    if (!blobId) blobId = cache?.rows.map((r) => (r.entry.type === 'photo_added' ? r.entry.blobId : '')).find((b) => b && importedPhotoId(b) === photoId);
    if (!blobId) throw new TeamNotFound('photo');
    try {
      return await this.fullPicture(key, blobId);
    } catch (e) {
      if (isApiError(e) && e.status === 404) throw new TeamNotFound('photo');
      throw e;
    }
  }

  /* ------------------------------ writing ------------------------------ */

  async append(_id: string, entry: JournalEntry): Promise<void> {
    void _id;
    if (entry.by.userId !== LINK_VIEWER.userId) throw new Error('A link writes only its own entries.');
    const kind = kindOfEntry(entry);
    if (!kind || !(TEAM_LINK_ENTRY_KINDS as readonly string[]).includes(kind)) throw new TeamChartError('not_allowed');
    if (!this.lead) throw new TeamLocked(this.linkId);
    const key = await importTeamKey(this.caseKey);
    // Sealed as written under the LEAD's account (the server's row author) with `via: "link"`: the apps read it as the link's own (see `pull.ts`).
    const data = await sealJsonText({ ...entry, by: { userId: this.lead.userId, name: this.lead.name }, via: 'link' }, key);
    if (data.length > TEAM_ENTRY_DATA_MAX) throw new Error('team_entry_too_large');
    try {
      await this.api.appendEntry(this.linkId, { id: entry.id, kind, data });
    } catch (e) {
      if (isApiError(e) && e.status === 404) throw new TeamNotFound(this.linkId);
      throw e;
    }
  }

  async addPhoto(_id: string, input: { stageId: string; stepKey?: string; pointKey?: string; role: 'before' | 'during' | 'after'; file: Blob }): Promise<void> {
    void _id;
    const key = await importTeamKey(this.caseKey);
    let made: { sealed: Uint8Array; w: number; h: number } | null = null;
    // Every picture is made small and re-encoded as a JPEG on this device before it is sealed; the server only ever holds the sealed bytes.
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
      blobId = (await this.api.addBlob(this.linkId, made.sealed)).id;
    } catch (e) {
      if (isApiError(e) && e.status === 404) throw new TeamNotFound(this.linkId);
      throw e;
    }
    await this.append(this.linkId, makeEntry(LINK_VIEWER, { type: 'photo_added', stageId: input.pointKey ? DIAGNOSIS_STAGE : input.stageId, blobId, ...(input.stepKey && !input.pointKey ? { stepKey: input.stepKey } : {}), ...(input.pointKey ? { pointKey: input.pointKey } : {}), r: CODE_OF[input.role], w: made.w, h: made.h }, this.now()));
  }

  /* ------------------------------ not for a link ------------------------------ */

  applyAccepted = async (..._args: unknown[]): Promise<void> => notAllowed();
  share = async (..._args: unknown[]): Promise<{ teamCaseId: string }> => notAllowed();
  stop = async (..._args: unknown[]): Promise<void> => notAllowed();
  stopRemote = async (..._args: unknown[]): Promise<void> => notAllowed();
  setOptions = async (..._args: unknown[]): Promise<void> => notAllowed();
  invite = async (..._args: unknown[]): Promise<never> => notAllowed();
  inviteDentist = async (..._args: unknown[]): Promise<never> => notAllowed();
  inviteByEmail = async (..._args: unknown[]): Promise<void> => notAllowed();
  listEmailInvites = async (..._args: unknown[]): Promise<never[]> => [];
  revokeEmailInvite = async (..._args: unknown[]): Promise<void> => notAllowed();
  turn = async (..._args: unknown[]): Promise<boolean> => false;
  suggest = async (..._args: unknown[]): Promise<string> => notAllowed();
  declineSuggestion = async (..._args: unknown[]): Promise<void> => notAllowed();
  listInvites = async (..._args: unknown[]): Promise<never[]> => [];
  revokeInvite = async (..._args: unknown[]): Promise<void> => notAllowed();
  listMembers = async (..._args: unknown[]): Promise<never[]> => [];
  revoke = async (..._args: unknown[]): Promise<void> => notAllowed();
  updateMember = async (..._args: unknown[]): Promise<void> => notAllowed();
  writeChartEdit = async (..._args: unknown[]): Promise<{ chartId: string }> => {
    throw new TeamChartError('not_allowed');
  };
  decideChartEdit = async (..._args: unknown[]): Promise<void> => {
    throw new TeamChartError('not_allowed');
  };
  leave = async (..._args: unknown[]): Promise<void> => notAllowed();
  previewInvite = async (..._args: unknown[]): Promise<InvitePreview | null> => null;
}
