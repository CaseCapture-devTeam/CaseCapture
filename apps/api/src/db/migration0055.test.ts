import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0055_patient_engine';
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

describe('migration 0055 (the patient engine: engine_at on a patient page)', () => {
  it('is in the journal as idx 55 after 0054, and its snapshot chains to the 0054 snapshot and holds the new column', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 55, tag: TAG });
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, { columns: Record<string, unknown> }> };
    expect(read('0055').prevId).toBe(read('0054').id);
    expect(read('0055').id).not.toBe(read('0054').id);
    expect(read('0055').tables.patient_pages!.columns).toHaveProperty('engine_at');
    expect(read('0054').tables.patient_pages!.columns).not.toHaveProperty('engine_at');
  });

  it('adds a nullable column and leaves every existing page as it was (never used the engine)', async () => {
    const { db, close } = await fresh(54);
    try {
      await db.run(sql.raw(`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr u1', 'u1@example.com', '+201000000001', 'x', 'user')`));
      await db.run(sql.raw(`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values ('p1', 'u1', 'k', 10, 1, 1)`));
      const sqlText = readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8');
      for (const s of sqlText.split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) await db.run(sql.raw(s));
      const [row] = await db.all<{ id: string; engine_at: number | null }>(sql.raw(`select id, engine_at from patient_pages`));
      expect(row).toEqual({ id: 'p1', engine_at: null });
      await db.run(sql.raw(`update patient_pages set engine_at = 5 where id = 'p1'`));
      const [after] = await db.all<{ engine_at: number | null }>(sql.raw(`select engine_at from patient_pages`));
      expect(after!.engine_at).toBe(5);
    } finally {
      close();
    }
  });
});
