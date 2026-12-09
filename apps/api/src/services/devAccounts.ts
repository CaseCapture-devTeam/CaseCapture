import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { hashPassword } from '../lib/password.js';
import { createUser, findUserByEmail, findUserByPhone } from './users.js';

interface DevAccount {
  label: string;
  name: string;
  email: string;
  phone: string;
  password: string;
  role: 'user' | 'owner';
}

/**
 * Development only: make sure the owner and a demo dentist can always log in with the passwords kept in the
 * private (gitignored) apps/api/.env — DEV_ADMIN_PASSWORD / DEV_DENTIST_PASSWORD. Existing accounts get their
 * password reset to that value on every start. Never runs in production and never prints passwords.
 */
export async function ensureDevAccounts(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (env.NODE_ENV === 'production') return;
  const accounts: DevAccount[] = [];
  const adminEmail = (env.DEV_ADMIN_EMAIL || env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (adminEmail && env.DEV_ADMIN_PASSWORD) {
    accounts.push({ label: 'owner', name: 'CaseCapture Owner', email: adminEmail, phone: '+201000000001', password: env.DEV_ADMIN_PASSWORD, role: 'owner' });
  }
  const dentistEmail = (env.DEV_DENTIST_EMAIL || '').trim().toLowerCase();
  if (dentistEmail && env.DEV_DENTIST_PASSWORD) {
    accounts.push({ label: 'dentist', name: 'Demo Dentist', email: dentistEmail, phone: '+201000000002', password: env.DEV_DENTIST_PASSWORD, role: 'user' });
  }
  const now = new Date();
  for (const a of accounts) {
    const passwordHash = await hashPassword(a.password);
    const existing = await findUserByEmail(db, a.email);
    if (existing) {
      await db
        .update(users)
        .set({ passwordHash, role: a.role, status: 'active', emailVerifiedAt: existing.emailVerifiedAt ?? now, updatedAt: now })
        .where(eq(users.id, existing.id));
    } else if (await findUserByPhone(db, a.phone)) {
      console.warn(`[dev] ${a.label} test account not created: phone ${a.phone} is already used by another account.`);
      continue;
    } else {
      const row = await createUser(db, { name: a.name, email: a.email, phone: a.phone, passwordHash, role: a.role });
      await db.update(users).set({ emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, row.id));
    }
    console.log(`[dev] ${a.label} test account ready: ${a.email} (password in apps/api/.env)`);
  }
}
