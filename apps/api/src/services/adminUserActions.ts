import { and, eq, ne, sql } from 'drizzle-orm';
import { isStaff, type AdminNoteDto, type BillingCycle } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import type { Db, DbExecutor } from '../db/client.js';
import { lockUser, runTx } from '../db/tx.js';
import { adminNotes, bonusCredits, files, plans, subscriptions, users } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { ApiError } from '../lib/errors.js';
import { audit, emailHash, type AuditCtx } from './audit.js';
import { createPasswordReset } from './passwordResets.js';
import { linkEmail } from './mailer.js';
import { revokeAllForUser } from './sessions.js';
import { getCurrentSubscription, getQueuedSubscriptions } from './subscriptions.js';
import type { Actor } from './team.js';

type UserRow = typeof users.$inferSelect;

async function loadTarget(tx: DbExecutor, userId: string): Promise<UserRow> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new ApiError(404, 'not_found', 'User not found.');
  return user;
}

/** Actions that change who can sign in (suspend, sign out, reset link, delete) on a staff account need an owner. */
function assertMayTouchAccess(actor: Actor, target: UserRow): void {
  if (target.id === actor.id) throw new ApiError(409, 'cannot_modify_self', 'You cannot do this to your own account.');
  if (isStaff(target.role) && actor.role !== 'owner') throw new ApiError(403, 'owner_required', 'Only an owner can do this to a staff account.');
}

async function otherActiveOwners(tx: DbExecutor, exceptId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, 'owner'), eq(users.status, 'active'), ne(users.id, exceptId)));
  return row?.n ?? 0;
}

// ---------------------------------------------------------------- notes

export async function addNote(db: Db, ctx: AuditCtx, actorName: string, userId: string, text: string): Promise<AdminNoteDto> {
  return runTx(db, async (tx) => {
    await loadTarget(tx, userId);
    const [row] = await tx.insert(adminNotes).values({ userId, authorId: ctx.actorId, text, createdAt: new Date(ctx.now) }).returning();
    await audit(tx, ctx, 'user.note_added', { type: 'user', id: userId }, null, { noteId: row!.id, length: text.length });
    return { id: row!.id, text: row!.text, author: ctx.actorId ? { id: ctx.actorId, name: actorName } : null, createdAt: row!.createdAt.toISOString() };
  });
}

export async function deleteNote(db: Db, ctx: AuditCtx, userId: string, noteId: string): Promise<void> {
  await runTx(db, async (tx) => {
    const removed = await tx.delete(adminNotes).where(and(eq(adminNotes.id, noteId), eq(adminNotes.userId, userId))).returning();
    if (removed.length === 0) throw new ApiError(404, 'not_found', 'Note not found.');
    await audit(tx, ctx, 'user.note_deleted', { type: 'user', id: userId }, { noteId, authorId: removed[0]!.authorId, length: removed[0]!.text.length }, null);
  });
}

// ---------------------------------------------------------------- access

export async function suspendUser(db: Db, ctx: AuditCtx, actor: Actor, userId: string, reason: string): Promise<{ status: 'suspended' }> {
  return runTx(db, async (tx) => {
    const target = await loadTarget(tx, userId);
    assertMayTouchAccess(actor, target);
    if (target.status === 'suspended') throw new ApiError(409, 'already_suspended', 'This account is already suspended.');
    if (target.role === 'owner' && (await otherActiveOwners(tx, target.id)) === 0) throw new ApiError(409, 'last_owner', 'The last owner cannot be suspended.');
    await tx.update(users).set({ status: 'suspended', suspendedReason: reason, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId));
    const devices = await revokeAllForUser(tx, userId, new Date(ctx.now));
    await audit(tx, ctx, 'user.suspend', { type: 'user', id: userId }, { status: 'active' }, { status: 'suspended' }, { reason, devicesSignedOut: devices });
    return { status: 'suspended' as const };
  });
}

export async function reactivateUser(db: Db, ctx: AuditCtx, actor: Actor, userId: string): Promise<{ status: 'active' }> {
  return runTx(db, async (tx) => {
    const target = await loadTarget(tx, userId);
    assertMayTouchAccess(actor, target);
    if (target.status !== 'suspended') throw new ApiError(409, 'not_suspended', 'This account is not suspended.');
    await tx.update(users).set({ status: 'active', suspendedReason: null, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId));
    await audit(tx, ctx, 'user.reactivate', { type: 'user', id: userId }, { status: 'suspended', reason: target.suspendedReason }, { status: 'active' });
    return { status: 'active' as const };
  });
}

