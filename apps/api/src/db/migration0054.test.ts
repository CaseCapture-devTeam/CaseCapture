import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';
import { errorText } from './atomic.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0054_staff_developer_role';
type Db = ReturnType<typeof drizzle<typeof schema>>;
const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };

async function apply(db: Db, filter: (e: { idx: number; tag: string }) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
    const items = statements.map((s) => db.run(sql.raw(s)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}
/** 'before' = every migration below 0054, 'after' = also 0054. */
async function fresh(which: 'before' | 'after'): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => (which === 'before' ? e.idx < 54 : e.idx <= 54));
  return { db, close: () => client.close() };
}
const fails = async (p: PromiseLike<unknown>, re: RegExp) => {
  let text = '';
  try {
    await p;
  } catch (err) {
    text = errorText(err);
  }
  expect(text).toMatch(re);
};
const addUser = (db: Db, id: string, role = 'user') =>
  db.run(sql.raw(`insert into users (id, name, email, phone, password_hash, role) values ('${id}', 'Dr ${id}', '${id}@example.com', '+2010${[...id].map((c) => c.charCodeAt(0)).join('').slice(0, 8).padEnd(8, '0')}', 'x', '${role}')`));
const perms = async (db: Db, role: string): Promise<string[] | undefined> => {
  const [row] = await db.all<{ permissions: string }>(sql.raw(`select permissions from role_permissions where role = '${role}'`));
  return row ? (JSON.parse(row.permissions) as string[]) : undefined;
};

describe('migration 0054 (the Developer staff role)', () => {
  it('is in the journal as idx 54 after 0052 (0053 belongs to another branch), and its snapshot chains to the 0052 snapshot', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 54, tag: TAG });
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, unknown> };
    expect(read('0054').prevId).toBe(read('0052').id);
    expect(read('0054').id).not.toBe(read('0052').id);
    expect(Object.keys(read('0054').tables)).toContain('staff_role_marks');
  });

  it('never touches the users table: every account and every row that points at one survives (rebuilding it would cascade them away)', async () => {
    const { db, close } = await fresh('before');
    await addUser(db, 'u1');
    await addUser(db, 'v1', 'viewer');
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n1', 'u1', 'payment_approved', '{}', 1)`);
    await db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle, kind) values ('q1', 'u1', 'c1', 'e1', 'trial', 1, 1, 'export')`);
    const usersBefore = await db.all(sql`select * from users order by id`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select * from users order by id`)).toEqual(usersBefore);
    expect(await db.all(sql`select id from notifications`)).toEqual([{ id: 'n1' }]);
    expect(await db.all(sql`select id from quota_ledger`)).toEqual([{ id: 'q1' }]);
    // users still refuses the new role: a developer is a viewer account plus a mark
    await fails(addUser(db, 'd0', 'developer'), /CHECK constraint failed: users_role_check/);
    close();
  });

  it('a mark says developer, only developer, one per account, and goes with the account', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'v1', 'viewer');
    await db.run(sql`insert into staff_role_marks (user_id, role) values ('v1', 'developer')`);
    await fails(db.run(sql`insert into staff_role_marks (user_id, role) values ('v1', 'developer')`), /UNIQUE|PRIMARY KEY/);
    await addUser(db, 'v2', 'viewer');
    await fails(db.run(sql`insert into staff_role_marks (user_id, role) values ('v2', 'owner')`), /CHECK constraint failed: staff_role_marks_role_check/);
    await fails(db.run(sql`insert into staff_role_marks (user_id, role) values ('ghost', 'developer')`), /FOREIGN KEY/);
    await db.run(sql`delete from users where id = 'v1'`);
    expect(await db.all(sql`select user_id from staff_role_marks`)).toEqual([]);
    close();
  });

  it('role_permissions and staff_invites accept developer and keep what they held', async () => {
    const { db, close } = await fresh('before');
    await addUser(db, 'o1', 'owner');
    await db.run(sql`insert into staff_invites (id, email, name, role, token_hash, expires_at, invited_by) values ('i1', 'new@example.com', 'New', 'support', 'h1', 99, 'o1')`);
    await fails(db.run(sql`insert into staff_invites (id, email, name, role, token_hash, expires_at) values ('i2', 'dev@example.com', 'Dev', 'developer', 'h2', 99)`), /CHECK constraint failed: staff_invites_role_check/);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, email, role, invited_by from staff_invites`)).toEqual([{ id: 'i1', email: 'new@example.com', role: 'support', invited_by: 'o1' }]);
    await db.run(sql`insert into staff_invites (id, email, name, role, token_hash, expires_at, invited_by) values ('i2', 'dev@example.com', 'Dev', 'developer', 'h2', 99, 'o1')`);
    await db.run(sql`insert into role_permissions (role, permissions) values ('developer', '["usage.view"]')`);
    await fails(db.run(sql`insert into staff_invites (id, email, name, role, token_hash, expires_at) values ('i3', 'x@example.com', 'X', 'nobody', 'h3', 99)`), /CHECK constraint failed: staff_invites_role_check/);
    await fails(db.run(sql`insert into role_permissions (role, permissions) values ('nobody', '[]')`), /CHECK constraint failed: role_permissions_role_check/);
    // the indexes survived the rebuild
    const idx = await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'index' and tbl_name = 'staff_invites' and name like 'staff_invites_%'`);
    expect(idx.map((i) => i.name).sort()).toEqual(['staff_invites_email_idx', 'staff_invites_token_hash_unique']);
    close();
  });

  it('gives the stored roles the permissions they effectively had, once, and leaves a role without them alone', async () => {
    const { db, close } = await fresh('before');
    const put = (role: string, list: string[]) => db.run(sql.raw(`insert into role_permissions (role, permissions) values ('${role}', '${JSON.stringify(list)}') on conflict(role) do update set permissions = excluded.permissions`));
    await put('support', ['overview.view', 'users.view', 'users.edit', 'requests.view', 'support.reply']);
    await put('payments', ['overview.view', 'requests.view', 'users.view', 'users.contact']);
    await put('content', ['content.edit', 'overview.view']);
    await put('manager', ['overview.view', 'users.view', 'settings.view', 'audit.view']);
    await put('viewer', ['overview.view', 'users.view', 'settings.view', 'audit.view']);
    await apply(db, (e) => e.tag === TAG);
    expect(await perms(db, 'support')).toEqual(['overview.view', 'users.view', 'users.edit', 'requests.view', 'support.reply', 'users.contact', 'users.billing']);
    // payments already had users.contact: not added twice
    expect(await perms(db, 'payments')).toEqual(['overview.view', 'requests.view', 'users.view', 'users.contact', 'users.billing']);
    expect(await perms(db, 'content')).toEqual(['content.edit', 'overview.view']);
    expect(await perms(db, 'manager')).toEqual(['overview.view', 'users.view', 'settings.view', 'audit.view', 'users.contact', 'users.billing', 'settings.features', 'issues.view', 'issues.manage']);
    expect(await perms(db, 'viewer')).toEqual(['overview.view', 'users.view', 'settings.view', 'audit.view', 'users.contact', 'users.billing', 'settings.features']);
    // a stored viewer row never gets Usage & hosting or Issues from this migration
    expect(await perms(db, 'viewer')).not.toContain('usage.view');
    expect(await perms(db, 'viewer')).not.toContain('issues.view');
    expect(await perms(db, 'developer')).toBeUndefined();
    close();
  });
});
