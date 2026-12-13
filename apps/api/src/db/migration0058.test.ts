import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0058_sorter_extras';
type Db = ReturnType<typeof drizzle<typeof schema>>;
const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };

async function fresh(upTo: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  for (const entry of journal().entries.filter((e) => e.idx <= upTo).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
    const items = statements.map((s) => db.run(sql.raw(s)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
  return { db, close: () => client.close() };
}

describe('migration 0058 (sorter extras: the example may carry extra numbers, as a nullable JSON column)', () => {
  it('is in the journal as idx 58 after 0057, its snapshot chains to the 0057 snapshot, and sorter_examples gains extra', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 58, tag: TAG });
    expect(entries[i - 1]!.tag).toBe('0057_maintenance_jobs');
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, { columns: Record<string, unknown> }> };
    expect(read('0058').prevId).toBe(read('0057').id);
    expect(read('0058').id).not.toBe(read('0057').id);
    expect(read('0058').tables['sorter_examples']!.columns).toHaveProperty('extra');
    expect(read('0057').tables['sorter_examples']!.columns).not.toHaveProperty('extra');
  });

  it('adds a nullable column and leaves every existing example as it was (no extra numbers)', async () => {
    const { db, close } = await fresh(57);
    try {
      await db.run(sql.raw(`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr u1', 'u1@example.com', '+201000000001', 'x', 'user')`));
      await db.run(sql.raw(`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at) values ('s1', 'u1', 'intra', 'endo', 'v1', 'auto_ok', 1)`));
      for (const s of readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) await db.run(sql.raw(s));
      const [row] = await db.all<{ extra: unknown }>(sql.raw(`select extra from sorter_examples`));
      expect(row!.extra).toBeNull();
      await db.run(sql.raw(`update sorter_examples set extra = '[0.5, 1.0]' where id = 's1'`));
      const [after] = await db.all<{ extra: string }>(sql.raw(`select extra from sorter_examples`));
      expect(after).toEqual({ extra: '[0.5, 1.0]' });
    } finally {
      close();
    }
  });
});
