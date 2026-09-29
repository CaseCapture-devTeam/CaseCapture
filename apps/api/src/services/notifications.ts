import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { NotificationDto, NotificationType } from '@casecapture/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { notifications } from '../db/schema.js';

export type NotificationRow = typeof notifications.$inferSelect;

function exec(conn: Db | DbExecutor): DbExecutor {
  return conn as DbExecutor;
}

export function toNotificationDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    type: row.type as NotificationType,
    data: (row.data ?? {}) as Record<string, unknown>,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Add an in-app notice. `data` must hold ids, names and amounts only (no free text except an admin's rejection note). */
export async function createNotification(
  conn: Db | DbExecutor,
  userId: string,
  type: NotificationType,
  data: Record<string, unknown>,
  now: number,
): Promise<void> {
  await exec(conn).insert(notifications).values({ userId, type, data, createdAt: new Date(now) });
}

/** The user's unread notices, newest first. */
export async function listUnreadNotifications(conn: Db | DbExecutor, userId: string, limit = 20): Promise<NotificationDto[]> {
  const rows = await exec(conn)
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(limit);
  return rows.map(toNotificationDto);
}

/** Every unread notice plus the most recent read ones, newest first. */
export async function listRecentNotifications(conn: Db | DbExecutor, userId: string, limit = 50): Promise<{ items: NotificationDto[]; unreadCount: number }> {
  const rows = await exec(conn)
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(limit);
  const items = rows.map(toNotificationDto);
  const unread = await exec(conn)
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return { items, unreadCount: unread.length };
}

/** Mark the user's own notices as read (ids that are not theirs are ignored). Returns how many changed. */
export async function markNotificationsRead(conn: Db | DbExecutor, userId: string, ids: string[], now: number): Promise<number> {
  const updated = await exec(conn)
    .update(notifications)
    .set({ readAt: new Date(now) })
    .where(and(eq(notifications.userId, userId), inArray(notifications.id, ids), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return updated.length;
}
