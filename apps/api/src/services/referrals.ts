import { and, count, eq, gt, gte, isNotNull, sql, type SQL } from 'drizzle-orm';
import {
  makeReferralCode,
  normalizeReferralCode,
  type AdminReferralInfo,
  type AdminReferralKpi,
  type AdminReferralRow,
  type AdminReferralsResponse,
  type EngagementSettings,
  type ReferralDto,
  type ReferralStatus,
  type ReferralTrigger,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { isUniqueViolation, queryRows, type BatchItem } from '../db/atomic.js';
import { referralRewards, users } from '../db/schema.js';
import { ownerMonthStart } from '../lib/billingMath.js';
import { decodeOffsetCursor, encodeOffsetCursor } from '../lib/cursor.js';
import { getCreditsSettings, getEngagementSettings, groupGuards } from './consoleSettings.js';
import { syncBalanceStmt } from './quota.js';
import { emitNudge } from './live.js';

/**
 * INVITE A COLLEAGUE
 * ==================
 * - Every dentist has a short code (`users.referral_code`). New accounts get one at creation, older accounts the first
 *   time they open the Invite card (`ensureReferralCode`).
 * - A sign-up with a valid code of ANOTHER active dentist stores `users.referred_by`. An unknown or unusable code is ignored.
 * - The owner chooses WHEN the reward is paid (`engagement.referrals.trigger`): when the invited dentist registers, exports their
 *   first case (default), or makes their first approved payment. The inviter gets `inviterCredits`, the new dentist `inviteeCredits`.
 *   The inviter earns again for every colleague, up to `monthlyCap` rewarded invites per owner's calendar month (Africa/Cairo, 0 = no limit); over
 *   the cap, or when the owner stopped this dentist from inviting (`users.referral_blocked`), the new dentist still gets theirs
 *   and the inviter gets nothing for that one. See "THE INVITE REWARD" below.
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

/** The dentist behind a code the person typed or followed, or null when it is unknown, malformed, suspended, stopped from inviting or not a dentist. */
export async function findInviterId(db: Db, rawCode: string | null | undefined): Promise<string | null> {
  const code = normalizeReferralCode(rawCode);
  if (!code) return null;
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.referralCode, code), eq(users.status, 'active'), eq(users.role, 'user'), eq(users.referralBlocked, false)))
    .limit(1);
  return row?.id ?? null;
}

async function countInvited(db: Db, userId: string): Promise<{ invited: number; joined: number }> {
  const [invited] = await db.select({ n: count() }).from(users).where(eq(users.referredBy, userId));
  // Invites only: a share reward (source 'share') is not "a colleague who joined with your code".
  const [joined] = await db.select({ n: count() }).from(referralRewards).where(and(eq(referralRewards.inviterId, userId), eq(referralRewards.source, 'invite')));
  return { invited: Number(invited?.n ?? 0), joined: Number(joined?.n ?? 0) };
}

/** GET /v1/referral. Staff accounts, an owner switch-off and a dentist stopped from inviting give `enabled: false` and no code. */
export async function getReferral(db: Db, user: { id: string; role: string; referralBlocked?: boolean }, appUrl: string, now: number = Date.now()): Promise<ReferralDto> {
  const { referrals } = await getEngagementSettings(db);
  const [rewarded] = await db
    .select({ n: count() })
    .from(referralRewards)
    .where(and(eq(referralRewards.inviterId, user.id), gt(referralRewards.inviterAmount, 0), gte(referralRewards.createdAt, new Date(ownerMonthStart(now)))));
  const base = {
    inviterCredits: referrals.inviterCredits,
    inviteeCredits: referrals.inviteeCredits,
    shareCredits: referrals.shareCredits,
    monthlyCap: referrals.monthlyCap,
    trigger: referrals.trigger,
    rewardedThisMonth: Number(rewarded?.n ?? 0),
  };
  const counts = await countInvited(db, user.id);
  if (!referrals.enabled || user.role !== 'user' || user.referralBlocked) return { enabled: false, code: null, link: null, ...base, ...counts };
  const code = await ensureReferralCode(db, user.id);
  return { enabled: true, code, link: `${appUrl.replace(/\/+$/, '')}/register?ref=${code}`, ...base, ...counts };
}

