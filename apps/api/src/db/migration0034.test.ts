import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0034_recharge_auto';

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

describe('migration 0034 (recharge without typing: what was read, what was decided, the undo window)', () => {
  it('is in the journal as number 34, right after 0033', () => {
    const entries = journal().entries;
    expect(entries.find((e) => e.tag === TAG)?.idx).toBe(34);
    expect(entries.find((e) => e.idx === 33)?.tag).toBe('0033_finance');
  });

  it('only adds five nullable columns and two indexes to payment_requests', async () => {
    const { db, close } = await fresh('0033_finance');
    const columns = await columnNames(db, 'payment_requests');
    const indexes = await indexNames(db, 'payment_requests');
    const tables = await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`);
    await apply(db, (e) => e.tag === TAG);
    const added = (await columnNames(db, 'payment_requests')).filter((c) => !columns.includes(c));
    expect(added).toEqual(['read_json', 'auto_json', 'auto_approved_at', 'undo_until', 'image_hash']);
    expect((await indexNames(db, 'payment_requests')).filter((i) => !indexes.includes(i)).sort()).toEqual(['payment_requests_image_hash_idx', 'payment_requests_transaction_ref_idx']);
    expect(await db.all(sql`select name from sqlite_master where type = 'table' order by name`)).toEqual(tables);
    const info = await db.all<{ name: string; notnull: number }>(sql.raw('pragma table_info(payment_requests)'));
    expect(info.filter((c) => added.includes(c.name)).every((c) => c.notnull === 0)).toBe(true);
    close();
  });

  it('leaves existing requests alone (the new columns are empty) and accepts a read request', async () => {
    const { db, close } = await fresh('0033_finance');
    await db.run(sql`insert into users (id, name, email, phone, password_hash) values ('u1', 'U', 'u1@example.com', '+201000000001', 'x')`);
    await db.run(sql`insert into files (id, owner_user_id, purpose, mime, size, sha256, storage_key) values ('f1', 'u1', 'receipt', 'image/png', 10, 'abc', 'k1')`);
    await db.run(
      sql`insert into payment_requests (id, user_id, kind, amount, method, reference_code, topup_amount, sender_phone, transaction_ref, receipt_file_id, current_plan_snapshot, preview) values ('r1', 'u1', 'topup', 1000, 'instapay', 'CC-1', 1000, '+201000000001', 'T1', 'f1', '{}', '{}')`,
    );
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select read_json, auto_json, auto_approved_at, undo_until, image_hash from payment_requests`)).toEqual([
      { read_json: null, auto_json: null, auto_approved_at: null, undo_until: null, image_hash: null },
    ]);
    await db.run(sql`update payment_requests set read_json = '{"ref":"ABCD"}', image_hash = ${'a'.repeat(64)} where id = 'r1'`);
    expect(await db.all(sql`select image_hash from payment_requests where image_hash = ${'a'.repeat(64)}`)).toHaveLength(1);
    close();
  });
});
