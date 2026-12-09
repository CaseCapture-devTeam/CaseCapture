import { TEAM_BLOB_DELETE_MAX, TEAM_BLOB_MAX_BYTES, TEAM_BODY_MAX_BYTES, TEAM_PHOTOS_MAX, TEAM_PHOTO_PX, TEAM_PHOTO_QUALITY, TEAM_THUMB_PX, type TeamBlobDto } from '@casecapture/shared';
import type { CaseRecord, CaseTeam, PhotoRecord } from '@/domain/types';
import { photoSignature } from '@/features/drive/serialize';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { canRead, unreadableOf } from '@/features/photos/health/probe';
import { selectablePhotos, suggestedPhotoIds } from '@/features/patientPage/photos';
import type { Specialty } from '@/features/specialties/catalog';
import type { TeamApi } from '../api';
import { blobBytes, sealBytes, sealJson } from '../crypto';
import { reportUpload } from './progress';
import { bodyHash, opaquePhotoId, toSharedBody, type BodyPhoto, type BodyPhotoInput, type SharedBody } from '../body';
import { linkedLocalIds, type PointWords } from '../pointLinks';

/**
 * Publishing the shared copy: the lead's device builds the body from the lead's REAL case, makes sure every picture it names is on the server (shrunk to
 * 1600 px and re-encoded as a JPEG, sealed with the case key), seals the body and replaces the old one with `If-Match`.
 *
 * Nothing leaves this device unsealed: the pictures and the body are encrypted before `addBlob` / `putBody` see them, and the only readable things the
 * server learns are the sizes and the times.
 */

/** The image work, so a test can stand in for the browser's canvas. */
export interface ImageTools {
  /** The picture with its longest side at most `max` pixels, as a JPEG; null when it cannot be read. */
  shrink(blob: Blob, max: number, quality: number): Promise<{ blob: Blob; w: number; h: number } | null>;
  /** A small preview of the picture as a data URL ('' when it cannot be made). */
  thumbUrl(blob: Blob): Promise<string>;
  /** A tiny preview (for the invitation's teaser) as a data URL ('' when it cannot be made). */
  tinyUrl(blob: Blob): Promise<string>;
}

export const realImageTools: ImageTools = {
  async shrink(blob, max, quality) {
    const { shrinkImage } = await import('@/features/photos/shrink');
    return shrinkImage(blob, max, quality, 'image/jpeg');
  },
  async thumbUrl(blob) {
    const { shrinkImage } = await import('@/features/photos/shrink');
    const { blobToDataUrl } = await import('@/features/photos/service');
    for (const [px, q] of [
      [TEAM_THUMB_PX, 0.7],
      [120, 0.6],
    ] as const) {
      const s = await shrinkImage(blob, px, q, 'image/jpeg');
      if (!s) continue;
      const url = await blobToDataUrl(s.blob);
      if (url.length <= 30_000 && url.startsWith('data:image/jpeg;base64,')) return url;
    }
    return '';
  },
  async tinyUrl(blob) {
    const { shrinkImage } = await import('@/features/photos/shrink');
    const { blobToDataUrl } = await import('@/features/photos/service');
    const s = await shrinkImage(blob, 56, 0.5, 'image/jpeg');
    if (!s) return '';
    const url = await blobToDataUrl(s.blob);
    return url.length <= 4_000 && url.startsWith('data:image/jpeg;base64,') ? url : '';
  },
};

/** The size ladder tried when a picture seals to more than the server accepts for one picture. */
const LADDER: ReadonlyArray<readonly [number, number]> = [
  [TEAM_PHOTO_PX, TEAM_PHOTO_QUALITY],
  [1280, 0.7],
  [1024, 0.6],
  [800, 0.55],
];

export interface PublishPlan {
  /** The pictures the shared copy names, in order (cover, before and after, step pictures, then the rest; at most 60: past that the cover, the pair, the step pictures and the ones linked to a finding are kept first). */
  order: PhotoRecord[];
  /** What each already has on the server (no upload needed). */
  reuse: Map<string, BodyPhotoInput>;
  /** What must be uploaded first. */
  upload: PhotoRecord[];
}

