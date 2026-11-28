import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import {
  isStaff,
  isStaffRole,
  type AcceptInviteInput,
  type StaffInviteDto,
  type StaffRole,
  type StaffMemberDto,
  type TeamResponse,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import type { Db } from '../db/client.js';
import { guard, guardExists, isUniqueViolation, optimistic, RETRY, runAtomic } from '../db/atomic.js';
import { staffInvites, staffRoleMarks, staffTotp, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { linkEmail } from './mailer.js';
import { notificationStmt } from './notifications.js';
import { noticePushStmt, runAtomicPush } from './pushNotify.js';
import { findUserByEmail, findUserByPhone } from './users.js';
import { resetTotpStmts } from './staffMfa.js';
import { realRole, realRoleSql, roleMarkStmts, storedRole } from './staffRoles.js';
import { revokeAllStmt } from './sessions.js';
import { emitNudge } from './live.js';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface Actor {
  id: string;
  name: string;
  role: StaffRole;
}

// ---------------------------------------------------------------- listing

export async function listTeam(db: Db, now: number): Promise<TeamResponse> {
  const rows = await db
    .select({ user: users, totpEnabledAt: staffTotp.enabledAt, mark: staffRoleMarks.role })
    .from(users)
    .leftJoin(staffTotp, eq(staffTotp.userId, users.id))
    .leftJoin(staffRoleMarks, eq(staffRoleMarks.userId, users.id))
    .where(ne(users.role, 'user'))
    .orderBy(asc(users.createdAt));
  const members: StaffMemberDto[] = rows
    .filter((r) => isStaffRole(realRole(r.user.role, r.mark)))
    .map((r) => ({
      id: r.user.id,
      name: r.user.name,
      email: r.user.email,
      phone: r.user.phone,
      role: realRole(r.user.role, r.mark) as StaffRole,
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
  // One open invitation per email: a new one replaces the old (one atomic batch with the audit row).
  const invite = {
    id: crypto.randomUUID(),
    email: input.email,
    name: input.name,
    role: input.role,
    tokenHash: hash,
    expiresAt: new Date(ctx.now + INVITE_TTL_MS),
    invitedBy: actor.id,
    acceptedAt: null,
    createdAt: new Date(ctx.now),
  };
  await db.batch([
    db.delete(staffInvites).where(and(sql`lower(${staffInvites.email}) = ${input.email}`, isNull(staffInvites.acceptedAt))),
    db.insert(staffInvites).values(invite),
    auditStmt(db, ctx, 'team.invite', { type: 'invite', id: invite.id }, null, { email: input.email, role: input.role }),
  ]);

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
    invitedBy: { id: actor.id, name: actor.name },
    createdAt: invite.createdAt.toISOString(),
  };
}

export async function revokeInvite(db: Db, ctx: AuditCtx, actor: Actor, inviteId: string): Promise<void> {
  await optimistic(async () => {
    const [invite] = await db.select().from(staffInvites).where(and(eq(staffInvites.id, inviteId), isNull(staffInvites.acceptedAt))).limit(1);
    if (!invite) throw new ApiError(404, 'not_found', 'Invitation not found.');
    requireOwnerFor(actor, invite.role);
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${staffInvites} where ${staffInvites.id} = ${inviteId} and ${staffInvites.acceptedAt} is null`),
      db.delete(staffInvites).where(eq(staffInvites.id, inviteId)),
      auditStmt(db, ctx, 'team.invite_revoked', { type: 'invite', id: inviteId }, { email: invite.email, role: invite.role }, null),
    ]);
    return done ? true : RETRY;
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

  // One atomic batch: the invitation must still be open (this is the claim), then the account and the audit row.
  // A concurrent duplicate (same email or phone registered meanwhile) breaks a unique index and rolls everything back.
  const userId = existing ? existing.id : crypto.randomUUID();
  const userName = existing ? existing.name : input.name;
  const items = [
    guardExists(db, sql`select 1 from ${staffInvites} where ${staffInvites.id} = ${invite.id} and ${staffInvites.acceptedAt} is null and ${staffInvites.expiresAt} > ${at}`),
    db.update(staffInvites).set({ acceptedAt: new Date(at) }).where(eq(staffInvites.id, invite.id)),
    existing
      ? db.update(users).set({ role: storedRole(role), updatedAt: new Date(at) }).where(eq(users.id, existing.id))
      : db.insert(users).values({
          id: userId,
          name: input.name,
          email: invite.email,
          phone: input.phone,
          passwordHash: passwordHash!,
          role: storedRole(role),
          // The invitation went to this email address, so it counts as verified.
          emailVerifiedAt: new Date(at),
        }),
    // A developer is a viewer account plus this mark (after the account exists).
    ...roleMarkStmts(db, userId, role, at),
    auditStmt(
      db,
      { actorId: userId, ip: meta.ip, userAgent: meta.userAgent, now: at },
      'team.invite_accepted',
      { type: 'user', id: userId },
      { role: existing ? existing.role : null },
      { role },
      { inviteId: invite.id, invitedBy: invite.invitedBy },
    ),
  ];
  try {
    if (!(await runAtomic(db, items))) throw new ApiError(400, 'invalid_token', 'This invitation is invalid, used, or expired.');
  } catch (err) {
    if (isUniqueViolation(err, 'users.phone')) throw new ApiError(409, 'phone_taken', 'An account with this phone number already exists.');
    if (isUniqueViolation(err, 'users.email')) throw new ApiError(409, 'email_taken', 'An account with this email already exists.');
    throw err;
  }
  return { ok: true as const, user: { id: userId, name: userName, email: existing ? existing.email : invite.email, role } };
}

// ---------------------------------------------------------------- promoting an existing account

const ROLE_NAMES: Record<StaffRole, { en: string; ar: string }> = {
  owner: { en: 'Owner', ar: 'المالك' },
  manager: { en: 'Manager', ar: 'مدير' },
  payments: { en: 'Payments', ar: 'المدفوعات' },
  support: { en: 'Support', ar: 'الدعم' },
  content: { en: 'Content', ar: 'المحتوى' },
  marketing: { en: 'Marketing', ar: 'التسويق' },
  developer: { en: 'Developer', ar: 'مطوّر' },
  viewer: { en: 'Viewer', ar: 'مشاهد' },
};

/** The e-mail a dentist gets when an owner adds them to the console (English and Arabic side by side, like every account e-mail). */
function promotedEmail(appUrl: string, role: StaffRole) {
  const names = ROLE_NAMES[role];
  return linkEmail({
    subject: 'You were added to the CaseCapture console / تمت إضافتك إلى لوحة تحكم CaseCapture',
    introEn: `You were added to the CaseCapture console as ${names.en}. Your dentist account and data stay as they are. The next time you sign in to the console you will be asked to set up two-step login with an authenticator app.`,
    introAr: `تمت إضافتك إلى لوحة تحكم CaseCapture بدور ${names.ar}. يبقى حسابك وبياناتك كطبيب كما هي. عند دخولك التالي إلى لوحة التحكم سيُطلب منك إعداد التحقق بخطوتين بتطبيق المصادقة.`,
    url: `${appUrl}/admin`,
    ctaEn: 'Open the console',
    ctaAr: 'فتح لوحة التحكم',
  });
}

/**
 * Give an existing, active dentist account a console role at once (instead of an invitation). Rules: only an owner can give `owner`;
 * nobody promotes themselves; the account must be an active plain `user` (a suspended account is treated as not found, an account that already
 * has a staff role answers 409 already_staff). One guarded batch: the role, a clean two-step-login slate (so the first console sign-in always
 * asks them to set it up), the audit row and an in-app notice for that person. The e-mail goes out after the write and never undoes it.
 */
export async function promoteToStaff(
  deps: Pick<AppDeps, 'db' | 'mailer' | 'config'>,
  ctx: AuditCtx,
  actor: Actor,
  input: { userId: string; role: StaffRole },
): Promise<StaffMemberDto> {
  const { db, mailer, config } = deps;
  requireOwnerFor(actor, input.role);
  if (input.userId === actor.id) throw new ApiError(409, 'cannot_modify_self', 'You cannot change your own role.');

  const target = await optimistic(async () => {
    const [row] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
    if (!row) throw new ApiError(404, 'not_found', 'Account not found.');
    if (isStaff(row.role)) throw new ApiError(409, 'already_staff', 'This person is already on the team.');
    if (row.role !== 'user' || row.status !== 'active') throw new ApiError(404, 'not_found', 'Account not found.');
    // The phone notice rides in the same batch (type only: the role is not in it), see pushNotify.ts.
    const done = await runAtomicPush(
      db,
      [
        guardExists(db, sql`select 1 from ${users} where ${users.id} = ${row.id} and ${users.role} = 'user' and ${users.status} = 'active'`),
        db.update(users).set({ role: storedRole(input.role), updatedAt: new Date(ctx.now) }).where(eq(users.id, row.id)),
        ...roleMarkStmts(db, row.id, input.role, ctx.now),
        ...resetTotpStmts(db, row.id),
        auditStmt(db, ctx, 'team.promoted', { type: 'user', id: row.id }, { role: 'user' }, { role: input.role }, { email: row.email }),
        notificationStmt(db, row.id, 'team_promoted', { role: input.role }, ctx.now),
      ],
      noticePushStmt(db, { now: ctx.now, recipient: row.id, types: ['team_promoted'] }),
    );
    if (done) emitNudge(row.id, 'profile');
    return done ? row : RETRY;
  });

  await mailer
    .send({ to: target.email, ...promotedEmail(config.APP_URL, input.role) })
    .catch((err) => console.error('Could not email the new team member', err));

  return {
    id: target.id,
    name: target.name,
    email: target.email,
    phone: target.phone,
    role: input.role,
    status: 'active',
    mfaEnabled: false,
    lastLoginAt: target.lastLoginAt ? target.lastLoginAt.toISOString() : null,
    createdAt: target.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------- role changes

/** A team member as the role rules see them: `role` is the REAL role (a developer is a viewer account plus a mark). */
async function loadTarget(db: Db, id: string) {
  const [row] = await db
    .select({ user: users, mark: staffRoleMarks.role })
    .from(users)
    .leftJoin(staffRoleMarks, eq(staffRoleMarks.userId, users.id))
    .where(eq(users.id, id))
    .limit(1);
  return row ? { ...row.user, role: realRole(row.user.role, row.mark) } : undefined;
}

async function countOtherActiveOwners(db: Db, exceptUserId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(users)
    .where(and(eq(users.role, 'owner'), eq(users.status, 'active'), ne(users.id, exceptUserId)));
  return row?.n ?? 0;
}

/**
 * Change a staff member's role (`newRole`), or remove them from the team (`'user'`, which also switches off their
 * two-step login). Rules: nobody changes their own role; the last active owner can never lose the role; only an owner
 * can give, take away or touch the owner role.
 * Two owners demoting each other at the same moment: the batch guard "another active owner still exists" makes the
 * second one fail, it re-reads and answers 409 last_owner.
 */
export async function changeStaffRole(db: Db, ctx: AuditCtx, actor: Actor, targetId: string, newRole: StaffRole | 'user'): Promise<{ id: string; role: StaffRole | 'user' }> {
  return optimistic(async () => {
    const target = await loadTarget(db, targetId);
    if (!target) throw new ApiError(404, 'not_found', 'Team member not found.');
    if (!isStaff(target.role)) throw new ApiError(409, 'not_staff', 'This person is not on the team.');
    if (target.id === actor.id) throw new ApiError(409, 'cannot_modify_self', 'You cannot change your own role.');
    const losesOwner = target.role === 'owner' && newRole !== 'owner';
    if (losesOwner && (await countOtherActiveOwners(db, target.id)) === 0) {
      throw new ApiError(409, 'last_owner', 'The last owner cannot be removed or changed.');
    }
    if (target.role === 'owner' || newRole === 'owner') requireOwnerFor(actor, 'owner');
    if (target.role === newRole) return { id: target.id, role: newRole };

    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${users} where ${users.id} = ${target.id} and ${realRoleSql('users')} = ${target.role}`),
      ...(losesOwner
        ? [guard(db, sql`(select count(*) from ${users} where ${users.role} = 'owner' and ${users.status} = 'active' and ${users.id} <> ${target.id}) > 0`)]
        : []),
      db.update(users).set({ role: storedRole(newRole), updatedAt: new Date(ctx.now) }).where(eq(users.id, target.id)),
      ...roleMarkStmts(db, target.id, newRole, ctx.now),
      ...(newRole === 'user' ? resetTotpStmts(db, target.id) : []),
      auditStmt(db, ctx, newRole === 'user' ? 'team.remove' : 'team.change_role', { type: 'user', id: target.id }, { role: target.role }, { role: newRole }),
    ]);
    if (done) emitNudge(target.id, 'profile');
    return done ? { id: target.id, role: newRole } : RETRY;
  });
}

/** Switch off a colleague's two-step login (lost phone). They must set it up again at their next login. */
export async function resetStaffMfa(db: Db, ctx: AuditCtx, actor: Actor, targetId: string): Promise<void> {
  await optimistic(async () => {
    const target = await loadTarget(db, targetId);
    if (!target) throw new ApiError(404, 'not_found', 'Team member not found.');
    if (!isStaff(target.role)) throw new ApiError(409, 'not_staff', 'This person is not on the team.');
    if (target.role === 'owner') requireOwnerFor(actor, 'owner');
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${users} where ${users.id} = ${target.id} and ${realRoleSql('users')} = ${target.role}`),
      ...resetTotpStmts(db, target.id),
      revokeAllStmt(db, target.id, new Date(ctx.now)),
      auditStmt(db, ctx, 'team.reset_mfa', { type: 'user', id: target.id }, { mfa: true }, { mfa: false }),
    ]);
    return done ? true : RETRY;
  });
}
