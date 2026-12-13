import { createHash } from 'node:crypto';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AuditAction, AuditRowDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { adminAuditLog, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { clientIp } from '../lib/rateLimit.js';

/** Who did it, from where and when. Built once per request from the login and the HTTP request. */
export interface AuditCtx {
  actorId: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** ms epoch. */
  now: number;
}

export interface AuditTarget {
  type: string;
  id: string;
}

export function auditCtx(c: Context, actorId: string, now: number): AuditCtx {
  return { actorId, ip: clientIp(c), userAgent: c.req.header('user-agent') ?? null, now };
}

/** sha256 of a lower-cased email: lets the audit trail say "this account" after the account (and its email) is deleted. */
export function emailHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/**
 * The statement that records one staff action. Put it INSIDE the same `runAtomic` batch as the change it describes,
 * so the row exists if and only if the change happened. `before`/`after` are small snapshots of what changed;
 * `meta` holds reasons and amounts.
 */
export function auditStmt(
  db: Db,
  ctx: AuditCtx,
  action: AuditAction,
  target: AuditTarget,
  before?: unknown,
  after?: unknown,
  meta?: Record<string, unknown>,
) {
  return db.insert(adminAuditLog).values({
    actorId: ctx.actorId,
    action,
    targetType: target.type,
    targetId: target.id,
    before: before === undefined ? null : before,
    after: after === undefined ? null : after,
    data: meta ?? {},
    ip: ctx.ip ?? null,
    userAgent: ctx.userAgent ?? null,
    createdAt: new Date(ctx.now),
  });
}

/** Record one staff action on its own (when there is no other write to keep it atomic with). */
export async function audit(
  db: Db,
  ctx: AuditCtx,
  action: AuditAction,
  target: AuditTarget,
  before?: unknown,
  after?: unknown,
  meta?: Record<string, unknown>,
): Promise<void> {
  await auditStmt(db, ctx, action, target, before, after, meta);
}

// ---------------------------------------------------------------- reading

export interface AuditFilter {
  actor?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  from?: Date;
  to?: Date;
  cursor?: string;
  limit?: number;
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString('base64url');
}

function decodeCursor(cursor: string): { at: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && !Number.isNaN(Date.parse(parsed[0])) && typeof parsed[1] === 'string' && /^[0-9a-f-]{36}$/i.test(parsed[1])) {
      return { at: parsed[0], id: parsed[1] };
    }
  } catch {
    // fall through
  }
  throw new ApiError(422, 'invalid_cursor', 'The cursor is not valid.');
}

function toDto(row: { log: typeof adminAuditLog.$inferSelect; actorName: string | null; actorEmail: string | null }): AuditRowDto {
  const { log } = row;
  return {
    id: log.id,
    actor: log.actorId ? { id: log.actorId, name: row.actorName ?? '', email: row.actorEmail ?? '' } : null,
    action: log.action,
    targetType: log.targetType,
    targetId: log.targetId,
    before: log.before,
    after: log.after,
    data: log.data,
    ip: log.ip,
    userAgent: log.userAgent,
    createdAt: log.createdAt.toISOString(),
  };
}

/** Newest first, keyset-paginated by (created_at, id). `limit` is capped at 200 (CSV export uses up to 5000, unpaged). */
export async function listAudit(db: Db, filter: AuditFilter, maxLimit = 200): Promise<{ items: AuditRowDto[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), maxLimit);
  const conditions = [];
  if (filter.actor) conditions.push(eq(adminAuditLog.actorId, filter.actor));
  if (filter.action) conditions.push(eq(adminAuditLog.action, filter.action));
  if (filter.targetType) conditions.push(eq(adminAuditLog.targetType, filter.targetType));
  if (filter.targetId) conditions.push(eq(adminAuditLog.targetId, filter.targetId));
  if (filter.from) conditions.push(gte(adminAuditLog.createdAt, filter.from));
  if (filter.to) conditions.push(lte(adminAuditLog.createdAt, filter.to));
  if (filter.cursor) {
    const c = decodeCursor(filter.cursor);
    conditions.push(sql`(${adminAuditLog.createdAt}, ${adminAuditLog.id}) < (${Date.parse(c.at)}, ${c.id})`);
  }
  const rows = await db
    .select({ log: adminAuditLog, actorName: users.name, actorEmail: users.email })
    .from(adminAuditLog)
    .leftJoin(users, eq(adminAuditLog.actorId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(adminAuditLog.createdAt), desc(adminAuditLog.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return { items: page.map(toDto), nextCursor: rows.length > limit && last ? encodeCursor(last.log.createdAt, last.log.id) : null };
}
