import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { isUniqueViolation } from './atomic.js';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0032_usage_meter';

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

async function freshBefore(): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.tag !== TAG);
  return { db, close: () => client.close() };
}

const columns = (db: Db, table: string) => db.all<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>(sql.raw(`select name, type, "notnull", dflt_value, pk from pragma_table_info('${table}')`));
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);

describe('migration 0032 (the usage meter: usage_daily and usage_storage)', () => {
  it('is number 32 in the journal, right after 0030 (0031 belongs to another branch)', () => {
    const entries = journal().entries;
    const mine = entries.find((e) => e.tag === TAG);
    expect(mine?.idx).toBe(32);
    expect(entries.find((e) => e.idx === 30)?.tag).toBe('0030_patient_page_case');
    expect(entries.filter((e) => e.idx > 30 && e.idx < 32)).toEqual([]);
  });

  it('only adds two tables and two day indexes: nothing that existed changes', async () => {
    const { db, close } = await freshBefore();
    const tablesBefore = (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`)).map((t) => t.name);
    expect(tablesBefore).not.toContain('usage_daily');
    expect(tablesBefore).not.toContain('usage_storage');
    await apply(db, (e) => e.tag === TAG);
    const tablesAfter = (await db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table' order by name`)).map((t) => t.name);
    expect(tablesAfter.filter((t) => !tablesBefore.includes(t))).toEqual(['usage_daily', 'usage_storage']);
    expect(await indexNames(db, 'usage_daily')).toContain('usage_daily_day_idx');
    expect(await indexNames(db, 'usage_storage')).toContain('usage_storage_day_idx');
    close();
  });

  it('usage_daily: the key is dentist + day + feature, every counter is a not-null integer that starts at 0, and there is no foreign key', async () => {
    const { db, close } = await freshBefore();
    await apply(db, (e) => e.tag === TAG);
    const cols = await columns(db, 'usage_daily');
    expect(cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name)).toEqual(['user_id', 'day', 'feature']);
    const counters = cols.filter((c) => !['user_id', 'day', 'feature'].includes(c.name));
    expect(counters.map((c) => c.name)).toEqual(['requests', 'd1_reads', 'd1_writes', 'rows_read', 'rows_written', 'kv_reads', 'kv_writes', 'kv_deletes', 'kv_bytes', 'bytes_in', 'bytes_out', 'cpu_ms']);
    for (const c of counters) expect({ name: c.name, type: c.type.toLowerCase(), notnull: c.notnull, dflt: c.dflt_value }).toEqual({ name: c.name, type: 'integer', notnull: 1, dflt: '0' });
    expect(await db.all(sql`select * from pragma_foreign_key_list('usage_daily')`)).toEqual([]);

    // a request of nobody signed in and a dentist who does not exist (no foreign key) are both fine
    await db.run(sql`insert into usage_daily (user_id, day, feature, requests) values ('-', '2026-10-12', 'public', 3)`);
    await db.run(sql`insert into usage_daily (user_id, day, feature, requests) values ('gone-dentist', '2026-10-12', 'live', 1)`);
    const twice = await db.run(sql`insert into usage_daily (user_id, day, feature) values ('-', '2026-10-12', 'public')`).then(
      () => null,
      (err: unknown) => err,
    );
    expect(isUniqueViolation(twice, 'usage_daily.user_id')).toBe(true);
    // the upsert the Worker uses adds to what is there
    await db.run(sql`insert into usage_daily (user_id, day, feature, requests, rows_written) values ('-', '2026-10-12', 'public', 2, 5)
      on conflict (user_id, day, feature) do update set requests = requests + excluded.requests, rows_written = rows_written + excluded.rows_written`);
    expect(await db.all(sql`select requests, rows_written, kv_bytes, cpu_ms from usage_daily where user_id = '-'`)).toEqual([{ requests: 5, rows_written: 5, kv_bytes: 0, cpu_ms: 0 }]);
    close();
  });

  it('usage_storage: one row per dentist and day, sizes start at 0', async () => {
    const { db, close } = await freshBefore();
    await apply(db, (e) => e.tag === TAG);
    const cols = await columns(db, 'usage_storage');
    expect(cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name)).toEqual(['user_id', 'day']);
    expect(cols.map((c) => c.name)).toEqual(['user_id', 'day', 'team_bytes', 'pages_bytes', 'share_bytes', 'logo_bytes', 'library_bytes']);
    await db.run(sql`insert into usage_storage (user_id, day, team_bytes) values ('u1', '2026-10-12', 10)`);
    const twice = await db.run(sql`insert into usage_storage (user_id, day) values ('u1', '2026-10-12')`).then(
      () => null,
      (err: unknown) => err,
    );
    expect(isUniqueViolation(twice, 'usage_storage.user_id')).toBe(true);
    expect(await db.all(sql`select pages_bytes, library_bytes from usage_storage`)).toEqual([{ pages_bytes: 0, library_bytes: 0 }]);
    close();
  });
});