export async function logoutAllDevices(db: Db, ctx: AuditCtx, actor: Actor, userId: string): Promise<{ devicesSignedOut: number }> {
  return runTx(db, async (tx) => {
    const target = await loadTarget(tx, userId);
    if (isStaff(target.role) && actor.role !== 'owner' && target.id !== actor.id) throw new ApiError(403, 'owner_required', 'Only an owner can do this to a staff account.');
    const devicesSignedOut = await revokeAllForUser(tx, userId, new Date(ctx.now));
    await audit(tx, ctx, 'user.logout_all', { type: 'user', id: userId }, null, null, { devicesSignedOut });
    return { devicesSignedOut };
  });
}

/** Email the dentist a password-reset link (the link itself is never shown to staff). */
export async function sendResetLink(deps: Pick<AppDeps, 'db' | 'mailer' | 'config'>, ctx: AuditCtx, actor: Actor, userId: string): Promise<void> {
  const { db, mailer, config } = deps;
  const target = await loadTarget(db as unknown as DbExecutor, userId);
  assertMayTouchAccess(actor, target);
  const token = await createPasswordReset(db, target.id, ctx.now);
  const mail = linkEmail({
    subject: 'Reset your CaseCapture password / إعادة تعيين كلمة المرور',
    introEn: 'Our team sent you a link to reset your password. It is valid for 30 minutes:',
    introAr: 'أرسل لك فريقنا رابطًا لإعادة تعيين كلمة المرور الخاصة بك. صالح لمدة 30 دقيقة:',
    url: `${config.APP_URL}/reset-password?token=${token}`,
    ctaEn: 'Reset password',
    ctaAr: 'إعادة تعيين كلمة المرور',
  });
  await mailer.send({ to: target.email, ...mail });
  await audit(db, ctx, 'user.reset_link_sent', { type: 'user', id: userId });
}

// ---------------------------------------------------------------- quota

export async function setTrialLimit(db: Db, ctx: AuditCtx, userId: string, limit: number | null): Promise<{ trialLimitOverride: number | null }> {
  return runTx(db, async (tx) => {
    const target = await loadTarget(tx, userId);
    await tx.update(users).set({ trialLimitOverride: limit, updatedAt: new Date(ctx.now) }).where(eq(users.id, userId));
    await audit(tx, ctx, 'user.trial_limit', { type: 'user', id: userId }, { limit: target.trialLimitOverride }, { limit });
    return { trialLimitOverride: limit };
  });
}

export async function addBonusCases(db: Db, ctx: AuditCtx, userId: string, cases: number, reason: string): Promise<{ cases: number }> {
  return runTx(db, async (tx) => {
    await loadTarget(tx, userId);
    await tx.insert(bonusCredits).values({ userId, cases, source: `admin:${ctx.actorId}`, createdAt: new Date(ctx.now) });
    await audit(tx, ctx, 'user.bonus_cases', { type: 'user', id: userId }, null, { cases }, { reason });
    return { cases };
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
 * Give a dentist a plan for `days` days at no charge (source 'admin', price 0).
 * Default: it starts now and replaces the current subscription (which ends now); renewals queued behind it are moved
 * to start after it. With `queue: true` it starts when everything the dentist already has has ended.
 */
export async function grantPlan(db: Db, ctx: AuditCtx, userId: string, input: GrantPlanInput): Promise<{ subscriptionId: string; startsAt: string; endsAt: string; status: 'active' | 'scheduled' }> {
  return runTx(db, async (tx) => {
    await loadTarget(tx, userId);
    await lockUser(tx, userId);
    const [plan] = await tx.select().from(plans).where(and(eq(plans.code, input.planCode), eq(plans.active, true))).limit(1);
    if (!plan) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'planCode', code: 'plan_not_found' }]);

    const at = ctx.now;
    const current = await getCurrentSubscription(tx, userId, at);
    const queued = await getQueuedSubscriptions(tx, userId, at);
    const lastQueuedEnd = queued.length > 0 ? Math.max(...queued.map((q) => q.sub.endsAt.getTime())) : null;
    const length = input.days * DAY_MS;

    let start = at;
    let status: 'active' | 'scheduled' = 'active';
    if (input.queue && (current || queued.length > 0)) {
      start = Math.max(current?.sub.endsAt.getTime() ?? at, lastQueuedEnd ?? at, at);
      status = 'scheduled';
    } else {
      if (current) {
        await tx
          .update(subscriptions)
          .set({ status: 'cancelled', endsAt: new Date(at), endedReason: 'replaced_by_admin', updatedAt: new Date(at) })
          .where(eq(subscriptions.id, current.sub.id));
      }
      // Renewals that were waiting keep their length but now wait behind the new plan.
      let cursor = at + length;
      for (const q of queued) {
        const qLength = q.sub.endsAt.getTime() - q.sub.startsAt.getTime();
        await tx
          .update(subscriptions)
          .set({ startsAt: new Date(cursor), endsAt: new Date(cursor + qLength), updatedAt: new Date(at) })
          .where(eq(subscriptions.id, q.sub.id));
        cursor += qLength;
      }
    }

    const [sub] = await tx
      .insert(subscriptions)
      .values({
        userId,
        planId: plan.id,
        billing: input.billing,
        status,
        startsAt: new Date(start),
        endsAt: new Date(start + length),
        pricePaid: 0,
        extraDays: 0,
        source: 'admin',
        createdAt: new Date(at),
        updatedAt: new Date(at),
      })
      .returning();
    await audit(
      tx,
      ctx,
      'user.grant_plan',
      { type: 'user', id: userId },
      current ? { ...summary(current.sub), planCode: current.plan.code } : null,
      { ...summary(sub!), planCode: plan.code, billing: input.billing },
      { reason: input.reason, days: input.days, queue: !!input.queue },
    );
    return { subscriptionId: sub!.id, startsAt: sub!.startsAt.toISOString(), endsAt: sub!.endsAt.toISOString(), status };
  });
}

