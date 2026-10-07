import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0025_team_device_boxes';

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
const BOX = (n = 342) => 'B'.repeat(n);
const DEVICE = (n = 1) => 'dev-' + String(n).padStart(8, '0'); // 12 characters

const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addCase = (db: Db, id: string, leadId: string, chargeRef = 'ref-' + id) =>
  db.run(sql`insert into team_cases (id, lead_id, charge_ref, created_at, active_at, changed_at) values (${id}, ${leadId}, ${chargeRef}, 1000, 1000, 1000)`);
const addMember = (db: Db, caseId: string, userId: string, role = 'viewer') =>
  db.run(sql`insert into team_members (team_case_id, user_id, role, joined_at) values (${caseId}, ${userId}, ${role}, 1000)`);
const addDevice = (db: Db, userId: string, deviceId: string, publicKey = KEY(), seenAt = 2000) =>
  db.run(sql`insert into team_devices (user_id, device_id, public_key, created_at, seen_at) values (${userId}, ${deviceId}, ${publicKey}, 1000, ${seenAt})`);
const addBox = (db: Db, caseId: string, userId: string, deviceId: string, box = BOX(), byUserId = 'lead') =>
  db.run(sql`insert into team_key_boxes (team_case_id, user_id, device_id, box, by_user_id, created_at) values (${caseId}, ${userId}, ${deviceId}, ${box}, ${byUserId}, 3000)`);
