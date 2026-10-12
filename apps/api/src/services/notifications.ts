import { and, desc, eq, inArray, isNull, lte } from 'drizzle-orm';
import type { NotificationDto, NotificationType } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { notifications } from '../db/schema.js';
import { emitNudge } from './live.js';

export type NotificationRow = typeof notifications.$inferSelect;

export function toNotificationDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    type: row.type as NotificationType,
    data: (row.data ?? {}) as Record<string, unknown>,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The statement that adds an in-app notice. `data` must hold ids, names and amounts only (no free text except an admin's rejection note). */
export function notificationStmt(conn: Db, userId: string, type: NotificationType, data: Record<string, unknown>, now: number) {
  // Live line: the recipient's devices learn of it once the request has answered (a nudge for a statement that does not run is only an extra look).
  emitNudge(userId, 'bell');
  return conn.insert(notifications).values({ userId, type, data, createdAt: new Date(now) });
}

/** Add an in-app notice on its own. */
export async function createNotification(conn: Db, userId: string, type: NotificationType, data: Record<string, unknown>, now: number): Promise<void> {
  await notificationStmt(conn, userId, type, data, now);
}

/** The user's unread notices, newest first. */
export async function listUnreadNotifications(conn: Db, userId: string, limit = 20): Promise<NotificationDto[]> {
  const rows = await conn
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(limit);
  return rows.map(toNotificationDto);
}

/** Every unread notice plus the most recent read ones, newest first. */
export async function listRecentNotifications(conn: Db, userId: string, limit = 50): Promise<{ items: NotificationDto[]; unreadCount: number }> {
  const rows = await conn
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(limit);
  const items = rows.map(toNotificationDto);
  const unread = await conn
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return { items, unreadCount: unread.length };
}

/** Mark the user's own notices as read (ids that are not theirs are ignored). Returns how many changed. */
export async function markNotificationsRead(conn: Db, userId: string, ids: string[], now: number): Promise<number> {
  const updated = await conn
    .update(notifications)
    .set({ readAt: new Date(now) })
    .where(and(eq(notifications.userId, userId), inArray(notifications.id, ids), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  if (updated.length > 0) emitNudge(userId, 'bell');
  return updated.length;
}

/** Mark every unread notice of the user created at or before `upTo` (ms) as read, in one statement. Returns how many changed. */
export async function markAllNotificationsRead(conn: Db, userId: string, upTo: number, now: number): Promise<number> {
  const updated = await conn
    .update(notifications)
    .set({ readAt: new Date(now) })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), lte(notifications.createdAt, new Date(upTo))))
    .returning({ id: notifications.id });
  if (updated.length > 0) emitNudge(userId, 'bell');
  return updated.length;
}
