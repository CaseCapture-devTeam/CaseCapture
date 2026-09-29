import { and, asc, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import {
  isStaff,
  isStaffRole,
  type AcceptInviteInput,
  type StaffInviteDto,
  type StaffRole,
  type TeamMemberDto,
  type TeamResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import type { Db, DbExecutor } from '../db/client.js';
import { runTx } from '../db/tx.js';
import { staffInvites, staffTotp, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';
import { audit, type AuditCtx } from './audit.js';
import { linkEmail } from './mailer.js';
import { createUser, findUserByEmail, findUserByPhone } from './users.js';
import { resetTotp } from './staffMfa.js';
import { revokeAllForUser } from './sessions.js';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface Actor {
  id: string;
  role: StaffRole;
}

// ---------------------------------------------------------------- listing

export async function listTeam(db: Db, now: number): Promise<TeamResponse> {
  const rows = await db
    .select({ user: users, totpEnabledAt: staffTotp.enabledAt })
    .from(users)
    .leftJoin(staffTotp, eq(staffTotp.userId, users.id))
    .where(ne(users.role, 'user'))
    .orderBy(asc(users.createdAt));
  const members: TeamMemberDto[] = rows
    .filter((r) => isStaffRole(r.user.role))
    .map((r) => ({
      id: r.user.id,
      name: r.user.name,
      email: r.user.email,
      phone: r.user.phone,
      role: r.user.role as StaffRole,
      status: r.user.status as 'active' | 'suspended',
      mfaEnabled: r.totpEnabledAt !== null,
      lastLoginAt: r.user.lastLoginAt ? r.user.lastLoginAt.toISOString() : null,
      createdAt: r.user.createdAt.toISOString(),
    }));

  const inviteRows = await db
    .select({ invite: staffInvites, inviterId: users.id, inviterName: users.name })
    .from(staffInvites)
    .leftJoin(users, eq(staffInvites.invitedBy, users.id))
    .where(isNull(staffInvites.acceptedAt))
    .orderBy(desc(staffInvites.createdAt));
  const invites: StaffInviteDto[] = inviteRows.map((r) => ({
    id: r.invite.id,
    email: r.invite.email,
    name: r.invite.name,
    role: r.invite.role as StaffRole,
    expiresAt: r.invite.expiresAt.toISOString(),
    expired: r.invite.expiresAt.getTime() <= now,
    invitedBy: r.inviterId ? { id: r.inviterId, name: r.inviterName ?? '' } : null,
    createdAt: r.invite.createdAt.toISOString(),
  }));
  return { members, invites };
}

// ---------------------------------------------------------------- invitations

function requireOwnerFor(actor: Actor, role: string): void {
  if (role === 'owner' && actor.role !== 'owner') throw new ApiError(403, 'owner_required', 'Only an owner can do this.');
}

export async function inviteStaff(
  deps: Pick<AppDeps, 'db' | 'mailer' | 'config'>,
  ctx: AuditCtx,
  actor: Actor,
  input: { email: string; role: StaffRole; name: string },
): Promise<StaffInviteDto> {
  const { db, mailer, config } = deps;
  requireOwnerFor(actor, input.role);
  const existing = await findUserByEmail(db, input.email);
  if (existing && isStaff(existing.role)) throw new ApiError(409, 'already_staff', 'This person is already on the team.');

  const { token, hash } = generateOpaqueToken();
  const invite = await runTx(db, async (tx) => {
    // One open invitation per email: a new one replaces the old.
    await tx.delete(staffInvites).where(and(sql`lower(${staffInvites.email}) = ${input.email}`, isNull(staffInvites.acceptedAt)));
    const [row] = await tx
      .insert(staffInvites)
      .values({
        email: input.email,
        name: input.name,
        role: input.role,
        tokenHash: hash,
        expiresAt: new Date(ctx.now + INVITE_TTL_MS),
        invitedBy: actor.id,
        createdAt: new Date(ctx.now),
      })
      .returning();
    await audit(tx, ctx, 'team.invite', { type: 'invite', id: row!.id }, null, { email: input.email, role: input.role });
    return row!;
  });

  const mail = linkEmail({
    subject: 'You are invited to the CaseCapture team / دعوة للانضمام إلى فريق CaseCapture',
    introEn: 'You have been invited to help run CaseCapture. This link is valid for 7 days:',
    introAr: 'تمت دعوتك للمشاركة في إدارة CaseCapture. الرابط صالح لمدة 7 أيام:',
    url: `${config.APP_URL}/staff-invite?token=${token}`,
    ctaEn: 'Accept invitation',
    ctaAr: 'قبول الدعوة',
  });
  await mailer.send({ to: input.email, ...mail });

  return {
    id: invite.id,
    email: invite.email,
    name: invite.name,
    role: invite.role as StaffRole,
    expiresAt: invite.expiresAt.toISOString(),
    expired: false,
    invitedBy: { id: actor.id, name: '' },
    createdAt: invite.createdAt.toISOString(),
  };
}

export async function revokeInvite(db: Db, ctx: AuditCtx, actor: Actor, inviteId: string): Promise<void> {
  await runTx(db, async (tx) => {
    const [invite] = await tx.select().from(staffInvites).where(and(eq(staffInvites.id, inviteId), isNull(staffInvites.acceptedAt))).limit(1);
    if (!invite) throw new ApiError(404, 'not_found', 'Invitation not found.');
    requireOwnerFor(actor, invite.role);
    await tx.delete(staffInvites).where(eq(staffInvites.id, inviteId));
    await audit(tx, ctx, 'team.invite_revoked', { type: 'invite', id: inviteId }, { email: invite.email, role: invite.role }, null);
  });
}

/**
 * The invited person sets their name, phone and password and becomes staff with the invited role. If an account with
 * that email already exists (a dentist), it is upgraded after its password is checked. No session is created: they log
 * in normally afterwards (and set up two-step login).
 */
export async function acceptStaffInvite(
  deps: Pick<AppDeps, 'db' | 'now'>,
  input: AcceptInviteInput,
  meta: { ip: string; userAgent: string | null },
): Promise<{ ok: true; user: { id: string; name: string; email: string; role: StaffRole } }> {
  const { db, now } = deps;
  const at = now();
  const [invite] = await db.select().from(staffInvites).where(eq(staffInvites.tokenHash, hashToken(input.token))).limit(1);
  if (!invite || invite.acceptedAt || invite.expiresAt.getTime() <= at || !isStaffRole(invite.role)) {
    throw new ApiError(400, 'invalid_token', 'This invitation is invalid, used, or expired.');
  }
  const role = invite.role as StaffRole;

  const existing = await findUserByEmail(db, invite.email);
  let passwordHash: string | null = null;
  if (existing) {
    if (!(await verifyPassword(existing.passwordHash, input.password))) throw new ApiError(401, 'invalid_credentials', 'Incorrect password for this account.');
    if (existing.status !== 'active') throw new ApiError(403, 'account_suspended', 'This account has been suspended.');
    if (isStaff(existing.role)) throw new ApiError(409, 'already_staff', 'This person is already on the team.');
  } else {
    if (await findUserByPhone(db, input.phone)) throw new ApiError(409, 'phone_taken', 'An account with this phone number already exists.');
    passwordHash = await hashPassword(input.password);
  }

  return runTx(db, async (tx) => {
    const claimed = await tx
      .update(staffInvites)
      .set({ acceptedAt: new Date(at) })
      .where(and(eq(staffInvites.id, invite.id), isNull(staffInvites.acceptedAt), gt(staffInvites.expiresAt, new Date(at))))
      .returning({ id: staffInvites.id });
    if (claimed.length === 0) throw new ApiError(400, 'invalid_token', 'This invitation is invalid, used, or expired.');

    let user: { id: string; name: string; email: string };
    if (existing) {
      await tx.update(users).set({ role, updatedAt: new Date(at) }).where(eq(users.id, existing.id));
      user = existing;
    } else {
      const created = await createUser(tx, { name: input.name, email: invite.email, phone: input.phone, passwordHash: passwordHash!, role });
      // The invitation went to this email address, so it counts as verified.
      await tx.update(users).set({ emailVerifiedAt: new Date(at) }).where(eq(users.id, created.id));
      user = created;
    }
    await audit(
      tx,
      { actorId: user.id, ip: meta.ip, userAgent: meta.userAgent, now: at },
      'team.invite_accepted',
      { type: 'user', id: user.id },
      { role: existing ? existing.role : null },
      { role },
      { inviteId: invite.id, invitedBy: invite.invitedBy },
    );
    return { ok: true as const, user: { id: user.id, name: user.name, email: user.email, role } };
  });
}

// ---------------------------------------------------------------- role changes

async function countOtherActiveOwners(tx: DbExecutor, exceptUserId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, 'owner'), eq(users.status, 'active'), ne(users.id, exceptUserId)));
  return row?.n ?? 0;
}