const signatureOf = (p: PhotoRecord): string => photoSignature({ blob: p.blob, thumb: p.thumb, orig: p.orig, w: p.w, h: p.h, mime: p.mime });

/**
 * Which pictures go in the shared copy and which of them are on the server already. Pure. A picture counts as "already there" when the last published
 * manifest has it with the same signature and its encrypted copy still exists on the server (`blobs`), or when it is a colleague's picture the lead
 * imported (its id says which server picture it came from).
 */
export function planPhotos(c: CaseRecord, sp: Specialty, photos: readonly PhotoRecord[], lastManifest: readonly BodyPhoto[], blobs: readonly TeamBlobDto[], salt: string, pointWords?: PointWords): PublishPlan {
  const offered = selectablePhotos(c, photos);
  const first = suggestedPhotoIds(c, sp, offered);
  const all = [...new Set([...first, ...offered.map((p) => p.id)])];
  let ids = all.slice(0, TEAM_PHOTOS_MAX);
  if (all.length > TEAM_PHOTOS_MAX) {
    // Over the cap: the pictures linked to a finding the colleagues read are not the first to be left out. They come right after the cover, the pair and the step pictures,
    // and the order of the manifest stays the order it always was (only WHICH pictures make it changes).
    const offeredIds = new Set(offered.map((p) => p.id));
    const linked = linkedLocalIds(c.pointPhotos, pointWords).filter((id) => offeredIds.has(id));
    if (linked.length) {
      const keep = new Set([...new Set([...first, ...linked, ...all])].slice(0, TEAM_PHOTOS_MAX));
      ids = all.filter((id) => keep.has(id));
    }
  }
  const byId = new Map(photos.map((p) => [p.id, p]));
  const order = ids.map((id) => byId.get(id)).filter((p): p is PhotoRecord => !!p);
  const onServer = new Set(blobs.map((b) => b.id));
  const reuse = new Map<string, BodyPhotoInput>();
  const upload: PhotoRecord[] = [];
  for (const p of order) {
    const prev = lastManifest.find((x) => x.id === opaquePhotoId(salt, p.id));
    const sig = signatureOf(p);
    const imported = p.id.startsWith('tp') ? blobs.find((b) => b.id.startsWith(p.id.slice(2))) : undefined;
    if (imported) {
      reuse.set(p.id, { localId: p.id, blobId: imported.id, w: p.w, h: p.h, category: p.category, cover: p.cover, thumb: prev?.thumb ?? '' });
    } else if (prev && prev.sig === sig && onServer.has(prev.blobId)) {
      reuse.set(p.id, { localId: p.id, blobId: prev.blobId, w: prev.w, h: prev.h, category: p.category, cover: p.cover, thumb: prev.thumb, sig });
    } else {
      upload.push(p);
    }
  }
  return { order, reuse, upload };
}

/** A stand-in id for a picture that is not on the server yet: only used to ask "did anything change?" before any upload (never sent anywhere). */
const PENDING = (p: PhotoRecord): string => `pending-${p.id}`;

/**
 * The shared copy as it would be right now, with a placeholder for every picture that still has to be uploaded. The engine compares its fingerprint with
 * the one it last published: equal (and nothing to upload) = nothing changed, no request is made.
 */
export function candidateBody(c: CaseRecord, sp: Specialty, team: CaseTeam, plan: PublishPlan, foldedSeq: number, pointWords?: PointWords, findingWords?: readonly string[]): SharedBody {
  const inputs = plan.order.map(
    (p): BodyPhotoInput => plan.reuse.get(p.id) ?? { localId: p.id, blobId: PENDING(p), w: p.w, h: p.h, category: p.category, cover: p.cover, thumb: '', sig: signatureOf(p) },
  );
  return toSharedBody(c, sp, inputs, { showPatient: team.showPatient, foldedSeq, caseUpdatedAt: c.updatedAt, salt: team.key, ...(pointWords ? { pointWords } : {}), ...(findingWords ? { findingWords } : {}) });
}

