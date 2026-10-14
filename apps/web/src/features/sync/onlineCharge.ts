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
  | { ok: true; cycle: number; reason: ChargeReason; chargedAt: number; alreadyCharged: boolean; source: ChargeResponse['source']; freePagesLeft?: number; freeTeamCasesLeft?: number; freeVideosLeft?: number }
  /** No connection (or the server could not be reached): nothing was exported, nothing was charged (or it will be repeated safely). */
  | { ok: false; why: 'offline' }
  /** Nothing covers the case. The "out of cases" dialog has been opened. */
  | { ok: false; why: 'no_allowance'; reason: BlockReason }
  /** Any other refusal (session ended, account problem). */
  | { ok: false; why: 'error'; code: string };

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** One request at a time per case (and per kind: an export and a patient page of the same case are two charges): a double tap (or two tabs of the editor) shares the call that is already running. */
const inFlight = new Map<string, Promise<ChargeAttempt>>();

export function authoriseCharge(c: Pick<CaseRecord, 'id' | 'syncId'>, cycle: number, reason: ChargeReason, opts: ChargeOptions = {}): Promise<ChargeAttempt> {
  const running = inFlight.get(c.id);
  if (running) return running;
  const attempt = run(c, { cycle, reason, ...(opts.quiet ? { quiet: true as const } : {}) }).finally(() => inFlight.delete(c.id));
  inFlight.set(c.id, attempt);
  return attempt;
}

/** `quiet`: the caller shows the "out of cases" answer inside its own dialog (a share link), so the global "out of cases" dialog is not opened on top of it. */
export interface ChargeOptions {
  quiet?: boolean;
}

/**
 * What one charge asks for: an export's cycle and reason (an export, or the first share link of a case, which counts as its export: same request), the case's patient page
 * (once per case; `legacy` = the page was made before pages cost a case), or the case's team sharing (once per case).
 */
type Wanted = { cycle: number; reason: ChargeReason; quiet?: true } | { page: true; legacy: boolean } | { team: true } | { video: true } | { videoClean: true };

