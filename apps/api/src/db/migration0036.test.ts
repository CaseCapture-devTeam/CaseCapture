import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0036_recharge_ai_read';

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
const tableNames = async (db: Db) => (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`)).map((t) => t.name);

describe('migration 0036 (the payment screenshot is read by an AI service on our server)', () => {
  it('is in the journal as number 36, right after 0035', () => {
    const entries = journal().entries;
    expect(entries.find((e) => e.tag === TAG)?.idx).toBe(36);
    expect(entries.find((e) => e.idx === 35)?.tag).toBe('0035_share_case');
  });

  it('chains its snapshot to the one before', () => {
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0036').prevId).toBe(read('0035').id);
    expect(read('0036').id).not.toBe(read('0035').id);
  });

  it('only adds one nullable column to payment_requests and the receipt_reads table', async () => {
    const { db, close } = await fresh('0035_share_case');
    const columns = await columnNames(db, 'payment_requests');
    const tables = await tableNames(db);
    await apply(db, (e) => e.tag === TAG);
    expect((await columnNames(db, 'payment_requests')).filter((c) => !columns.includes(c))).toEqual(['ai_json']);
    expect((await tableNames(db)).filter((t) => !tables.includes(t))).toEqual(['receipt_reads']);
    const info = await db.all<{ name: string; notnull: number }>(sql.raw('pragma table_info(payment_requests)'));
    expect(info.find((c) => c.name === 'ai_json')?.notnull).toBe(0);
    const indexes = (await db.all<{ name: string }>(sql.raw('pragma index_list(receipt_reads)'))).map((i) => i.name).filter((n) => !n.startsWith('sqlite_autoindex')).sort();
    expect(indexes).toEqual(['receipt_reads_created_idx', 'receipt_reads_user_created_idx']);
    close();
  });

  it('leaves existing requests alone and accepts a read row, but only from a known source', async () => {
    const { db, close } = await fresh('0035_share_case');
    await db.run(sql`insert into users (id, name, email, phone, password_hash) values ('u1', 'U', 'u1@example.com', '+201000000001', 'x')`);
    await apply(db, (e) => e.tag === TAG);
    await db.run(sql`insert into receipt_reads (id, user_id, source, provider, ok, ms, created_at) values ('r1', 'u1', 'submit', 'workers_ai', 1, 5200, 1000)`);
    expect(await db.all(sql`select ok, reason, input_tokens from receipt_reads`)).toEqual([{ ok: 1, reason: null, input_tokens: null }]);
    await expect(db.run(sql`insert into receipt_reads (id, user_id, source, provider, ok, created_at) values ('r2', 'u1', 'other', 'x', 0, 1000)`)).rejects.toThrow();
    // the dentist's rows go with the dentist
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from receipt_reads`)).toEqual([]);
    close();
  });
});
