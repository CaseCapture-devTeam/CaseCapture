import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { isStaff, yearlyPoolCases, type AdminNoteDto, type BillingCycle } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import type { Db } from '../db/client.js';
import type { Config } from '../config.js';
import { guard, guardExists, isUniqueViolation, optimistic, RETRY, runAtomic, type BatchItem } from '../db/atomic.js';
import { adminNotes, bonusCredits, files, plans, subscriptions, users } from '../db/schema.js';
import { endAfterDays, movedEnd } from '../lib/billingMath.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, audit, emailHash, type AuditCtx } from './audit.js';
import { closeOpenLinksStmts, emailIsFree } from './emailChanges.js';
import { createPasswordReset } from './passwordResets.js';
import { linkEmail } from './mailer.js';
import { countSignedInDevices, revokeAllStmt } from './sessions.js';
import { getCurrentSubscription, getQueuedSubscriptions, planCasesStartedBefore, readSubscriptionsFingerprint, settleAndFingerprint, subscriptionsFingerprintSql } from './subscriptions.js';
import { TEAM_TRASH_DRAIN_CRON, drainTeamTrash, queueCaseKeysStmt } from './teamCases.js';
import { queuePictureKeysStmt } from './portfolio.js';
import type { Actor } from './team.js';
import { emitNudge } from './live.js';

type UserRow = typeof users.$inferSelect;

async function loadTarget(db: Db, userId: string): Promise<UserRow> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new ApiError(404, 'not_found', 'User not found.');
  return user;
}

/** Actions that change who can sign in (suspend, sign out, reset link, delete) on a staff account need an owner. */
function assertMayTouchAccess(actor: Actor, target: UserRow): void {
  if (target.id === actor.id) throw new ApiError(409, 'cannot_modify_self', 'You cannot do this to your own account.');
  if (isStaff(target.role) && actor.role !== 'owner') throw new ApiError(403, 'owner_required', 'Only an owner can do this to a staff account.');
}

async function otherActiveOwners(db: Db, exceptId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(users)
    .where(and(eq(users.role, 'owner'), eq(users.status, 'active'), ne(users.id, exceptId)));
  return row?.n ?? 0;
}

/** Batch guard: the account still exists. */
const userExists = (db: Db, userId: string) => guardExists(db, sql`select 1 from ${users} where ${users.id} = ${userId}`);
/** Batch guard: the account still has this status and role (nobody suspended, reactivated or re-roled it since we read it). */
const userIs = (db: Db, target: UserRow, status: string) =>
  guardExists(db, sql`select 1 from ${users} where ${users.id} = ${target.id} and ${users.status} = ${status} and ${users.role} = ${target.role}`);
/** Batch guard: another active owner still exists besides `exceptId` (so the last owner can never be lost). */
const anotherOwnerRemains = (db: Db, exceptId: string) =>
  guard(db, sql`(select count(*) from ${users} where ${users.role} = 'owner' and ${users.status} = 'active' and ${users.id} <> ${exceptId}) > 0`);

// ---------------------------------------------------------------- notes

export async function addNote(db: Db, ctx: AuditCtx, actorName: string, userId: string, text: string): Promise<AdminNoteDto> {
  return optimistic(async () => {
    await loadTarget(db, userId);
    const noteId = crypto.randomUUID();
    const createdAt = new Date(ctx.now);
    const done = await runAtomic(db, [
      userExists(db, userId),
      db.insert(adminNotes).values({ id: noteId, userId, authorId: ctx.actorId, text, createdAt }),
      auditStmt(db, ctx, 'user.note_added', { type: 'user', id: userId }, null, { noteId, length: text.length }),
    ]);
    if (!done) return RETRY;
    return { id: noteId, text, author: ctx.actorId ? { id: ctx.actorId, name: actorName } : null, createdAt: createdAt.toISOString() };
  });
}