/**
 * THE INVITE REWARD
 * =================
 * ONE implementation (`rewardStmts`) pays the reward; three thin entry points call it from the three places where the owner can
 * choose to pay (`engagement.referrals.trigger`):
 *   - 'register'      `referralRewardOnRegisterStmts`  in the account-creation batch (`createUser`)
 *   - 'first_export'  `referralRewardOnChargeStmts`    in the batch that writes the invitee's charge (`chargeOnline`)
 *   - 'first_payment' `referralRewardOnPaymentStmts`   in the batch that approves the invitee's payment request
 * Only the trigger selected AT THAT MOMENT pays. Each entry point first checks that (a cheap read, no statements when it is another
 * trigger, referrals are off, the dentist has no inviter or was already rewarded), so the hot paths stay light. That check is only
 * a shortcut: what makes the reward correct is the SQL below, the settings guards, and the unique indexes (one reward row per
 * invitee, ever, whichever trigger paid it; one ledger row per side).
 *
 * Inside the database ONE reward row is written only when ALL of these hold at that moment:
 *   - the invitee still has this inviter, and both are active dentists,
 *   - no reward row exists yet for this invitee,
 *   - the trigger's own event really happened in THIS batch (`proof`): the user row exists / a quota ledger row with this event id
 *     exists (a repeat or a 402 writes none) / this is the invitee's first approved payment request.
 * The inviter's amount in that row is 0 (and `inviter_hold` says why) when the owner stopped the inviter from inviting
 * (`users.referral_blocked`, hold 'blocked') or the inviter already has `monthlyCap` rewards with an amount above 0 since the
 * start of the current owner's calendar month, Africa/Cairo (`reportMonthStart`, hold 'cap'). That is evaluated ONCE, inside the reward row. Everything after
 * it (wallet bonus rows, notices) looks at THAT row by its id, so it cannot disagree with it: the invitee always gets their credit,
 * the inviter's bonus and notice exist only when the row says inviter_amount > 0.
 * Guards on the engagement and credits settings abort the batch if the owner saves them in between; the caller then starts again
 * (`optimistic`, or a loop in `createUser`), so a guard failure loses nothing and pays nothing twice. The amounts are credits x the
 * price per case right now.
 *
 * THE SHARE REWARD (owner 2026-11-28) uses the SAME implementation. A dentist who joined from a case another dentist shared has
 * `users.signup_share_owner` (see shareSignups.ts). When that dentist has NO invite code (`referred_by` is null: an invite always
 * wins, so one new colleague pays one reward) and their e-mail is confirmed, the trigger pays the SHARER `shareCredits` free cases
 * (row `source` 'share', ledger reason 'referral:sharer:<id>', notice role 'sharer'); the newcomer gets nothing extra. It counts in
 * the same `monthlyCap` and respects the same `referral_blocked`. A colleague who reaches the trigger BEFORE confirming their e-mail
 * is paid at the confirmation (`shareRewardOnConfirmStmts`), so the order of the two never loses the reward.
 */
type RewardSource = 'invite' | 'share';

interface RewardEvent {
  trigger: ReferralTrigger;
  inviteeId: string;
  /** Known up front for 'register' (the account does not exist yet); otherwise read from the invitee's row. */
  inviterId?: string;
  /** Only look for this kind of reward ('share' at the e-mail confirmation). Default: an invite if the dentist has one, else a share. */
  only?: RewardSource;
  at: number;
  /** Set for 'first_payment': the request being approved (stored in the reward row). */
  paymentRequestId?: string;
  /** SQL that is true only when this trigger's event really happened in the batch. */
  proof: SQL;
  /** Engagement settings the caller already has (saves one read on the hot path). */
  engagement?: EngagementSettings;
}

