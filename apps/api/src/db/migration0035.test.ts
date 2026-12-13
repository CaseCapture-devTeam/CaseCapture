import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0035_share_case';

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

/** A database with every migration up to and including `upToAndIncluding` (all of them when omitted). */
async function fresh(upToAndIncluding?: string): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  const stop = upToAndIncluding ? journal().entries.find((e) => e.tag === upToAndIncluding)!.idx : Infinity;
  await apply(db, (e) => e.idx <= stop);
  return { db, close: () => client.close() };
}

const columnNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`pragma table_info(${table})`))).map((c) => c.name);
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`pragma index_list(${table})`))).map((i) => i.name);

describe('migration 0035 (one case = one share link on every device)', () => {
  it('is in the journal as number 35, right after 0034', () => {
    const entries = journal().entries;
    expect(entries.find((e) => e.tag === TAG)?.idx).toBe(35);
    expect(entries.find((e) => e.idx === 34)?.tag).toBe('0034_recharge_auto');
  });

  it('chains its snapshot to the one before', () => {
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0035').prevId).toBe(read('0034').id);
    expect(read('0035').id).not.toBe(read('0034').id);
  });

  it('only adds four nullable columns and one index to share_links, and no table', async () => {
    const { db, close } = await fresh('0034_recharge_auto');
    const columns = await columnNames(db, 'share_links');
    const indexes = await indexNames(db, 'share_links');
    const tables = await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`);
    await apply(db, (e) => e.tag === TAG);
    const added = (await columnNames(db, 'share_links')).filter((c) => !columns.includes(c));
    expect(added).toEqual(['case_ref', 'key_box', 'scope', 'hide_patient']);
    expect((await indexNames(db, 'share_links')).filter((i) => !indexes.includes(i))).toEqual(['share_links_user_case_idx']);
    expect(await db.all(sql`select name from sqlite_master where type = 'table' order by name`)).toEqual(tables);
    const info = await db.all<{ name: string; notnull: number }>(sql.raw('pragma table_info(share_links)'));
    expect(info.filter((c) => added.includes(c.name)).every((c) => c.notnull === 0)).toBe(true);
    close();
  });

  it('leaves existing links alone (the new columns are empty) and accepts a link with a case', async () => {
    const { db, close } = await fresh('0034_recharge_auto');
    await db.run(sql`insert into users (id, name, email, phone, password_hash) values ('u1', 'U', 'u1@example.com', '+201000000001', 'x')`);
    await db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at) values ('AAAAAAAAAAAAAAAA', 'u1', 'k1', 10, 1000)`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select case_ref, key_box, scope, hide_patient from share_links`)).toEqual([{ case_ref: null, key_box: null, scope: null, hide_patient: null }]);
    await db.run(sql`update share_links set case_ref = ${'7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f'}, key_box = 'box', scope = 'full', hide_patient = 1 where id = 'AAAAAAAAAAAAAAAA'`);
    expect(await db.all(sql`select id from share_links where user_id = 'u1' and case_ref = ${'7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f'}`)).toHaveLength(1);
    // Several links of one case are allowed ("keep the old link too"): the index is not unique.
    await db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at, case_ref) values ('BBBBBBBBBBBBBBBB', 'u1', 'k2', 10, 2000, ${'7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f'})`);
    close();
  });
});
