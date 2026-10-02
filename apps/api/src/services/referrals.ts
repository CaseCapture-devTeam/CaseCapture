import { and, count, eq, gte, isNotNull, sql } from 'drizzle-orm';
import { makeReferralCode, normalizeReferralCode, type AdminReferralInfo, type AdminReferralKpi, type ReferralDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { isUniqueViolation, type BatchItem } from '../db/atomic.js';
import { referralRewards, users } from '../db/schema.js';
import { getCreditsSettings, getEngagementSettings, groupGuards } from './consoleSettings.js';
import { syncBalanceStmt } from './quota.js';

/**
 * INVITE A COLLEAGUE
 * ==================
 * - Every dentist has a short code (`users.referral_code`). New accounts get one at creation, older accounts the first
 *   time they open the Invite card (`ensureReferralCode`).
 * - A sign-up with a valid code of ANOTHER active dentist stores `users.referred_by`. An unknown or unusable code is ignored.
 * - When the invitee's FIRST payment request is approved, `referralRewardStmts` adds both rewards inside the approval batch.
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
export async function getReferral(db: Db, user: { id: string; role: string }, appUrl: string): Promise<ReferralDto> {
  const { referrals } = await getEngagementSettings(db);
  const base = { inviterCredits: referrals.inviterCredits, inviteeCredits: referrals.inviteeCredits };
  const counts = await countInvited(db, user.id);
  if (!referrals.enabled || user.role !== 'user') return { enabled: false, code: null, link: null, ...base, ...counts };
  const code = await ensureReferralCode(db, user.id);
  return { enabled: true, code, link: `${appUrl.replace(/\/+$/, '')}/register?ref=${code}`, ...base, ...counts };
}

/**
 * The batch statements that pay the invite reward. Put them in the approval batch of a payment request (before the request
 * is marked approved). They are all conditional INSIDE the database, so they cannot pay twice or pay the wrong request:
 *   - the dentist was invited by an active dentist,
 *   - no reward exists yet for this invitee (also a UNIQUE index),
 *   - no OTHER payment request of the invitee is approved (this must be the FIRST payment).
 * Guards on the engagement and credits settings make the caller start again if the owner saves them in between.
 * Nothing is paid when the owner has switched referrals off. The amounts are credits x the price per case right now.
 */
export async function referralRewardStmts(db: Db, req: { id: string; userId: string }, at: number): Promise<BatchItem<'sqlite'>[]> {
  const [invitee] = await db.select({ referredBy: users.referredBy }).from(users).where(eq(users.id, req.userId)).limit(1);
  const inviterId = invitee?.referredBy ?? null;
  if (!inviterId) return [];

  const items: BatchItem<'sqlite'>[] = [...(await groupGuards(db, 'engagement')), ...(await groupGuards(db, 'credits'))];
  const { referrals } = await getEngagementSettings(db);
  const { pricePerCase } = await getCreditsSettings(db);
  const inviterAmount = referrals.inviterCredits * pricePerCase;
  const inviteeAmount = referrals.inviteeCredits * pricePerCase;
  if (!referrals.enabled || pricePerCase <= 0 || (inviterAmount <= 0 && inviteeAmount <= 0)) return items;

  const invitee0 = req.userId;
  const earlier = sql`select 1 from payment_requests where user_id = ${invitee0} and status = 'approved' and id <> ${req.id}`;
  const cond = sql`exists (select 1 from users where id = ${inviterId} and status = 'active' and role = 'user')
    and exists (select 1 from users where id = ${invitee0} and status = 'active' and role = 'user')
    and not exists (select 1 from referral_rewards where invitee_id = ${invitee0})
    and not exists (${earlier})`;

  const bonusRow = (userId: string, amount: number, side: 'inviter' | 'invitee') =>
    db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
      select ${crypto.randomUUID()}, ${userId}, 'bonus', ${amount}, ${`referral:${side}:${invitee0}`}, ${at}
      where ${cond}
      on conflict do nothing`);
  if (inviteeAmount > 0) items.push(bonusRow(invitee0, inviteeAmount, 'invitee'));
  if (inviterAmount > 0) items.push(bonusRow(inviterId, inviterAmount, 'inviter'));
  items.push(
    db.run(sql`insert into referral_rewards (id, inviter_id, invitee_id, payment_request_id, inviter_amount, invitee_amount, created_at)
      select ${crypto.randomUUID()}, ${inviterId}, ${invitee0}, ${req.id}, ${inviterAmount}, ${inviteeAmount}, ${at}
      where ${cond}`),
  );
  // From here on the reward row exists only if THIS batch wrote it for THIS request.
  const written = sql`exists (select 1 from referral_rewards where invitee_id = ${invitee0} and payment_request_id = ${req.id})`;
  const notice = (userId: string, role: 'inviter' | 'invitee', credits: number, amount: number) =>
    db.run(sql`insert into notifications (id, user_id, type, data, created_at)
      select ${crypto.randomUUID()}, ${userId}, 'referral_reward', json_object('role', ${role}, 'credits', ${credits}, 'amount', ${amount}), ${at}
      where ${written}`);
  if (inviteeAmount > 0) items.push(notice(invitee0, 'invitee', referrals.inviteeCredits, inviteeAmount));
  if (inviterAmount > 0) items.push(notice(inviterId, 'inviter', referrals.inviterCredits, inviterAmount));
  items.push(syncBalanceStmt(db, invitee0), syncBalanceStmt(db, inviterId));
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

