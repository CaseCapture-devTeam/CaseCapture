import { eq, sql } from 'drizzle-orm';
import { baseRoleOf, type StaffRole } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { staffRoleMarks, users } from '../db/schema.js';

/**
 * A staff member's REAL role. Most roles are stored in `users.role`; `developer` is stored as a `viewer` account plus a row in `staff_role_marks` (the `users` role CHECK
 * cannot hold it and the table cannot be rebuilt: see migration 0054). The mark only counts on top of a `viewer` account, so a leftover mark can never lift a plain
 * dentist (or any other role) into the console.
 */
export function realRole(baseRole: string, mark: string | null | undefined): string {
  return baseRole === 'viewer' && mark ? mark : baseRole;
}

/** The same rule as SQL, for a query that already has the `users` row as `alias`. */
export function realRoleSql(alias = 'u') {
  return sql.raw(`(case when ${alias}.role = 'viewer' then coalesce((select m.role from staff_role_marks m where m.user_id = ${alias}.id), ${alias}.role) else ${alias}.role end)`);
}

export async function getRealRole(db: Db, userId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ role: users.role, mark: staffRoleMarks.role })
    .from(users)
    .leftJoin(staffRoleMarks, eq(staffRoleMarks.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  return row ? realRole(row.role, row.mark) : undefined;
}

/**
 * The batch statements that make `role` the staff role of `userId` in `staff_role_marks`: a marked role (developer) writes the mark, every other role (or `user`)
 * clears it. Put them in the SAME batch as the `users.role` update (and after the insert of a new account).
 */
export function roleMarkStmts(db: Db, userId: string, role: StaffRole | 'user', at: number) {
  if (role === 'developer') {
    return [
      db
        .insert(staffRoleMarks)
        .values({ userId, role, createdAt: new Date(at) })
        .onConflictDoUpdate({ target: staffRoleMarks.userId, set: { role } }),
    ] as const;
  }
  return [db.delete(staffRoleMarks).where(eq(staffRoleMarks.userId, userId))] as const;
}

/** What `users.role` must hold for this staff role (a developer sits on a viewer account). */
export const storedRole = (role: StaffRole | 'user') => baseRoleOf(role);
