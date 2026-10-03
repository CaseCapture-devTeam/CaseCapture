import type { ChargeReason, ChargeResponse } from '@casecapture/shared';
import { api, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import type { CaseRecord } from '@/domain/types';
import { useQuotaDialog, type BlockReason } from './quotaDialogState';
import { asksServerWhenBlocked } from './charge';
import { ensureSyncId } from './syncId';

/**
 * A NEW case (a new charge cycle) is authorised by the server while the dentist is online: the server takes the allowance
 * (free trial case, plan case, extra pack case or wallet credit) and answers with a fresh licence card. There is no offline
 * spending. Free re-exports and editing never come here.
 *
 * The call is idempotent on the server (same account + case + cycle = one charge), so a network failure AFTER the server
 * charged is safe: the retry takes nothing twice.
 */

export type ChargeAttempt =
  | { ok: true; cycle: number; reason: ChargeReason; chargedAt: number; alreadyCharged: boolean; source: ChargeResponse['source'] }
  /** No connection (or the server could not be reached): nothing was exported, nothing was charged (or it will be repeated safely). */
  | { ok: false; why: 'offline' }
  /** Nothing covers the case. The "out of cases" dialog has been opened. */
  | { ok: false; why: 'no_allowance'; reason: BlockReason }
  /** Any other refusal (session ended, account problem). */
  | { ok: false; why: 'error'; code: string };

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** One request at a time per case: a double tap (or two tabs of the editor) shares the call that is already running. */
const inFlight = new Map<string, Promise<ChargeAttempt>>();

export function authoriseCharge(c: Pick<CaseRecord, 'id' | 'syncId'>, cycle: number, reason: ChargeReason): Promise<ChargeAttempt> {
  const running = inFlight.get(c.id);
  if (running) return running;
  const attempt = run(c, cycle, reason).finally(() => inFlight.delete(c.id));
  inFlight.set(c.id, attempt);
  return attempt;
}

async function run(c: Pick<CaseRecord, 'id' | 'syncId'>, cycle: number, reason: ChargeReason): Promise<ChargeAttempt> {
  if (!isOnline()) return { ok: false, why: 'offline' };
  try {
    const res = await api.charge({ caseRef: await ensureSyncId(c), cycle, reason: cycle === 1 ? 'first' : reason === 'first' ? 'photos_replaced' : reason });
    // The fresh card carries the updated numbers (cases left, wallet balance), so the chip and the next plan are right.
    const levelBefore = useSession.getState().licence?.level?.id;
    await useSession.getState().applyLicence(res.licence);
    // A charge that reached a new level wrote a notice on the server: fetch it now so the celebration happens at once.
    const levelAfter = useSession.getState().licence?.level?.id;
    if (levelBefore && levelAfter && levelBefore !== levelAfter) void useBilling.getState().loadNotifications();
    return { ok: true, cycle: res.cycle, reason: res.reason, chargedAt: res.chargedAt, alreadyCharged: res.alreadyCharged, source: res.source };
  } catch (e) {
    if (isApiError(e)) {
      if (e.status === 402 && e.code === 'no_allowance') {
        const reason: BlockReason = e.fields.reason === 'trial_exhausted' ? 'trial_exhausted' : 'limit_reached';
        useQuotaDialog.getState().show(reason);
        // Bring the card up to date quietly, so the page shows the same state as the server.
        void useSession.getState().refresh();
        return { ok: false, why: 'no_allowance', reason };
      }
      // 0 = no network; the api layer also reports an unreachable or failing server as 'offline'.
      if (e.code === 'offline' || e.status === 0) return { ok: false, why: 'offline' };
      return { ok: false, why: 'error', code: e.code };
    }
    return { ok: false, why: 'offline' };
  }
}

/** The part of an export plan that decides whether the server must be asked first. */
type PlanLike =
  | { kind: 'open' | 'free' }
  | { kind: 'charge'; cycle: number; reason: ChargeReason }
  | { kind: 'blocked'; reason: 'trial_exhausted' | 'limit_reached'; cycle: number; chargeReason: ChargeReason };

/**
 * Authorise one export. A free re-export (and anything that is not a new paid cycle) needs no connection: it returns
 * `{ ok: true, charge: null }` without touching the network. A new paid export asks the server first, so offline it is
 * refused (`why: 'offline'`) and nothing is exported or charged. A plan that looks used up on the licence card (`blocked`
 * for the plan's allowance) asks the server too, see `asksServerWhenBlocked` in charge.ts. `needsCharge` covers an old licence card (no
 * quota numbers) for a case that was never charged: the server still takes its first case.
 */
export async function authoriseExport(
  plan: PlanLike,
  c: Pick<CaseRecord, 'id' | 'syncId'>,
  needsCharge = false,
): Promise<{ ok: true; charge: Extract<ChargeAttempt, { ok: true }> | null } | Exclude<ChargeAttempt, { ok: true }>> {
  if (plan.kind !== 'charge' && !asksServerWhenBlocked(plan) && !needsCharge) return { ok: true, charge: null };
  const wanted =
    plan.kind === 'charge' ? plan : plan.kind === 'blocked' ? { cycle: plan.cycle, reason: plan.chargeReason } : { cycle: 1, reason: 'first' as const };
  const attempt = await authoriseCharge(c, wanted.cycle, wanted.reason);
  return attempt.ok ? { ok: true, charge: attempt } : attempt;
}
