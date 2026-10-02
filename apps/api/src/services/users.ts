import { eq, sql } from 'drizzle-orm';
import type { ClinicType, Governorate, ProfileFields, ProfileInput, Role } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { isUniqueViolation } from '../db/atomic.js';
import { users } from '../db/schema.js';
import { newUniqueCode } from './referrals.js';

export type UserRow = typeof users.$inferSelect;

export interface UserDto extends ProfileFields {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  emailVerified: boolean;
  createdAt: string;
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
}

export async function createUser(db: Db, input: CreateUserInput): Promise<UserRow> {
  for (let attempt = 0; ; attempt++) {
    try {
      const [row] = await db
        .insert(users)
        .values({
          name: input.name,
          email: input.email,
          phone: input.phone,
          passwordHash: input.passwordHash,
          role: input.role,
          // Dentists get their invite code right away (older accounts get one on first use).
          referralCode: input.role === 'user' ? await newUniqueCode(db) : null,
          referredBy: input.role === 'user' ? (input.referredBy ?? null) : null,
        })
        .returning();
      return row!;
    } catch (err) {
      // Two sign-ups drew the same code at the same moment: draw again.
      if (attempt < 4 && isUniqueViolation(err, 'users.referral_code')) continue;
      throw err;
    }
  }
}

export async function setPasswordHash(db: Db, userId: string, passwordHash: string, now: Date): Promise<void> {
  await db.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, userId));
}

export async function markEmailVerified(db: Db, userId: string, now: Date): Promise<void> {
  await db.update(users).set({ emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, userId));
}

export async function touchLastLogin(db: Db, userId: string, now: Date): Promise<void> {
  await db.update(users).set({ lastLoginAt: now, updatedAt: now }).where(eq(users.id, userId));
}

/** Save the optional profile answers (only the fields that were sent; `null` clears one). Returns the updated user. */
export async function updateProfile(db: Db, userId: string, input: ProfileInput, now: Date): Promise<UserRow | undefined> {
  const set: Partial<typeof users.$inferInsert> = { updatedAt: now };
  if (input.governorate !== undefined) set.governorate = input.governorate;
  if (input.city !== undefined) set.city = input.city;
  if (input.mainSpecialty !== undefined) set.mainSpecialty = input.mainSpecialty;
  if (input.clinicType !== undefined) set.clinicType = input.clinicType;
  if (input.marketingOptIn !== undefined) set.marketingOptIn = input.marketingOptIn;
  const [row] = await db.update(users).set(set).where(eq(users.id, userId)).returning();
  return row;
}