async function rewardStmts(db: Db, ev: RewardEvent): Promise<BatchItem<'sqlite'>[]> {
  const first = ev.engagement ?? (await getEngagementSettings(db));
  if (!first.referrals.enabled || first.referrals.trigger !== ev.trigger) return [];

  let inviterId = ev.inviterId ?? null;
  let source: RewardSource = 'invite';
  if (!inviterId) {
    const [pre] = await queryRows<{ inviter: string | null; sharer: string | null; verified: number; rewarded: number }>(
      db,
      sql`select referred_by as inviter, signup_share_owner as sharer, (email_verified_at is not null) as verified,
        exists (select 1 from referral_rewards where invitee_id = users.id) as rewarded from users where id = ${ev.inviteeId}`,
    );
    if (!pre || Number(pre.rewarded ?? 0) > 0) return [];
    if (pre.inviter) {
      if (ev.only === 'share') return [];
      inviterId = pre.inviter;
    } else if (pre.sharer && (Number(pre.verified ?? 0) > 0 || ev.only === 'share') && first.referrals.shareCredits > 0 && ev.only !== 'invite') {
      inviterId = pre.sharer;
      source = 'share';
    }
  }
  if (!inviterId) return [];

  // Read the guards BEFORE the settings: if a save lands in between, the guard fails and the caller starts again.
  const guards: BatchItem<'sqlite'>[] = [...(await groupGuards(db, 'engagement')), ...(await groupGuards(db, 'credits'))];
  const { referrals } = await getEngagementSettings(db);
  const { pricePerCase } = await getCreditsSettings(db);
  const isShare = source === 'share';
  const inviterCredits = isShare ? referrals.shareCredits : referrals.inviterCredits;
  const inviteeCredits = isShare ? 0 : referrals.inviteeCredits;
  const inviterAmount = inviterCredits * pricePerCase;
  const inviteeAmount = inviteeCredits * pricePerCase;
  if (!referrals.enabled || referrals.trigger !== ev.trigger || pricePerCase <= 0 || (inviterAmount <= 0 && inviteeAmount <= 0)) return [];

  const invitee = ev.inviteeId;
  const at = ev.at;
  const monthStart = ownerMonthStart(at);
  const rewardId = crypto.randomUUID();
  // ONE monthly limit for invites and shares together (every row that paid this dentist, whatever its source).
  const capReached =
    referrals.monthlyCap > 0
      ? sql`(select count(*) from referral_rewards where inviter_id = ${inviterId} and inviter_amount > 0 and created_at >= ${monthStart}) >= ${referrals.monthlyCap}`
      : sql`0`;
  const hold = sql`case when (select referral_blocked from users where id = ${inviterId}) then 'blocked' when ${capReached} then 'cap' end`;
  // Who the newcomer is to this dentist, checked again inside the batch: invited with their code, or (no code at all) joined from their share with a confirmed e-mail.
  const link = isShare
    ? sql`referred_by is null and signup_share_owner = ${inviterId} and email_verified_at is not null`
    : sql`referred_by = ${inviterId}`;

  const items: BatchItem<'sqlite'>[] = [...guards];
  items.push(
    db.run(sql`insert into referral_rewards (id, inviter_id, invitee_id, payment_request_id, inviter_amount, invitee_amount, inviter_hold, source, created_at)
      select ${rewardId}, ${inviterId}, ${invitee}, ${ev.paymentRequestId ?? null}, case when h.v is null then ${inviterAmount} else 0 end, ${inviteeAmount}, h.v, ${source}, ${at}
      from (select ${hold} as v) h
      where exists (select 1 from users where id = ${inviterId} and status = 'active' and role = 'user')
        and exists (select 1 from users where id = ${invitee} and id <> ${inviterId} and status = 'active' and role = 'user' and ${link})
        and not exists (select 1 from referral_rewards where invitee_id = ${invitee})
        and (${ev.proof})`),
  );
  // From here on the reward row exists only if THIS batch wrote it (its id was made just now).
  const written = sql`exists (select 1 from referral_rewards where id = ${rewardId})`;
  const inviterPaid = sql`exists (select 1 from referral_rewards where id = ${rewardId} and inviter_amount > 0)`;
  const bonusRow = (who: string, amount: number, side: 'inviter' | 'invitee' | 'sharer', when: SQL) =>
    db.run(sql`insert into wallet_ledger (id, user_id, kind, amount, reason, created_at)
      select ${crypto.randomUUID()}, ${who}, 'bonus', ${amount}, ${`referral:${side}:${invitee}`}, ${at}
      where ${when}
      on conflict do nothing`);
  // The notice carries numbers only: never the newcomer's name or anything about them.
  const notice = (who: string, role: 'inviter' | 'invitee' | 'sharer', credits: number, amount: number, when: SQL) => {
    emitNudge(who, 'bell');
    return db.run(sql`insert into notifications (id, user_id, type, data, created_at)
      select ${crypto.randomUUID()}, ${who}, 'referral_reward', json_object('role', ${role}, 'credits', ${credits}, 'amount', ${amount}, 'trigger', ${ev.trigger}), ${at}
      where ${when}`);
  };
  const paidSide = isShare ? 'sharer' : 'inviter';
  if (inviteeAmount > 0) items.push(bonusRow(invitee, inviteeAmount, 'invitee', written));
  if (inviterAmount > 0) items.push(bonusRow(inviterId, inviterAmount, paidSide, inviterPaid));
  if (inviteeAmount > 0) items.push(notice(invitee, 'invitee', inviteeCredits, inviteeAmount, written));
  if (inviterAmount > 0) items.push(notice(inviterId, paidSide, inviterCredits, inviterAmount, inviterPaid));
  items.push(syncBalanceStmt(db, invitee), syncBalanceStmt(db, inviterId));
  return items;
}

