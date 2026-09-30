import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { sessions, users } from '../db/schema.js';
import { guardExists, optimistic, RETRY, runAtomic } from '../db/atomic.js';
import { deviceLabelFromUserAgent } from './authEvents.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';
import { ApiError } from '../lib/errors.js';

export const REFRESH_TOKEN_TTL_DAYS = 30;
/** Staff sessions are shorter than dentists' (12 hours instead of 30 days). */
export const STAFF_REFRESH_TOKEN_TTL_HOURS = 12;
export const REFRESH_COOKIE_NAME = 'cc_refresh';

export interface SessionMeta {
  deviceLabel?: string;
  userAgent?: string;
  ip?: string;
}

export interface IssuedSession {
  token: string;
  sessionId: string;
  familyId: string;
  expiresAt: Date;
}

export function refreshTtlMs(staff: boolean): number {
  return staff ? STAFF_REFRESH_TOKEN_TTL_HOURS * 60 * 60 * 1000 : REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
}

function expiryFrom(now: number, staff: boolean): Date {
  return new Date(now + refreshTtlMs(staff));
}

/** Start a brand-new session family (login / register). */
export async function createSessionFamily(db: Db, userId: string, meta: SessionMeta, now: number, staff = false): Promise<IssuedSession> {
  const familyId = crypto.randomUUID();
  const { token, hash } = generateOpaqueToken();
  const expiresAt = expiryFrom(now, staff);
  const [row] = await db
    .insert(sessions)
    .values({
      userId,
      familyId,
      tokenHash: hash,
      deviceLabel: meta.deviceLabel ?? deviceLabelFromUserAgent(meta.userAgent),
      userAgent: meta.userAgent,
      ip: meta.ip,
      expiresAt,
    })
    .returning();
  return { token, sessionId: row.id, familyId, expiresAt };
}

export interface RotatedSession extends IssuedSession {
  userId: string;
}

/**
 * Rotate a refresh token: the presented token is revoked and replaced by a new one in the same family. Reusing an
 * already-revoked token (a sign the token was stolen) revokes the entire family and rejects the request.
 *
 * Two refreshes with the same token at the same moment: the swap is ONE guarded batch ("the token is still unused"),
 * so only one can win; the loser starts again, finds the token used, and is treated as reuse.
 */
export async function rotateSession(db: Db, presentedToken: string, meta: SessionMeta, now: number): Promise<RotatedSession> {
  const hash = hashToken(presentedToken);
  const nowDate = new Date(now);

  return optimistic<RotatedSession>(async () => {
    const [current] = await db.select().from(sessions).where(eq(sessions.tokenHash, hash)).limit(1);
    if (!current) throw new ApiError(401, 'invalid_refresh', 'Refresh token not recognised.');
    if (current.revokedAt) {
      await revokeFamily(db, current.familyId, nowDate);
      throw new ApiError(401, 'refresh_reused', 'This session was already used elsewhere and has been shut down.');
    }
    if (current.expiresAt.getTime() < now) {
      await db.update(sessions).set({ revokedAt: nowDate }).where(and(eq(sessions.id, current.id), isNull(sessions.revokedAt)));
      throw new ApiError(401, 'refresh_expired', 'Session expired, please sign in again.');
    }

    // Staff sessions keep the short lifetime when they rotate.
    const [owner] = await db.select({ role: users.role }).from(users).where(eq(users.id, current.userId)).limit(1);
    const { token, hash: newHash } = generateOpaqueToken();
    const expiresAt = expiryFrom(now, !!owner && owner.role !== 'user');
    const nextId = crypto.randomUUID();

    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${sessions} where ${sessions.id} = ${current.id} and ${sessions.revokedAt} is null`),
      db.update(sessions).set({ revokedAt: nowDate, replacedBy: nextId }).where(eq(sessions.id, current.id)),
      db.insert(sessions).values({
        id: nextId,
        userId: current.userId,
        familyId: current.familyId,
        tokenHash: newHash,
        deviceLabel: current.deviceLabel,
        userAgent: meta.userAgent ?? current.userAgent,
        ip: meta.ip ?? current.ip,
        expiresAt,
        lastUsedAt: nowDate,
      }),
    ]);
    if (!done) return RETRY;
    return { token, sessionId: nextId, familyId: current.familyId, userId: current.userId, expiresAt };
  });
}

/** Sign out one device. Returns the user the session belonged to (for the sign-in history), if it was found. */
export async function revokeSessionByToken(db: Db, presentedToken: string, now: Date): Promise<string | undefined> {
  const hash = hashToken(presentedToken);
  const [row] = await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.tokenHash, hash)).returning({ userId: sessions.userId });
  return row?.userId;
}

export async function revokeFamily(db: Db, familyId: string, now: Date): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(eq(sessions.familyId, familyId));
}

/** The batch statement that signs a person out everywhere. */
export function revokeAllStmt(db: Db, userId: string, now: Date) {
  return db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/** How many devices are still signed in (not revoked), for the audit trail of a "sign out everywhere". */
export async function countSignedInDevices(db: Db, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  return row?.n ?? 0;
}

/** Sign the person out everywhere. Returns how many devices were still signed in. */
export async function revokeAllForUser(db: Db, userId: string, now: Date): Promise<number> {
  const rows = await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return rows.length;
}

/** Devices that are signed in right now (not revoked, not expired), most recently used first. */
export async function listActiveSessions(db: Db, userId: string, now: number) {
  return db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date(now))))
    .orderBy(desc(sessions.lastUsedAt));
}
