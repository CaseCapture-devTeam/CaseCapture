// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } from '@casecapture/shared';
import { EDITABLE_ROLES, changedRoles, isDefaultRole, permKey, resetRole, sortPermissions, togglePermission, type RoleMatrix } from './rolesLogic';

const defaults = Object.fromEntries(EDITABLE_ROLES.map((r) => [r, sortPermissions(DEFAULT_ROLE_PERMISSIONS[r])])) as RoleMatrix;

describe('roles matrix', () => {
  it('the owner is not editable and the built-in roles are', () => {
    expect(EDITABLE_ROLES).toEqual(['manager', 'payments', 'support', 'content', 'marketing', 'developer', 'viewer']);
  });
  it('ticks and unticks a permission, keeping the standard order', () => {
    const on = togglePermission(defaults, 'support', 'plans.edit');
    expect(on.support).toContain('plans.edit');
    expect(on.support).toEqual(sortPermissions(on.support));
    const off = togglePermission(on, 'support', 'plans.edit');
    expect(off.support).toEqual(defaults.support);
  });
  it('never gives the team or account-deletion permissions to another role', () => {
    expect(togglePermission(defaults, 'manager', 'team.manage')).toBe(defaults);
    expect(togglePermission(defaults, 'viewer', 'users.delete')).toBe(defaults);
  });
  it('finds only the roles that changed, for a partial save', () => {
    const edited = togglePermission(togglePermission(defaults, 'viewer', 'plans.edit'), 'payments', 'audit.view');
    const changed = changedRoles(edited, defaults);
    expect(Object.keys(changed).sort()).toEqual(['payments', 'viewer']);
    expect(changedRoles(defaults, defaults)).toEqual({});
  });
  it('puts one role back to its defaults', () => {
    const edited = togglePermission(defaults, 'viewer', 'plans.edit');
    expect(isDefaultRole(edited, defaults, 'viewer')).toBe(false);
    expect(isDefaultRole(resetRole(edited, defaults, 'viewer'), defaults, 'viewer')).toBe(true);
  });
  it('turns a permission code into a translation key part', () => {
    expect(permKey('users.grant_plan')).toBe('users_grant_plan');
    expect(PERMISSIONS.every((p) => !permKey(p).includes('.'))).toBe(true);
  });
});
