import { addCalendarDays } from '@casecapture/shared';
import { REPORT_TIME_ZONE } from '../lib/localTime.js';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { ChargeReason, ChargeRequest, ChargeResponseSource, NoAllowanceReason } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { optimistic, runAtomicProbe, RETRY, type BatchItem } from '../db/atomic.js';
import { quotaLedger } from '../db/schema.js';
import { retryClock, type Clock, type RetryClock } from '../lib/clock.js';
import { getAppSettings } from './settings.js';
import { getEntitlementDetail } from './entitlement.js';
import { entitlementStillHolds } from './entitlementGuard.js';
import { getCreditsSettings, getEngagementSettings, getPatientPageFree, getTeamCaseFree, getVideoFree } from './consoleSettings.js';
import { canStartQueuedRenewal, chargeCaseStmts, chargePageStmts, chargeShareStmts, chargeTeamStmts, chargeVideoCleanStmts, chargeVideoStmts, queuedStartDeferSql, type ChargeContext } from './quota.js';
import { startQueuedNow, startRenewalAfterLastCase } from './queuedStart.js';
import { noticePushStmt } from './pushNotify.js';
import { emitPush } from './pushOutbox.js';
import { referralRewardOnChargeStmts } from './referrals.js';
import { rewardGiftStmts } from './rewards.js';

export type OnlineChargeResult =
  | {
      ok: true;
      alreadyCharged: boolean;
      source: ChargeResponseSource;
      charged: number;
      cycle: number;
      reason: ChargeReason;
      chargedAt: number;
      /** Patient page charges only: the dentist's free first pages still left after this one. */
      freePagesLeft?: number;
      /** Team case charges only: the dentist's free first team cases still left after this one. */
      freeTeamCasesLeft?: number;
      /** Case video charges only: the dentist's free first videos still left after this one. */
      freeVideosLeft?: number;
      /**
       * The moment the licence card in the answer must be issued for: the request's clock, or - when this request started a renewal - the start of that
       * renewal (a hair later), so the card shows the allowance the dentist now has.
       */
      asOf: number;
    }
  | { ok: false; reason: NoAllowanceReason; canTopUp: boolean };

type LedgerRow = typeof quotaLedger.$inferSelect;

const toOk = (row: LedgerRow, alreadyCharged: boolean, asOf: number): OnlineChargeResult => ({
  ok: true,
  alreadyCharged,
  source: row.source as ChargeResponseSource,
  charged: row.charged,
  cycle: row.cycle,
  reason: (row.reason as ChargeReason | null) ?? (row.cycle === 1 ? 'first' : 'photos_replaced'),
  chargedAt: (row.eventAt ?? row.countedAt).getTime(),
  asOf,
});