export async function deleteNote(db: Db, ctx: AuditCtx, userId: string, noteId: string): Promise<void> {
  await optimistic(async () => {
    const [note] = await db.select().from(adminNotes).where(and(eq(adminNotes.id, noteId), eq(adminNotes.userId, userId))).limit(1);
    if (!note) throw new ApiError(404, 'not_found', 'Note not found.');
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${adminNotes} where ${adminNotes.id} = ${noteId} and ${adminNotes.userId} = ${userId}`),
      db.delete(adminNotes).where(and(eq(adminNotes.id, noteId), eq(adminNotes.userId, userId))),
      auditStmt(db, ctx, 'user.note_deleted', { type: 'user', id: userId }, { noteId, authorId: note.authorId, length: note.text.length }, null),
    ]);
    return done ? true : RETRY;
  });
}

// ---------------------------------------------------------------- access

export async function suspendUser(db: Db, ctx: AuditCtx, actor: Actor, userId: string, reason: string): Promise<{ status: 'suspended' }> {
  return optimistic(async () => {
    const target = await loadTarget(db, userId);
    assertMayTouchAccess(actor, target);
    if (target.status === 'suspended') throw new ApiError(409, 'already_suspended', 'This account is already suspended.');
    const isOwner = target.role === 'owner';
    if (isOwner && (await otherActiveOwners(db, target.id)) === 0) throw new ApiError(409, 'last_owner', 'The last owner cannot be suspended.');
    const devices = await countSignedInDevices(db, userId);
    const done = await runAtomic(db, [
      userIs(db, target, 'active'),
      ...(isOwner ? [anotherOwnerRemains(db, target.id)] : []),
      db.update(users).set({ status: 'suspended', suspendedReason: reason, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId)),
      revokeAllStmt(db, userId, new Date(ctx.now)),
      auditStmt(db, ctx, 'user.suspend', { type: 'user', id: userId }, { status: 'active' }, { status: 'suspended' }, { reason, devicesSignedOut: devices }),
    ]);
    if (done) emitNudge(userId, 'profile');
    return done ? { status: 'suspended' as const } : RETRY;
  });
}

export async function reactivateUser(db: Db, ctx: AuditCtx, actor: Actor, userId: string): Promise<{ status: 'active' }> {
  return optimistic(async () => {
    const target = await loadTarget(db, userId);
    assertMayTouchAccess(actor, target);
    if (target.status !== 'suspended') throw new ApiError(409, 'not_suspended', 'This account is not suspended.');
    const done = await runAtomic(db, [
      userIs(db, target, 'suspended'),
      db.update(users).set({ status: 'active', suspendedReason: null, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId)),
      auditStmt(db, ctx, 'user.reactivate', { type: 'user', id: userId }, { status: 'suspended', reason: target.suspendedReason }, { status: 'active' }),
    ]);
    if (done) emitNudge(userId, 'profile');
    return done ? { status: 'active' as const } : RETRY;
  });
}

export async function logoutAllDevices(db: Db, ctx: AuditCtx, actor: Actor, userId: string): Promise<{ devicesSignedOut: number }> {
  return optimistic(async () => {
    const target = await loadTarget(db, userId);
    if (isStaff(target.role) && actor.role !== 'owner' && target.id !== actor.id) throw new ApiError(403, 'owner_required', 'Only an owner can do this to a staff account.');
    const devicesSignedOut = await countSignedInDevices(db, userId);
    const done = await runAtomic(db, [
      userExists(db, userId),
      revokeAllStmt(db, userId, new Date(ctx.now)),
      auditStmt(db, ctx, 'user.logout_all', { type: 'user', id: userId }, null, null, { devicesSignedOut }),
    ]);
    return done ? { devicesSignedOut } : RETRY;
  });
}

/** Email the dentist a password-reset link (the link itself is never shown to staff). */
export async function sendResetLink(deps: Pick<AppDeps, 'db' | 'mailer' | 'config'>, ctx: AuditCtx, actor: Actor, userId: string): Promise<void> {
  const { db, mailer, config } = deps;
  const target = await loadTarget(db, userId);
  assertMayTouchAccess(actor, target);
  const token = await createPasswordReset(db, target.id, ctx.now);
  const mail = linkEmail({
    subject: 'Reset your CaseCapture password / إعادة تعيين كلمة المرور',
    introEn: 'Our team sent you a link to reset your password. It is valid for 30 minutes:',
    introAr: 'أرسل لك فريقنا رابطا لإعادة تعيين كلمة المرور الخاصة بك. صالح لمدة 30 دقيقة:',
    url: `${config.APP_URL}/reset-password?token=${token}`,
    ctaEn: 'Reset password',
    ctaAr: 'إعادة تعيين كلمة المرور',
  });
  await mailer.send({ to: target.email, ...mail });
  await audit(db, ctx, 'user.reset_link_sent', { type: 'user', id: userId });
}

/**
 * Correct a dentist's e-mail (a typo at sign-up): staff types the right address, no mail is sent. The new address is NOT verified (nobody has proved they own it), so the
 * dentist can ask for a verification mail from the app. Every link that was sent to the old address stops working in the same batch (a typo address belongs to a stranger).
 * Same rule as the other actions that change who can sign in: a staff account needs an owner, and nobody does it to their own account.
 */
export async function correctUserEmail(db: Db, ctx: AuditCtx, actor: Actor, userId: string, email: string, config?: Config): Promise<{ email: string; emailVerified: false }> {
  return optimistic(async () => {
    const target = await loadTarget(db, userId);
    assertMayTouchAccess(actor, target);
    if (target.email.toLowerCase() === email) throw new ApiError(409, 'email_unchanged', 'This is already the e-mail of the account.');
    const adminEmails2 = (config?.ADMIN_EMAIL ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (adminEmails2.includes(target.email.toLowerCase())) throw new ApiError(422, 'reserved_email', 'A configured owner e-mail cannot be changed.');
    const [taken] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email}`, ne(users.id, userId)))
      .limit(1);
    if (taken) throw new ApiError(409, 'email_taken', 'An account with this email already exists.');
    let done: boolean;
    try {
      done = await runAtomic(db, [
        userIs(db, target, target.status),
        emailIsFree(db, email, userId),
        db.update(users).set({ email, emailVerifiedAt: null, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId)),
        ...closeOpenLinksStmts(db, userId, ctx.now),
        auditStmt(db, ctx, 'user.email_corrected', { type: 'user', id: userId }, { email: target.email, verified: target.emailVerifiedAt !== null }, { email, verified: false }),
      ]);
    } catch (err) {
      // Another account took the address between our check and the write (the unique index caught it): look again.
      if (!isUniqueViolation(err)) throw err;
      done = false;
    }
    return done ? { email, emailVerified: false as const } : RETRY;
  });
}

