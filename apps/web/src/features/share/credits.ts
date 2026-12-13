import { shareDownloadRef, type ChargeResponse } from '@casecapture/shared';
import { api, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import type { BlockReason } from '@/features/sync/quotaDialogState';

/**
 * THE CREDIT OF A SHARE LINK. "One more link" (1 credit, 30 days) and a PDF download for a dentist who is not on Pro (1 credit per link) are charged through the same `POST /v1/charges` as an export, with their own
 * kinds (`share_extra`, `share_download`), so the usual order of what pays (trial case, plan case, extra pack, wallet) and the usual 402 answer apply. The server shows the dentist's place nowhere but here: nothing
 * about a case travels (the reference is a made-up id for an extra, or one made from the link's own id for a download). The call is idempotent: the same reference is charged once however often it is sent.
 */

export type ShareCreditResult =
  | { ok: true; alreadyCharged: boolean; source: ChargeResponse['source'] }
  | { ok: false; why: 'offline' }
  | { ok: false; why: 'no_allowance'; reason: BlockReason }
  | { ok: false; why: 'error'; code: string };

async function charge(kind: 'share_extra' | 'share_download', caseRef: string): Promise<ShareCreditResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, why: 'offline' };
  try {
    const res = await api.charge({ caseRef, cycle: 1, reason: 'first', kind });
    await useSession.getState().applyLicence(res.licence);
    return { ok: true, alreadyCharged: res.alreadyCharged, source: res.source };
  } catch (e) {
    if (isApiError(e)) {
      if (e.status === 402 && e.code === 'no_allowance') {
        void useSession.getState().refresh();
        return { ok: false, why: 'no_allowance', reason: e.fields.reason === 'trial_exhausted' ? 'trial_exhausted' : 'limit_reached' };
      }
      if (e.code === 'offline' || e.status === 0) return { ok: false, why: 'offline' };
      return { ok: false, why: 'error', code: e.code };
    }
    return { ok: false, why: 'offline' };
  }
}

/** A fresh reference for one extra link (the device makes it; sending it again never charges twice). */
export const newExtraId = (): string => crypto.randomUUID();

/** Charge one extra link. */
export const chargeShareExtra = (extraId: string): Promise<ShareCreditResult> => charge('share_extra', extraId);

/** Charge the PDF download of one link (once per link, on every device). */
export const chargeShareDownload = (shareId: string): Promise<ShareCreditResult> => charge('share_download', shareDownloadRef(shareId));
