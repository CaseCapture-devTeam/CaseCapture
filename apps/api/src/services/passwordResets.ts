import { eq } from 'drizzle-orm';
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
  const hash = hashToken(token);
  const [row] = await db.select().from(passwordResets).where(eq(passwordResets.tokenHash, hash)).limit(1);
  if (!row) return null;
  if (row.usedAt) return null;
  if (row.expiresAt.getTime() < now) return null;

  await db.update(passwordResets).set({ usedAt: new Date(now) }).where(eq(passwordResets.id, row.id));
  return { userId: row.userId };
}