/**
 * Change a staff member's role (`newRole`), or remove them from the team (`'user'`, which also switches off their
 * two-step login). Rules: nobody changes their own role; the last active owner can never lose the role; only an owner
 * can give, take away or touch the owner role.
 */
export async function changeStaffRole(db: Db, ctx: AuditCtx, actor: Actor, targetId: string, newRole: StaffRole | 'user'): Promise<{ id: string; role: StaffRole | 'user' }> {
  return runTx(db, async (tx) => {
    // Two owners demoting each other at the same moment must not leave the team without an owner.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('team-roles'))`);
    const [target] = await tx.select().from(users).where(eq(users.id, targetId)).for('update');
    if (!target) throw new ApiError(404, 'not_found', 'Team member not found.');
    if (!isStaff(target.role)) throw new ApiError(409, 'not_staff', 'This person is not on the team.');
    if (target.id === actor.id) throw new ApiError(409, 'cannot_modify_self', 'You cannot change your own role.');
    if (target.role === 'owner' && newRole !== 'owner' && (await countOtherActiveOwners(tx, target.id)) === 0) {
      throw new ApiError(409, 'last_owner', 'The last owner cannot be removed or changed.');
    }
    if (target.role === 'owner' || newRole === 'owner') requireOwnerFor(actor, 'owner');
    if (target.role === newRole) return { id: target.id, role: newRole };

    await tx.update(users).set({ role: newRole, updatedAt: new Date(ctx.now) }).where(eq(users.id, target.id));
    if (newRole === 'user') await resetTotp(tx, target.id);
    await audit(tx, ctx, newRole === 'user' ? 'team.remove' : 'team.change_role', { type: 'user', id: target.id }, { role: target.role }, { role: newRole });
    return { id: target.id, role: newRole };
  });
}

/** Switch off a colleague's two-step login (lost phone). They must set it up again at their next login. */
export async function resetStaffMfa(db: Db, ctx: AuditCtx, actor: Actor, targetId: string): Promise<void> {
  await runTx(db, async (tx) => {
    const [target] = await tx.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) throw new ApiError(404, 'not_found', 'Team member not found.');
    if (!isStaff(target.role)) throw new ApiError(409, 'not_staff', 'This person is not on the team.');
    if (target.role === 'owner') requireOwnerFor(actor, 'owner');
    await resetTotp(tx, target.id);
    await revokeAllForUser(tx, target.id, new Date(ctx.now));
    await audit(tx, ctx, 'team.reset_mfa', { type: 'user', id: target.id }, { mfa: true }, { mfa: false });
  });
}