/**
 * The share reward at the moment the newcomer's e-mail is confirmed (`markEmailVerified`, an e-mail change link). Append AFTER the statement that sets
 * `email_verified_at`, in the same batch. Pays only when the trigger the owner chose has ALREADY happened to the newcomer: 'register' (always, they exist),
 * 'first_export' (they already exported a case), 'first_payment' (they already have an approved payment). Otherwise that later event pays it. Never an
 * invited dentist (their invite pays, at its own trigger).
 */
export async function shareRewardOnConfirmStmts(db: Db, userId: string, at: number): Promise<BatchItem<'sqlite'>[]> {
  const engagement = await getEngagementSettings(db);
  const trigger = engagement.referrals.trigger;
  const proof =
    trigger === 'register'
      ? sql`exists (select 1 from users where id = ${userId})`
      : trigger === 'first_export'
        ? sql`exists (select 1 from quota_ledger where user_id = ${userId} and kind = 'export')`
        : sql`exists (select 1 from payment_requests where user_id = ${userId} and status = 'approved')`;
  return rewardStmts(db, { trigger, inviteeId: userId, only: 'share', at, engagement, proof });
}

/**
 * Trigger 'first_export'. Append to the SAME `runAtomic` batch as the invitee's charge (`chargeOnline`), after the charge
 * statements. `eventId` = the id of the charge being written. A repeat of a counted case or a charge without allowance writes no
 * quota row, so nothing is paid. Pass the engagement settings you already read, to save a query.
 */
export function referralRewardOnChargeStmts(db: Db, userId: string, eventId: string, at: number, engagement?: EngagementSettings): Promise<BatchItem<'sqlite'>[]> {
  return rewardStmts(db, {
    trigger: 'first_export',
    inviteeId: userId,
    at,
    engagement,
    proof: sql`exists (select 1 from quota_ledger where user_id = ${userId} and event_id = ${eventId})`,
  });
}

/**
 * Trigger 'first_payment'. Add to the approval batch of a payment request, before the request is marked approved. The reward is
 * written only when no OTHER request of the invitee is approved (this must be the FIRST approved payment); the request id is
 * stored in the reward row.
 */
export function referralRewardOnPaymentStmts(db: Db, req: { id: string; userId: string }, at: number): Promise<BatchItem<'sqlite'>[]> {
  return rewardStmts(db, {
    trigger: 'first_payment',
    inviteeId: req.userId,
    at,
    paymentRequestId: req.id,
    proof: sql`exists (select 1 from payment_requests where id = ${req.id} and user_id = ${req.userId})
      and not exists (select 1 from payment_requests where user_id = ${req.userId} and status = 'approved' and id <> ${req.id})`,
  });
}

/**
 * Trigger 'register'. Add to the batch that creates the account (`createUser`), after the user insert: `inviteeId` is the id of
 * the account being created, `inviterId` the dentist whose code was used (already checked: an active dentist who may invite).
 */
export function referralRewardOnRegisterStmts(db: Db, inviteeId: string, inviterId: string, at: number): Promise<BatchItem<'sqlite'>[]> {
  return rewardStmts(db, { trigger: 'register', inviteeId, inviterId, at, proof: sql`exists (select 1 from users where id = ${inviteeId})` });
}

// ---------------------------------------------------------------- owner console

