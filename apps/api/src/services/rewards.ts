import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { offsetSql } from '../lib/localTime.js';
import {
  DEFAULT_TIME_ZONE,
  parseRewardReason,
  rewardWeek,
  rewardWeekFromIso,
  rewardWeekStart,
  streakReason,
  weeklyReason,
  type CreditsSettings,
  type EngagementSettings,
  type LicenceRewards,
  type RewardKind,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { PATIENT_PAGE_FREE_KEY, TEAM_CASE_FREE_KEY, VIDEO_FREE_KEY, patientPageFreeFromRow, teamCaseFreeFromRow, videoFreeFromRow } from './consoleSettings.js';
import { syncBalanceStmt } from './quota.js';
import { joinedCountSql } from './shareSignups.js';

/**
 * REWARDS: the weekly-goal gift and the streak gift
 * =================================================
 * What counts: a NEW charged case = a `quota_ledger` row with `kind = 'export' AND cycle = 1 AND overage = 0 AND source <> 'trial'` (a patient page charge never counts). Re-exports (later cycles), flagged overage
 * rows and free-trial cases never count. A case belongs to the reward week of its `counted_at` (the SERVER's time, never the device's), where a week starts
 * on Saturday 00:00 on the real local clock of the DENTIST's own time zone, summer time included (see `packages/shared/src/rewards.ts`).
 *
 * Both gifts are written INSIDE the charge batch (after the charge statements, before the probe), exactly like the level gift: a `wallet_ledger` 'bonus'
 * row whose amount is `giftCredits x price per case`, `on conflict do nothing` against the unique indexes of migration 0016 (one per dentist and week).
 *   - Weekly goal: the qualifying cases of the CURRENT week (the one being charged included) reach `weeklyGoal.cases` -> reason `weekly:<Saturday>`.
 *   - Streak: each of the weeks W, W-1 ... W-N+1 (W = the current week, N = `streak.everyWeeks`) has at least one qualifying case and no streak gift was paid
 *     for a week >= W-N+1 -> reason `streak:<Saturday of W>`. It pays at week N, 2N, 3N ... while the streak holds; a broken streak starts again from zero.
 * A gift is only paid by a batch that itself wrote a qualifying case (`counted_at = now`: every row of a batch carries the batch's clock), so a repeat of an
 * already counted case, a refused charge or a deferred one pays nothing, and the owner raising a gift later does not pay the past weeks.
 * Nothing is written (no statement at all) while both gifts are off or zero, or while a case costs nothing (price 0).
 */

/**
 * The reward week of an integer-milliseconds column, in SQL integer maths on the calendar of `timeZone` (the dentist's own; summer time included): the day number of the local
 * date, plus 5, divided by 7. The numbers are written into the text (not bound) so both libsql and D1 do INTEGER division; for the times of the ledger it equals
 * `rewardWeek(ms, timeZone)` of the shared code exactly, which a test checks around the Saturday midnights of the 2026 clock changes.
 */
export const rewardWeekSql = (column: SQLWrapper, now: number, timeZone: string = DEFAULT_TIME_ZONE): SQL => sql`(((${column} + ${offsetSql(column, now, timeZone)}) / 86400000 + 5) / 7)`;

/** The conditions of a qualifying case, on `quota_ledger` (see the top of this file). */
const QUALIFYING = sql`kind = 'export' and cycle = 1 and overage = 0 and source <> 'trial'`;

export interface RewardGiftContext {
  /** The batch's clock: every quota row the charge statements wrote carries it as `counted_at`. */
  now: number;
  /** The dentist's time zone (their reward week starts on Saturday 00:00 there); Africa/Cairo when unknown. */
  timeZone?: string;
  credits: Pick<CreditsSettings, 'pricePerCase'>;
  engagement: Pick<EngagementSettings, 'streak' | 'weeklyGoal'>;
}

/**
 * The statements that pay the weekly-goal and streak gifts a charge batch has earned (see the top of this file), then the balance. Put them after the
 * charge statements of the same batch. `[]` when nothing can be paid: the defaults (gift 0) add no statement at all.
 */
export function rewardGiftStmts(db: Db, userId: string, ctx: RewardGiftContext): BatchItem<'sqlite'>[] {
  const { now, credits, engagement } = ctx;
  const tz = ctx.timeZone ?? DEFAULT_TIME_ZONE;
  const price = credits.pricePerCase;
  if (!(price > 0)) return [];
  const { streak, weeklyGoal } = engagement;
  const weeklyOn = weeklyGoal.enabled && weeklyGoal.giftCredits > 0;
  const streakOn = streak.enabled && streak.giftCredits > 0;
  if (!weeklyOn && !streakOn) return [];

  const week = rewardWeek(now, tz);
  const proof = sql`exists (select 1 from quota_ledger where user_id = ${userId} and counted_at = ${now} and ${QUALIFYING})`;
  const out: BatchItem<'sqlite'>[] = [];

  if (weeklyOn) {
    out.push(
      db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
        select ${crypto.randomUUID()}, ${userId}, 'bonus', ${weeklyGoal.giftCredits * price}, ${weeklyReason(week)}, ${now}
        where ${proof}
          and (select count(*) from quota_ledger where user_id = ${userId} and ${QUALIFYING}
                 and counted_at >= ${rewardWeekStart(week, tz)} and counted_at < ${rewardWeekStart(week + 1, tz)}) >= ${weeklyGoal.cases}
        on conflict do nothing`),
    );
  }

  if (streakOn) {
    const first = week - streak.everyWeeks + 1;
    out.push(
      db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
        select ${crypto.randomUUID()}, ${userId}, 'bonus', ${streak.giftCredits * price}, ${streakReason(week)}, ${now}
        where ${proof}
          and (select count(*) from (select distinct ${rewardWeekSql(sql.raw('counted_at'), now, tz)} as w from quota_ledger
                 where user_id = ${userId} and ${QUALIFYING} and counted_at >= ${rewardWeekStart(first, tz)} and counted_at < ${rewardWeekStart(week + 1, tz)})) = ${streak.everyWeeks}
          and not exists (select 1 from wallet_ledger where user_id = ${userId} and kind = 'bonus' and reason like 'streak:%' and reason >= ${streakReason(first)})
        on conflict do nothing`),
    );
  }

  out.push(syncBalanceStmt(db, userId));
  return out;
}