// ---------------------------------------------------------------- quota

export async function setTrialLimit(db: Db, ctx: AuditCtx, userId: string, limit: number | null): Promise<{ trialLimitOverride: number | null }> {
  return optimistic(async () => {
    const target = await loadTarget(db, userId);
    const done = await runAtomic(db, [
      userExists(db, userId),
      db.update(users).set({ trialLimitOverride: limit, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId)),
      auditStmt(db, ctx, 'user.trial_limit', { type: 'user', id: userId }, { limit: target.trialLimitOverride }, { limit }),
    ]);
    if (done) {
      emitNudge(userId, 'licence');
      emitNudge(userId, 'profile'); // the account row's time moves too
    }
    return done ? { trialLimitOverride: limit } : RETRY;
  });
}

/**
 * Stop (or allow again) one dentist from inviting colleagues. While stopped: their invite card is hidden, new sign-ups with their
 * code are not linked to them, and they get no inviter reward for invites that are still waiting (the invited dentist still gets theirs).
 */
export async function setReferralBlocked(db: Db, ctx: AuditCtx, userId: string, blocked: boolean): Promise<{ blocked: boolean }> {
  return optimistic(async () => {
    const target = await loadTarget(db, userId);
    const done = await runAtomic(db, [
      userExists(db, userId),
      db.update(users).set({ referralBlocked: blocked, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId)),
      auditStmt(db, ctx, 'user.referral_block', { type: 'user', id: userId }, { blocked: target.referralBlocked }, { blocked }),
    ]);
    if (done) emitNudge(userId, 'profile');
    return done ? { blocked } : RETRY;
  });
}

