import { and, eq, isNull, sql } from 'drizzle-orm';
import { maskEmail } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import type { Db } from '../db/client.js';
import { guardExists, guardMissing, isUniqueViolation, optimistic, RETRY, runAtomic, selectBatch, type BatchItem } from '../db/atomic.js';
import { emailChanges, emailVerifications, passwordResets, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { getDummyHash, verifyPassword } from '../lib/password.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';
import { shell } from './billingEmails.js';
import { linkEmail } from './mailer.js';
import { shareRewardOnConfirmStmts } from './referrals.js';
import { shareJoinedNoticeStmt } from './shareSignups.js';

/** How long the link in the confirmation mail works. */
const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60 * 1000;

/** Batch guard: no other account uses this address. Compared in lower case, like the unique index on e-mail. */
export const emailIsFree = (db: Db, email: string, exceptUserId: string) =>
  guardMissing(db, sql`select 1 from ${users} where lower(${users.email}) = ${email} and ${users.id} <> ${exceptUserId}`);

/**
 * When an account moves to another address, every link that was sent to the OLD address stops working: a pending "change my e-mail",
 * a password-reset link and a verification link. One statement each, to ride in the same batch as the change itself.
 */
export function closeOpenLinksStmts(db: Db, userId: string, now: number): BatchItem<'sqlite'>[] {
  const usedAt = new Date(now);
  return [
    db.update(emailChanges).set({ usedAt }).where(and(eq(emailChanges.userId, userId), isNull(emailChanges.usedAt))),
    db.update(passwordResets).set({ usedAt }).where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt))),
    db.update(emailVerifications).set({ usedAt }).where(and(eq(emailVerifications.userId, userId), isNull(emailVerifications.usedAt))),
  ];
}

function noticeToOldAddress(newEmail: string, appUrl: string) {
  const masked = maskEmail(newEmail);
  const en = [
    `Someone asked to move your CaseCapture account to a new e-mail address: ${masked}.`,
    'Nothing has changed yet. The address changes only if the link we sent to the new address is opened within 24 hours.',
    `If this was not you, change your password now (${appUrl}/forgot-password) and the request will not matter.`,
  ];
  const ar = [
    `طلب أحدهم نقل حسابك في CaseCapture إلى بريد إلكتروني جديد: ${masked}.`,
    'لم يتغير شيء حتى الآن. يتغير البريد فقط إذا فتح الرابط الذي أرسلناه إلى البريد الجديد خلال 24 ساعة.',
    `إذا لم تكن أنت، غير كلمة المرور الآن (${appUrl}/forgot-password) ولن يكون للطلب أي أثر.`,
  ];
  return { subject: 'Your CaseCapture e-mail change request / طلب تغيير بريدك الإلكتروني', ...shell({ en, ar }) };
}

/**
 * "Change my e-mail": checks the password, then (unless the address belongs to another account) records the request and mails the confirmation link to the NEW
 * address and a plain notice to the OLD one. The caller learns nothing about which of those happened: an address that is already taken looks exactly like a
 * success, so this can never be used to find out who has an account. Two database calls when it writes (one read of everything, one batch), one when it does not.
 */