export interface PublishOutcome {
  rev: number;
  body: SharedBody;
  hash: string;
  uploaded: number;
  /** Pictures taken off the server because nothing names them any more. */
  deleted: number;
}

export interface PublishInput {
  c: CaseRecord;
  sp: Specialty;
  team: CaseTeam;
  cryptoKey: CryptoKey;
  /** The revision this publish builds on (`If-Match`). */
  rev: number;
  foldedSeq: number;
  /** The manifest of the last published body (to reuse its uploads and previews). */
  lastManifest: readonly BodyPhoto[];
  /** What the server holds (route 3, lead only). */
  blobs: readonly TeamBlobDto[];
  /** Server pictures named by entries that are not absorbed yet (they must not be deleted). */
  keep: ReadonlySet<string>;
  photos: readonly PhotoRecord[];
  /** The case's team case id; the same as `team.id`. */
  teamCaseId: string;
  /** The words of the diagnosis points (`lead/pointWords.ts`), when the case has photo links. */
  pointWords?: PointWords;
  /** The words of the findings that are not problems (`lead/pointWords.ts findingWordsOf`). */
  findingWords?: readonly string[];
}

export interface PublishDeps {
  api: TeamApi;
  now: () => number;
  images?: ImageTools;
  /** Makes sure the full-size pictures are on this device (never upload a thumbnail-only photo). Default: the Google Drive restore's `ensureFullPhotos`. */
  ensureFull?: (caseId: string, photoIds: string[]) => Promise<void>;
}

const HOUR = 3_600_000;

/**
 * The picture shrunk and sealed for the server. `null` = this picture is legitimately not shared (not a picture the canvas can make, or too big even at the
 * smallest size). A picture whose bytes cannot be READ is a different thing: it throws `PicturesUnreadableError`, so the shared copy is never published
 * without a picture it should hold (the engine holds the whole publish back and tries again later).
 */
async function sealPicture(p: PhotoRecord, key: CryptoKey, images: ImageTools): Promise<{ sealed: Uint8Array; w: number; h: number } | null> {
  for (const [px, q] of LADDER) {
    let s: Awaited<ReturnType<ImageTools['shrink']>>;
    try {
      s = await images.shrink(p.blob, px, q);
    } catch (e) {
      if (!(await canRead(p.blob))) throw new PicturesUnreadableError([p.id]);
      throw e;
    }
    if (!s) {
      if (!(await canRead(p.blob))) throw new PicturesUnreadableError([p.id]);
      return null;
    }
    const sealed = await sealBytes(await blobBytes(s.blob), key);
    if (sealed.length <= TEAM_BLOB_MAX_BYTES) return { sealed, w: s.w, h: s.h };
  }
  return null;
}

/** The small preview of a picture; an empty one is only accepted when the preview itself could be read (a stuck reader must not publish a body without it). */
async function thumbFor(p: PhotoRecord, images: ImageTools): Promise<string> {
  const url = await images.thumbUrl(p.thumb);
  if (!url && !(await canRead(p.thumb))) throw new PicturesUnreadableError([p.id]);
  return url;
}

/** Before anything is uploaded: every picture whose bytes this publish reads must be readable now. Throws `PicturesUnreadableError` when one is not. */
async function assertPicturesReadable(plan: PublishPlan): Promise<void> {
  const noThumb = plan.order.filter((p) => {
    const kept = plan.reuse.get(p.id);
    return !!kept && !kept.thumb;
  });
  const bad = [...(await unreadableOf(plan.upload, { parts: ['thumb', 'blob'] })), ...(await unreadableOf(noThumb, { parts: ['thumb'] }))];
  if (bad.length) throw new PicturesUnreadableError(bad);
}

/** Build, upload and publish. Throws the API's errors as they are (a 412 means somebody published first: the engine pulls again and retries once). */
export async function publishBody(deps: PublishDeps, input: PublishInput): Promise<PublishOutcome> {
  try {
    return await publishNow(deps, input);
  } finally {
    reportUpload(input.c.id, null);
  }
}

