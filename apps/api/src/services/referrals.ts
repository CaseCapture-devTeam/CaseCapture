import { and, count, eq, gt, gte, isNotNull, sql, type SQL } from 'drizzle-orm';
import { makeReferralCode, normalizeReferralCode, type AdminReferralInfo, type AdminReferralKpi, type ReferralDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { isUniqueViolation, queryRows, type BatchItem } from '../db/atomic.js';
import { referralRewards, users } from '../db/schema.js';
import { utcMonthStart } from '../lib/billingMath.js';
import { getCreditsSettings, getEngagementSettings, groupGuards } from './consoleSettings.js';
import { syncBalanceStmt } from './quota.js';

/**
 * INVITE A COLLEAGUE
 * ==================
 * - Every dentist has a short code (`users.referral_code`). New accounts get one at creation, older accounts the first
 *   time they open the Invite card (`ensureReferralCode`).
 * - A sign-up with a valid code of ANOTHER active dentist stores `users.referred_by`. An unknown or unusable code is ignored.
 * - When the invited dentist EXPORTS THEIR FIRST CASE (their first successful online charge, `POST /v1/charges`),
 *   `referralRewardOnChargeStmts` adds both rewards to the charge's own batch: the inviter gets `inviterCredits`, the new
 *   dentist `inviteeCredits`. The inviter earns again for every colleague, up to `monthlyCap` rewarded invites per calendar
 *   month (UTC, 0 = no limit); over the cap the new dentist still gets theirs and the inviter gets nothing for that one.
 * - The legacy offline `case_counted` sync path does NOT pay rewards. Nothing is paid when the owner switched referrals off.
 */

/** A fresh code that no other account has. Used by `createUser`. */
export async function newUniqueCode(db: Db): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = makeReferralCode();
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.referralCode, code)).limit(1);
    if (!taken) return code;
  }
  throw new Error('Could not create a unique referral code');
}

/** The dentist's code, created now when they do not have one yet. Safe when called twice at the same moment. */
export async function ensureReferralCode(db: Db, userId: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const [row] = await db.select({ code: users.referralCode }).from(users).where(eq(users.id, userId)).limit(1);
    if (row?.code) return row.code;
    try {
      await db.update(users).set({ referralCode: makeReferralCode() }).where(and(eq(users.id, userId), sql`${users.referralCode} is null`));
    } catch (err) {
      if (!isUniqueViolation(err, 'users.referral_code')) throw err;
    }
  }
  throw new Error('Could not create a referral code');
}

/** The dentist behind a code the person typed or followed, or null when it is unknown, malformed, suspended or not a dentist. */
export async function findInviterId(db: Db, rawCode: string | null | undefined): Promise<string | null> {
  const code = normalizeReferralCode(rawCode);
  if (!code) return null;
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.referralCode, code), eq(users.status, 'active'), eq(users.role, 'user')))
    .limit(1);
  return row?.id ?? null;
}

async function countInvited(db: Db, userId: string): Promise<{ invited: number; joined: number }> {
  const [invited] = await db.select({ n: count() }).from(users).where(eq(users.referredBy, userId));
  const [joined] = await db.select({ n: count() }).from(referralRewards).where(eq(referralRewards.inviterId, userId));
  return { invited: Number(invited?.n ?? 0), joined: Number(joined?.n ?? 0) };
}

/** GET /v1/referral. Staff accounts and an owner switch-off give `enabled: false` and no code. */
export async function getReferral(db: Db, user: { id: string; role: string }, appUrl: string, now: number = Date.now()): Promise<ReferralDto> {
  const { referrals } = await getEngagementSettings(db);
  const [rewarded] = await db
    .select({ n: count() })
    .from(referralRewards)
    .where(and(eq(referralRewards.inviterId, user.id), gt(referralRewards.inviterAmount, 0), gte(referralRewards.createdAt, new Date(utcMonthStart(now)))));
  const base = {
    inviterCredits: referrals.inviterCredits,
    inviteeCredits: referrals.inviteeCredits,
    monthlyCap: referrals.monthlyCap,
    rewardedThisMonth: Number(rewarded?.n ?? 0),
  };
  const counts = await countInvited(db, user.id);
  if (!referrals.enabled || user.role !== 'user') return { enabled: false, code: null, link: null, ...base, ...counts };
  const code = await ensureReferralCode(db, user.id);
  return { enabled: true, code, link: `${appUrl.replace(/\/+$/, '')}/register?ref=${code}`, ...base, ...counts };
}

/**
 * The batch statements that pay the invite reward when the INVITED dentist's charge is written. Append them to the SAME
 * `runAtomic` batch as the charge (`chargeOnline`), after the charge statements. `eventId` is the id of the charge being
 * written, `at` the server time (ms).
 *
 * A cheap read first (no inviter, reward already paid, referrals off, price 0) returns nothing, so the hot path of every
 * later charge stays light. That read is only a shortcut: what makes the reward correct is the SQL below and the unique indexes.
 *
 * Inside the database ONE reward row is written only when ALL of these hold at that moment:
 *   - the invitee still has this inviter, and both are active dentists,
 *   - no reward row exists yet for this invitee (also a UNIQUE index: the first charge pays, never a second one),
 *   - this very batch wrote the charge (a quota ledger row with `eventId` exists). A repeat of an already counted case, or a
 *     charge without allowance (402), writes no row, so nothing is paid.
 * The inviter's amount in that row is 0 when the inviter already has `monthlyCap` rewards with an amount above 0 since the
 * start of the current UTC month (cap 0 = no limit). That count is evaluated ONCE, inside the reward row. Everything after it
 * (wallet bonus rows, notices) looks at THAT row by its id, so it cannot disagree with it: the invitee always gets their
 * credit, the inviter's bonus and notice exist only when the row says inviter_amount > 0.
 * Guards on the engagement and credits settings abort the batch if the owner saves them in between; the caller then starts
 * the whole charge again (`optimistic`), so a guard failure loses nothing and charges nothing twice. The amounts are
 * credits x the price per case right now.
 */
