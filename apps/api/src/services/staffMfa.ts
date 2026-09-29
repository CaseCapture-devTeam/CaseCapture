import { createHash, randomInt } from 'node:crypto';
import { and, eq, isNull, or, lt } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Db, DbExecutor } from '../db/client.js';
import { exec, runTx } from '../db/tx.js';
import { staffRecoveryCodes, staffTotp } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../lib/totp.js';

const PURPOSE = 'staff-totp';
export const RECOVERY_CODE_COUNT = 10;
const ISSUER = 'CaseCapture';

export async function getTotpRow(conn: Db | DbExecutor, userId: string) {
  const [row] = await exec(conn).select().from(staffTotp).where(eq(staffTotp.userId, userId)).limit(1);
  return row;
}

export async function isTotpEnabled(conn: Db | DbExecutor, userId: string): Promise<boolean> {
  const row = await getTotpRow(conn, userId);
  return !!row?.enabledAt;
}

/**
 * Start (or restart) setup: makes a fresh secret that is not active until the first correct code is confirmed.
 * Refused while two-step login is already on (an owner has to reset it first).
 */
export async function beginTotpSetup(db: Db, config: Config, user: { id: string; email: string }, now: number): Promise<{ secret: string; otpauthUrl: string }> {
  const existing = await getTotpRow(db, user.id);
  if (existing?.enabledAt) throw new ApiError(409, 'mfa_already_enabled', 'Two-step login is already switched on.');
  const secret = generateTotpSecret();
  const secretEnc = encryptSecret(config, PURPOSE, secret);
  await exec(db)
    .insert(staffTotp)
    .values({ userId: user.id, secretEnc, enabledAt: null, lastUsedStep: null, createdAt: new Date(now) })
    .onConflictDoUpdate({ target: staffTotp.userId, set: { secretEnc, enabledAt: null, lastUsedStep: null, createdAt: new Date(now) } });
  return { secret, otpauthUrl: otpauthUrl({ secret, account: user.email, issuer: ISSUER }) };
}

function newRecoveryCode(): string {
  // No 0/O/1/l/i lookalikes; 10 characters from 31 symbols (about 50 bits).
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let raw = '';
  for (let i = 0; i < 10; i++) raw += alphabet[randomInt(alphabet.length)];
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(code.toLowerCase().replace(/[\s-]/g, '')).digest('hex');
}

/** Confirm the first code from the authenticator app: switches two-step login on and returns the 10 recovery codes (once). */
export async function confirmTotpSetup(db: Db, config: Config, userId: string, code: string, now: number): Promise<string[]> {
  const row = await getTotpRow(db, userId);
  if (!row) throw new ApiError(409, 'mfa_not_started', 'Start the setup first.');
  if (row.enabledAt) throw new ApiError(409, 'mfa_already_enabled', 'Two-step login is already switched on.');
  const step = verifyTotp(decryptSecret(config, PURPOSE, row.secretEnc), code, now);
  if (step === null) throw new ApiError(401, 'invalid_mfa_code', 'That code is not correct.');

  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  await runTx(db, async (tx) => {
    const updated = await tx
      .update(staffTotp)
      .set({ enabledAt: new Date(now), lastUsedStep: step })
      .where(and(eq(staffTotp.userId, userId), isNull(staffTotp.enabledAt)))
      .returning({ userId: staffTotp.userId });
    if (updated.length === 0) throw new ApiError(409, 'mfa_already_enabled', 'Two-step login is already switched on.');
    await tx.delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, userId));
    await tx.insert(staffRecoveryCodes).values(codes.map((c) => ({ userId, codeHash: hashRecoveryCode(c), createdAt: new Date(now) })));
  });
  return codes;
}

/** Check a 6-digit code at login. A code (time step) that was already accepted once is refused, so it cannot be replayed. */
export async function verifyLoginCode(db: Db, config: Config, userId: string, code: string, now: number): Promise<boolean> {
  const row = await getTotpRow(db, userId);
  if (!row?.enabledAt) return false;
  const step = verifyTotp(decryptSecret(config, PURPOSE, row.secretEnc), code, now);
  if (step === null) return false;
  const claimed = await exec(db)
    .update(staffTotp)
    .set({ lastUsedStep: step })
    .where(and(eq(staffTotp.userId, userId), or(isNull(staffTotp.lastUsedStep), lt(staffTotp.lastUsedStep, step))))
    .returning({ userId: staffTotp.userId });
  return claimed.length > 0;
}

/** Use up one recovery code. Atomic: the same code can never succeed twice. */
export async function consumeRecoveryCode(db: Db, userId: string, code: string, now: number): Promise<boolean> {
  const used = await exec(db)
    .update(staffRecoveryCodes)
    .set({ usedAt: new Date(now) })
    .where(and(eq(staffRecoveryCodes.userId, userId), eq(staffRecoveryCodes.codeHash, hashRecoveryCode(code)), isNull(staffRecoveryCodes.usedAt)))
    .returning({ id: staffRecoveryCodes.id });
  return used.length > 0;
}

/** Remove two-step login for a person (owner reset after a lost phone, or when they leave the team). */
export async function resetTotp(conn: Db | DbExecutor, userId: string): Promise<void> {
  await exec(conn).delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.userId, userId));
  await exec(conn).delete(staffTotp).where(eq(staffTotp.userId, userId));
}
