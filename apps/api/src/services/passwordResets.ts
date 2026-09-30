import { and, eq, gte, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { passwordResets } from '../db/schema.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export async function createPasswordReset(db: Db, userId: string, now: number): Promise<string> {
  const { token, hash } = generateOpaqueToken();
  await db.insert(passwordResets).values({
    userId,
    tokenHash: hash,
    expiresAt: new Date(now + RESET_TOKEN_TTL_MS),
  });
  return token;
}

export interface ConsumedReset {
  userId: string;
}

/** Validate and single-use-consume a reset token, or return null if unusable. */
export async function consumePasswordReset(db: Db, token: string, now: number): Promise<ConsumedReset | null> {
  // One conditional update: only a token that is unused and not expired flips to used, so a token can never work twice.
  const [row] = await db
    .update(passwordResets)
    .set({ usedAt: new Date(now) })
    .where(and(eq(passwordResets.tokenHash, hashToken(token)), isNull(passwordResets.usedAt), gte(passwordResets.expiresAt, new Date(now))))
    .returning({ userId: passwordResets.userId });
  return row ? { userId: row.userId } : null;
}
