import { eq } from 'drizzle-orm';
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
  const hash = hashToken(token);
  const [row] = await db.select().from(emailVerifications).where(eq(emailVerifications.tokenHash, hash)).limit(1);
  if (!row) return null;
  if (row.usedAt) return null;
  if (row.expiresAt.getTime() < now) return null;

  await db.update(emailVerifications).set({ usedAt: new Date(now) }).where(eq(emailVerifications.id, row.id));
  return row.userId;
}
