import { OWNER_ONLY_PERMISSIONS, PERMISSIONS, STAFF_ROLES, type Permission, type StaffRole } from '@casecapture/shared';

/** Pure helpers for the roles × permissions matrix (Team → Roles). */

/** Roles whose permissions the owner can change (the owner role always has everything). */
export const EDITABLE_ROLES = STAFF_ROLES.filter((r): r is Exclude<StaffRole, 'owner'> => r !== 'owner');
export type EditableRole = (typeof EDITABLE_ROLES)[number];
export type RoleMatrix = Record<EditableRole, Permission[]>;

/** Keep the permissions in their standard order (so two lists with the same members compare equal). */
export const sortPermissions = (list: readonly Permission[]): Permission[] => PERMISSIONS.filter((p) => list.includes(p));

export const isOwnerOnly = (p: Permission): boolean => OWNER_ONLY_PERMISSIONS.includes(p);

/** Tick or untick one permission for one role. Owner-only permissions can never be ticked for another role. */
export function togglePermission(matrix: RoleMatrix, role: EditableRole, permission: Permission): RoleMatrix {
  if (isOwnerOnly(permission)) return matrix;
  const has = matrix[role].includes(permission);
  const next = has ? matrix[role].filter((p) => p !== permission) : sortPermissions([...matrix[role], permission]);
  return { ...matrix, [role]: next };
}

/** Put one role back to its built-in permissions. */
export function resetRole(matrix: RoleMatrix, defaults: RoleMatrix, role: EditableRole): RoleMatrix {
  return { ...matrix, [role]: sortPermissions(defaults[role]) };
}

/** Only the roles that differ from what the server has (the server takes a partial update). */
export function changedRoles(matrix: RoleMatrix, saved: RoleMatrix): Partial<RoleMatrix> {
  const out: Partial<RoleMatrix> = {};
  for (const role of EDITABLE_ROLES) {
    if (sortPermissions(matrix[role]).join() !== sortPermissions(saved[role]).join()) out[role] = sortPermissions(matrix[role]);
  }
  return out;
}

export const isDefaultRole = (matrix: RoleMatrix, defaults: RoleMatrix, role: EditableRole): boolean => sortPermissions(matrix[role]).join() === sortPermissions(defaults[role]).join();

/** The permission code as an i18n key part: "users.grant_plan" → "users_grant_plan". */
export const permKey = (p: string): string => p.replace(/\./g, '_');