async function run(c: Pick<CaseRecord, 'id' | 'syncId'>, wanted: Wanted): Promise<ChargeAttempt> {
  if (!isOnline()) return { ok: false, why: 'offline' };
  // Only an export opens the global "out of cases" dialog; a patient page, a shared case and a share link show the same message inside their own dialog.
  const own = 'page' in wanted || 'team' in wanted || 'video' in wanted || 'videoClean' in wanted || ('quiet' in wanted && wanted.quiet === true);
  try {
    const res = await api.charge(
      'page' in wanted
        ? { caseRef: await ensureSyncId(c), cycle: 1, reason: 'first', kind: 'patient_page', ...(wanted.legacy ? { legacy: true as const } : {}) }
        : 'team' in wanted
          ? { caseRef: await ensureSyncId(c), cycle: 1, reason: 'first', kind: 'team_case' }
          : 'video' in wanted
            ? { caseRef: await ensureSyncId(c), cycle: 1, reason: 'first', kind: 'video' }
            : 'videoClean' in wanted
              ? { caseRef: await ensureSyncId(c), cycle: 1, reason: 'first', kind: 'video_clean' }
              : { caseRef: await ensureSyncId(c), cycle: wanted.cycle, reason: wanted.cycle === 1 ? 'first' : wanted.reason === 'first' ? 'photos_replaced' : wanted.reason },
    );
    // The fresh card carries the updated numbers (cases left, wallet balance), so the chip and the next plan are right.
    const levelBefore = useSession.getState().licence?.level?.id;
    await useSession.getState().applyLicence(res.licence);
    // A charge that reached a new level wrote a notice on the server: fetch it now so the celebration happens at once.
    const levelAfter = useSession.getState().licence?.level?.id;
    if (levelBefore && levelAfter && levelBefore !== levelAfter) void useBilling.getState().loadNotifications();
    return { ok: true, cycle: res.cycle, reason: res.reason, chargedAt: res.chargedAt, alreadyCharged: res.alreadyCharged, source: res.source, ...(res.freePagesLeft !== undefined ? { freePagesLeft: res.freePagesLeft } : {}), ...(res.freeTeamCasesLeft !== undefined ? { freeTeamCasesLeft: res.freeTeamCasesLeft } : {}), ...(res.freeVideosLeft !== undefined ? { freeVideosLeft: res.freeVideosLeft } : {}) };
  } catch (e) {
    if (isApiError(e)) {
      if (e.status === 402 && e.code === 'no_allowance') {
        const reason: BlockReason = e.fields.reason === 'trial_exhausted' ? 'trial_exhausted' : 'limit_reached';
        // An export opens the "out of cases" dialog; a patient page and a shared case show the same message inside their own dialog (no second dialog on top of it).
        if (!own) useQuotaDialog.getState().show(reason);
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
  opts: ChargeOptions = {},
): Promise<{ ok: true; charge: Extract<ChargeAttempt, { ok: true }> | null } | Exclude<ChargeAttempt, { ok: true }>> {
  if (plan.kind !== 'charge' && !asksServerWhenBlocked(plan) && !needsCharge) return { ok: true, charge: null };
  const wanted =
    plan.kind === 'charge' ? plan : plan.kind === 'blocked' ? { cycle: plan.cycle, reason: plan.chargeReason } : { cycle: 1, reason: 'first' as const };
  const attempt = await authoriseCharge(c, wanted.cycle, wanted.reason, opts);
  return attempt.ok ? { ok: true, charge: attempt } : attempt;
}

/** The answer of `ensurePageCharged`. */
export type PageChargeAttempt =
  /** The case's patient page is paid for. `charge` is the server's answer when it was asked now, or null when this device already knew. */
  | { ok: true; syncId: string; charge: Extract<ChargeAttempt, { ok: true }> | null }
  | Exclude<ChargeAttempt, { ok: true }>;

const pageInFlight = new Map<string, Promise<ChargeAttempt>>();

/**
 * Make sure the case's PATIENT PAGE has been charged: it costs one case, ONCE per case (the first pages of every dentist are free). A case this device
 * already knows to be charged (`patientPageCharge.chargedAt`) asks nothing. Otherwise the server is asked, online only (offline = `why: 'offline'`,
 * nothing happens); it answers "already charged" for a case it has charged before, so a retry, a double tap or a second device never pays twice. A case
 * whose page was made before pages cost a case (a page on the case, or the `legacy` memory left when it was stopped) says so, and the server swaps one of
 * the account's grandfathered tokens for it. `force` ignores what this device knows (the server refused a page as unpaid).
 * The caller keeps the result on the case (`patientPageCharge`): see `commitPatientPageCharge`.
 */
export async function ensurePageCharged(c: Pick<CaseRecord, 'id' | 'syncId' | 'patientPage' | 'patientPageCharge'>, opts: { force?: boolean } = {}): Promise<PageChargeAttempt> {
  const syncId = await ensureSyncId(c);
  if (c.patientPageCharge?.chargedAt && !opts.force) return { ok: true, syncId, charge: null };
  const legacy = !!c.patientPage || c.patientPageCharge?.legacy === true;
  const running = pageInFlight.get(c.id);
  const attempt = running ?? run(c, { page: true, legacy }).finally(() => pageInFlight.delete(c.id));
  if (!running) pageInFlight.set(c.id, attempt);
  const result = await attempt;
  return result.ok ? { ok: true, syncId, charge: result } : result;
}

/** The answer of `ensureTeamCharged`. */
export type TeamChargeAttempt =
  /** The case's team sharing is paid for. `charge` is the server's answer when it was asked now, or null when this device already knew. */
  | { ok: true; syncId: string; charge: Extract<ChargeAttempt, { ok: true }> | null }
  | Exclude<ChargeAttempt, { ok: true }>;

const teamInFlight = new Map<string, Promise<ChargeAttempt>>();

/**
 * Make sure the case's TEAM SHARING has been charged: sharing a case with colleagues costs one case, ONCE per case (the first shared cases of every dentist are
 * free); adding colleagues, comments, updates, stopping and sharing the same case again are free. A case this device already knows to be charged
 * (`teamCharge.chargedAt`) asks nothing. Otherwise the server is asked, online only (offline = `why: 'offline'`, nothing happens); it answers "already charged" for
 * a case it has charged before, so a retry, a double tap or a second device never pays twice. The proof the server wants when the shared copy is created is the
 * returned `syncId`. A refusal for lack of cases does NOT open the global "out of cases" dialog: the sharing screen shows it itself. `force` ignores what this
 * device knows (the server refused the shared copy as unpaid).
 * This does not write `c.teamCharge`: the caller keeps the result on the case once the shared copy exists (what it returns is what was charged).
 */
export async function ensureTeamCharged(c: Pick<CaseRecord, 'id' | 'syncId' | 'team' | 'teamCharge'>, opts: { force?: boolean } = {}): Promise<TeamChargeAttempt> {
  const syncId = await ensureSyncId(c);
  if (c.teamCharge?.chargedAt && !opts.force) return { ok: true, syncId, charge: null };
  const running = teamInFlight.get(c.id);
  const attempt = running ?? run(c, { team: true }).finally(() => teamInFlight.delete(c.id));
  if (!running) teamInFlight.set(c.id, attempt);
  const result = await attempt;
  return result.ok ? { ok: true, syncId, charge: result } : result;
}

/** The answer of `ensureVideoCharged`. */
export type VideoChargeAttempt =
  /** The case's video is paid for. `charge` is the server's answer when it was asked now, or null when this device already knew. */
  | { ok: true; syncId: string; charge: Extract<ChargeAttempt, { ok: true }> | null }
  | Exclude<ChargeAttempt, { ok: true }>;

const videoInFlight = new Map<string, Promise<ChargeAttempt>>();

/**
 * Make sure the case's VIDEO has been charged: a case video costs one case, ONCE per case (the dentist's first video is free); making the video of the same case
 * again is free. A case this device already knows to be charged (`videoCharge.chargedAt`) asks nothing, so the second make works with no connection. Otherwise the
 * server is asked, online only (offline = `why: 'offline'`, nothing is made and nothing is charged); it answers "already charged" for a case it has charged before
 * (another device, a retry, a double tap), so nobody pays twice. A refusal for lack of cases does NOT open the global "out of cases" dialog: the video card shows it.
 * This does not write `c.videoCharge`: the caller keeps the result on the case (see `commitVideoCharge`).
 */
export async function ensureVideoCharged(c: Pick<CaseRecord, 'id' | 'syncId' | 'videoCharge'>, opts: { force?: boolean } = {}): Promise<VideoChargeAttempt> {
  const syncId = await ensureSyncId(c);
  if (c.videoCharge?.chargedAt && !opts.force) return { ok: true, syncId, charge: null };
  const running = videoInFlight.get(c.id);
  const attempt = running ?? run(c, { video: true }).finally(() => videoInFlight.delete(c.id));
  if (!running) videoInFlight.set(c.id, attempt);
  const result = await attempt;
  return result.ok ? { ok: true, syncId, charge: result } : result;
}

/** The answer of `ensureVideoCleanCharged`. */
export type VideoCleanChargeAttempt =
  /** Removing the CaseCapture line from the case's video is paid for. `charge` is the server's answer when it was asked now, or null when this device already knew. */
  | { ok: true; syncId: string; charge: Extract<ChargeAttempt, { ok: true }> | null }
  | Exclude<ChargeAttempt, { ok: true }>;

const videoCleanInFlight = new Map<string, Promise<ChargeAttempt>>();

/**
 * Make sure REMOVING the "Made with CaseCapture" line from the case's video has been charged: it costs one case, ONCE per case, with no free first one (the dentist's free
 * first video does not apply to it); making a clean video of the same case again is free. A case this device already knows to be charged (`videoCleanCharge.chargedAt`) asks
 * nothing, so the next clean video works with no connection. Otherwise the server is asked, online only (offline = `why: 'offline'`, nothing is made and nothing is charged);
 * it answers "already charged" for a case it has charged before (another device, a retry, a double tap), so nobody pays twice. A refusal for lack of cases does NOT open the
 * global "out of cases" dialog: the studio shows it. This does not write `c.videoCleanCharge`: the caller keeps the result on the case (see `commitVideoCleanCharge`).
 */
export async function ensureVideoCleanCharged(c: Pick<CaseRecord, 'id' | 'syncId' | 'videoCleanCharge'>, opts: { force?: boolean } = {}): Promise<VideoCleanChargeAttempt> {
  const syncId = await ensureSyncId(c);
  if (c.videoCleanCharge?.chargedAt && !opts.force) return { ok: true, syncId, charge: null };
  const running = videoCleanInFlight.get(c.id);
  const attempt = running ?? run(c, { videoClean: true }).finally(() => videoCleanInFlight.delete(c.id));
  if (!running) videoCleanInFlight.set(c.id, attempt);
  const result = await attempt;
  return result.ok ? { ok: true, syncId, charge: result } : result;
}