/**
 * A device asks the server to authorise a NEW case (a new charge cycle) while it is online (`POST /v1/charges`).
 *
 *  1. READ (plain selects): the case's latest charge. Decide which cycle this is:
 *       - never charged: the cycle the device asked for;
 *       - the device asks for the next cycle ('photos_replaced'): charge latest + 1. A 'window_expired' request is only
 *         believed when the server's own clock agrees (a wrong device clock cannot cost a case);
 *       - the device asks for a cycle that was already charged (a retry, or another device did it): a repeat, nothing is
 *         taken, unless the free window of that charge is over, in which case the server moves on to latest + 1
 *         ('window_expired'), whatever cycle the device claimed.
 *  2. WRITE: ONE batch. The ledger row is chosen INSIDE the statement (trial, plan, extra pack, wallet, in that order) and
 *     is written only when a real allowance covers it (`requireAllowance`): never an overage row, never a negative wallet.
 *     The wallet charge row and the cached balance are written in the same batch. The unique (user, case, cycle) index with
 *     ON CONFLICT DO NOTHING makes the same case and cycle count once however many requests arrive together, and because
 *     statements of different requests never interleave, two requests competing for the last allowance cannot both win.
 *     The first statement is a guard that the entitlement we read is still what is in force (`entitlementStillHolds`): a request that was overtaken
 *     (another charge started the renewal, an approval replaced the plan, the owner cancelled it) writes nothing and decides again from the new state,
 *     so a case is never charged against a plan that has just ended.
 *     When the owner pays the invite reward on the first export and this is the invited dentist's first charge, the invite reward statements (`referralRewardOnChargeStmts`) are appended
 *     to the SAME batch, so the charge and the reward are written together or not at all. Those statements carry settings guards:
 *     when one trips (the owner saved the settings in between) nothing was written, and the whole flow starts again (`optimistic`).
 *  3. READ the row for that case and cycle back: ours = charged now; another event id = somebody else got there first
 *     (a repeat); nothing = no allowance (402).
 *
 * A PATIENT PAGE charge (`kind: 'patient_page'`) is the same flow for the case's page: always cycle 1 (once per case: a repeat, another device, or a page made
 * again after a stop answers "already charged" and takes nothing), its source is the dentist's free first pages (owner setting) and then trial, plan,
 * extra pack, wallet, and it earns no level, goal or invite reward. See `chargePageStmts`.
 *
 * A TEAM CASE charge (`kind: 'team_case'`, sharing the case with colleagues) is the same flow again: always cycle 1 and reason 'first' (once per case: adding colleagues, comments,
 * updates, stopping and sharing the same case again answer "already charged" and take nothing), its source is the dentist's free first team cases (owner setting) and then
 * trial, plan, extra pack, wallet, and it earns no level, goal or invite reward. See `chargeTeamStmts`.
 *
 * A CASE VIDEO charge (`kind: 'video'`, the film made on the device from a case) is the same flow once more: always cycle 1 and reason 'first' (once per case: making the video of the same case again, on any device, answers "already charged" and takes nothing),
 * its source is the dentist's free first videos (owner setting `video_free`, default 1) and then trial, plan, extra pack, wallet, and it earns no level, goal or invite reward. See `chargeVideoStmts`.
 *
 * A CLEAN VIDEO charge (`kind: 'video_clean'`, removing the "Made with CaseCapture" line from the case's video) is the same flow once more, with NO free first one: always cycle 1
 * and reason 'first' (once per case: making a clean video of the same case again, on any device, answers "already charged" and takes nothing), paid by trial, plan, extra
 * pack, wallet, and it earns no level, goal or invite reward. See `chargeVideoCleanStmts`.
 *
 * A PAID renewal waiting in the queue starts the moment the plan's own cases run out (see `startQueuedNow`), in the request that runs them out:
 *   - the charge that takes the plan's LAST case leaves the plan used up with a renewal waiting: the renewal is started right after it, before the
 *     licence card of the answer is issued, so the card already shows the fresh allowance and the app never meets a "0 left" with a renewal paid and waiting;
 *   - a charge that finds the plan already used up with a renewal waiting (the start of that renewal did not happen yet, or failed) writes nothing, starts it,
 *     and charges again from it - never from a pack or the wallet.
 * Whether any of this COULD apply is known from the entitlement alone; whether it DOES is decided by one probe select at the END of the charge batch (the
 * state the batch left), so the normal charge costs no extra database call.
 *
 * `clock` = the request's clock (a function: it is read again on every attempt) or a fixed time. An attempt that starts again after another request
 * changed the data decides at a LATER moment than before (see `retryClock`), and a renewal started here begins no earlier than the cases counted before it.
 */
export function chargeOnline(db: Db, userId: string, input: ChargeRequest, clock: Clock): Promise<OnlineChargeResult> {
  const time = retryClock(clock);
  return optimistic(() => chargeOnlineOnce(db, userId, input, time));
}

