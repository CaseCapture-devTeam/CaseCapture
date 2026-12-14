import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { LicenceClaims } from '@casecapture/shared';
import { useEditor } from '@/app/stores';
import { effectiveCharge, newerCharge } from '@/domain/charge';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { getCase, saveCase } from '@/features/cases/repo';
import { asksServerWhenBlocked, chargeAfterExport, planExport, type ExportPlan } from '@/features/sync/charge';
import { evaluateExport, pendingChargeCount } from '@/features/sync/exportPlan';
import { authoriseExport } from '@/features/sync/onlineCharge';
import type { BlockReason } from '@/features/sync/quotaDialogState';
import { db } from '@/storage/db';

/**
 * "Share a link" before the case was ever exported. The first link of a case that has never been charged counts as the case's export: it uses ONE case from the
 * usual source (free trial, plan, extra pack, wallet), exactly like a first export, once. After that the case is charged: more links and re-exports follow the usual
 * rule (a re-export is free for the free window) and nobody pays twice. It is the same request, the same server rule and the same memory on the case
 * (`countedAt` + `charge`) as an export: nothing here decides a price, a source or a limit.
 *
 * What is NOT done: the case is not marked as exported (`exportedAt` is about files that were made), and no "case exported" count is sent.
 */

export type ShareCostPlan =
  /** Nothing to say: the case is already charged (a link is free), or the licence card has no quota numbers (the server decides). */
  | { kind: 'none' }
  | Extract<ExportPlan, { kind: 'charge' | 'blocked' }>;

/** Pure forecast for the line above "Create link". */
export function planShareCost(c: Pick<CaseRecord, 'charge' | 'countedAt'>, claims: LicenceClaims | null | undefined, pendingLocal: number, now: number): ShareCostPlan {
  if (effectiveCharge(c)) return { kind: 'none' };
  const plan = planExport({ claims, countRule: claims?.countRule ?? 'export', charge: null, pendingLocal, now, currentHashes: null });
  return plan.kind === 'charge' || plan.kind === 'blocked' ? plan : { kind: 'none' };
}

/** The forecast, live: it follows the licence card (which the charge refreshes) and the case's charge memory. */
export function useShareCost(c: Pick<CaseRecord, 'charge' | 'countedAt'>): ShareCostPlan {
  const claims = useSession((s) => s.licence);
  const pending = useLiveQuery(() => pendingChargeCount(), [], 0);
  return useMemo(() => planShareCost({ charge: c.charge, countedAt: c.countedAt }, claims, pending, Date.now()), [claims, pending, c.charge, c.countedAt]);
}

export type ShareChargeOutcome =
  /** The link may be made. `charged`: this call used the case's first case (false = nothing to pay: already charged, or no quota to check). */
  | { ok: true; charged: boolean }
  | { ok: false; why: 'offline' | 'error' }
  /** Nothing covers it: the dialog shows the "out of cases" card (no global dialog). */
  | { ok: false; why: 'no_allowance'; reason: BlockReason };

/** Keep "this case is charged" on the case and save it NOW (the memory that stops a second charge). Not an undoable change. */
async function commitCharge(caseId: string, counted: number | null, chargedAt: number, cycle: number, hashes: string[]): Promise<void> {
  const apply = (d: Pick<CaseRecord, 'countedAt' | 'charge'>) => {
    d.countedAt = counted ?? chargedAt;
    d.charge = chargeAfterExport(cycle, chargedAt, hashes);
  };
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update(apply, undefined, { auto: true });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  apply(row);
  await saveCase(row, { auto: true });
}

/**
 * Make sure the case is charged before its first link is made. A case that already has a charge memory (on this device's editor copy or in the database) asks nothing
 * and needs no connection. Otherwise the server is asked, online only, through the same `authoriseExport` an export uses (idempotent: the same account and case count
 * once however many times, or from however many devices, it is asked), and the answer is saved on the case BEFORE the caller goes on, so a failed upload that is
 * tried again, or an export afterwards, never charges again.
 * `photos` = the case's photos right now (their fingerprints are kept with the charge, as an export does, so the "most photos were replaced" guard works).
 * Throws `PicturesUnreadableError` (nothing charged) when a picture could not be read for the fingerprints.
 */
export async function ensureShareCharged(c: CaseRecord, photos: readonly PhotoRecord[]): Promise<ShareChargeOutcome> {
  const stored = await db.cases.get(c.id);
  const live = useEditor.getState().c?.id === c.id ? useEditor.getState().c : null;
  const memory = { charge: newerCharge(stored?.charge, newerCharge(live?.charge, c.charge)), countedAt: stored?.countedAt ?? live?.countedAt ?? c.countedAt };
  if (effectiveCharge(memory)) return { ok: true, charged: false };

  const { plan: decided, hashes } = await evaluateExport(live ?? c, photos);
  // A used-up free trial is a local stop; a used-up PLAN still asks the server (a renewal the dentist paid for starts in that very call).
  if (decided.kind === 'blocked' && !asksServerWhenBlocked(decided)) return { ok: false, why: 'no_allowance', reason: decided.reason };
  // An old licence card (no quota numbers) for a case never charged: the server still takes its first case, as for an export.
  const oldCard = decided.kind === 'open' && !!useSession.getState().licence;
  const auth = await authoriseExport(decided, live ?? c, oldCard, { quiet: true });
  if (!auth.ok) return auth.why === 'no_allowance' ? { ok: false, why: 'no_allowance', reason: auth.reason } : { ok: false, why: auth.why };
  if (auth.charge) {
    await commitCharge(c.id, memory.countedAt ?? null, auth.charge.chargedAt, auth.charge.cycle, hashes);
    return { ok: true, charged: true };
  }
  return { ok: true, charged: false };
}