/** "Invited by" and the invite counters for one dentist's detail page. */
export async function getAdminReferralInfo(db: Db, userId: string): Promise<AdminReferralInfo> {
  const [me] = await db.select({ code: users.referralCode, referredBy: users.referredBy, blocked: users.referralBlocked }).from(users).where(eq(users.id, userId)).limit(1);
  let invitedBy: AdminReferralInfo['invitedBy'] = null;
  if (me?.referredBy) {
    const [inviter] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, me.referredBy)).limit(1);
    invitedBy = inviter ?? null;
  }
  return { invitedBy, code: me?.code ?? null, blocked: me?.blocked ?? false, ...(await countInvited(db, userId)) };
}

/** Overview KPI: rewarded invites and new sign-ups with a code since `monthStart` (ms, UTC). */
export async function getReferralKpi(db: Db, monthStart: number): Promise<AdminReferralKpi> {
  const [rewarded] = await db.select({ n: count() }).from(referralRewards).where(and(eq(referralRewards.source, 'invite'), gte(referralRewards.createdAt, new Date(monthStart))));
  const [signedUp] = await db
    .select({ n: count() })
    .from(users)
    .where(and(isNotNull(users.referredBy), gte(users.createdAt, new Date(monthStart))));
  return { rewardedThisMonth: Number(rewarded?.n ?? 0), signedUpThisMonth: Number(signedUp?.n ?? 0) };
}


// ---------------------------------------------------------------- invites log

export interface AdminReferralFilter {
  status?: ReferralStatus;
  inviterId?: string;
  cursor?: string;
  limit?: number;
}

interface LogRow {
  invitee_id: string;
  invitee_name: string;
  inviter_id: string;
  inviter_name: string;
  registered_at: unknown;
  status: ReferralStatus;
  inviter_amount: unknown;
  invitee_amount: unknown;
  rewarded_at: unknown;
}

/**
 * The owner's invites log: every dentist who signed up with an invite code, newest first. Status:
 *   rewarded = a reward row paid the inviter; capped / stopped = a reward row where the inviter got nothing (`inviter_hold`);
 *   stopped  = also a waiting invite whose inviter is stopped from inviting right now; waiting = no reward yet.
 */
export async function listAdminReferrals(db: Db, filter: AdminReferralFilter = {}): Promise<AdminReferralsResponse> {
  const limit = Math.min(Math.max(filter.limit ?? 25, 1), 100);
  const offset = decodeOffsetCursor(filter.cursor);
  const base = sql`
    with base as (
      select u.id as invitee_id, u.name as invitee_name, i.id as inviter_id, i.name as inviter_name, u.created_at as registered_at,
        case
          when r.id is not null then (case r.inviter_hold when 'cap' then 'capped' when 'blocked' then 'stopped' else 'rewarded' end)
          when i.referral_blocked then 'stopped'
          else 'waiting'
        end as status,
        coalesce(r.inviter_amount, 0) as inviter_amount, coalesce(r.invitee_amount, 0) as invitee_amount, r.created_at as rewarded_at
      from users u
      join users i on i.id = u.referred_by
      left join referral_rewards r on r.invitee_id = u.id
    )`;
  const parts: SQL[] = [];
  if (filter.status) parts.push(sql`status = ${filter.status}`);
  if (filter.inviterId) parts.push(sql`inviter_id = ${filter.inviterId}`);
  const where = parts.length > 0 ? sql`where ${sql.join(parts, sql` and `)}` : sql``;

  const rows = await queryRows<LogRow>(db, sql`${base} select * from base ${where} order by registered_at desc, invitee_id limit ${limit + 1} offset ${offset}`);
  const [total] = await queryRows<{ n: unknown }>(db, sql`${base} select count(*) as n from base ${where}`);
  const { pricePerCase } = await getCreditsSettings(db);
  const iso = (v: unknown) => new Date(Number(v)).toISOString();
  const items: AdminReferralRow[] = rows.slice(0, limit).map((r) => ({
    inviteeId: r.invitee_id,
    inviteeName: r.invitee_name,
    inviterId: r.inviter_id,
    inviterName: r.inviter_name,
    registeredAt: iso(r.registered_at),
    status: r.status,
    inviterAmount: Number(r.inviter_amount),
    inviteeAmount: Number(r.invitee_amount),
    rewardedAt: r.rewarded_at === null || r.rewarded_at === undefined ? null : iso(r.rewarded_at),
  }));
  return { items, total: Number(total?.n ?? 0), nextCursor: rows.length > limit ? encodeOffsetCursor(offset + limit) : null, pricePerCase };
}