export async function requestEmailChange(
  deps: Pick<AppDeps, 'db' | 'mailer' | 'config'>,
  userId: string,
  input: { newEmail: string; password: string },
  now: number,
): Promise<void> {
  const { db, mailer, config } = deps;
  const newEmail = input.newEmail;
  const [meRows, takenRows] = await selectBatch(db, [
    sql`select id, email, password_hash from users where id = ${userId}`,
    sql`select 1 as taken from users where lower(email) = ${newEmail} and id <> ${userId} limit 1`,
  ]);
  const me = meRows?.[0] as { id: string; email: string; password_hash: string } | undefined;
  const valid = await verifyPassword(me?.password_hash ?? (await getDummyHash()), input.password);
  // 403, not 401: a 401 makes the app think its session ended, refresh it and send the request again, which would use up two of the three tries.
  if (!me || !valid) throw new ApiError(403, 'invalid_credentials', 'Incorrect password.');
  if (me.email.toLowerCase() === newEmail) throw new ApiError(422, 'email_unchanged', 'This is already your e-mail.');
  const adminEmails = (config.ADMIN_EMAIL ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (adminEmails.includes(me.email.toLowerCase())) throw new ApiError(422, 'reserved_email', 'A configured owner e-mail cannot be changed.');
  if ((takenRows?.length ?? 0) > 0) return;

  const { token, hash } = generateOpaqueToken();
  const written = await runAtomic(db, [
    guardExists(db, sql`select 1 from ${users} where ${users.id} = ${userId}`),
    emailIsFree(db, newEmail, userId),
    // An older, still open request of this dentist is replaced by this one.
    db.delete(emailChanges).where(and(eq(emailChanges.userId, userId), isNull(emailChanges.usedAt))),
    db.insert(emailChanges).values({ userId, newEmail, tokenHash: hash, expiresAt: new Date(now + EMAIL_CHANGE_TTL_MS), createdAt: new Date(now) }),
  ]);
  // The address was taken (or the account removed) between the read and the write: the same silent answer.
  if (!written) return;

  await mailer.send({
    to: newEmail,
    ...linkEmail({
      subject: 'Confirm your new CaseCapture email / تأكيد بريدك الإلكتروني الجديد',
      introEn: 'You asked to use this address for your CaseCapture account. Your email changes only when you open this link (valid for 24 hours):',
      introAr: 'طلبت استخدام هذا البريد لحسابك في CaseCapture. لن يتغير بريدك إلا عند فتح هذا الرابط (صالح لمدة 24 ساعة):',
      url: `${config.APP_URL}/confirm-email?token=${token}`,
      ctaEn: 'Confirm new email',
      ctaAr: 'تأكيد البريد الجديد',
    }),
  });
  // The notice to the old address is a courtesy: it must never fail a request whose confirmation mail already left.
  try {
    await mailer.send({ to: me.email, ...noticeToOldAddress(newEmail, config.APP_URL) });
  } catch (err) {
    console.error('[email-change] could not send the notice to the old address:', err instanceof Error ? err.name : 'unknown error');
  }
}

/**
 * Opening the confirmation link: the account's address becomes the requested one, in one guarded batch. The new address counts as verified (the mail reached it).
 * Throws 400 `invalid_token` (unknown, used or expired) or 409 `email_taken` (someone took the address in the meantime).
 */
export async function confirmEmailChange(db: Db, token: string, now: number): Promise<{ userId: string; email: string }> {
  const tokenHash = hashToken(token);
  return optimistic(async () => {
    const [rows] = await selectBatch(db, [
      sql`select c.id, c.user_id, c.new_email, c.used_at, c.expires_at,
        exists (select 1 from users o where lower(o.email) = c.new_email and o.id <> c.user_id) as taken,
        exists (select 1 from users u where u.id = c.user_id and u.email_verified_at is null and u.signup_share_owner is not null) as share_first
        from email_changes c where c.token_hash = ${tokenHash}`,
    ]);
    const row = rows?.[0] as { id: string; user_id: string; new_email: string; used_at: number | null; expires_at: number; taken: number; share_first: number } | undefined;
    if (!row || row.used_at !== null || row.expires_at < now) throw new ApiError(400, 'invalid_token', 'This link is invalid, used, or expired.');
    if (row.taken) throw new ApiError(409, 'email_taken', 'This e-mail address is already used by another account.');

    // A colleague from a shared case confirmed for the FIRST time by this link: the sharer's free cases, when the trigger already happened (after the update).
    const reward = Number(row.share_first) > 0 ? await shareRewardOnConfirmStmts(db, row.user_id, now) : [];
    let done: boolean;
    try {
      done = await runAtomic(db, [
        guardExists(db, sql`select 1 from ${emailChanges} where ${emailChanges.id} = ${row.id} and ${emailChanges.usedAt} is null and ${emailChanges.expiresAt} >= ${now}`),
        emailIsFree(db, row.new_email, row.user_id),
        // An account that came in through a shared case and was not confirmed yet is confirmed by this link: the sharer's notice must read it BEFORE the update below.
        shareJoinedNoticeStmt(db, row.user_id, now),
        db.update(users).set({ email: row.new_email, emailVerifiedAt: new Date(now), updatedAt: new Date(now) }).where(eq(users.id, row.user_id)),
        ...reward,
        ...closeOpenLinksStmts(db, row.user_id, now),
      ]);
    } catch (err) {
      // Someone took the address between our check and the write; the unique index on e-mail caught it. Look again.
      if (!isUniqueViolation(err)) throw err;
      done = false;
    }
    return done ? { userId: row.user_id, email: row.new_email } : RETRY;
  });
}
