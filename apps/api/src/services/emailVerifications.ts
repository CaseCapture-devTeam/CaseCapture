import { and, eq, gte, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { emailVerifications } from '../db/schema.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';

const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export async function createEmailVerification(db: Db, userId: string, now: number): Promise<string> {
  const { token, hash } = generateOpaqueToken();
  await db.insert(emailVerifications).values({
    userId,
    tokenHash: hash,
    expiresAt: new Date(now + VERIFY_TOKEN_TTL_MS),
  });
  return token;
}

/** Validate and single-use-consume a verification token; returns the user id or null if unusable. */
export async function consumeEmailVerification(db: Db, token: string, now: number): Promise<string | null> {
  // One conditional update: only a token that is unused and not expired flips to used, so a token can never work twice.
  const [row] = await db
    .update(emailVerifications)
    .set({ usedAt: new Date(now) })
    .where(and(eq(emailVerifications.tokenHash, hashToken(token)), isNull(emailVerifications.usedAt), gte(emailVerifications.expiresAt, new Date(now))))
    .returning({ userId: emailVerifications.userId });
  return row?.userId ?? null;
}