export async function referralRewardOnChargeStmts(db: Db, userId: string, eventId: string, at: number): Promise<BatchItem<'sqlite'>[]> {
  const [pre] = await queryRows<{ inviter: string | null; rewarded: number }>(
    db,
    sql`select referred_by as inviter, exists (select 1 from referral_rewards where invitee_id = users.id) as rewarded from users where id = ${userId}`,
  );
  const inviterId = pre?.inviter ?? null;
  if (!inviterId || Number(pre?.rewarded ?? 0) > 0) return [];

  // Read the guards BEFORE the settings: if a save lands in between, the guard fails and the caller starts again.
  const guards: BatchItem<'sqlite'>[] = [...(await groupGuards(db, 'engagement')), ...(await groupGuards(db, 'credits'))];
  const { referrals } = await getEngagementSettings(db);
  const { pricePerCase } = await getCreditsSettings(db);
  const inviterAmount = referrals.inviterCredits * pricePerCase;
  const inviteeAmount = referrals.inviteeCredits * pricePerCase;
  if (!referrals.enabled || pricePerCase <= 0 || (inviterAmount <= 0 && inviteeAmount <= 0)) return [];

  const monthStart = utcMonthStart(at);
  const rewardId = crypto.randomUUID();
  const capNotReached =
    referrals.monthlyCap > 0
      ? sql`(select count(*) from referral_rewards where inviter_id = ${inviterId} and inviter_amount > 0 and created_at >= ${monthStart}) < ${referrals.monthlyCap}`
      : sql`1`;

  const items: BatchItem<'sqlite'>[] = [...guards];
  items.push(
    db.run(sql`insert into referral_rewards (id, inviter_id, invitee_id, payment_request_id, inviter_amount, invitee_amount, created_at)
      select ${rewardId}, ${inviterId}, ${userId}, null, case when ${capNotReached} then ${inviterAmount} else 0 end, ${inviteeAmount}, ${at}
      where exists (select 1 from users where id = ${inviterId} and status = 'active' and role = 'user')
        and exists (select 1 from users where id = ${userId} and status = 'active' and role = 'user' and referred_by = ${inviterId})
        and not exists (select 1 from referral_rewards where invitee_id = ${userId})
        and exists (select 1 from quota_ledger where user_id = ${userId} and event_id = ${eventId})`),
  );
  // From here on the reward row exists only if THIS batch wrote it (its id was made just now).
  const written = sql`exists (select 1 from referral_rewards where id = ${rewardId})`;
  const inviterPaid = sql`exists (select 1 from referral_rewards where id = ${rewardId} and inviter_amount > 0)`;
  const bonusRow = (who: string, amount: number, side: 'inviter' | 'invitee', when: SQL) =>
    db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
      select ${crypto.randomUUID()}, ${who}, 'bonus', ${amount}, ${`referral:${side}:${userId}`}, ${at}
      where ${when}
      on conflict do nothing`);
  const notice = (who: string, role: 'inviter' | 'invitee', credits: number, amount: number, when: SQL) =>
    db.run(sql`insert into notifications (id, user_id, type, data, created_at)
      select ${crypto.randomUUID()}, ${who}, 'referral_reward', json_object('role', ${role}, 'credits', ${credits}, 'amount', ${amount}), ${at}
      where ${when}`);
  if (inviteeAmount > 0) items.push(bonusRow(userId, inviteeAmount, 'invitee', written));
  if (inviterAmount > 0) items.push(bonusRow(inviterId, inviterAmount, 'inviter', inviterPaid));
  if (inviteeAmount > 0) items.push(notice(userId, 'invitee', referrals.inviteeCredits, inviteeAmount, written));
  if (inviterAmount > 0) items.push(notice(inviterId, 'inviter', referrals.inviterCredits, inviterAmount, inviterPaid));
  items.push(syncBalanceStmt(db, userId), syncBalanceStmt(db, inviterId));
  return items;
}

// ---------------------------------------------------------------- owner console

/** "Invited by" and the invite counters for one dentist's detail page. */
export async function getAdminReferralInfo(db: Db, userId: string): Promise<AdminReferralInfo> {
  const [me] = await db.select({ code: users.referralCode, referredBy: users.referredBy }).from(users).where(eq(users.id, userId)).limit(1);
  let invitedBy: AdminReferralInfo['invitedBy'] = null;
  if (me?.referredBy) {
    const [inviter] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, me.referredBy)).limit(1);
    invitedBy = inviter ?? null;
  }
  return { invitedBy, code: me?.code ?? null, ...(await countInvited(db, userId)) };
}

/** Overview KPI: rewarded invites and new sign-ups with a code since `monthStart` (ms, UTC). */
export async function getReferralKpi(db: Db, monthStart: number): Promise<AdminReferralKpi> {
  const [rewarded] = await db.select({ n: count() }).from(referralRewards).where(gte(referralRewards.createdAt, new Date(monthStart)));
  const [signedUp] = await db
    .select({ n: count() })
    .from(users)
    .where(and(isNotNull(users.referredBy), gte(users.createdAt, new Date(monthStart))));
  return { rewardedThisMonth: Number(rewarded?.n ?? 0), signedUpThisMonth: Number(signedUp?.n ?? 0) };
}

