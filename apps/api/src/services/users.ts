import { eq, sql } from 'drizzle-orm';
import type { SQLiteUpdateSetSource } from 'drizzle-orm/sqlite-core';
import type { ClinicType, Governorate, ProfileFields, ProfileInput, Role } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { isGuardFailure, isUniqueViolation, queryRows, type BatchItem } from '../db/atomic.js';
import { users } from '../db/schema.js';
import { noticePushStmt, emitProbe } from './pushNotify.js';
import { newUniqueCode, referralRewardOnRegisterStmts, shareRewardOnConfirmStmts } from './referrals.js';
import { emitNudge } from './live.js';
import { attributeShareStmt, shareJoinedNoticeStmt } from './shareSignups.js';

export type UserRow = typeof users.$inferSelect;

export interface UserDto extends ProfileFields {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  emailVerified: boolean;
  createdAt: string;
  /** When this dentist's Google Drive backup was last confirmed (ISO), or null. A hint for other devices, never a token. */
  driveConnectedAt: string | null;
  /** The Google e-mail the backup uses (a hint so a second device picks the same account), or null. */
  driveAccountHint: string | null;
}

export function toUserDto(user: UserRow): UserDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role as Role,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt.toISOString(),
    driveConnectedAt: user.driveConnectedAt ? user.driveConnectedAt.toISOString() : null,
    driveAccountHint: user.driveAccountHint ?? null,
    governorate: user.governorate as Governorate | null,
    city: user.city,
    mainSpecialty: user.mainSpecialty,
    clinicType: user.clinicType as ClinicType | null,
    marketingOptIn: user.marketingOptIn,
  };
}

export async function findUserByEmail(db: Db, email: string): Promise<UserRow | undefined> {
  const rows = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
    .limit(1);
  return rows[0];
}

export async function findUserByPhone(db: Db, phone: string): Promise<UserRow | undefined> {
  const rows = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return rows[0];
}

export async function findUserById(db: Db, id: string): Promise<UserRow | undefined> {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0];
}

export interface CreateUserInput {
  name: string;
  email: string;
  phone: string;
  passwordHash: string;
  role: Role;
  /** The dentist who invited this one (already checked by the caller); null when nobody did. */
  referredBy?: string | null;
  /** Where the dentist first met us ('share' = a shared case link, 'file' = an exported file); null when unknown. */
  signupSource?: 'share' | 'file' | 'invite_step' | 'team' | 'portfolio' | null;
  /** The anonymous visit id the browser carried from a shared-case page (already checked against SHARE_VISITOR_RE); null when none. */
  visitor?: string | null;
  /** The public id of the shared link whose sign-up button was tapped (already checked against SHARE_ID_RE); with `visitor` it credits the dentist who shared it (see shareSignups.ts). */
  shareFrom?: string | null;
}

/**
 * Create the account. A dentist who signed up with a valid invite code is linked to the inviter (`referred_by`). When the owner
 * pays the invite reward ON SIGN-UP, the reward statements go into the SAME batch as the insert (see `referralRewardOnRegisterStmts`),
 * so the account and the reward are written together or not at all. The reward must never get in the way of registering: when its
 * settings guards keep tripping (the owner is saving settings at that very moment) the account is created without it.
 */
export async function createUser(db: Db, input: CreateUserInput, now: number = Date.now()): Promise<UserRow> {
  const inviterId = input.role === 'user' ? (input.referredBy ?? null) : null;
  let rewardTries = 0;
  for (let attempt = 0; ; attempt++) {
    const values = {
      id: crypto.randomUUID(),
      name: input.name,
      email: input.email,
      phone: input.phone,
      passwordHash: input.passwordHash,
      role: input.role,
      // Dentists get their invite code right away (older accounts get one on first use).
      referralCode: input.role === 'user' ? await newUniqueCode(db) : null,
      referredBy: inviterId,
      signupSource: input.signupSource ?? null,
      signupVisitor: input.role === 'user' ? (input.visitor ?? null) : null,
      // Marketing email is opt-in: a new account starts UNTICKED, with no recorded choice. (The column's own default is still true, so this
      // must be explicit; eligibility also needs a recorded choice time, so an account made any other way is never emailed.)
      marketingOptIn: false,
      marketingOptInAt: null,
    };
    try {
      const reward = inviterId && rewardTries < 5 ? await referralRewardOnRegisterStmts(db, values.id, inviterId, now) : [];
      // A browser that came from a shared page: its visit row(s) get this account in the SAME batch (only rows not linked yet, so an
      // earlier link is never overwritten). No visitor = no extra statement and the plain single insert below.
      const linkVisit: BatchItem<'sqlite'>[] = values.signupVisitor
        ? [
            db.run(sql`update share_visits set signup_user_id = ${values.id} where visitor = ${values.signupVisitor} and signup_user_id is null`),
            // ... and the dentist who shared that link is credited (only when the sign-up carried the link's id as well; every condition is in the statement).
            ...(input.shareFrom ? [attributeShareStmt(db, { userId: values.id, shareId: input.shareFrom, visitor: values.signupVisitor, now })] : []),
          ]
        : [];
      if (reward.length === 0 && linkVisit.length === 0) {
        const [row] = await db.insert(users).values(values).returning();
        return row!;
      }
      // An invite reward paid on sign-up also tells the INVITER's phone (the new account has none yet): the probe rides in the same batch, see pushNotify.ts.
      const buzz = reward.length > 0 && inviterId ? [noticePushStmt(db, { now, recipient: inviterId, types: ['referral_reward'] })] : [];
      const items: BatchItem<'sqlite'>[] = [db.insert(users).values(values), ...linkVisit, ...reward, ...buzz];
      const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
      if (buzz.length > 0) emitProbe(raw[raw.length - 1]);
      // Read the row back: a batch on Cloudflare D1 returns raw results, not mapped rows.
      const [row] = await db.select().from(users).where(eq(users.id, values.id)).limit(1);
      return row!;
    } catch (err) {
      // The owner saved the invite/credit settings between our read and the write: nothing was written, read them again.
      if (isGuardFailure(err) && attempt < 12) {
        rewardTries++;
        continue;
      }
      // Two sign-ups drew the same code at the same moment: draw again.
      if (attempt < 12 && isUniqueViolation(err, 'users.referral_code')) continue;
      throw err;
    }
  }
}