/** Add days to the subscription in force now; renewals queued behind it move back by the same amount. */
export async function extendSubscription(db: Db, ctx: AuditCtx, userId: string, days: number, reason?: string): Promise<{ subscriptionId: string; endsAt: string }> {
  return runTx(db, async (tx) => {
    await loadTarget(tx, userId);
    await lockUser(tx, userId);
    const at = ctx.now;
    const current = await getCurrentSubscription(tx, userId, at);
    if (!current) throw new ApiError(409, 'no_active_subscription', 'This dentist has no subscription to extend.');
    const delta = days * DAY_MS;
    const newEnd = new Date(current.sub.endsAt.getTime() + delta);
    await tx.update(subscriptions).set({ endsAt: newEnd, updatedAt: new Date(at) }).where(eq(subscriptions.id, current.sub.id));
    for (const q of await getQueuedSubscriptions(tx, userId, at)) {
      await tx
        .update(subscriptions)
        .set({ startsAt: new Date(q.sub.startsAt.getTime() + delta), endsAt: new Date(q.sub.endsAt.getTime() + delta), updatedAt: new Date(at) })
        .where(eq(subscriptions.id, q.sub.id));
    }
    await audit(
      tx,
      ctx,
      'user.extend_subscription',
      { type: 'user', id: userId },
      { subscriptionId: current.sub.id, endsAt: current.sub.endsAt.toISOString() },
      { subscriptionId: current.sub.id, endsAt: newEnd.toISOString() },
      { days, ...(reason ? { reason } : {}) },
    );
    return { subscriptionId: current.sub.id, endsAt: newEnd.toISOString() };
  });
}

// ---------------------------------------------------------------- danger zone

/**
 * Permanently delete a dentist's account and everything attached to it (owner only, the owner must type the email).
 * The audit trail keeps who did it and a hash of the email, not the email itself.
 */
export async function deleteUserAccount(deps: Pick<AppDeps, 'db' | 'storage'>, ctx: AuditCtx, actor: Actor, userId: string, confirmEmail: string): Promise<void> {
  const { db, storage } = deps;
  const keys = await runTx(db, async (tx) => {
    const target = await loadTarget(tx, userId);
    assertMayTouchAccess(actor, target);
    if (confirmEmail.trim().toLowerCase() !== target.email.toLowerCase()) {
      throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'confirmEmail', code: 'confirm_mismatch' }]);
    }
    if (target.role === 'owner' && (await otherActiveOwners(tx, target.id)) === 0) throw new ApiError(409, 'last_owner', 'The last owner cannot be deleted.');
    const stored = await tx.select({ key: files.storageKey }).from(files).where(eq(files.ownerUserId, userId));
    await audit(tx, ctx, 'user.delete', { type: 'user', id: userId }, { emailHash: emailHash(target.email), role: target.role, status: target.status }, null);
    await tx.delete(users).where(eq(users.id, userId));
    return stored.map((f) => f.key);
  });
  // The rows are gone; now remove the receipt files. A leftover file is harmless, so failures are only logged.
  for (const key of keys) await storage.delete(key).catch((err) => console.error('Could not delete a file of a deleted account', err));
}