/** Never list this dentist on a WhatsApp outreach list (or allow it again). Audited like the other actions on a dentist's page. */
export async function setWhatsappBlocked(db: Db, ctx: AuditCtx, userId: string, blocked: boolean): Promise<{ blocked: boolean }> {
  return optimistic(async () => {
    const target = await loadTarget(db, userId);
    const done = await runAtomic(db, [
      userExists(db, userId),
      db.update(users).set({ noWhatsapp: blocked, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId)),
      auditStmt(db, ctx, 'user.whatsapp_block', { type: 'user', id: userId }, { blocked: target.noWhatsapp }, { blocked }),
    ]);
    if (done) emitNudge(userId, 'profile');
    return done ? { blocked } : RETRY;
  });
}

export async function addBonusCases(db: Db, ctx: AuditCtx, userId: string, cases: number, reason: string): Promise<{ cases: number }> {
  return optimistic(async () => {
    await loadTarget(db, userId);
    const done = await runAtomic(db, [
      userExists(db, userId),
      db.insert(bonusCredits).values({ userId, cases, source: `admin:${ctx.actorId}`, createdAt: new Date(ctx.now) }),
      auditStmt(db, ctx, 'user.bonus_cases', { type: 'user', id: userId }, null, { cases }, { reason }),
    ]);
    if (done) emitNudge(userId, 'licence');
    return done ? { cases } : RETRY;
  });
}

// ---------------------------------------------------------------- plans given by staff

export interface GrantPlanInput {
  planCode: string;
  billing: BillingCycle;
  days: number;
  reason: string;
  queue?: boolean;
}

const summary = (s: { id: string; startsAt: Date; endsAt: Date; status: string }) => ({ subscriptionId: s.id, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(), status: s.status });

/**
 * A "yearly" grant of EXACTLY this many days is a whole year: it gives the plan's yearly pool. Any other length keeps the monthly resets, as before pools
 * existed: a shorter "yearly" grant is not a year, and a longer one (a two-year gift, 400 days) would get fewer cases from one year's pool than from monthly
 * resets over the same time.
 */
const GRANTED_YEAR_DAYS = 365;

/**
 * Give a dentist a plan for `days` days at no charge (source 'admin', price 0).
 * Default: it starts now and replaces the current subscription (which ends now); renewals queued behind it are moved
 * to start after it. With `queue: true` it starts when everything the dentist already has has ended.
 * A YEARLY grant of exactly a whole year (`days` = 365) on a limited plan is a pool like a bought year: the plan's cases per month x 12 plus its yearly
 * bonus, for the whole subscription, taken from the plan at this moment and never changed afterwards. Any other grant (a shorter or a longer one) keeps the monthly resets.
 * One guarded atomic batch: it only runs if the dentist's subscriptions - and the plan - are exactly as we read them.
 */