export async function setPasswordHash(db: Db, userId: string, passwordHash: string, now: Date): Promise<void> {
  await db.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, userId));
}

/**
 * The e-mail is confirmed. A dentist who came in through somebody's shared case also makes that sharer's count go up (it counts confirmed accounts only) and, at
 * most once an hour per sharer, a bell notice and a phone notice appear for the sharer: the notice, the confirmation and the phone probe are ONE batch. Everybody
 * else (and a repeat confirmation) takes the plain single update.
 */
export async function markEmailVerified(db: Db, userId: string, now: Date): Promise<void> {
  const at = now.getTime();
  const [pre] = await queryRows<{ owner: string | null; verified: unknown }>(db, sql`select signup_share_owner as owner, email_verified_at as verified from users where id = ${userId}`);
  const owner = pre?.owner ?? null;
  if (owner && (pre?.verified === null || pre?.verified === undefined)) {
    // The sharer's free cases, when the owner's trigger already happened to this colleague (see `shareRewardOnConfirmStmts`): in the SAME batch, after the
    // confirmation. A settings save in between trips its guard and rolls everything back; we then build it again. After 4 such races in a row (the owner
    // saving settings over and over) the confirmation goes through without it, because confirming the e-mail must never fail over a reward.
    for (let attempt = 0; ; attempt++) {
      const reward = attempt < 4 ? await shareRewardOnConfirmStmts(db, userId, at) : [];
      const items: BatchItem<'sqlite'>[] = [
        shareJoinedNoticeStmt(db, userId, at),
        db.update(users).set({ emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, userId)),
        ...reward,
        noticePushStmt(db, { now: at, recipient: owner, types: ['share_signup', 'referral_reward'] }),
      ];
      try {
        const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
        emitProbe(raw[raw.length - 1]);
        break;
      } catch (err) {
        if (isGuardFailure(err) && attempt < 4) continue;
        throw err;
      }
    }
    // The sharer's open devices look at the bell and the card now (the count is part of the licence card).
    emitNudge(owner, 'bell');
    emitNudge(owner, 'licence');
  } else {
    await db.update(users).set({ emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, userId));
  }
  emitNudge(userId, 'profile');
}

export async function touchLastLogin(db: Db, userId: string, now: Date): Promise<void> {
  await db.update(users).set({ lastLoginAt: now, updatedAt: now }).where(eq(users.id, userId));
}

/** Save the optional profile answers (only the fields that were sent; `null` clears one). Returns the updated user. */
export async function updateProfile(db: Db, userId: string, input: ProfileInput, now: Date): Promise<UserRow | undefined> {
  const set: SQLiteUpdateSetSource<typeof users> = { updatedAt: now };
  if (input.governorate !== undefined) set.governorate = input.governorate;
  if (input.city !== undefined) set.city = input.city;
  if (input.mainSpecialty !== undefined) set.mainSpecialty = input.mainSpecialty;
  if (input.clinicType !== undefined) set.clinicType = input.clinicType;
  if (input.marketingOptIn !== undefined) {
    // The time of the dentist's choice is recorded when the box changes, and the first time they save a choice at all (never recorded
    // = never chose). Saving the same answer again keeps the original time. Decided inside the statement, so it cannot race.
    const flag = input.marketingOptIn ? 1 : 0;
    set.marketingOptInAt = sql`case when ${users.marketingOptIn} <> ${flag} or ${users.marketingOptInAt} is null then ${now.getTime()} else ${users.marketingOptInAt} end`;
    set.marketingOptIn = input.marketingOptIn;
  }
  const [row] = await db.update(users).set(set).where(eq(users.id, userId)).returning();
  if (row) emitNudge(userId, 'profile');
  return row;
}
