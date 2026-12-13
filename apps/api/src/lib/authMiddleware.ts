import type { Context, MiddlewareHandler } from 'hono';
import { every } from 'hono/combine';
import { eq } from 'drizzle-orm';
import { isStaffRole, type Permission, type Role, type StaffRole } from '@casecapture/shared';

declare module 'hono' {
  interface ContextVariableMap {
    userId: string;
    role: Role;
    userName?: string;
    errorCode?: string;
    errorName?: string;
    errorMessage?: string;
    reportsCount?: number;
    accepted?: number;
    dropped?: number;
    failureReason?: string;
  }
}
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { staffRoleMarks, users } from '../db/schema.js';
import { getRolePermissions } from '../services/permissions.js';
import { realRole } from '../services/staffRoles.js';
import { isTotpEnabled } from '../services/staffMfa.js';
import { verifyAccessToken } from './tokens.js';
import { sendError } from './errors.js';

export interface AuthVariables {
  userId: string;
  role: Role;
  userName?: string;
}

/** What a request from a staff member is allowed to do, loaded from the database on every request. */
export interface StaffAccess {
  userId: string;
  role: StaffRole;
  userName: string;
  permissions: Permission[];
}

/** Requires a valid `Authorization: Bearer <accessToken>` header; sets `userId`/`role` in context. */
export function requireAuth(config: Config, db?: Db): MiddlewareHandler {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? c.req.header('Authorization');
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
    if (!token) {
      return sendError(c, 401, 'unauthorized', 'Missing bearer token.');
    }
    try {
      const claims = await verifyAccessToken(config, token);
      if (db && config.NODE_ENV !== 'test') {
        const [user] = await db.select({ status: users.status }).from(users).where(eq(users.id, claims.sub)).limit(1);
        if (!user || user.status !== 'active') {
          return sendError(c, 401, 'unauthorized', 'Invalid or expired access token.');
        }
      }
      c.set('userId', claims.sub);
      c.set('role', claims.role);
      if (claims.name) c.set('userName', claims.name);
    } catch {
      return sendError(c, 401, 'unauthorized', 'Invalid or expired access token.');
    }
    await next();
  };
}

export function getAuth(c: Context): AuthVariables {
  return { userId: c.get('userId'), role: c.get('role'), userName: c.get('userName') };
}

export function getStaff(c: Context): StaffAccess {
  return c.get('staff') as StaffAccess;
}

/** Is two-step login being skipped? Only ever true in development/test (config forces it off in production). */
export function mfaSkipped(config: Config): boolean {
  return config.NODE_ENV !== 'production' && config.DEV_SKIP_STAFF_MFA;
}

/** A staff account must have two-step login switched on (unless skipped for local testing). */
async function staffMfaSatisfied(config: Config, db: Db, userId: string): Promise<boolean> {
  if (mfaSkipped(config)) return true;
  return isTotpEnabled(db, userId);
}

/**
 * Load a staff member's live access from the database (role, status, two-step login, permissions).
 * Returns a reason string when access must be refused: 'forbidden' (not active staff) or 'mfa_setup_required'.
 */
export async function loadStaffAccess(config: Config, db: Db, userId: string): Promise<StaffAccess | 'forbidden' | 'mfa_setup_required'> {
  // One statement: the account and its staff-role mark (a developer is a viewer account plus a mark, see services/staffRoles.ts).
  const [user] = await db
    .select({ role: users.role, mark: staffRoleMarks.role, status: users.status, name: users.name, emailVerifiedAt: users.emailVerifiedAt })
    .from(users)
    .leftJoin(staffRoleMarks, eq(staffRoleMarks.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  const role = user ? realRole(user.role, user.mark) : '';
  if (!user || user.status !== 'active' || !isStaffRole(role)) return 'forbidden';
  if (role === 'owner' && !user.emailVerifiedAt) return 'forbidden';
  if (!(await staffMfaSatisfied(config, db, userId))) return 'mfa_setup_required';
  return { userId, role, userName: user.name, permissions: await getRolePermissions(db, role) };
}

/**
 * Requires a valid access token AND an active staff account that may do `permission` (omit it for "any staff").
 * Everything is re-checked in the database on every request (not just in the token), so a demoted, suspended or
 * edited-role staff member loses access immediately.
 * - Not signed in: 401. Not staff, suspended or missing the permission: 403 'forbidden'.
 * - Staff who has not set up two-step login yet: 403 'mfa_setup_required'.
 */
export function requirePermission(config: Config, db: Db, permission?: Permission): MiddlewareHandler {
  const staffCheck: MiddlewareHandler = async (c, next) => {
    const { userId } = getAuth(c);
    const access = await loadStaffAccess(config, db, userId);
    if (access === 'forbidden') return sendError(c, 403, 'forbidden', 'Staff access is required.');
    if (access === 'mfa_setup_required') return sendError(c, 403, 'mfa_setup_required', 'Set up two-step login to use the console.');
    if (permission && !access.permissions.includes(permission)) {
      return sendError(c, 403, 'forbidden', 'You do not have permission to do this.');
    }
    c.set('staff', access);
    await next();
  };
  return every(requireAuth(config, db), staffCheck);
}