export async function grantPlan(
  db: Db,
  ctx: AuditCtx,
  userId: string,
  input: GrantPlanInput,
): Promise<{ subscriptionId: string; startsAt: string; endsAt: string; status: 'active' | 'scheduled'; poolCases: number | null }> {
  return optimistic(async () => {
    await loadTarget(db, userId);
    const [plan] = await db.select().from(plans).where(and(eq(plans.code, input.planCode), eq(plans.active, true), isNull(plans.removedAt))).limit(1);
    if (!plan) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'planCode', code: 'plan_not_found' }]);

    // The fingerprint is read BEFORE the subscriptions (see `settleAndFingerprint`): a change that lands between our reads trips the guard.
    // `at` is the owner's clock, raised to the start of the newest subscription already running (never decide before a renewal that has begun).
    const { seen, at } = await settleAndFingerprint(db, userId, ctx.now);
    const current = await getCurrentSubscription(db, userId, at, { settled: true });
    const queued = await getQueuedSubscriptions(db, userId, at);
    const lastQueuedEnd = queued.length > 0 ? Math.max(...queued.map((q) => q.sub.endsAt.getTime())) : null;

    const items: BatchItem<'sqlite'>[] = [userExists(db, userId), guard(db, sql`${subscriptionsFingerprintSql(userId)} = ${seen}`)];
    // The pool is worked out from the plan row we just read: if the owner edits the plan before the write, the batch starts again.
    const poolCases = input.billing === 'yearly' && input.days === GRANTED_YEAR_DAYS && plan.casesPerMonth !== null ? yearlyPoolCases(plan.casesPerMonth, plan.yearlyBonusCases) : null;
    if (poolCases !== null) items.push(guardExists(db, sql`select 1 from ${plans} where ${plans.id} = ${plan.id} and ${plans.updatedAt} = ${plan.updatedAt.getTime()}`));
    let start = at;
    let status: 'active' | 'scheduled' = 'active';
    if (input.queue && (current || queued.length > 0)) {
      start = Math.max(current?.sub.endsAt.getTime() ?? at, lastQueuedEnd ?? at, at);
      status = 'scheduled';
    } else {
      // It starts now: after every plan case counted so far.
      items.push(planCasesStartedBefore(db, userId, at));
      if (current) {
        items.push(
          db
            .update(subscriptions)
            .set({ status: 'cancelled', endsAt: new Date(at), endedReason: 'replaced_by_admin', updatedAt: new Date(at) })
            .where(eq(subscriptions.id, current.sub.id)),
        );
      }
      // Renewals that were waiting keep their length but now wait behind the new plan.
      let cursor = endAfterDays(at, input.days);
      for (const q of queued) {
        const qEnd = movedEnd(q.sub.startsAt.getTime(), q.sub.endsAt.getTime(), cursor);
        items.push(
          db
            .update(subscriptions)
            .set({ startsAt: new Date(cursor), endsAt: new Date(qEnd), updatedAt: new Date(at) })
            .where(eq(subscriptions.id, q.sub.id)),
        );
        cursor = qEnd;
      }
    }

    const sub = {
      id: crypto.randomUUID(),
      userId,
      planId: plan.id,
      billing: input.billing,
      status,
      startsAt: new Date(start),
      endsAt: new Date(endAfterDays(start, input.days)),
      pricePaid: 0,
      extraDays: 0,
      poolCases,
      source: 'admin' as const,
      createdAt: new Date(at),
      updatedAt: new Date(at),
    };
    items.push(
      db.insert(subscriptions).values(sub),
      auditStmt(
        db,
        ctx,
        'user.grant_plan',
        { type: 'user', id: userId },
        current ? { ...summary(current.sub), planCode: current.plan.code } : null,
        { ...summary(sub), planCode: plan.code, billing: input.billing, poolCases },
        { reason: input.reason, days: input.days, queue: !!input.queue },
      ),
    );
    if (!(await runAtomic(db, items))) return RETRY;
    emitNudge(userId, 'licence');
    return { subscriptionId: sub.id, startsAt: sub.startsAt.toISOString(), endsAt: sub.endsAt.toISOString(), status, poolCases };
  });
}

/**
 * Add days to the subscription in force now; renewals queued behind it move back by the same amount.
 * It adds DAYS, never cases: a yearly pool keeps its size (`poolCases`) and simply lasts longer; a monthly plan simply gets more months of its
 * monthly cases. To give cases, use "bonus cases".
 */
export async function extendSubscription(db: Db, ctx: AuditCtx, userId: string, days: number, reason?: string): Promise<{ subscriptionId: string; endsAt: string; poolCases: number | null }> {
  return optimistic(async () => {
    await loadTarget(db, userId);
    // The fingerprint is read BEFORE the subscriptions (see `settleAndFingerprint`): a change that lands between our reads trips the guard.
    // `at` is the owner's clock, raised to the start of the newest subscription already running (never decide before a renewal that has begun).
    const { seen, at } = await settleAndFingerprint(db, userId, ctx.now);
    const current = await getCurrentSubscription(db, userId, at, { settled: true });
    if (!current) {
      // "Nothing to extend" is only believed when nothing changed since our first read: a renewal that began a moment ago (a charge started the waiting one) is the answer.
      if ((await readSubscriptionsFingerprint(db, userId)) !== seen) return RETRY;
      throw new ApiError(409, 'no_active_subscription', 'This dentist has no subscription to extend.');
    }
    const queued = await getQueuedSubscriptions(db, userId, at);
    // `days` CALENDAR days later at the same clock time (see `endAfterDays`), for the end and for every renewal that waits behind it.
    const newEnd = new Date(endAfterDays(current.sub.endsAt.getTime(), days));
    const done = await runAtomic(db, [
      userExists(db, userId),
      guard(db, sql`${subscriptionsFingerprintSql(userId)} = ${seen}`),
      db.update(subscriptions).set({ endsAt: newEnd, updatedAt: new Date(at) }).where(eq(subscriptions.id, current.sub.id)),
      ...queued.map((q) =>
        db
          .update(subscriptions)
          .set({ startsAt: new Date(endAfterDays(q.sub.startsAt.getTime(), days)), endsAt: new Date(endAfterDays(q.sub.endsAt.getTime(), days)), updatedAt: new Date(at) })
          .where(eq(subscriptions.id, q.sub.id)),
      ),
      auditStmt(
        db,
        ctx,
        'user.extend_subscription',
        { type: 'user', id: userId },
        { subscriptionId: current.sub.id, endsAt: current.sub.endsAt.toISOString() },
        { subscriptionId: current.sub.id, endsAt: newEnd.toISOString() },
        { days, ...(reason ? { reason } : {}), poolCases: current.sub.poolCases },
      ),
    ]);
    if (done) emitNudge(userId, 'licence');
    return done ? { subscriptionId: current.sub.id, endsAt: newEnd.toISOString(), poolCases: current.sub.poolCases } : RETRY;
  });
}

