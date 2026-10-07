import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0026_team_account_lock';

type Db = ReturnType<typeof drizzle<typeof schema>>;

const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };

async function apply(db: Db, filter: (entry: { idx: number; tag: string }) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    const items = statements.map((statement) => db.run(sql.raw(statement)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}

async function freshAtVersion(maxIdxExclusive: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < maxIdxExclusive);
  return { db, close: () => client.close() };
}

const KEY = (n = 392) => 'K'.repeat(n);
const WRAPPED = (n = 1660) => 'W'.repeat(n);
const SALT = (n = 22) => 'S'.repeat(n);
const BOX = (n = 342) => 'B'.repeat(n);
const ACCOUNT = '__account___'; // the reserved device id of the account lock (12 characters, so team_devices accepts it)

const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addLock = (db: Db, userId: string, over: { publicKey?: string; wrappedKey?: string; salt?: string; iterations?: number } = {}) =>
  db.run(
    sql`insert into team_account_keys (user_id, public_key, wrapped_key, salt, iterations, created_at, updated_at)
      values (${userId}, ${over.publicKey ?? KEY()}, ${over.wrappedKey ?? WRAPPED()}, ${over.salt ?? SALT()}, ${over.iterations ?? 600000}, 1000, 2000)`,
  );
const addCase = (db: Db, id: string, leadId: string) =>
  db.run(sql`insert into team_cases (id, lead_id, charge_ref, created_at, active_at, changed_at) values (${id}, ${leadId}, ${'ref-' + id}, 1000, 1000, 1000)`);
const addMember = (db: Db, caseId: string, userId: string) => db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${caseId}, ${userId}, 'viewer', 1000)`);
const addDevice = (db: Db, userId: string, deviceId: string) =>
  db.run(sql`insert into team_devices (user_id, device_id, public_key, created_at, seen_at) values (${userId}, ${deviceId}, ${KEY()}, 1000, 2000)`);
const addBox = (db: Db, caseId: string, userId: string, deviceId: string) =>
  db.run(sql`insert into team_key_boxes (team_case_id, user_id, device_id, box, by_user_id, created_at) values (${caseId}, ${userId}, ${deviceId}, ${BOX()}, 'lead', 3000)`);

const count = async (db: Db, table: string) => (await db.all<{ n: number }>(sql.raw(`select count(*) as n from ${table}`)))[0]!.n;

describe('migration 0026 (the account lock of team cases)', () => {
  it('comes right after the device boxes migration (0025)', () => {
    expect(journal().entries[25]).toMatchObject({ idx: 25, tag: '0025_team_device_boxes' });
    expect(journal().entries[26]).toMatchObject({ idx: 26, tag: TAG });
  });

  it('creates team_account_keys with one row per account (the account is the primary key)', async () => {
    const { db, close } = await freshAtVersion(27);
    expect(await db.all(sql`select name, lower(type) as type, "notnull" as nn, pk from pragma_table_info('team_account_keys') order by cid`)).toEqual([
      { name: 'user_id', type: 'text', nn: 1, pk: 1 },
      { name: 'public_key', type: 'text', nn: 1, pk: 0 },
      { name: 'wrapped_key', type: 'text', nn: 1, pk: 0 },
      { name: 'salt', type: 'text', nn: 1, pk: 0 },
      { name: 'iterations', type: 'integer', nn: 1, pk: 0 },
      { name: 'created_at', type: 'integer', nn: 1, pk: 0 },
      { name: 'updated_at', type: 'integer', nn: 1, pk: 0 },
    ]);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addLock(db, 'u1');
    await addLock(db, 'u2');
    await expect(addLock(db, 'u1')).rejects.toThrow();
    expect(await count(db, 'team_account_keys')).toBe(2);
    expect(await db.all(sql`select user_id, iterations, created_at, updated_at from team_account_keys where user_id = 'u1'`)).toEqual([{ user_id: 'u1', iterations: 600000, created_at: 1000, updated_at: 2000 }]);
    close();
  });

  it('checks: a 380..420 character public key, a 1500..2400 character locked key, a 22 character salt; the account must exist', async () => {
    const { db, close } = await freshAtVersion(27);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']) await addUser(db, id);
    await addLock(db, 'a', { publicKey: KEY(380) });
    await addLock(db, 'b', { publicKey: KEY(420) });
    await addLock(db, 'c', { wrappedKey: WRAPPED(1500) });
    await addLock(db, 'd', { wrappedKey: WRAPPED(2400) });
    await expect(addLock(db, 'e', { publicKey: KEY(379) })).rejects.toThrow();
    await expect(addLock(db, 'f', { publicKey: KEY(421) })).rejects.toThrow();
    await expect(addLock(db, 'g', { wrappedKey: WRAPPED(1499) })).rejects.toThrow();
    await expect(addLock(db, 'h', { wrappedKey: WRAPPED(2401) })).rejects.toThrow();
    await expect(addLock(db, 'i', { salt: SALT(21) })).rejects.toThrow();
    await expect(addLock(db, 'j', { salt: SALT(23) })).rejects.toThrow();
    await expect(addLock(db, 'k', { wrappedKey: '' })).rejects.toThrow();
    await expect(addLock(db, 'nobody')).rejects.toThrow();
    expect(await count(db, 'team_account_keys')).toBe(4);
    close();
  });

  it('the reserved device id fits team_devices, and a box for it fits team_key_boxes', async () => {
    const { db, close } = await freshAtVersion(27);
    await addUser(db, 'lead');
    await addUser(db, 'u1');
    await addCase(db, 'c1', 'lead');
    await addDevice(db, 'u1', ACCOUNT);
    await addBox(db, 'c1', 'u1', ACCOUNT);
    expect(await db.all(sql`select device_id from team_key_boxes`)).toEqual([{ device_id: ACCOUNT }]);
    close();
  });

  it("deleting an account takes its lock, its mirror device row and the boxes locked for it, and nobody else's", async () => {
    const { db, close } = await freshAtVersion(27);
    await addUser(db, 'lead');
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'lead');
    for (const u of ['u1', 'u2']) {
      await addMember(db, 'c1', u);
      await addLock(db, u);
      await addDevice(db, u, ACCOUNT);
      await addBox(db, 'c1', u, ACCOUNT);
    }
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select user_id from team_account_keys`)).toEqual([{ user_id: 'u2' }]);
    expect(await db.all(sql`select user_id from team_devices`)).toEqual([{ user_id: 'u2' }]);
    expect(await db.all(sql`select user_id from team_key_boxes`)).toEqual([{ user_id: 'u2' }]);
    expect(await count(db, 'team_cases')).toBe(1);
    close();
  });

  it('keeps every existing team case, member, device and box; only adds the new table', async () => {
    const { db, close } = await freshAtVersion(26);
    await addUser(db, 'lead');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'lead');
    await addMember(db, 'c1', 'u2');
    await addDevice(db, 'u2', 'dev-00000001');
    await addBox(db, 'c1', 'u2', 'dev-00000001');
    await apply(db, (e) => e.tag === TAG);
    for (const table of ['team_cases', 'team_members', 'team_devices', 'team_key_boxes']) expect(await count(db, table)).toBe(1);
    expect(await db.all(sql`select team_case_id, user_id, device_id, created_at from team_key_boxes`)).toEqual([{ team_case_id: 'c1', user_id: 'u2', device_id: 'dev-00000001', created_at: 3000 }]);
    expect(await count(db, 'team_account_keys')).toBe(0);
    close();
  });
});
