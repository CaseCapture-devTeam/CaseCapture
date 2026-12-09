import { Hono } from 'hono';
import {
  DEFAULT_ROLE_PERMISSIONS,
  OWNER_ONLY_PERMISSIONS,
  PERMISSIONS,
  inviteSchema,
  promoteSchema,
  roleChangeSchema,
  rolesPutSchema,
  type Permission,
  type RolesResponse,
  type StaffRole,
} from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { getStaff, requirePermission } from '../lib/authMiddleware.js';
import { ApiError } from '../lib/errors.js';
import { parseJsonBody } from '../lib/validate.js';
import { auditCtx, auditStmt } from '../services/audit.js';
import { getAllRolePermissions, setRolePermissionsStmt } from '../services/permissions.js';
import { changeStaffRole, inviteStaff, listTeam, promoteToStaff, resetStaffMfa, revokeInvite } from '../services/team.js';
import { uuidParam } from './adminHelpers.js';

/** Team: staff, invitations, roles and what each role may do. */
export function createAdminTeamRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db, now } = deps;
  const perm = (p: Parameters<typeof requirePermission>[2]) => requirePermission(deps.config, db, p);
  const ctxOf = (c: Parameters<typeof getStaff>[0]) => auditCtx(c, getStaff(c).userId, now());
  const actorOf = (c: Parameters<typeof getStaff>[0]) => ({ id: getStaff(c).userId, name: getStaff(c).userName, role: getStaff(c).role });

  app.get('/admin/team', perm('team.manage'), async (c) => c.json(await listTeam(db, now())));

  app.post('/admin/team/invite', perm('team.manage'), async (c) => {
    const input = await parseJsonBody(c, inviteSchema);
    return c.json({ invite: await inviteStaff(deps, ctxOf(c), actorOf(c), input) }, 201);
  });

  // Give an existing dentist account a console role at once (the owner found them with the dentist search).
  app.post('/admin/team/promote', perm('team.manage'), async (c) => {
    const input = await parseJsonBody(c, promoteSchema);
    return c.json({ member: await promoteToStaff(deps, ctxOf(c), actorOf(c), input) });
  });

  // "invites/:id" has two segments after /team, so it can never be mistaken for a user id below.
  app.delete('/admin/team/invites/:id', perm('team.manage'), async (c) => {
    await revokeInvite(db, ctxOf(c), actorOf(c), uuidParam(c, 'id', 'Invitation'));
    return c.body(null, 204);
  });

  app.patch('/admin/team/:userId', perm('team.manage'), async (c) => {
    const { role } = await parseJsonBody(c, roleChangeSchema);
    return c.json({ member: await changeStaffRole(db, ctxOf(c), actorOf(c), uuidParam(c, 'userId', 'Team member'), role) });
  });

  // Removing someone from the team turns them back into a plain account (they keep their dentist data).
  app.delete('/admin/team/:userId', perm('team.manage'), async (c) => {
    await changeStaffRole(db, ctxOf(c), actorOf(c), uuidParam(c, 'userId', 'Team member'), 'user');
    return c.body(null, 204);
  });

  // A colleague lost their phone: switch off their two-step login so they can set it up again.
  app.post('/admin/team/:userId/reset-mfa', perm('team.manage'), async (c) => {
    await resetStaffMfa(db, ctxOf(c), actorOf(c), uuidParam(c, 'userId', 'Team member'));
    return c.json({ ok: true });
  });

  // ---- roles
  const rolesResponse = async (): Promise<RolesResponse> => ({
    roles: await getAllRolePermissions(db),
    defaults: Object.fromEntries(Object.entries(DEFAULT_ROLE_PERMISSIONS).map(([role, p]) => [role, [...p]])) as Record<StaffRole, Permission[]>,
    permissions: [...PERMISSIONS],
  });

  app.get('/admin/roles', perm('team.manage'), async (c) => c.json(await rolesResponse()));

  app.put('/admin/roles', perm('team.manage'), async (c) => {
    if (getStaff(c).role !== 'owner') throw new ApiError(403, 'owner_required', 'Only an owner can change what roles may do.');
    const { roles } = await parseJsonBody(c, rolesPutSchema);
    // Nobody but the owner may ever hold the team and account-deletion permissions.
    const fields = Object.entries(roles).flatMap(([role, list]) => (list ?? []).filter((p) => OWNER_ONLY_PERMISSIONS.includes(p)).map(() => ({ path: `roles.${role}`, code: 'permission_owner_only' })));
    if (fields.length > 0) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', fields);

    const ctx = ctxOf(c);
    // One atomic batch: every role change and the audit row (before/after computed from the request).
    const before = await getAllRolePermissions(db);
    const entries = Object.entries(roles) as [Exclude<StaffRole, 'owner'>, Permission[]][];
    const changed = Object.keys(roles) as StaffRole[];
    const after = { ...before };
    for (const [role, list] of entries) after[role] = PERMISSIONS.filter((p) => list.includes(p));
    await db.batch([
      ...entries.map(([role, list]) => setRolePermissionsStmt(db, role, list, ctx.now)),
      auditStmt(
        db,
        ctx,
        'roles.update',
        { type: 'roles', id: '*' },
        Object.fromEntries(changed.map((r) => [r, before[r]])),
        Object.fromEntries(changed.map((r) => [r, after[r]])),
      ),
    ] as unknown as Parameters<typeof db.batch>[0]);
    return c.json(await rolesResponse());
  });

  return app;
}