// ---------------------------------------------------------------- what the licence card says

/** The weeks of history the streak looks at (more than any `everyWeeks` can need). */
const STREAK_LOOKBACK_WEEKS = 104;
/** The "recent gifts" window of the card. */
const RECENT_DAYS = 30;
const RECENT_LIMIT = 3;

/** The wallet-ledger reasons of a gift (a loyalty level, a streak, a weekly goal, an invite, a campaign): never a recharge bonus (those carry a payment request) nor staff text. */
export const GIFT_REASON_SQL = sql`(reason like 'level:%' or reason like 'streak:%' or reason like 'weekly:%' or reason like 'referral:%' or reason like 'campaign:%')`;
const GIFT_ROWS = sql`kind = 'bonus' and payment_request_id is null and ${GIFT_REASON_SQL}`;

/** A gift in cases from its amount in piasters (the ledger keeps piasters, today's price turns them back into cases; rounded down). */
export const casesOfGift = (piasters: number, pricePerCase: number): number => (pricePerCase > 0 && piasters > 0 ? Math.floor(piasters / pricePerCase) : 0);

/** One gift row the app may show: what it was for, how many cases, when. The raw reason text is never exposed (an admin's note must not leak). */
export interface GiftEntry {
  id: string;
  kind: RewardKind;
  cases: number;
  levelId?: string;
  at: number;
}

/** A ledger row as a gift entry; null when its reason is not a known gift or it is worth no whole case. */
export function giftEntryOf(row: { id: unknown; amount: unknown; reason: unknown; created_at: unknown }, pricePerCase: number): GiftEntry | null {
  const parsed = parseRewardReason(typeof row.reason === 'string' ? row.reason : null);
  if (!parsed) return null;
  const cases = casesOfGift(num(row.amount), pricePerCase);
  if (cases <= 0) return null;
  return { id: String(row.id), kind: parsed.kind, cases, ...(parsed.kind === 'level' ? { levelId: parsed.levelId } : {}), at: num(row.created_at) };
}

export interface RewardsSnapshot {
  balance: number;
  /** The free first patient pages: how many the owner gives every dentist (the setting) and how many this dentist has left. */
  patientPages: { free: number; freeLeft: number };
  /** The free first team cases (cases shared with colleagues): how many the owner gives every dentist (the setting) and how many this dentist has left. */
  teamCases: { free: number; freeLeft: number };
  /** The free first case videos: how many the owner gives every dentist (the setting) and how many this dentist has left. */
  videos: { free: number; freeLeft: number };
  /** Every case charged to the dentist (the loyalty level counts these). */
  levelCases: number;
  rewards: LicenceRewards;
}

/** The consecutive weeks (newest first) a streak run is made of: the run that ends this week if this week has a case, else last week (still alive). */
export function streakRun(weeks: ReadonlySet<number>, week: number): number {
  let cursor = weeks.has(week) ? week : weeks.has(week - 1) ? week - 1 : null;
  if (cursor === null) return 0;
  let run = 0;
  while (weeks.has(cursor)) {
    run += 1;
    cursor -= 1;
  }
  return run;
}