async function publishNow(deps: PublishDeps, input: PublishInput): Promise<PublishOutcome> {
  const { api, now } = deps;
  const images = deps.images ?? realImageTools;
  const { c, sp, team, cryptoKey: key } = input;
  const plan = planPhotos(c, sp, input.photos, input.lastManifest, input.blobs, team.key, input.pointWords);

  // A picture that is only a small preview on this device (restored from Google Drive) is completed first: its thumbnail is never uploaded as the picture.
  const ensure =
    deps.ensureFull ??
    (async (caseId: string, photoIds: string[]) => {
      const { ensureFullPhotos } = await import('@/features/drive/fullPhotos');
      await ensureFullPhotos(caseId, { photoIds });
    });
  if (plan.upload.some((p) => p.pending)) {
    await ensure(
      c.id,
      plan.upload.filter((p) => p.pending).map((p) => p.id),
    );
  }

  // Nothing is uploaded or published while a picture the shared copy needs cannot be read: it would go out without it (and the server's copy of it would be pruned).
  await assertPicturesReadable(plan);

  const inputs: BodyPhotoInput[] = [];
  let uploaded = 0;
  // The dialog shows "photos 2 of 5" while this runs (counts only).
  reportUpload(c.id, { done: 0, total: plan.upload.length });
  for (const p of plan.order) {
    const kept = plan.reuse.get(p.id);
    if (kept) {
      inputs.push(kept.thumb ? kept : { ...kept, thumb: await thumbFor(p, images) });
      continue;
    }
    const sealed = await sealPicture(p, key, images);
    // A picture that is not a picture or too big even at the smallest size is left out of the shared copy (an UNREADABLE one never gets here: it threw above).
    if (!sealed) continue;
    const { id: blobId } = await api.addBlob(input.teamCaseId, sealed.sealed);
    uploaded++;
    reportUpload(c.id, { done: uploaded, total: plan.upload.length });
    inputs.push({ localId: p.id, blobId, w: sealed.w, h: sealed.h, category: p.category, cover: p.cover, thumb: await thumbFor(p, images), sig: signatureOf(p) });
  }

  const make = (withThumbs: boolean) => toSharedBody(c, sp, withThumbs ? inputs : inputs.map((i) => ({ ...i, thumb: '' })), { showPatient: team.showPatient, foldedSeq: input.foldedSeq, caseUpdatedAt: c.updatedAt, salt: team.key, ...(input.pointWords ? { pointWords: input.pointWords } : {}), ...(input.findingWords ? { findingWords: input.findingWords } : {}) });
  let body = make(true);
  let sealedBody = await sealJson(body, key);
  if (sealedBody.length > TEAM_BODY_MAX_BYTES) {
    // Too many previews for one body: send it without them (the screens then ask for the picture itself).
    body = make(false);
    sealedBody = await sealJson(body, key);
    if (sealedBody.length > TEAM_BODY_MAX_BYTES) throw new Error('team_body_too_large');
  }
  const { rev } = await api.putBody(input.teamCaseId, sealedBody, input.rev);

  // Pictures nothing names any more (a replaced one, a colleague's that was never imported, an upload that did not finish): taken off the server, but
  // only when they are older than an hour and no entry that is not absorbed yet names them. Best effort: a failure here never fails a publish.
  let deleted = 0;
  try {
    const named = new Set(body.photos.map((x) => x.blobId));
    const stale = input.blobs.filter((b) => !named.has(b.id) && !input.keep.has(b.id) && b.createdAt < now() - HOUR).map((b) => b.id);
    for (let i = 0; i < stale.length; i += TEAM_BLOB_DELETE_MAX) deleted += await api.deleteBlobs(input.teamCaseId, stale.slice(i, i + TEAM_BLOB_DELETE_MAX));
  } catch {
    /* tried again on the next publish */
  }
  return { rev, body, hash: bodyHash(body), uploaded, deleted };
}
