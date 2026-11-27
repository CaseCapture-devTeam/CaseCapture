import { SHARE_MAX_BYTES, type ShareDto } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { listPhotos } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { assertAllReadable } from '@/features/photos/health/guard';
import { beginBusy } from '@/app/busy';
import { ShareCreateError, putSharePdf, updateShareCopy } from './api';
import { buildShareHtml, type ShareBuild } from './build';
import { proCardWanted, refreshAskAvailable, shareBuildExtras } from './buildExtras';
import { buildLockedSharePdf } from './pdf';
import { encryptHtml, hasWebCrypto, importKey } from './crypto';
import { forgetShare, rememberShare, type ShareLocal } from './store';
import { caseSignature } from './signature';
import { withPageLock } from '@/features/pages/pageLock';
import { sendPreview } from '@/features/chatPreview/sync';

/** The encrypted page is this much larger than the page itself: "CCS1" (4) + iv (12) + tag (16). */
const ENCRYPTION_OVERHEAD = 32;

/**
 * Has the case changed since its shared copy was made or last updated? The device remembers when (`sharedAt`; a link made before that was kept uses its creation time). The case's own
 * `updatedAt` moves with every edit, tick and export, so this is the "the shared copy is behind" test of the dialog and of the "Update the shared case?" bar.
 */
export const shareIsStale = (c: Pick<CaseRecord, 'updatedAt'>, local: Pick<ShareLocal, 'sharedAt' | 'createdAt'>): boolean => c.updatedAt > (local.sharedAt ?? local.createdAt);

/**
 * Does this link's page lack the identity card a Pro dentist's link carries (logo, name, specialty, city, the Pro chip)? True only for a dentist whose plan gives it (see `proCardWanted`) and a link whose page was made without it
 * (before the card existed, or while the plan was not Pro): "Update the shared copy" then brings it up to date, and the automatic update does it once by itself. After an update that built the card the link remembers it (`card`).
 */
export const shareLacksCard = (local: Pick<ShareLocal, 'card'>): boolean => !local.card && proCardWanted();

export type UpdateOutcome =
  | { kind: 'done'; dto: ShareDto; local: ShareLocal; hasFacePhotos: boolean }
  /** The link ended or was stopped: nothing to update (the device forgets it). */
  | { kind: 'gone' }
  | { kind: 'too_large' }
  /** The pictures could not be made ready; `error` is what `fullPhotosMessage` / the picture-health guard threw. */
  | { kind: 'photos'; error: unknown }
  /** The caller's `beforeUpload` predicate returned false (e.g. the dentist declined the one-time patient-photo promise). */
  | { kind: 'aborted' };

/**
 * "Update the shared copy": build the case's page again with the same choices the link was made with, lock it with the SAME key (the key never changes, so the link people hold keeps working)
 * and replace the page on the server under the same link. Nothing is charged (the case was paid for when its first link was made). Throws on a network or server problem; the caller says so.
 */
export function updateSharedCopy(o: { c: CaseRecord; sp: Specialty; local: ShareLocal; journey: boolean; beforeUpload?: (built: ShareBuild) => Promise<boolean> }): Promise<UpdateOutcome> {
  // One upload at a time for one link, across the tabs of this browser (the automatic update of features/pages takes the same turn).
  return withPageLock(`share:${o.local.shareId}`, () => updateSharedCopyUnlocked(o));
}

/** `updateSharedCopy` for a caller that already holds the link's turn (see `withPageLock` / `tryPageLock`). */
export async function updateSharedCopyUnlocked(o: { c: CaseRecord; sp: Specialty; local: ShareLocal; journey: boolean; beforeUpload?: (built: ShareBuild) => Promise<boolean> }): Promise<UpdateOutcome> {
  const { c, sp, local } = o;
  if (!hasWebCrypto()) throw new Error('web_crypto_missing');
  const endBusy = beginBusy('share');
  try {
    const startedAt = Date.now();
    try {
      await ensureFullPhotos(c.id);
    } catch (error) {
      return { kind: 'photos', error };
    }
    const fresh = await listPhotos(c.id);
    await assertAllReadable(fresh);
    const lang: 'en' | 'ar' = c.output?.lang === 'ar' ? 'ar' : 'en';
    await refreshAskAvailable();
    const built = await buildShareHtml(c, sp, fresh, { hidePatient: local.hidePatient, scope: local.scope, ...shareBuildExtras(lang, o.journey) });
    if (built.bytes + ENCRYPTION_OVERHEAD > SHARE_MAX_BYTES) return { kind: 'too_large' };
    if (o.beforeUpload && !(await o.beforeUpload(built))) return { kind: 'aborted' };
    const bytes = await encryptHtml(built.html, await importKey(local.key));
    let dto: ShareDto | 'gone';
    try {
      dto = await updateShareCopy(local.shareId, bytes);
    } catch (e) {
      if (e instanceof ShareCreateError && e.reason === 'too_large') return { kind: 'too_large' };
      throw e;
    }
    if (dto === 'gone') {
      await forgetShare(local.caseId, local.shareId).catch(() => undefined);
      return { kind: 'gone' };
    }
    const next: ShareLocal = { ...local, sharedAt: startedAt, diesAt: dto.diesAt, sharedSig: caseSignature(c, fresh), card: built.card ? true : undefined };
    await rememberShare(next).catch(() => undefined);
    // The card a chat app shows for this link follows the case (its words, and the teeth-only photo the dentist picked with the patient's agreement); best effort, tried again at the next update.
    await sendPreview({ kind: 'share', id: local.shareId, c, sp, showName: !local.hidePatient, photos: fresh });
    // A link that lets viewers download the case keeps its PDF as current as its page (same key, same choices). The page is already updated: a PDF that cannot be made now stays as it was.
    let shown = dto;
    if (dto.download) {
      try {
        const pdf = await buildLockedSharePdf(c, sp, fresh, { hidePatient: local.hidePatient, scope: local.scope, keyB64: local.key, lang, extras: shareBuildExtras(lang, o.journey) });
        if (pdf !== 'too_large') shown = await putSharePdf(local.shareId, pdf);
      } catch {
        /* the page is updated; the PDF is tried again at the next update */
      }
    }
    return { kind: 'done', dto: shown, local: next, hasFacePhotos: built.hasFacePhotos };
  } finally {
    endBusy();
  }
}
