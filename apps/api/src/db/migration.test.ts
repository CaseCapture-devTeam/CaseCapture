import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

async function runFile(db: PGlite, name: string) {
  const statements = readFileSync(path.join(dir, `${name}.sql`), 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) await db.exec(statement);
}

describe('migration 0004 (admin core)', () => {
  it('turns existing admins into owners and keeps the audit history (admin_id becomes actor_id)', async () => {
    const db = new PGlite();
    for (const name of ['0000_plain_mauler', '0001_past_silk_fever', '0002_subscriptions', '0003_payment_request_idempotency']) await runFile(db, name);

    await db.exec(`insert into users (id, name, email, phone, password_hash, role) values
      ('11111111-1111-4111-8111-111111111111', 'Old Admin', 'admin@example.com', '+201000000001', 'x', 'admin'),
      ('22222222-2222-4222-8222-222222222222', 'A Dentist', 'dentist@example.com', '+201000000002', 'x', 'user')`);
    await db.exec(`insert into admin_audit_log (admin_id, action, target_type, target_id, data)
      values ('11111111-1111-4111-8111-111111111111', 'payment_request.approve', 'payment_request', 'abc', '{"amount": 100}')`);

    await runFile(db, '0004_admin_core');

    const roles = await db.query<{ email: string; role: string; marketing_opt_in: boolean }>('select email, role, marketing_opt_in from users order by email');
    expect(roles.rows).toEqual([
      { email: 'admin@example.com', role: 'owner', marketing_opt_in: true },
      { email: 'dentist@example.com', role: 'user', marketing_opt_in: true },
    ]);

    const audit = await db.query<{ actor_id: string; action: string; data: unknown; before: unknown }>('select actor_id, action, data, before from admin_audit_log');
    expect(audit.rows).toEqual([{ actor_id: '11111111-1111-4111-8111-111111111111', action: 'payment_request.approve', data: { amount: 100 }, before: null }]);

    // The old value is gone from the allowed list; the new ones are in.
    await expect(db.exec(`update users set role = 'admin' where email = 'dentist@example.com'`)).rejects.toThrow();
    await db.exec(`update users set role = 'payments' where email = 'dentist@example.com'`);
    await expect(db.exec(`update users set governorate = 'atlantis' where email = 'dentist@example.com'`)).rejects.toThrow();
    await expect(db.exec(`update users set trial_limit_override = 0 where email = 'dentist@example.com'`)).rejects.toThrow();
    await expect(db.exec(`update users set clinic_type = 'garage' where email = 'dentist@example.com'`)).rejects.toThrow();
    await db.exec(`update users set governorate = 'cairo', clinic_type = 'private', trial_limit_override = 5 where email = 'dentist@example.com'`);
    await db.close();
  }, 30_000);
});
