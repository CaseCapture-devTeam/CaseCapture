import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0056_chat_link_preview';
type Db = ReturnType<typeof drizzle<typeof schema>>;
const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };
const COLUMNS = ['preview_title', 'preview_desc', 'preview_ribbon', 'preview_by', 'preview_lang', 'preview_card', 'preview_image_key', 'preview_at'];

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

describe('migration 0056 (chat link previews: a small readable record on a share link and on a patient page)', () => {
  it('is in the journal as idx 56 after 0055, and its snapshot chains to the 0055 snapshot and holds the new columns on both tables', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 56, tag: TAG });
    expect(entries[i - 1]!.tag).toBe('0055_patient_engine');
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, { columns: Record<string, unknown> }> };
    expect(read('0056').prevId).toBe(read('0055').id);
    expect(read('0056').id).not.toBe(read('0055').id);
    for (const table of ['share_links', 'patient_pages']) {
      for (const col of COLUMNS) {
        expect(read('0056').tables[table]!.columns).toHaveProperty(col);
        expect(read('0055').tables[table]!.columns).not.toHaveProperty(col);
      }
    }
  });

  it('adds nullable columns and leaves every existing link and page as it was (no record, no picture)', async () => {
    const { db, close } = await fresh(55);
    try {
      await db.run(sql.raw(`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr u1', 'u1@example.com', '+201000000001', 'x', 'user')`));
      await db.run(sql.raw(`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values ('p1', 'u1', 'k1', 10, 1, 1)`));
      await db.run(sql.raw(`insert into share_links (id, user_id, storage_key, size, created_at) values ('s1', 'u1', 'k2', 10, 1)`));
      for (const s of readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) await db.run(sql.raw(s));
      for (const table of ['share_links', 'patient_pages']) {
        const [row] = await db.all<Record<string, unknown>>(sql.raw(`select ${COLUMNS.join(', ')} from ${table}`));
        expect(Object.values(row!).every((v) => v === null)).toBe(true);
      }
      await db.run(sql.raw(`update share_links set preview_title = 'T', preview_image_key = 'abc', preview_at = 5 where id = 's1'`));
      const [after] = await db.all<{ preview_title: string; preview_at: number }>(sql.raw(`select preview_title, preview_at from share_links`));
      expect(after).toEqual({ preview_title: 'T', preview_at: 5 });
    } finally {
      close();
    }
  });
});
