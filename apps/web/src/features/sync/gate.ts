import type { LicenceClaims } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import i18n from '@/i18n';
import { toast } from '@/ui/overlays';
import { duplicateCase } from '@/features/cases/repo';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { db } from '@/storage/db';
import { isSampleId } from '@/features/sample/flag';
import { pendingOfType } from './events';
import { decideCreate, decideExport, type CountRule, type GateResult } from './quota';
import { chargeAfterExport } from './charge';
import { authoriseCharge } from './onlineCharge';
import { useQuotaDialog } from './quotaDialogState';

export { useQuotaDialog, type BlockReason } from './quotaDialogState';

const REFRESH_WAIT_MS = 4000;

/**
 * The licence card to decide with. An old-style card (no quota numbers) triggers ONE quiet refresh first — the server
 * answers with a current card. If it still has no quota (or the server can't be reached), the caller lets the
 * dentist through: nobody is blocked because of an old card.
 */
export async function currentLicence(): Promise<LicenceClaims | null> {
  let claims = useSession.getState().licence;
  if (claims && !claims.quota) {
    await Promise.race([useSession.getState().refresh(), new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS))]);
    claims = useSession.getState().licence;
  }
  return claims;
}

export const countRuleOf = (claims: LicenceClaims | null): CountRule => claims?.countRule ?? 'export';

/**
 * When this case was counted, if ever. The saved copy in the database is the truth: the copy in the editor can be
 * older (after an undo, for instance).
 */
export async function countedAtOf(c: Pick<CaseRecord, 'id' | 'countedAt'>): Promise<number | null> {
  return c.countedAt || (await db.cases.get(c.id))?.countedAt || null;
}

/** Export gate: may this case be generated? Shows the dialog itself when the answer is no. */
export async function checkExportGate(c: Pick<CaseRecord, 'id' | 'countedAt'>): Promise<GateResult> {
  if (await countedAtOf(c)) return { allowed: true, remaining: null, why: 'already_counted' };
  const claims = await currentLicence();
  const result = decideExport(claims, c, await pendingOfType('case_counted'), Date.now());
  if (!result.allowed) useQuotaDialog.getState().show(result.reason);
  return result;
}

/** Create gate (only bites when cases are counted on creation): false = blocked, the dialog is showing. */
export async function allowCreate(): Promise<boolean> {
  const claims = await currentLicence();
  const result = decideCreate(claims, await pendingOfType('case_counted'), Date.now());
  if (!result.allowed) useQuotaDialog.getState().show(result.reason);
  return result.allowed;
}

/**
 * When cases are counted on creation, ask the server to take the case now (online, same call as an export) and stamp the
 * new case as counted. Offline, or when the server says no, the case simply stays uncounted: it is created and can be edited,
 * and its first export asks the server then (and is blocked while offline). Nothing is ever spent offline.
 */
export async function markCountedOnCreate(caseId: string): Promise<void> {
  if (countRuleOf(useSession.getState().licence) !== 'create') return;
  const row = await db.cases.get(caseId);
  if (!row || row.countedAt) return;
  const r = await authoriseCharge(row, 1, 'first');
  if (r.ok) await db.cases.update(caseId, { countedAt: r.chargedAt, charge: chargeAfterExport(r.cycle, r.chargedAt, []) });
}

/** Duplicate / use-as-template, respecting the create gate. Returns the new case id, or null when blocked or missing. */
export async function duplicateGated(id: string, asTemplate: boolean): Promise<string | null> {
  // A copy of the made-up sample is a sample: it uses no case of the balance and is counted nowhere (features/sample).
  if (await isSampleId(id)) return duplicateCase(id, asTemplate);
  if (!(await allowCreate())) return null;
  let copyId: string | null;
  try {
    copyId = await duplicateCase(id, asTemplate);
  } catch (e) {
    // Photos still being small previews that cannot be completed (offline, Drive disconnected): say why, copy nothing.
    if (e instanceof FullPhotosError) {
      toast(fullPhotosMessage(e, i18n.t.bind(i18n)), { tone: 'error' });
      return null;
    }
    throw e;
  }
  if (copyId) await markCountedOnCreate(copyId);
  return copyId;
}