/**
 * Everything the licence card needs about balance, level and rewards in ONE database call (a batch of selects), instead of one call each.
 * `giftsEarned` and the `recent` cases use today's price per case, like the wallet page does.
 */
export async function getRewardsSnapshot(db: Db, userId: string, opts: { now: number; pricePerCase: number; timeZone?: string }): Promise<RewardsSnapshot> {
  const { now, pricePerCase } = opts;
  const tz = opts.timeZone ?? DEFAULT_TIME_ZONE;
  const week = rewardWeek(now, tz);
  const [balanceRows, levelRows, weekRows, weeksRows, giftSumRows, recentRows, weeklyPaidRows, streakGiftRows, freeUsedRows, freeSettingRows, teamUsedRows, teamSettingRows, videoUsedRows, videoSettingRows, joinedRows] = await selectBatch(db, [
    sql`select wallet_balance as v from users where id = ${userId}`,
    sql`select count(*) as v from quota_ledger where user_id = ${userId} and kind = 'export'`,
    sql`select count(*) as v from quota_ledger where user_id = ${userId} and ${QUALIFYING} and counted_at >= ${rewardWeekStart(week, tz)} and counted_at < ${rewardWeekStart(week + 1, tz)}`,
    sql`select distinct ${rewardWeekSql(sql.raw('counted_at'), now, tz)} as v from quota_ledger where user_id = ${userId} and ${QUALIFYING} and counted_at >= ${rewardWeekStart(week - STREAK_LOOKBACK_WEEKS + 1, tz)} and counted_at < ${rewardWeekStart(week + 1, tz)}`,
    sql`select coalesce(sum(amount), 0) as v from wallet_ledger where user_id = ${userId} and ${GIFT_ROWS}`,
    sql`select id, amount, reason, created_at from wallet_ledger where user_id = ${userId} and ${GIFT_ROWS} and created_at >= ${now - RECENT_DAYS * 86_400_000} order by created_at desc, id desc limit ${RECENT_LIMIT}`,
    sql`select count(*) as v from wallet_ledger where user_id = ${userId} and kind = 'bonus' and reason = ${weeklyReason(week)}`,
    sql`select reason as v from wallet_ledger where user_id = ${userId} and kind = 'bonus' and reason like 'streak:%' order by reason desc limit 1`,
    sql`select count(*) as v from quota_ledger where user_id = ${userId} and source = 'free_page'`,
    sql`select value as v from app_settings where key = ${PATIENT_PAGE_FREE_KEY}`,
    sql`select count(*) as v from quota_ledger where user_id = ${userId} and source = 'free_team'`,
    sql`select value as v from app_settings where key = ${TEAM_CASE_FREE_KEY}`,
    sql`select count(*) as v from quota_ledger where user_id = ${userId} and source = 'free_video'`,
    sql`select value as v from app_settings where key = ${VIDEO_FREE_KEY}`,
    // Colleagues who joined from this dentist's shares (a number only): part of the same card, so the Home rewards box needs no request of its own.
    joinedCountSql(userId),
  ]);
  const free = patientPageFreeFromRow(freeSettingRows?.[0]?.v);
  const teamFree = teamCaseFreeFromRow(teamSettingRows?.[0]?.v);
  const videoFree = videoFreeFromRow(videoSettingRows?.[0]?.v);

  const weeks = new Set((weeksRows ?? []).map((r) => num(r.v)));
  const lastWeek = weeks.size > 0 ? Math.max(...weeks) : null;
  const lastGiftReason = streakGiftRows?.[0]?.v;
  const lastGiftWeek = typeof lastGiftReason === 'string' ? rewardWeekFromIso(lastGiftReason.slice('streak:'.length)) : null;

  return {
    balance: num(balanceRows?.[0]?.v),
    patientPages: { free, freeLeft: Math.max(0, free - num(freeUsedRows?.[0]?.v)) },
    teamCases: { free: teamFree, freeLeft: Math.max(0, teamFree - num(teamUsedRows?.[0]?.v)) },
    videos: { free: videoFree, freeLeft: Math.max(0, videoFree - num(videoUsedRows?.[0]?.v)) },
    levelCases: num(levelRows?.[0]?.v),
    rewards: {
      week,
      weekly: { cases: num(weekRows?.[0]?.v), rewarded: num(weeklyPaidRows?.[0]?.v) > 0 },
      streak: { weeks: streakRun(weeks, week), lastWeek, lastGiftWeek },
      giftsEarned: casesOfGift(num(giftSumRows?.[0]?.v), pricePerCase),
      shares: { joined: num(joinedRows?.[0]?.v) },
      recent: (recentRows ?? []).flatMap((r) => {
        const e = giftEntryOf(r as { id: unknown; amount: unknown; reason: unknown; created_at: unknown }, pricePerCase);
        return e ? [e] : [];
      }),
    },
  };
}