async function chargeOnlineOnce(db: Db, userId: string, input: ChargeRequest, time: RetryClock): Promise<OnlineChargeResult | typeof RETRY> {
  let now = time.next();
  const settings = await getAppSettings(db);
  const credits = await getCreditsSettings(db);
  const engagement = await getEngagementSettings(db);
  const { levels } = engagement;
  const isPage = input.kind === 'patient_page';
  const isTeam = input.kind === 'team_case';
  const isVideo = input.kind === 'video';
  const isVideoClean = input.kind === 'video_clean';
  const isShare = input.kind === 'share_extra' || input.kind === 'share_download';
  const once = isPage || isTeam || isVideo || isVideoClean || isShare; // charged once per case (an extra link: once per its own id; a download: once per link), no cycles, no free window
  const kind = isPage ? 'patient_page' : isTeam ? 'team_case' : isVideo ? 'video' : isVideoClean ? 'video_clean' : isShare ? input.kind! : 'export';
  // Only a patient page, a team case or a case video charge needs the owner's number of free first ones (its own row: no other charge pays a call for it).
  const free: ChargeContext['free'] | undefined = isPage
    ? { source: 'free_page', limit: await getPatientPageFree(db) }
    : isTeam
      ? { source: 'free_team', limit: await getTeamCaseFree(db) }
      : isVideo
        ? { source: 'free_video', limit: await getVideoFree(db) }
        : undefined;
  const withFree = async (r: OnlineChargeResult): Promise<OnlineChargeResult> => {
    if (!free || !r.ok) return r;
    const [used] = await db.all<{ n: number }>(sql`select count(*) as n from quota_ledger where user_id = ${userId} and source = ${sql.raw(`'${free.source}'`)}`);
    const left = Math.max(0, free.limit - Number(used?.n ?? 0));
    return isPage ? { ...r, freePagesLeft: left } : isVideo ? { ...r, freeVideosLeft: left } : { ...r, freeTeamCasesLeft: left };
  };

  const [latest] = await db
    .select()
    .from(quotaLedger)
    .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.caseUuid, input.caseRef), eq(quotaLedger.kind, kind)))
    .orderBy(desc(quotaLedger.cycle))
    .limit(1);

  let cycle = input.cycle;
  let reason: ChargeReason = input.reason;
  if (once) {
    // Once per case, for ever: no cycles, no free window.
    cycle = 1;
    reason = 'first';
    if (latest) return withFree(toOk(latest, true, now));
  } else if (latest) {
    const expired = now > addCalendarDays((latest.eventAt ?? latest.countedAt).getTime(), credits.freeWindowDays, REPORT_TIME_ZONE);
    if (input.cycle > latest.cycle) {
      if (input.reason === 'window_expired' && !expired) return toOk(latest, true, now);
      cycle = latest.cycle + 1;
    } else if (expired) {
      cycle = latest.cycle + 1;
      reason = 'window_expired';
    } else {
      return toOk(latest, true, now);
    }
  }

  const detail = await getEntitlementDetail(db, userId, now, settings);
  let { ent, current } = detail;
  const { timeZone } = detail;
  // Two rounds at most: the first charges from what the dentist has now; when a paid renewal had to be started first, the second charges from it.
  for (let round = 0; round < 2; round++) {
    const eventId = crypto.randomUUID();
    // Could a paid renewal start when this plan's cases run out? Known from the entitlement alone (a plan that can run out, with a finite limit).
    const startQueued = !!current && canStartQueuedRenewal(ent);
    const items: BatchItem<'sqlite'>[] = [
      entitlementStillHolds(db, userId, current, now),
      ...(isPage
        ? chargePageStmts(db, userId, { caseUuid: input.caseRef, eventId, legacy: input.legacy === true }, { ent, credits, now, requireAllowance: true, startQueuedRenewal: startQueued, free })
        : isTeam
          ? chargeTeamStmts(db, userId, { caseUuid: input.caseRef, eventId }, { ent, credits, now, requireAllowance: true, startQueuedRenewal: startQueued, free })
          : isVideo
            ? chargeVideoStmts(db, userId, { caseUuid: input.caseRef, eventId }, { ent, credits, now, requireAllowance: true, startQueuedRenewal: startQueued, free })
            : isVideoClean
              ? // no `free`: removing the line has no free first one
                chargeVideoCleanStmts(db, userId, { caseUuid: input.caseRef, eventId }, { ent, credits, now, requireAllowance: true, startQueuedRenewal: startQueued })
              : isShare
                ? // no `free`: an extra share link and a PDF download have no free first one
                  chargeShareStmts(db, userId, input.kind as 'share_extra' | 'share_download', { caseUuid: input.caseRef, eventId }, { ent, credits, now, requireAllowance: true, startQueuedRenewal: startQueued })
                : [
              ...chargeCaseStmts(db, userId, { caseUuid: input.caseRef, eventId, cycle, reason, at: now }, { ent, credits, now, requireAllowance: true, levels, startQueuedRenewal: startQueued }),
              ...(await referralRewardOnChargeStmts(db, userId, eventId, now, engagement)),
              // The weekly-goal and streak gifts this charge earned (nothing at all while the owner keeps them at 0).
              ...rewardGiftStmts(db, userId, { now, credits, engagement, timeZone }),
            ]),
    ];
    // The probe, LAST: "the plan's cases are all used AND a paid renewal waits", as the batch left it (after our own charge).
    let probeIndex: number | null = null;
    if (startQueued) {
      probeIndex = items.length;
      items.push(db.all(sql`select 1 as exhausted where ${queuedStartDeferSql(userId, ent, now)}`) as unknown as BatchItem<'sqlite'>);
    }
    // The phone notices this charge may have written (a level reached; the invite reward of the invitee and of the inviter or the sharer), read in the same batch. Only an export can
    // earn either, and only while the owner has them on.
    let pushIndex: number | null = null;
    if (kind === 'export' && (levels.enabled || (engagement.referrals.enabled && engagement.referrals.trigger === 'first_export'))) {
      pushIndex = items.length;
      items.push(noticePushStmt(db, { now, types: ['level_reached', 'referral_reward'], recipientIn: sql`select ${userId} union select coalesce(referred_by, signup_share_owner) from users where id = ${userId}` }));
    }
    // not ok = a guard tripped and NOTHING was written (not even the charge): start again from a fresh read (a later clock, the new state).
    const written = await runAtomicProbe(db, items, probeIndex, { extraProbeIndex: pushIndex });
    if (!written.ok) return RETRY;
    emitPush(written.extra);
    const exhausted = written.probe.length > 0;

    const [row] = await db
      .select()
      .from(quotaLedger)
      .where(and(eq(quotaLedger.userId, userId), eq(quotaLedger.caseUuid, input.caseRef), eq(quotaLedger.kind, kind), eq(quotaLedger.cycle, cycle)))
      .limit(1);
    if (row) {
      // The charge took the plan's last case (or found it gone) with a paid renewal waiting: start it now, so the licence card issued next is the fresh one.
      // The case is already counted; a failure here must not turn it into an error (the next charge starts the renewal, see below).
      if (exhausted && current) {
        try {
          const started = await startRenewalAfterLastCase(db, userId, { now, current, trialLimit: ent.trialLimit }, settings, time);
          if (started) {
            now = started.at;
            time.atLeast(now);
          }
        } catch (err) {
          console.error('Could not start the paid renewal after the last plan case', err);
        }
      }
      return withFree(toOk(row, row.eventId !== eventId, now));
    }
    if (!startQueued || !exhausted) {
      return { ok: false, reason: ent.isTrial ? 'trial_exhausted' : 'limit_reached', canTopUp: credits.enabled && credits.pricePerCase > 0 };
    }
    // Nothing was written because the plan's cases are used up and a paid renewal waits: start it, then charge again from the NEW subscription
    // (never from a pack or the wallet). If somebody else changed the dentist's subscriptions at the same moment (an approval, a console action,
    // another charge that started the same renewal), the state is new: start the whole flow again.
    if (round > 0 || !current) return RETRY;
    const started = await startQueuedNow(db, userId, now, current, settings, ent.trialLimit);
    if (!started) return RETRY;
    ent = started.ent;
    current = started.current;
    now = started.at;
    time.atLeast(now);
  }
  return RETRY;
}
