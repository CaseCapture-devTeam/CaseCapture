import type { ShareDto } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { ensureSyncId } from '@/features/sync/syncId';
import { boxOf, openBoxText } from '@/features/team/accountBox';
import { listShares, listSharesForCase } from './api';
import { SHARE_KEY_CHARS } from './crypto';
import { forgetShare, loadShares, rememberShare, type ShareLocal } from './store';

/**
 * ONE CASE = ONE LINK on every device. A link made on the phone is found on the tablet: the server knows which alive links a case has (by the case's anonymous id) and keeps each link's
 * key LOCKED for the dentist's account. A device that holds the account lock opens the box and keeps the link's key like the device that made it, so the SAME link shows with Copy / WhatsApp /
 * Share / Open. A device that cannot open the box (no account lock here yet, or an old link made without one) still SEES the link, but only the owner's password (or the device that made it) can show it.
 */

/** One link of the case: `local` is the key kept on this device (null = this device cannot show the link), `dto` the server's view of it (null = the server could not be asked). */
export interface CaseLink {
  id: string;
  local: ShareLocal | null;
  dto: ShareDto | null;
}

const KEY_RE = /^[A-Za-z0-9_-]+$/;

/** The locked key of the link turned into a ShareLocal for this device, or null when it cannot be opened here (or does not hold a link key). Never throws. */
async function adopt(caseId: string, dto: ShareDto): Promise<ShareLocal | null> {
  const key = dto.keyBox ? await openBoxText(dto.keyBox) : null;
  if (!key || key.length !== SHARE_KEY_CHARS || !KEY_RE.test(key)) return null;
  const share: ShareLocal = {
    shareId: dto.id,
    caseId,
    key,
    hidePatient: dto.hidePatient ?? true,
    scope: dto.scope ?? 'highlights',
    createdAt: dto.createdAt,
    diesAt: dto.diesAt,
  };
  try {
    await rememberShare(share);
  } catch {
    /* the link still shows now; the next opening brings it again */
  }
  return share;
}

/**
 * The case's alive links, newest first, as this device can show them.
 *  - The server is asked which links the case has; every one this device has no key for is opened from its locked box and kept (see `adopt`).
 *  - A link this device holds that the server does not name for the case (made before links knew their case) is checked against the dentist's whole list; one that is no longer alive is forgotten here.
 *  - When the server cannot be asked at all, the links this device holds that have not expired are shown as they are.
 * Never throws.
 */
export async function syncCaseLinks(c: Pick<CaseRecord, 'id' | 'syncId'>, opts: { online?: boolean } = {}): Promise<CaseLink[]> {
  const online = opts.online !== false;
  const local = await loadShares(c.id);
  let named: ShareDto[] | null = null;
  if (online) {
    try {
      named = await listSharesForCase(await ensureSyncId(c));
    } catch {
      named = null;
    }
  }
  const byLocal = new Map(local.map((l) => [l.shareId, l]));
  const out: CaseLink[] = [];
  for (const dto of named ?? []) {
    const mine = byLocal.get(dto.id) ?? (await adopt(c.id, dto));
    out.push({ id: dto.id, local: mine, dto });
  }

  const seen = new Set(out.map((l) => l.id));
  const uncovered = local.filter((l) => !seen.has(l.shareId));
  if (uncovered.length > 0) {
    let all: ShareDto[] | null = null;
    if (online) {
      try {
        all = (await listShares()).shares;
      } catch {
        all = null;
      }
    }
    const byId = new Map((all ?? []).map((s) => [s.id, s]));
    for (const l of uncovered) {
      if (all && !byId.has(l.shareId)) {
        void forgetShare(c.id, l.shareId).catch(() => undefined);
        continue;
      }
      if (!all && l.diesAt <= Date.now()) continue;
      out.push({ id: l.shareId, local: l, dto: byId.get(l.shareId) ?? null });
    }
  }
  return out.sort((a, b) => (b.dto?.createdAt ?? b.local?.createdAt ?? 0) - (a.dto?.createdAt ?? a.local?.createdAt ?? 0));
}

/** The case's anonymous id and the link key locked for the account (null when this device has no account lock): what a create sends so other devices find the link. */
export async function caseAndBox(c: Pick<CaseRecord, 'id' | 'syncId'>, keyB64: string): Promise<{ caseRef: string; keyBox: string | null }> {
  return { caseRef: await ensureSyncId(c), keyBox: await boxOf(keyB64) };
}
