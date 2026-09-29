import { create } from 'zustand';
import type { LicenceClaims } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { duplicateCase } from '@/features/cases/repo';
import { db } from '@/storage/db';
import { pendingOfType } from './events';
import { decideCreate, decideExport, type CountRule, type GateResult } from './quota';

/** Why the "out of cases" dialog is showing (null = closed). Mounted once in the app root, opened from anywhere. */
export type BlockReason = 'trial_exhausted' | 'limit_reached';
export const useQuotaDialog = create<{ reason: BlockReason | null; show: (r: BlockReason) => void; hide: () => void }>((set) => ({
  reason: null,
  show: (reason) => set({ reason }),
  hide: () => set({ reason: null }),
}));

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
  const result = decideCreate(claims, await pendingOfType('case_created'), Date.now());
  if (!result.allowed) useQuotaDialog.getState().show(result.reason);
  return result.allowed;
}

/** When cases are counted on creation, stamp a freshly created case as counted (the server counts its `case_created`). */
export async function markCountedOnCreate(caseId: string): Promise<void> {
  if (countRuleOf(useSession.getState().licence) !== 'create') return;
  await db.cases.update(caseId, { countedAt: Date.now() });
}

/** Duplicate / use-as-template, respecting the create gate. Returns the new case id, or null when blocked or missing. */
export async function duplicateGated(id: string, asTemplate: boolean): Promise<string | null> {
  if (!(await allowCreate())) return null;
  const copyId = await duplicateCase(id, asTemplate);
  if (copyId) await markCountedOnCreate(copyId);
  return copyId;
}
