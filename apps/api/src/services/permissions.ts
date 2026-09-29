import { eq } from 'drizzle-orm';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, STAFF_ROLES, isPermission, isStaffRole, type Permission, type StaffRole } from '@casecapture/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { exec } from '../db/tx.js';
import { rolePermissions } from '../db/schema.js';

function clean(values: readonly string[]): Permission[] {
  return PERMISSIONS.filter((p) => values.includes(p));
}

/** What a role may do right now. The owner role always has everything (it cannot be locked out by a bad edit). */
export async function getRolePermissions(conn: Db | DbExecutor, role: string): Promise<Permission[]> {
  if (!isStaffRole(role)) return [];
  if (role === 'owner') return [...PERMISSIONS];
  const [row] = await exec(conn).select({ permissions: rolePermissions.permissions }).from(rolePermissions).where(eq(rolePermissions.role, role)).limit(1);
  return row ? clean(row.permissions.filter(isPermission)) : [...DEFAULT_ROLE_PERMISSIONS[role]];
}

export async function getAllRolePermissions(conn: Db | DbExecutor): Promise<Record<StaffRole, Permission[]>> {
  const rows = await exec(conn).select().from(rolePermissions);
  const stored = new Map(rows.map((r) => [r.role, r.permissions]));
  const out = {} as Record<StaffRole, Permission[]>;
  for (const role of STAFF_ROLES) {
    out[role] = role === 'owner' ? [...PERMISSIONS] : stored.has(role) ? clean(stored.get(role)!) : [...DEFAULT_ROLE_PERMISSIONS[role]];
  }
  return out;
}

export async function setRolePermissions(conn: Db | DbExecutor, role: StaffRole, permissions: readonly Permission[], now: number): Promise<void> {
  const value = clean(permissions);
  await exec(conn)
    .insert(rolePermissions)
    .values({ role, permissions: value, updatedAt: new Date(now) })
    .onConflictDoUpdate({ target: rolePermissions.role, set: { permissions: value, updatedAt: new Date(now) } });
}

/** Idempotent: writes the default permissions of every role that has no row yet (never overwrites the owner's edits). */
export async function seedRolePermissions(db: Db | DbExecutor): Promise<void> {
  for (const role of STAFF_ROLES) {
    await exec(db)
      .insert(rolePermissions)
      .values({ role, permissions: [...DEFAULT_ROLE_PERMISSIONS[role]] })
      .onConflictDoNothing({ target: rolePermissions.role });
  }
}