const setPref = (db: Db, userId: string, key: string, value: string) =>
  db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${userId}, ${key}, ${value}, 100)`);

const count = async (db: Db, table: string) => (await db.all<{ n: number }>(sql.raw(`select count(*) as n from ${table}`)))[0]!.n;
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);

describe('migration 0025 (device locks for in-app team invites)', () => {
  it('comes right after the team case charge migration (0024)', () => {
    expect(journal().entries[24]).toMatchObject({ idx: 24, tag: '0024_team_case_charge' });
    expect(journal().entries[25]).toMatchObject({ idx: 25, tag: TAG });
  });

  it('creates team_devices and team_key_boxes with their indexes and composite primary keys', async () => {
    const { db, close } = await freshAtVersion(26);
    const tables = (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' and substr(name, 1, 5) = 'team_'`)).map((t) => t.name).sort();
    expect(tables).toEqual(['team_blobs', 'team_cases', 'team_devices', 'team_entries', 'team_invites', 'team_key_boxes', 'team_members', 'team_trash']);
    expect(await indexNames(db, 'team_devices')).toContain('team_devices_user_idx');
    expect(await indexNames(db, 'team_key_boxes')).toContain('team_key_boxes_user_idx');
    expect((await indexNames(db, 'team_devices')).some((n) => n.startsWith('sqlite_autoindex_team_devices'))).toBe(true);
    expect((await indexNames(db, 'team_key_boxes')).some((n) => n.startsWith('sqlite_autoindex_team_key_boxes'))).toBe(true);
    expect(await db.all(sql`select name from pragma_index_info('team_devices_user_idx') order by seqno`)).toEqual([{ name: 'user_id' }, { name: 'seen_at' }]);
    expect(await db.all(sql`select name from pragma_index_info('team_key_boxes_user_idx') order by seqno`)).toEqual([{ name: 'user_id' }, { name: 'device_id' }]);
    close();
  });

  it('team_devices: a 12-character id and a 380..420 character public key, one row per (account, device), the account must exist', async () => {
    const { db, close } = await freshAtVersion(26);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addDevice(db, 'u1', DEVICE(1));
    await addDevice(db, 'u1', DEVICE(2), KEY(380));
    await addDevice(db, 'u1', DEVICE(3), KEY(420));
    await addDevice(db, 'u2', DEVICE(1)); // the same device id for another account is fine
    await expect(addDevice(db, 'u1', DEVICE(1))).rejects.toThrow();
    await expect(addDevice(db, 'u1', 'short')).rejects.toThrow();
    await expect(addDevice(db, 'u1', DEVICE(4) + 'x')).rejects.toThrow();
    await expect(addDevice(db, 'u1', DEVICE(5), KEY(379))).rejects.toThrow();
    await expect(addDevice(db, 'u1', DEVICE(6), KEY(421))).rejects.toThrow();
    await expect(addDevice(db, 'nobody', DEVICE(7))).rejects.toThrow();
    expect(await db.all(sql`select user_id, device_id, created_at, seen_at from team_devices where user_id = 'u2'`)).toEqual([{ user_id: 'u2', device_id: DEVICE(1), created_at: 1000, seen_at: 2000 }]);
    expect(await count(db, 'team_devices')).toBe(4);
    close();
  });

  it('team_key_boxes: exactly 342 characters, one box per (case, account, device), the case and the account must exist', async () => {
    const { db, close } = await freshAtVersion(26);
    await addUser(db, 'lead');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'lead');
    await addCase(db, 'c2', 'lead', 'ref-2');
    await addBox(db, 'c1', 'u2', DEVICE(1));
    await addBox(db, 'c1', 'u2', DEVICE(2));
    await addBox(db, 'c2', 'u2', DEVICE(1)); // the same device for another case is fine
    await addBox(db, 'c1', 'lead', DEVICE(1), BOX(), 'lead'); // the lead's own device
    await expect(addBox(db, 'c1', 'u2', DEVICE(1))).rejects.toThrow();
    await expect(addBox(db, 'c1', 'u2', DEVICE(3), BOX(341))).rejects.toThrow();
    await expect(addBox(db, 'c1', 'u2', DEVICE(3), BOX(343))).rejects.toThrow();
    await expect(addBox(db, 'c1', 'u2', DEVICE(3), '')).rejects.toThrow();
    await expect(addBox(db, 'nope', 'u2', DEVICE(3))).rejects.toThrow();
    await expect(addBox(db, 'c1', 'nobody', DEVICE(3))).rejects.toThrow();
    // by_user_id is bookkeeping only (it names whoever locked the key), not a foreign key: a locker whose account later goes away must not take the box.
    await addBox(db, 'c1', 'u2', DEVICE(4), BOX(), 'gone-account');
    expect(await count(db, 'team_key_boxes')).toBe(5);
    expect(await db.all(sql`select by_user_id, created_at from team_key_boxes where device_id = ${DEVICE(4)}`)).toEqual([{ by_user_id: 'gone-account', created_at: 3000 }]);
    close();
  });

  it('stopping a case (deleting its row) takes its boxes with it, and only its boxes', async () => {
    const { db, close } = await freshAtVersion(26);
    await addUser(db, 'lead');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'lead');
    await addCase(db, 'c2', 'lead', 'ref-2');
    await addDevice(db, 'u2', DEVICE(1));
    await addBox(db, 'c1', 'u2', DEVICE(1));
    await addBox(db, 'c2', 'u2', DEVICE(1));
    await db.run(sql`delete from team_cases where id = 'c1'`);
    expect(await db.all(sql`select team_case_id from team_key_boxes`)).toEqual([{ team_case_id: 'c2' }]);
    expect(await count(db, 'team_devices')).toBe(1);
    close();
  });

  it("deleting an account takes its devices and the boxes locked for it, not the case or anyone else's boxes", async () => {
    const { db, close } = await freshAtVersion(26);
    await addUser(db, 'lead');
    await addUser(db, 'u2');
    await addUser(db, 'u3');
    await addCase(db, 'c1', 'lead');
    for (const u of ['u2', 'u3']) {
      await addMember(db, 'c1', u);
      await addDevice(db, u, DEVICE(1));
      await addBox(db, 'c1', u, DEVICE(1));
    }
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await db.all(sql`select user_id from team_devices`)).toEqual([{ user_id: 'u3' }]);
    expect(await db.all(sql`select user_id from team_key_boxes`)).toEqual([{ user_id: 'u3' }]);
    expect(await count(db, 'team_cases')).toBe(1);
    // The lead's account going away takes the case, and with it every box.
    await db.run(sql`delete from users where id = 'lead'`);
    expect(await count(db, 'team_cases')).toBe(0);
    expect(await count(db, 'team_key_boxes')).toBe(0);
    expect(await db.all(sql`select user_id from team_devices`)).toEqual([{ user_id: 'u3' }]);
    close();
  });

  it('keeps every existing team case, member, invite, blob and entry, and every other preference; deletes only the retired findable rows', async () => {
    const { db, close } = await freshAtVersion(25);
    await addUser(db, 'lead');
    await addUser(db, 'u2');
    await addCase(db, 'c1', 'lead');
    await addMember(db, 'c1', 'u2', 'contributor');
    await db.run(sql`insert into team_invites (id, team_case_id, role, for_user_id, created_at, expires_at) values ('i1', 'c1', 'viewer', 'u2', 1, 2)`);
    await db.run(sql`insert into team_blobs (team_case_id, id, storage_key, size, added_by, created_at) values ('c1', 'b1', 'key-1', 10, 'u2', 1000)`);
    await db.run(sql`insert into team_entries (team_case_id, id, author_id, kind, data, created_at) values ('c1', 'e1', 'u2', 'comment', 'AAAA', 1000)`);
    await setPref(db, 'lead', 'findable', 'false');
    await setPref(db, 'lead', 'lang', '"ar"');
    await setPref(db, 'lead', 'logo', '{"storageKey":"k","sha256":"s","size":1}');
    await setPref(db, 'u2', 'findable', 'true');
    await setPref(db, 'u2', 'doctor', '"Dr Sara"');
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select user_id, key, value, updated_at from user_prefs order by user_id, key`)).toEqual([
      { user_id: 'lead', key: 'lang', value: '"ar"', updated_at: 100 },
      { user_id: 'lead', key: 'logo', value: '{"storageKey":"k","sha256":"s","size":1}', updated_at: 100 },
      { user_id: 'u2', key: 'doctor', value: '"Dr Sara"', updated_at: 100 },
    ]);
    for (const table of ['team_cases', 'team_members', 'team_invites', 'team_blobs', 'team_entries']) expect(await count(db, table)).toBe(1);
    expect(await db.all(sql`select id, lead_id, charge_ref from team_cases`)).toEqual([{ id: 'c1', lead_id: 'lead', charge_ref: 'ref-c1' }]);
    expect(await db.all(sql`select team_case_id, user_id, role from team_members`)).toEqual([{ team_case_id: 'c1', user_id: 'u2', role: 'contributor' }]);
    expect(await count(db, 'team_devices')).toBe(0);
    expect(await count(db, 'team_key_boxes')).toBe(0);
    close();
  });

  it('is safe to run on a database with no preferences at all', async () => {
    const { db, close } = await freshAtVersion(26);
    expect(await count(db, 'user_prefs')).toBe(0);
    close();
  });
});