// ---------------------------------------------------------------- danger zone

/**
 * Permanently delete a dentist's account and everything attached to it (owner only, the owner must type the email).
 * The audit trail keeps who did it and a hash of the email, not the email itself.
 */
export async function deleteUserAccount(deps: Pick<AppDeps, 'db' | 'storage' | 'config'>, ctx: AuditCtx, actor: Actor, userId: string, confirmEmail: string): Promise<void> {
  const { db, storage, config } = deps;
  const keys = await optimistic(async () => {
    const target = await loadTarget(db, userId);
    assertMayTouchAccess(actor, target);
    if (confirmEmail.trim().toLowerCase() !== target.email.toLowerCase()) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'confirmEmail', code: 'confirm_mismatch' }]);
    }
    const isOwner = target.role === 'owner';
    const adminEmails = (config.ADMIN_EMAIL ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (adminEmails.includes(target.email.toLowerCase())) throw new ApiError(422, 'reserved_email', 'A configured owner e-mail account cannot be deleted.');
    if (isOwner && (await otherActiveOwners(db, target.id)) === 0) throw new ApiError(409, 'last_owner', 'The last owner cannot be deleted.');
    const stored = await db.select({ key: files.storageKey }).from(files).where(eq(files.ownerUserId, userId));
    const done = await runAtomic(db, [
      userIs(db, target, target.status),
      ...(isOwner ? [anotherOwnerRemains(db, target.id)] : []),
      // Team cases: the cases this account LEADS go with it (the row cascade), and their files have no expiry, so every key is queued FIRST, in this same
      // batch. Photos this account added to somebody else's case stay (their `added_by` becomes empty); the entries they wrote go with the account, so the
      // count of every case they wrote to is recomputed and the pulse of its people moves.
      queueCaseKeysStmt(db, sql`c.lead_id = ${userId}`, ctx.now),
      db.run(sql`update team_cases set entry_count = (select count(*) from team_entries te where te.team_case_id = team_cases.id and te.author_id <> ${userId}), changed_at = ${ctx.now}
        where lead_id <> ${userId} and id in (select team_case_id from team_entries where author_id = ${userId})`),
      // Public portfolio: the readable pictures of this dentist's page have no expiry either, so their keys are queued here too (the rows go with the account).
      queuePictureKeysStmt(db, sql`user_id = ${userId}`, ctx.now),
      auditStmt(db, ctx, 'user.delete', { type: 'user', id: userId }, { emailHash: emailHash(target.email), role: target.role, status: target.status }, null),
      db.delete(users).where(eq(users.id, userId)),
    ]);
    return done ? stored.map((f) => f.key) : RETRY;
  });
  // The rows are gone; now remove the receipt files. A leftover file is harmless, so failures are only logged.
  for (const key of keys) await storage.delete(key).catch((err) => console.error('Could not delete a file of a deleted account', err));
  // The files of the team cases this account led were queued in the batch above: remove a bounded number now (the rest go with later list calls and the cron).
  await drainTeamTrash({ db, storage }, TEAM_TRASH_DRAIN_CRON, ctx.now);
}
