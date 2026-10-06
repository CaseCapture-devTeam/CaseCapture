import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0021_stage_specialist_notice';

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

const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addNotice = (db: Db, id: string, userId: string, type: string, actorId: string | null = null) =>
  db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id) values (${id}, ${userId}, ${type}, '{}', 1000, ${actorId})`);

describe('migration 0021 (the stage_specialist notice type and its actor)', () => {
  it('comes right after the patient-pages migration (0020)', () => {
    expect(journal().entries[20]).toMatchObject({ idx: 20, tag: '0020_patient_pages' });
    expect(journal().entries[21]).toMatchObject({ idx: 21, tag: TAG });
  });

  it('keeps every existing notice (and its read time, data and owner) when the table is rebuilt; the new actor column is empty for them', async () => {
    const { db, close } = await freshAtVersion(21);
    await addUser(db, 'u1');
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n1', 'u1', 'payment_approved', '{"kind":"pack","cases":5}', 1000)`);
    await db.run(sql`insert into notifications (id, user_id, type, data, read_at, created_at) values ('n2', 'u1', 'team_promoted', '{"role":"support"}', 5000, 2000)`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, type, data, read_at, created_at, actor_id from notifications order by id`)).toEqual([
      { id: 'n1', user_id: 'u1', type: 'payment_approved', data: '{"kind":"pack","cases":5}', read_at: null, created_at: 1000, actor_id: null },
      { id: 'n2', user_id: 'u1', type: 'team_promoted', data: '{"role":"support"}', read_at: 5000, created_at: 2000, actor_id: null },
    ]);
    close();
  });

  it('accepts the new type, still refuses an unknown one, and still deletes a dentist\'s notices with the account', async () => {
    const { db, close } = await freshAtVersion(22);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addNotice(db, 'n1', 'u1', 'stage_specialist', 'u2');
    await addNotice(db, 'n2', 'u1', 'team_promoted');
    await expect(addNotice(db, 'n3', 'u1', 'made_up')).rejects.toThrow();
    await expect(addNotice(db, 'n4', 'nobody', 'stage_specialist')).rejects.toThrow();
    await expect(addNotice(db, 'n5', 'u1', 'stage_specialist', 'nobody')).rejects.toThrow();
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from notifications`)).toEqual([]);
    close();
  });

  it('when the sender\'s account is deleted the notice stays and only its actor is emptied', async () => {
    const { db, close } = await freshAtVersion(22);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addNotice(db, 'n1', 'u1', 'stage_specialist', 'u2');
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await db.all(sql`select id, actor_id from notifications`)).toEqual([{ id: 'n1', actor_id: null }]);
    close();
  });

  it('keeps the index the bell uses and adds the one the daily cap uses', async () => {
    const { db, close } = await freshAtVersion(22);
    const names = (await db.all<{ name: string }>(sql`select name from pragma_index_list('notifications')`)).map((i) => i.name);
    expect(names).toContain('notifications_user_read_idx');
    expect(names).toContain('notifications_actor_idx');
    close();
  });
});
